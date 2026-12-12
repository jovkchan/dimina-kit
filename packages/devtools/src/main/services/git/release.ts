/**
 * 「上传」= 把当前项目源码发布到服务端维护的仓库（等价微信开发者工具的「上传」）。
 *
 * 隔离策略：**独立发布副本**。发布用的 git 目录是 devtools 自己拥有的
 * (`<userData>/release/<appId>`)，开发者项目的 `.git` 一个字节都不碰 ——
 * 不改 remote、不动 index、不建分支，两套历史互不影响。外部项目（别人拉下来
 * 用本工具打开的）也一样走这条路。
 *
 * 流程：同步源码快照 → 以当前登录用户身份 commit → 打 tag → push 分支与 tag。
 * 推送地址里的令牌只在内存里拼一次，不写进副本的 remote 配置。
 */
import { execFile } from 'node:child_process'
import fsSync from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** 不进发布包的东西：VCS 元数据、依赖、构建产物。 */
const SYNC_EXCLUDES = new Set([
  '.git',
  'release',
  'node_modules',
  'dist',
  'out',
  'build',
  '.idea',
  '.vscode',
  '.DS_Store',
])

export interface ReleaseUploadInput {
  /** 项目源码目录（用户的目录，只读不改）。 */
  projectDir: string
  /** 发布副本目录（devtools 拥有）。 */
  releaseDir: string
  /** 提交作者：当前登录用户（git author 只是元数据）。 */
  author: { name: string; email: string }
  /** 带令牌的推送地址；只在这次 push 里使用。 */
  authUrl: string
  /**
   * 版本号（git tag）。**可选**：上传只是"提交并推送"，不打 tag；
   * 只有发布（要触发服务端编译）才需要版本号。
   */
  tagName?: string
  message: string
}

export interface ReleaseUploadResult {
  commit: string
  /** 打了 tag 才有；纯上传时为 null。 */
  tag: string | null
}

async function git(cwd: string, args: string[], extraArgs: string[] = []): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', [...extraArgs, ...args], {
      cwd,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
    })
    return stdout
  } catch (err) {
    // ENOENT 有两种来源，报错文本一样：git 没装，或 cwd 不存在。
    // 不区分的话用户会去重装 git，而真正的原因是发布副本目录丢了。
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      if (!fsSync.existsSync(cwd)) {
        throw new Error(`发布副本目录不存在：${cwd}。请重试上传（会自动重建）。`, {
          cause: err,
        })
      }
      throw new Error(
        '未找到 git 命令。请先安装 Git（https://git-scm.com/downloads），' +
          '安装后重启本工具；若已安装，请确认 git 在系统 PATH 中。',
        { cause: err },
      )
    }
    throw err
  }
}

/**
 * 把源码快照同步进发布副本：只增改，不删除副本里已有的历史文件之外的残留 ——
 * 每次上传前先清掉副本中除 `.git` 外的内容，保证包里没有上次的陈旧文件。
 */
export async function syncSnapshot(projectDir: string, releaseDir: string): Promise<void> {
  await fs.mkdir(releaseDir, { recursive: true })
  for (const entry of await fs.readdir(releaseDir)) {
    if (entry === '.git') continue
    await fs.rm(path.join(releaseDir, entry), { recursive: true, force: true })
  }
  await fs.cp(projectDir, releaseDir, {
    recursive: true,
    force: true,
    filter: (src) => {
      const name = path.basename(src)
      // 顶层 `.git` 必须排除；嵌套目录只看名字，够用且可预期。
      return !SYNC_EXCLUDES.has(name)
    },
  })
}

async function ensureRepo(releaseDir: string): Promise<void> {
  // 目录必须先存在：`execFile` 在 cwd 不存在时报的是 `spawn git ENOENT`，
  // 和"git 没装"的报错一模一样 —— 用户会去重装 git，而真正的原因是发布副本
  // 目录还没建（首次上传时必然如此）。
  await fs.mkdir(releaseDir, { recursive: true })
  try {
    await git(releaseDir, ['rev-parse', '--git-dir'])
  } catch {
    await git(releaseDir, ['init', '-q', '-b', 'main'])
  }
}

/**
 * 上传：同步 → commit → tag → push（分支 + tag）。
 *
 * 每次上传都是一个**新的基线提交**（不依赖上一次的父提交），因为发布副本的内容
 * 是"此时此刻的源码快照"，而不是增量补丁；历史只由服务端仓库保存。
 */
/**
 * 上传：同步 → commit → push（分支）。**不打 tag** —— 上传是"把代码交上去"，
 * 发布才需要版本号。
 *
 * 每次上传都是一个**新的基线提交**（不依赖上一次的父提交），因为发布副本的内容
 * 是"此时此刻的源码快照"，而不是增量补丁；历史只由服务端仓库保存。
 */
export async function uploadRelease(input: ReleaseUploadInput): Promise<ReleaseUploadResult> {
  const tag = (input.tagName ?? '').trim()
  const message = input.message.trim() || '上传代码'

  await ensureRepo(input.releaseDir)
  await syncSnapshot(input.projectDir, input.releaseDir)

  const identity = [
    '-c',
    `user.name=${input.author.name}`,
    '-c',
    `user.email=${input.author.email}`,
  ]
  await git(input.releaseDir, ['add', '-A'])
  // `--allow-empty`：源码没有变化时也允许上传（上传的是"当前状态"而不是"这次改动"）。
  await git(input.releaseDir, ['commit', '-q', '--allow-empty', '-m', message], identity)
  const commit = (await git(input.releaseDir, ['rev-parse', '--short', 'HEAD'])).trim()

  if (tag) {
    // 发布路径：打 tag 并一起推上去，服务端按 tag 编译。
    // tag 已存在时覆盖，避免同一版本号第二次发布直接失败。
    await git(input.releaseDir, ['tag', '-f', tag], identity)
    await pushWithMerge(input.releaseDir, input.authUrl, identity, [`refs/tags/${tag}`])
    return { commit, tag }
  }

  await pushWithMerge(input.releaseDir, input.authUrl, identity)
  return { commit, tag: null }
}

/**
 * 推送分支（可选带 tag），被拒时先合并远端再重试。
 *
 * 为什么需要：服务端建仓时带 `initialize_with_readme: true`，所以远端**一开始
 * 就有一个本地没有的提交**。发布副本是独立仓库（每次上传都是新的基线提交），
 * 首次 push 必然被拒：
 *
 *   ! [rejected] HEAD -> main (fetch first)
 *
 * 这里按"远端有本地没有的提交"处理：fetch → merge（允许无关历史）→ 重试。
 * 只在这个特定错误上重试，其它失败（权限、网络）原样抛出。
 */
async function pushWithMerge(
  releaseDir: string,
  authUrl: string,
  identity: string[],
  extraRefs: string[] = [],
): Promise<void> {
  const pushArgs = ['push', '--quiet', authUrl, 'HEAD:refs/heads/main', ...extraRefs]
  try {
    await git(releaseDir, pushArgs)
    return
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (!/rejected|fetch first|non-fast-forward/i.test(message)) throw err
  }

  // 远端有本地没有的提交：拉下来合并。`--allow-unrelated-histories` 是必须的 ——
  // 发布副本与远端 README 提交没有共同祖先。
  await git(releaseDir, ['fetch', '--quiet', authUrl, 'main'])
  await git(
    releaseDir,
    ['merge', '--quiet', '--allow-unrelated-histories', '--no-edit', 'FETCH_HEAD'],
    identity,
  )
  await git(releaseDir, pushArgs)
}
