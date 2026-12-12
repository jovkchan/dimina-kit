/**
 * Git 面板的 IPC 边界。所有 handler 都只做两件事：校验参数、把工作交给
 * `main/services/git`。渲染层传来的仓库目录必须是绝对路径，文件路径必须是仓库
 * 相对路径（绝对路径会被 git 当成仓库外的文件，等于放开任意路径读写）。
 */
import type { Disposable } from '@dimina-kit/electron-deck/main'
import { app, dialog } from 'electron'
import path from 'node:path'
import { GitChannel } from '../../shared/ipc-channels.js'
import {
  GitArchiveSchema,
  GitCommitDetailSchema,
  GitCommitFileDiffSchema,
  GitCommitSchema,
  GitCreateBranchSchema,
  GitDeleteBranchSchema,
  GitDiffSchema,
  GitGetConfigSchema,
  GitInitSchema,
  GitLogQuerySchema,
  GitLogSchema,
  GitMergeSchema,
  GitOpSchema,
  GitPanelVisibleSchema,
  GitRemotesSchema,
  GitRepoOnlySchema,
  GitSaveConfigSchema,
  GitStageSchema,
  GitStashActionSchema,
  GitStashListSchema,
  GitStashSaveSchema,
  GitStatusSchema,
  GitTagsSchema,
  GitUnstageSchema,
  GitUploadSchema,
} from '../../shared/ipc-schemas.js'
import { validate } from '../utils/ipc-schema.js'
import { IpcRegistry, type SenderPolicy } from '../utils/ipc-registry.js'
import { toIpcContextSource, type IpcInput } from '../utils/ipc-context-source.js'
import { BrowserWindow } from 'electron'
import {
  gitArchive,
  gitBranches,
  gitCommit,
  gitDiff,
  gitLog,
  gitOp,
  gitStage,
  gitStatus,
  gitSubmodules,
  gitUnstage,
} from '../services/git/index.js'
import {
  gitCommitDetail,
  gitCommitFileDiff,
  gitConfig,
  saveGitConfig,
} from '../services/git/history.js'
import { uploadRelease } from '../services/git/release.js'
import type { GitConfig } from '../../shared/git.js'
import {
  gitCreateBranch,
  gitDeleteBranch,
  gitInitRepo,
  gitMerge,
  gitPushOrigin,
  gitRemotes,
  gitStashApply,
  gitStashDrop,
  gitStashList,
  gitStashPop,
  gitStashSave,
  gitTagAndPush,
  gitTags,
  hasOriginRemote,
} from '../services/git/ops.js'
import { closeGitPanelWindow, openGitPanelWindow } from '../windows/git-panel-window/index.js'
import { resolveReleaseDir } from '../services/git/settings.js'
import { clearGitLog, getGitLog } from '../services/git/log.js'
import { createMpsAppCreator, MpsAuthError } from '../services/mps/index.js'

/** Module-local narrow deps — no context surface is needed beyond the gate. */
export interface GitIpcDeps {
  senderPolicy?: SenderPolicy
  /** 保存对话框的父窗口（下载 ZIP 时使用）；浮层窗口也挂在它下面。 */
  windows: { readonly mainWindow: BrowserWindow }
  /** 渲染产物目录：浮层页面从这里加载。 */
  rendererDir: string
  /**
   * 登录会话（上传要两样东西：提交作者=当前用户；触发服务端编译要用会话 token）。
   * 只声明用到的形状，不 Pick 整个 WorkbenchContext。
   */
  auth?: {
    current(): {
      token: string
      /** 登录时的主服务地址（字符串，不是函数）。 */
      baseUrl: string
      user: { userName: string; nickName?: string; employeeNo?: string }
    } | null
  } | null
  /** mps 基址（`/mps` 或本地 8092）。 */
  mpsBaseUrl?: string
  /** 会话失效（401）时调用：清会话 + 回登录窗口。 */
  onSessionExpired?: () => void
}

