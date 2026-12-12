/**
 * Git 的"高级"操作：贮藏、分支、合并、标签、远程。
 *
 * 与 `index.ts` 分开是为了让每个文件都保持在可读长度内（pawl 的 file-length 阈值），
 * 也把"读状态"和"改仓库"两类职责分开：这里全是会写仓库的命令。
 *
 * 约定与 `index.ts` 一致：目录参数是仓库目录，错误信息中文、可直接展示，
 * `GIT_TERMINAL_PROMPT=0` 避免 GUI 挂死。
 */
import { execFile } from 'node:child_process'
import fsSync from 'node:fs'
import { promisify } from 'node:util'
import type {
  GitMergeOptions,
  GitRemote,
  GitStashEntry,
  GitTag,
} from '../../../shared/git.js'
import { recordGitCommand } from './log.js'
import { GitError, pullWithUpstream } from './index.js'

const execFileAsync = promisify(execFile)

async function run(cwd: string, args: string[]): Promise<string> {
  const startedAt = Date.now()
  const command = `git ${args.join(' ')}`
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
    })
    recordGitCommand({ cwd, command, durationMs: Date.now() - startedAt, code: 0, stdout, stderr: '' })
    return stdout
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    const stderr = (err as { stderr?: string }).stderr?.trim() ?? ''
    const stdout = (err as { stdout?: string }).stdout?.trim() ?? ''
    recordGitCommand({
      cwd,
      command,
      durationMs: Date.now() - startedAt,
      code: code === 'ENOENT' ? -1 : 1,
      stdout,
      stderr: stderr || (err as Error).message,
    })
    if (code === 'ENOENT') {
      // 同 index.ts：ENOENT 也可能是 cwd 不存在，别让用户去重装 git。
      if (!fsSync.existsSync(cwd)) {
        throw new GitError(`项目目录不存在：${cwd}。请确认目录没有被移动或删除。`, 'not-a-repo')
      }
      throw new GitError(
        '未找到 git 命令。请先安装 Git（https://git-scm.com/downloads），' +
          '安装后重启本工具；若已安装，请确认 git 在系统 PATH 中。',
        'unavailable',
      )
    }
    throw new GitError(stderr || stdout || (err as Error).message, 'failed')
  }
}

/** 分支名/标签名只允许 git 认可的字符，且不能以 `-` 开头（否则会被当成选项）。 */
function assertRefName(name: string, label: string): string {
  const value = name.trim()
  if (!value) throw new GitError(`请填写${label}`, 'failed')
  if (value.startsWith('-') || /[\s~^:?*[\\]/.test(value)) {
    throw new GitError(`${label}包含非法字符：${value}`, 'failed')
  }
  return value
}

// ── 贮藏 ─────────────────────────────────────────────────────────────────

/** `git stash list`：最新的在最前（index 0）。 */
export async function gitStashList(dirPath: string): Promise<GitStashEntry[]> {
  let raw: string
  try {
    raw = await run(dirPath, ['stash', 'list', '--pretty=format:%gd%x1f%s'])
  } catch (err) {
    if (err instanceof GitError && err.kind === 'unavailable') throw err
    return []
  }
  return raw
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line, i) => {
      const [ref, subject] = line.split('\x1f')
      // `stash@{0}: On main: 说明` → 只留说明部分，没有说明时退回整行。
      const message = (subject ?? '').replace(/^On [^:]+:\s*/, '').trim()
      return {
        index: i,
        ref: ref ?? `stash@{${i}}`,
        message: message || (subject ?? '').trim(),
      }
    })
}

/**
 * 贮藏当前改动。`includeUntracked` 默认 true —— 与微信开发者工具一致：
 * 未跟踪文件也会被一起收走，否则"贮藏后工作区干净"不成立。
 */
export async function gitStashSave(
  dirPath: string,
  message: string,
  includeUntracked = true,
): Promise<void> {
  const args = ['stash', 'push']
  if (includeUntracked) args.push('--include-untracked')
  const text = message.trim()
  if (text) args.push('-m', text)
  await run(dirPath, args)
}

/** 应用贮藏（保留记录）。 */
export async function gitStashApply(dirPath: string, index: number): Promise<void> {
  await run(dirPath, ['stash', 'apply', `stash@{${index}}`])
}

/** 应用并删除该条贮藏。 */
export async function gitStashPop(dirPath: string, index: number): Promise<void> {
  await run(dirPath, ['stash', 'pop', `stash@{${index}}`])
}

export async function gitStashDrop(dirPath: string, index: number): Promise<void> {
  await run(dirPath, ['stash', 'drop', `stash@{${index}}`])
}

// ── 分支 ─────────────────────────────────────────────────────────────────

/** 基于 `from`（缺省当前 HEAD）创建分支并切过去。 */
export async function gitCreateBranch(
  dirPath: string,
  name: string,
  from?: string,
): Promise<void> {
  const branch = assertRefName(name, '分支名称')
  const base = from?.trim()
  await run(dirPath, base ? ['checkout', '-b', branch, base] : ['checkout', '-b', branch])
}

/** 删除分支（`-d`：未合并时 git 会拒绝，避免误删）。 */
export async function gitDeleteBranch(dirPath: string, name: string): Promise<void> {
  const branch = assertRefName(name, '分支名称')
  await run(dirPath, ['branch', '-d', branch])
}

// ── 合并 ─────────────────────────────────────────────────────────────────

/**
 * 把 `branch` 合并进当前分支。
 *
 * `noFf` 默认 true：与微信端一致（总是生成合并提交，历史里能看出"合并过"）。
 * 冲突时 git 会以非零退出，错误信息原样抛给用户（面板会显示冲突文件）。
 */
