/**
 * 版本控制面板的渲染层 facade。所有 git 操作都在主进程执行，这里只做通道封装。
 *
 * 用 `invokeStrict`：暂存/提交失败（没配 user.email、文件被占用、不是仓库……）
 * 必须让面板显示原因，而不是静默当作成功。
 */
import type {
  GitBranch,
  GitCommitDetail,
  GitCommitResult,
  GitConfig,
  GitLogEntry,
  GitRemote,
  GitStashEntry,
  GitStatus,
  GitSubmodule,
  GitTag,
} from '../../../shared/git'
import { GitChannel } from '../../../shared/ipc-channels'
import { invokeStrict } from './ipc-transport'

/**
 * 工作区状态。不是 git 仓库时返回 `isRepo: false` 而不是抛错 —— 「不是仓库」是
 * 一种正常状态，面板要显示引导文案。
 */
export function getGitStatus(dirPath: string): Promise<GitStatus> {
  return invokeStrict<GitStatus>(GitChannel.Status, dirPath)
}

/** 单文件 diff（统一 diff 文本）。`staged` 为真时读暂存区。 */
export function getGitDiff(dirPath: string, filePath: string, staged: boolean): Promise<string> {
  return invokeStrict<string>(GitChannel.Diff, dirPath, filePath, staged)
}

/** 暂存；不传 `filePath` 时暂存全部改动。 */
export function stageGitFile(dirPath: string, filePath?: string): Promise<void> {
  return invokeStrict<void>(GitChannel.Stage, dirPath, filePath)
}

/** 取消暂存；不传 `filePath` 时全部取消。 */
export function unstageGitFile(dirPath: string, filePath?: string): Promise<void> {
  return invokeStrict<void>(GitChannel.Unstage, dirPath, filePath)
}

export function commitGitChanges(dirPath: string, message: string): Promise<GitCommitResult> {
  return invokeStrict<GitCommitResult>(GitChannel.Commit, dirPath, message)
}

export function listGitBranches(dirPath: string): Promise<GitBranch[]> {
  return invokeStrict<GitBranch[]>(GitChannel.Branches, dirPath)
}

export function listGitSubmodules(dirPath: string): Promise<GitSubmodule[]> {
  return invokeStrict<GitSubmodule[]>(GitChannel.Submodules, dirPath)
}

export function listGitLog(dirPath: string, limit?: number): Promise<GitLogEntry[]> {
  return invokeStrict<GitLogEntry[]>(GitChannel.Log, dirPath, limit)
}

/**
 * 把 git 里的某个版本打成 ZIP 保存到本地（`git archive`：取提交内容，不含未提交
 * 改动）。`ref` 缺省为 HEAD。返回保存路径；用户取消返回 null。
 */
export function archiveGitRepo(dirPath: string, ref?: string): Promise<string | null> {
  return invokeStrict<string | null>(GitChannel.Archive, dirPath, ref)
}

/**
 * 上传（= 推送）：仓库有 origin 时直接推当前分支；没有 origin 才走发布副本 + 令牌。
 * 填了 `tagName` 才是**发布**：额外打 tag 并触发服务端编译。
 */
export function uploadGitRelease(
  dirPath: string,
  appId: string,
  tagName?: string,
  changelog?: string,
  versionName?: string,
): Promise<{ commit: string; tag: string | null; pushed?: string; versionId?: number }> {
  return invokeStrict<{ commit: string; tag: string | null; pushed?: string; versionId?: number }>(
    GitChannel.Upload,
    dirPath,
    appId,
    tagName,
    changelog,
    versionName,
  )
}

/** ??/??/??/??/???????????? `branch`?? */
export type GitOp = 'fetch' | 'pull' | 'push' | 'merge' | 'checkout'

export function runGitOp(dirPath: string, op: GitOp, branch?: string): Promise<string> {
  return invokeStrict<string>(GitChannel.Op, dirPath, op, branch)
}

/** ??/??????????????????????? */
export function setGitPanelVisible(
  visible: boolean,
  target?: { dirPath: string; appId?: string; name?: string },
): Promise<void> {
  return visible
    ? invokeStrict<void>(GitChannel.SetPanelVisible, true, target)
    : invokeStrict<void>(GitChannel.SetPanelVisible, false)
}

// ── 贮藏 / 分支 / 合并 / 标签 / 远程 ──────────────────────────────────────