export function registerGitIpc(input: IpcInput<GitIpcDeps>): Disposable {
  return new IpcRegistry(toIpcContextSource(input))
    .handleRouted(GitChannel.Status, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath] = validate(GitChannel.Status, GitStatusSchema, args)
      return gitStatus(dirPath)
    })
    .handleRouted(GitChannel.Diff, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath, filePath, staged] = validate(GitChannel.Diff, GitDiffSchema, args)
      return gitDiff(dirPath, filePath, staged)
    })
    .handleRouted(GitChannel.Stage, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath, filePath] = validate(GitChannel.Stage, GitStageSchema, args)
      return gitStage(dirPath, filePath)
    })
    .handleRouted(GitChannel.Unstage, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath, filePath] = validate(GitChannel.Unstage, GitUnstageSchema, args)
      return gitUnstage(dirPath, filePath)
    })
    .handleRouted(GitChannel.Commit, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath, message] = validate(GitChannel.Commit, GitCommitSchema, args)
      return gitCommit(dirPath, message)
    })
    .handleRouted(GitChannel.Branches, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath] = validate(GitChannel.Branches, GitRepoOnlySchema, args)
      return gitBranches(dirPath)
    })
    .handleRouted(GitChannel.Submodules, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath] = validate(GitChannel.Submodules, GitRepoOnlySchema, args)
      return gitSubmodules(dirPath)
    })
    .handleRouted(GitChannel.Log, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath, limit] = validate(GitChannel.Log, GitLogSchema, args)
      return gitLog(dirPath, limit)
    })
    .handleRouted(GitChannel.Archive, async (ctx, event, ...args: unknown[]) => {
      const [dirPath, ref] = validate(GitChannel.Archive, GitArchiveSchema, args)
      const target = ref ?? 'HEAD'
      const suggested = `${path.basename(dirPath)}-${target.replace(/[\\/:*?"<>|]+/g, '-')}.zip`
      // 父窗口必须是**可见**的那个：Git 面板开在项目窗口里，而项目列表主窗口
      // 此时是隐藏的 —— 把保存框挂在隐藏窗口上会变成"看不见但阻塞输入"的假死。
      const parent =
        BrowserWindow.fromWebContents(event.sender) ?? ctx.windows.mainWindow
      const result = await dialog.showSaveDialog(parent, {
        title: '下载源码包',
        defaultPath: path.join(app.getPath('downloads'), suggested),
        filters: [{ name: 'Zip', extensions: ['zip'] }],
      })
      if (result.canceled || !result.filePath) return null
      await gitArchive(dirPath, target, result.filePath)
      return result.filePath
    })
    .handleRouted(GitChannel.SetPanelVisible, (ctx, event, ...args: unknown[]) => {
      const parsed = validate(GitChannel.SetPanelVisible, GitPanelVisibleSchema, args)
      if (parsed[0] === true) {
        // 父窗口必须是**发请求的那个项目窗口**：router 解析到的 context 可能是
        // 另一个窗口（列表窗），拿它的 bounds 定位会让浮层变成一条细缝。
        const parent = BrowserWindow.fromWebContents(event.sender) ?? ctx.windows.mainWindow
        openGitPanelWindow(parent, ctx.rendererDir, parsed[1])
      } else {
        closeGitPanelWindow()
      }
    })
    .handleRouted(GitChannel.StashList, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath] = validate(GitChannel.StashList, GitStashListSchema, args)
      return gitStashList(dirPath)
    })
    .handleRouted(GitChannel.StashSave, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath, message, includeUntracked] = validate(
        GitChannel.StashSave,
        GitStashSaveSchema,
        args,
      )
      return gitStashSave(dirPath, message ?? '', includeUntracked ?? true)
    })
    .handleRouted(GitChannel.StashAction, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath, index, action] = validate(
        GitChannel.StashAction,
        GitStashActionSchema,
        args,
      )
      if (action === 'apply') return gitStashApply(dirPath, index)
      if (action === 'pop') return gitStashPop(dirPath, index)
      return gitStashDrop(dirPath, index)
    })
    .handleRouted(GitChannel.CreateBranch, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath, name, from] = validate(GitChannel.CreateBranch, GitCreateBranchSchema, args)
      return gitCreateBranch(dirPath, name, from)
    })
    .handleRouted(GitChannel.DeleteBranch, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath, name] = validate(GitChannel.DeleteBranch, GitDeleteBranchSchema, args)
      return gitDeleteBranch(dirPath, name)
    })
    .handleRouted(GitChannel.Merge, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath, branch, noFf] = validate(GitChannel.Merge, GitMergeSchema, args)
      return gitMerge(dirPath, branch, { noFf })
    })
    .handleRouted(GitChannel.Tags, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath] = validate(GitChannel.Tags, GitTagsSchema, args)
      return gitTags(dirPath)
    })
    .handleRouted(GitChannel.Remotes, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath] = validate(GitChannel.Remotes, GitRemotesSchema, args)
      return gitRemotes(dirPath)
    })
    .handleRouted(GitChannel.CommitDetail, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath, hash] = validate(GitChannel.CommitDetail, GitCommitDetailSchema, args)
      return gitCommitDetail(dirPath, hash)
    })
    .handleRouted(GitChannel.CommitFileDiff, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath, hash, filePath] = validate(
        GitChannel.CommitFileDiff,
        GitCommitFileDiffSchema,
        args,
      )
      return gitCommitFileDiff(dirPath, hash, filePath)
    })
    .handleRouted(GitChannel.CommandLog, (_ctx, _event, ...args: unknown[]) => {
      const [sinceId] = validate(GitChannel.CommandLog, GitLogQuerySchema, args)
      return getGitLog(sinceId ?? 0)
    })
    .handleRouted(GitChannel.ClearCommandLog, () => {
      clearGitLog()
    })
    .handleRouted(GitChannel.Init, async (ctx, _event, ...args: unknown[]) => {
      const [dirPath, appId] = validate(GitChannel.Init, GitInitSchema, args)
      // 有 appId 时向服务端要仓库地址（客户端不配置 GitLab 信息）。
      let remoteUrl: string | null = null
      let warning: string | undefined
      if (appId) {
        const session = ctx.auth?.current()
        if (!session) {
          warning = '未登录，无法获取仓库地址（已初始化本地仓库）'
        } else {
          const creator = createMpsAppCreator({
            baseUrl: ctx.mpsBaseUrl ?? `${session.baseUrl}/mps`,
            token: session.token,
          })
          try {
            remoteUrl = (await creator.getRepo(appId)).repoUrl
          } catch (err) {
            // 会话失效：交给统一恢复流程（清会话 + 回登录窗口）。
            if (err instanceof MpsAuthError) {
              ctx.onSessionExpired?.()
              warning = '登录已过期，请重新登录后重试'
            } else {
              // 不阻断 init（本地仍可提交），但必须把原因带回渲染层 —— 静默失败会让
              // 用户以为"初始化了却没连上"，无从排查。
              warning = `获取仓库地址失败：${err instanceof Error ? err.message : String(err)}`
            }
          }
        }
      }
      await gitInitRepo(dirPath, remoteUrl ?? undefined)
      return { remoteUrl, warning }
    })
    .handleRouted(GitChannel.GetConfig, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath] = validate(GitChannel.GetConfig, GitGetConfigSchema, args)
      return gitConfig(dirPath)
    })
    .handleRouted(GitChannel.SaveConfig, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath, config] = validate(GitChannel.SaveConfig, GitSaveConfigSchema, args)
      return saveGitConfig(dirPath, config as GitConfig)
    })
    .handleRouted(GitChannel.Op, (_ctx, _event, ...args: unknown[]) => {
      const [dirPath, op, branch] = validate(GitChannel.Op, GitOpSchema, args)
      return gitOp(dirPath, op, branch)
    })
    .handleRouted(GitChannel.Upload, async (ctx, _event, ...args: unknown[]) => {
      const [dirPath, appId, tagName, changelog, versionName] = validate(
        GitChannel.Upload,
        GitUploadSchema,
        args,
      )
      const session = ctx.auth?.current()
      if (!session) throw new Error('未登录，无法上传')

      const user = session.user
      const author = {
        name: user.nickName?.trim() || user.userName,
        email: `${(user.employeeNo || user.userName).replace(/\s+/g, '')}@dimina.local`,
      }
      const tag = (tagName ?? '').trim()

      // 仓库地址与推送凭据都由服务端下发（客户端不配置 GitLab 信息）。
      const creator = createMpsAppCreator({
        baseUrl: ctx.mpsBaseUrl ?? `${session.baseUrl}/mps`,
        token: session.token,
      })
      const repo = await creator.getRepo(appId)

      // 首选：项目仓库已配 origin → 直接推（凭据用系统 git 的）。
      if (await hasOriginRemote(dirPath)) {
        const pushed = await gitPushOrigin(dirPath)
        if (!tag) return { commit: '', tag: null, pushed }

        await gitTagAndPush(dirPath, tag, author)
        try {
          const submitted = await creator.submitVersion(appId, tag, changelog, versionName)
          return { commit: '', tag, pushed, ...submitted }
        } catch (err) {
          throw new Error(
            `代码已推送（tag ${tag}），但提交编译失败：${
              err instanceof Error ? err.message : String(err)
            }`,
            { cause: err },
          )
        }
      }

      // 没有 origin：用服务端下发的 pushUrl（含用户专用令牌）推一次，用完即弃。
      const uploaded = await uploadRelease({
        projectDir: dirPath,
        releaseDir: resolveReleaseDir(appId),
        author,
        authUrl: repo.pushUrl,
        ...(tag ? { tagName: tag } : {}),
        message: changelog?.trim() || (tag ? `发布 ${tag}` : '上传代码'),
      })

      // 只有**发布**（填了版本号）才触发服务端编译；纯上传到此为止。
      if (!uploaded.tag) return { ...uploaded, versionId: undefined }

      try {
        const submitted = await creator.submitVersion(appId, uploaded.tag, changelog, versionName)
        return { ...uploaded, ...submitted }
      } catch (err) {
        throw new Error(
          `代码已推送（tag ${uploaded.tag}），但提交编译失败：${
            err instanceof Error ? err.message : String(err)
          }`,
          { cause: err },
        )
      }
    })
}