export async function gitMerge(
  dirPath: string,
  branch: string,
  options: GitMergeOptions = {},
): Promise<string> {
  const target = assertRefName(branch, '要合并的分支')
  const args = ['merge', '--no-edit']
  if (options.noFf !== false) args.push('--no-ff')
  args.push(target)
  return (await run(dirPath, args)).trim()
}

// ── 标签 / 远程 ───────────────────────────────────────────────────────────

export async function gitTags(dirPath: string): Promise<GitTag[]> {
  let raw: string
  try {
    raw = await run(dirPath, ['tag', '--list', '--format=%(refname:short)%1f%(objectname:short)'])
  } catch (err) {
    if (err instanceof GitError && err.kind === 'unavailable') throw err
    return []
  }
  return raw
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const [name, hash] = line.split('\x1f')
      return { name: name ?? '', hash: hash ?? '' }
    })
    .filter((t) => t.name !== '')
}

/**
 * 把当前分支推到它自己的 `origin`。
 *
 * 这是「上传」的首选路径：项目仓库通常已经由服务端/用户配好 origin（含凭据），
 * 直接推即可 —— 不需要额外的令牌配置，也不需要发布副本。
 *
 * 远端已有内容（服务端建仓时带了 README）而本地历史与它无关时，普通 push 会被拒
 * （non-fast-forward）。这里先尝试普通 push，被拒则**自动合并远端**再推一次 ——
 * 否则用户会卡在"上传失败、拉取又报没有 upstream"的死循环里。
 */
export async function gitPushOrigin(dirPath: string): Promise<string> {
  const url = (await run(dirPath, ['remote', 'get-url', 'origin'])).trim()
  if (!url) throw new GitError('当前仓库没有 origin 远程，无法上传', 'failed')
  const branch = (await run(dirPath, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
  if (!branch || branch === 'HEAD') {
    throw new GitError('当前处于分离 HEAD 状态，请先切到一个分支再上传', 'failed')
  }

  const pushArgs = ['push', '-u', 'origin', `HEAD:refs/heads/${branch}`]
  try {
    return (await run(dirPath, pushArgs)).trim()
  } catch (err) {
    if (!(err instanceof GitError) || err.kind === 'unavailable') throw err
    // 只在"远端有本地没有的提交"时自动合并；其它错误（权限、网络）原样抛出。
    if (!/rejected|non-fast-forward|fetch first/i.test(err.message)) throw err
    await pullWithUpstream(dirPath)
    return (await run(dirPath, pushArgs)).trim()
  }
}

/**
 * 打 tag 并推到 origin（发布路径）。tag 已存在时覆盖，避免同一版本号第二次发布失败。
 */
export async function gitTagAndPush(
  dirPath: string,
  tag: string,
  author: { name: string; email: string },
): Promise<void> {
  const name = tag.trim()
  if (!name) throw new GitError('请填写版本号', 'failed')
  if (name.startsWith('-') || /[\s~^:?*[\\]/.test(name)) {
    throw new GitError(`版本号包含非法字符：${name}`, 'failed')
  }
  const identity = ['-c', `user.name=${author.name}`, '-c', `user.email=${author.email}`]
  // `-c` 是 git 的全局选项，必须排在子命令**前面**；放在 `tag` 后面会被当成
  // tag 自己的参数，git 直接报用法错误。
  await run(dirPath, [...identity, 'tag', '-f', name])
  await run(dirPath, ['push', 'origin', `refs/tags/${name}`])
}

/**
 * 初始化仓库：`git init -b main`，可选地挂上 origin。
 *
 * 新建的小程序项目本地目录没有 `.git`，而服务端已经建好了空仓库 —— 这里把两边接上。
 * 幂等：已经是仓库时只补 origin，不重复 init。
 */
export async function gitInitRepo(dirPath: string, remoteUrl?: string): Promise<void> {
  const already = await run(dirPath, ['rev-parse', '--git-dir']).then(
    () => true,
    () => false,
  )
  if (!already) {
    await run(dirPath, ['init', '-b', 'main'])
  }
  const url = (remoteUrl ?? '').trim()
  if (!url) return
  // 已有 origin 时不覆盖（用户可能自己配过）。
  const existing = await run(dirPath, ['remote', 'get-url', 'origin']).then(
    (out) => out.trim(),
    () => '',
  )
  if (existing) return
  await run(dirPath, ['remote', 'add', 'origin', url])
}

/** 仓库是否配了 origin（决定「上传」走直推还是发布副本）。 */
export async function hasOriginRemote(dirPath: string): Promise<boolean> {
  try {
    const url = (await run(dirPath, ['remote', 'get-url', 'origin'])).trim()
    return url !== ''
  } catch (err) {
    if (err instanceof GitError && err.kind === 'unavailable') throw err
    return false
  }
}

export async function gitRemotes(dirPath: string): Promise<GitRemote[]> {
  let raw: string
  try {
    raw = await run(dirPath, ['remote', '-v'])
  } catch (err) {
    if (err instanceof GitError && err.kind === 'unavailable') throw err
    return []
  }
  const seen = new Map<string, string>()
  for (const line of raw.split('\n')) {
    // `origin\thttps://... (fetch)` / `(push)` —— 同一个 remote 只留一条。
    const match = /^(\S+)\s+(\S+)\s+\((fetch|push)\)$/.exec(line.trim())
    if (!match) continue
    const [, name, url] = match
    if (name && url && !seen.has(name)) seen.set(name, url)
  }
  return [...seen].map(([name, url]) => ({ name, url }))
}