export function listGitStashes(dirPath: string): Promise<GitStashEntry[]> {
  return invokeStrict<GitStashEntry[]>(GitChannel.StashList, dirPath)
}

/** 贮藏当前改动（默认连未跟踪文件一起收走，与微信端一致）。 */
export function saveGitStash(
  dirPath: string,
  message?: string,
  includeUntracked = true,
): Promise<void> {
  return invokeStrict<void>(GitChannel.StashSave, dirPath, message, includeUntracked)
}

export function applyGitStash(dirPath: string, index: number): Promise<void> {
  return invokeStrict<void>(GitChannel.StashAction, dirPath, index, 'apply')
}

export function popGitStash(dirPath: string, index: number): Promise<void> {
  return invokeStrict<void>(GitChannel.StashAction, dirPath, index, 'pop')
}

export function dropGitStash(dirPath: string, index: number): Promise<void> {
  return invokeStrict<void>(GitChannel.StashAction, dirPath, index, 'drop')
}

export function createGitBranch(dirPath: string, name: string, from?: string): Promise<void> {
  return invokeStrict<void>(GitChannel.CreateBranch, dirPath, name, from)
}

export function deleteGitBranch(dirPath: string, name: string): Promise<void> {
  return invokeStrict<void>(GitChannel.DeleteBranch, dirPath, name)
}

/** 合并分支进当前分支；`noFf` 默认 true（总是生成合并提交）。 */
export function mergeGitBranch(dirPath: string, branch: string, noFf = true): Promise<string> {
  return invokeStrict<string>(GitChannel.Merge, dirPath, branch, noFf)
}

export function listGitTags(dirPath: string): Promise<GitTag[]> {
  return invokeStrict<GitTag[]>(GitChannel.Tags, dirPath)
}

export function listGitRemotes(dirPath: string): Promise<GitRemote[]> {
  return invokeStrict<GitRemote[]>(GitChannel.Remotes, dirPath)
}

/** 一次提交的详情（元信息 + 变更文件清单）。 */
export function getGitCommitDetail(dirPath: string, hash: string): Promise<GitCommitDetail> {
  return invokeStrict<GitCommitDetail>(GitChannel.CommitDetail, dirPath, hash)
}

/** 某次提交里单文件的 diff（历史详情展开用）。 */
export function getGitCommitFileDiff(
  dirPath: string,
  hash: string,
  filePath: string,
): Promise<string> {
  return invokeStrict<string>(GitChannel.CommitFileDiff, dirPath, hash, filePath)
}

export function getGitConfig(dirPath: string): Promise<GitConfig> {
  return invokeStrict<GitConfig>(GitChannel.GetConfig, dirPath)
}

export function saveGitConfig(dirPath: string, config: GitConfig): Promise<void> {
  return invokeStrict<void>(GitChannel.SaveConfig, dirPath, config)
}

/**
 * 初始化仓库（新建项目的本地目录通常还没有 `.git`）。有 appId 且配置了 GitLab
 * 基址/group 时会顺带挂上 origin，返回挂上的地址（没挂则为 null）。
 */
export function initGitRepo(
  dirPath: string,
  appId?: string,
): Promise<{ remoteUrl: string | null; warning?: string }> {
  return invokeStrict<{ remoteUrl: string | null; warning?: string }>(
    GitChannel.Init,
    dirPath,
    appId,
  )
}

/** Git 命令日志的一条记录（与主进程 `services/git/log.ts` 同构）。 */
export interface GitCommandLogEntry {
  id: number
  at: string
  cwd: string
  command: string
  durationMs: number
  code: number
  stdout: string
  stderr: string
}

/** 增量拉取命令日志：只返回 id 大于 `sinceId` 的记录。 */
export function getGitCommandLog(sinceId = 0): Promise<GitCommandLogEntry[]> {
  return invokeStrict<GitCommandLogEntry[]>(GitChannel.CommandLog, sinceId)
}

export function clearGitCommandLog(): Promise<void> {
  return invokeStrict<void>(GitChannel.ClearCommandLog)
}

/**
 * 一键上传：暂存 → 提交 → 推送 → 发布（打 tag + 触发编译）。
 *
 * 走 overlay 对话框的 `quickUpload:*` 通道（见 `ipc/quick-upload.ts`），
 * 这里不再提供 git 通道 —— 上传需要登录会话与 mps 客户端，属于对话框的职责。
 */
