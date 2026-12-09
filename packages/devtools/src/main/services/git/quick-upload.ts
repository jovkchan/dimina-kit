/**
 * 一键上传：暂存 → 提交 → 推送 → 发布。
 *
 * 为什么单独一个模块：IPC handler 只做参数校验（见 `ipc/git.ts` 顶部约定），
 * 四步编排放在这里才能被测试覆盖 —— 尤其是「代码已推上去、发布失败」这条
 * 半成功路径，它必须把"代码已上传"说清楚，否则用户会以为整次上传都白做。
 */
import type { GitStatus } from '../../../shared/git.js'
import { gitCommit, gitStage, gitStatus } from './index.js'
import { gitPushOrigin, gitTagAndPush, hasOriginRemote } from './ops.js'
import { uploadRelease } from './release.js'
import { resolveReleaseDir } from './settings.js'

export interface QuickUploadAuthor {
  name: string
  email: string
}

/** 服务端能力：仓库地址与版本提交。由调用方注入，避免这里依赖 mps 客户端。 */
export interface QuickUploadServer {
  getRepo(appId: string): Promise<{ pushUrl: string }>
  submitVersion(
    appId: string,
    gitTag: string,
    changelog?: string,
    versionName?: string,
  ): Promise<{ versionId?: number }>
}

export interface QuickUploadInput {
  dirPath: string
  appId: string
  /** 提交说明。 */
  message: string
  /** 版本号（git tag）。 */
  tag: string
  versionName?: string
  changelog?: string
  author: QuickUploadAuthor
  server: QuickUploadServer
}

export interface QuickUploadResult {
  /** 本次提交的短 hash；没有改动可提交时为空串。 */
  commit: string
  /** 推送结果（git 的 stdout）；跳过推送时为 `skipped`。 */
  pushed: string
  tag: string
  versionId?: number
  /** 实际执行了哪些步骤 —— 已经做过的步骤会被跳过，不是每次都全跑。 */
  steps: QuickUploadStep[]
}

/**
 * 一键上传的步骤。每一步都可能"已经做过了"：用户可能刚在版本控制面板里提交过、
 * 刚推送过，或者代码早就传上去了只差发布。所以这里按真实状态决定跑哪几步，
 * 而不是无脑全跑一遍（重复提交会造出空提交，重复推送会失败）。
 */
export type QuickUploadStep = 'commit' | 'push' | 'publish'

/** 暂存区里是否有内容可提交（未跟踪文件不算 —— 它们还没进 index）。 */
function hasStagedContent(status: GitStatus): boolean {
  return status.files.some((f) => !f.untracked && f.index !== '.' && f.index !== '?')
}

export async function quickUpload(input: QuickUploadInput): Promise<QuickUploadResult> {
  const tag = input.tag.trim()
  if (!tag) throw new Error('请填写版本号')

  const hasOrigin = await hasOriginRemote(input.dirPath)

  const steps: QuickUploadStep[] = []

  // ① 暂存 + 提交：只有真的有改动才做。先看状态再暂存 —— 有改动却没写说明时
  //    直接拒绝，别把工作区留在"已暂存但没提交"的半截状态。
  const before = await gitStatus(input.dirPath)
  const hasChanges = before.files.length > 0
  if (hasChanges && !input.message.trim()) {
    throw new Error('有改动需要提交，请填写提交说明')
  }
  let commit = ''
  if (hasChanges) {
    await gitStage(input.dirPath)
    if (hasStagedContent(await gitStatus(input.dirPath))) {
      commit = (await gitCommit(input.dirPath, input.message)).commit
      steps.push('commit')
    }
  }

  // ② 推送：只有本地领先（或还没建 upstream）才推。没有 origin 时走发布副本，
  //    副本是独立仓库、状态不反映在这里，所以那条路径总是要跑一次。
  const afterCommit = await gitStatus(input.dirPath)
  const needsPush = !hasOrigin || !afterCommit.upstream || afterCommit.ahead > 0
  let pushed = 'skipped'
  if (needsPush) {
    if (hasOrigin) {
      pushed = await gitPushOrigin(input.dirPath)
    } else {
      const repo = await input.server.getRepo(input.appId)
      // 发布副本没有 origin：tag 必须和分支在同一次 push 里带上去。
      const uploaded = await uploadRelease({
        projectDir: input.dirPath,
        releaseDir: resolveReleaseDir(input.appId),
        author: input.author,
        authUrl: repo.pushUrl,
        tagName: tag,
        message: input.message,
      })
      commit = uploaded.commit
    }
    steps.push('push')
  }

  // ③ 发布：打 tag 推上去，再让服务端按 tag 编译。
  try {
    if (hasOrigin) await gitTagAndPush(input.dirPath, tag, input.author)
    const submitted = await input.server.submitVersion(
      input.appId,
      tag,
      input.changelog,
      input.versionName,
    )
    steps.push('publish')
    return { commit, pushed, tag, versionId: submitted.versionId, steps }
  } catch (err) {
    throw new Error(
      `代码已上传，但发布 ${tag} 失败：${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    )
  }
}
