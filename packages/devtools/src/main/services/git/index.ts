/**
 * Git 命令行的唯一入口（主进程）。
 *
 * 为什么不引 `simple-git`：这里需要的都是 git 自己的输出格式（porcelain v2、
 * unidiff），薄薄一层 `execFile` 就能拿到，且用的是用户机器上已装、已配置好的
 * git —— 凭据、`includeIf`、gitattributes 全都自然生效，不需要再维护一份行为。
 *
 * 约定：
 *  - 所有函数都接收仓库目录（`dirPath`），在它下面执行；路径都相对仓库根。
 *  - 用户反馈用的错误信息统一是中文，渲染层直接展示。
 *  - 任何会写仓库的操作都用显式路径参数，绝不依赖当前工作目录。
 *  - `GIT_TERMINAL_PROMPT=0`：GUI 里没有终端，需要凭据的操作必须失败返回而不是
 *    静默挂住进程。
 */
import { execFile } from 'node:child_process'
import fsSync from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import type {
  GitBranch,
  GitCommitResult,
  GitFileStatus,
  GitLogEntry,
  GitStatus,
  GitSubmodule,
} from '../../../shared/git.js'

const execFileAsync = promisify(execFile)
import { recordGitCommand } from './log.js'

/** git 不存在 / 目录不是仓库时抛这个，渲染层据此显示可读的空状态。 */
export class GitError extends Error {
  constructor(
    message: string,
    readonly kind: 'unavailable' | 'not-a-repo' | 'failed',
  ) {
    super(message)
    this.name = 'GitError'
  }
}

async function run(cwd: string, args: string[]): Promise<string> {
  const startedAt = Date.now()
  const command = `git ${args.join(' ')}`
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        // 稳定输出语言，避免本地化过的错误/状态混进解析。
        LC_ALL: 'C',
      },
    })
    recordGitCommand({
      cwd,
      command,
      durationMs: Date.now() - startedAt,
      code: 0,
      stdout,
      stderr: '',
    })
    return stdout
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    const stderr = (err as { stderr?: string }).stderr?.trim() ?? ''
    const stdout = (err as { stdout?: string }).stdout?.trim() ?? ''
    recordGitCommand({
      cwd,
      command,
      durationMs: Date.now() - startedAt,
      code: code === 'ENOENT' ? -1 : ((err as { code?: number }).code ?? 1),
      stdout,
      stderr: stderr || (err as Error).message,
    })
    if (code === 'ENOENT') {
      // ENOENT 有两种来源：git 没装，或 cwd 不存在。两者报错文本一样，
      // 所以先看目录在不在 —— 否则用户会去重装 git，而真正的问题是项目目录丢了。
      if (!fsSync.existsSync(cwd)) {
        throw new GitError(
          `项目目录不存在：${cwd}。请确认目录没有被移动或删除。`,
          'not-a-repo',
        )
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

/** 该目录是否在 git 工作区内（子目录也算）。 */
export async function isGitRepo(dirPath: string): Promise<boolean> {
  try {
    const out = await run(dirPath, ['rev-parse', '--is-inside-work-tree'])
    return out.trim() === 'true'
  } catch (err) {
    if (err instanceof GitError && err.kind === 'unavailable') throw err
    return false
  }
}

/**
 * 解析 `git status --porcelain=v2 --branch -z` 的输出。
 *
 * 单独抽成纯函数：状态解析是本模块最容易出错的地方（重命名记录带两条 NUL
 * 分隔的路径、冲突记录字段更多），必须能在没有 git 的环境下用固定字符串回归。
 */
export function parseStatusZ(raw: string): GitStatus {
  const status: GitStatus = {
    isRepo: true,
    branch: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    remoteUrl: null,
    files: [],
  }
  const records = raw.split('\0')
  for (let i = 0; i < records.length; i++) {
    const record = records[i]!
    if (record === '') continue
    const kind = record[0]
    if (kind === '#') {
      // 头部字段可能被换行分隔（-z 下每条也各自 NUL 结尾，两种都要认）。
      for (const line of record.split('\n')) {
        const trimmed = line.trim()
        if (trimmed.startsWith('# branch.head ')) {
          status.branch = trimmed.slice('# branch.head '.length)
        } else if (trimmed.startsWith('# branch.upstream ')) {
          status.upstream = trimmed.slice('# branch.upstream '.length)
        } else if (trimmed.startsWith('# branch.ab ')) {
          const m = /\+(\d+)\s+-(\d+)/.exec(trimmed)
          if (m) {
            status.ahead = Number(m[1])
            status.behind = Number(m[2])
          }
        }
      }
      continue
    }
    if (kind === '?') {
      status.files.push({ path: record.slice(2), index: '?', worktree: '?', untracked: true })
      continue
    }
    if (kind === '!') continue // ignored
    if (kind === 'u') {
      // u <xy> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
      const parts = record.split(' ')
      const xy = parts[1] ?? 'UU'
      status.files.push({
        path: parts.slice(10).join(' '),
        index: xy[0] ?? 'U',
        worktree: xy[1] ?? 'U',
        conflicted: true,
      })
      continue
    }
    if (kind === '1' || kind === '2') {
      // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
      // 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>  （下一条记录是原路径）
      const parts = record.split(' ')
      const xy = parts[1] ?? '..'
      const filePathCount = kind === '2' ? 9 : 8
      const file: GitFileStatus = {
        path: parts.slice(filePathCount).join(' '),
        index: xy[0] ?? '.',
        worktree: xy[1] ?? '.',
      }
      if (kind === '2') {
        const orig = records[i + 1]
        if (orig !== undefined && orig !== '') {
          file.origPath = orig
          i++
        }
      }
      status.files.push(file)
    }
  }
  return status
}

/**
 * `origin` 地址的进程内缓存。
 *
 * 每次 `gitStatus` 都单独起一个 `git config` 进程在 Windows 上要几十毫秒，而地址
 * 几乎不变 —— 缓存起来，只在 init / 改 remote 后失效。
 */
const remoteUrlCache = new Map<string, string | null>()

export function invalidateRemoteUrlCache(dirPath?: string): void {
  if (dirPath) remoteUrlCache.delete(dirPath)
  else remoteUrlCache.clear()
}

export async function gitStatus(dirPath: string): Promise<GitStatus> {
  if (!(await isGitRepo(dirPath))) {
    return {
      isRepo: false,
      branch: null,
      upstream: null,
      ahead: 0,
      behind: 0,
      remoteUrl: null,
      files: [],
    }
  }
  const raw = await run(dirPath, [
    'status',
    '--porcelain=v2',
    '--branch',
    '--untracked-files=all',
    '-z',
  ])
  const status = parseStatusZ(raw)
  status.remoteUrl = await gitRemoteUrl(dirPath)
  return status
}

/**
 * `origin` 的地址，**只读**。
 *
 * 仓库是 MPS 服务端在新建应用时按 `{gitlabBase}/{group}/{appId}` 建好的，地址属于
 * 服务端维护的配置：这里只读出用于展示，模块刻意不提供 `remote set-url` 之类的写
 * 入口 —— 让客户端能改地址，等于允许把「这个 appId 的代码推到别处」。
 */
export async function gitRemoteUrl(dirPath: string): Promise<string | null> {
  if (remoteUrlCache.has(dirPath)) return remoteUrlCache.get(dirPath) ?? null
  try {
    const out = await run(dirPath, ['config', '--get', 'remote.origin.url'])
    const url = out.trim()
    const value = url === '' ? null : url
    remoteUrlCache.set(dirPath, value)
    return value
  } catch (err) {
    if (err instanceof GitError && err.kind === 'unavailable') throw err
    remoteUrlCache.set(dirPath, null)
    return null
  }
}

/**
 * 单个文件的 unidiff。`staged` 读暂存区（`--cached`），否则读工作区。
 *
 * 未跟踪文件在 `git diff` 里是空的，这里补一份「整文件新增」的 diff —— 否则点开
 * 新文件只看到空白，用户会以为坏了。
 */
export async function gitDiff(
  dirPath: string,
  filePath: string,
  staged: boolean,
): Promise<string> {
  const args = ['diff', '--no-color', ...(staged ? ['--cached'] : []), '--', filePath]
  const out = await run(dirPath, args)
  if (out.trim() !== '' || staged) return out

  // 未跟踪文件在 `git diff` 里是空的。用 `ls-files --error-unmatch` 判断是否被跟踪
  // —— 比跑一次完整 `git status` 便宜得多（点文件时每次都要走这条路）。
  const tracked = await run(dirPath, ['ls-files', '--error-unmatch', '--', filePath]).then(
    () => true,
    () => false,
  )
  if (tracked) return out
  return await synthesizeNewFileDiff(dirPath, filePath)
}

async function synthesizeNewFileDiff(dirPath: string, filePath: string): Promise<string> {
  const abs = path.join(dirPath, filePath)
  let content: string
  try {
    content = await fs.readFile(abs, 'utf-8')
  } catch {
    return ''
  }
  if (content.includes('\0')) {
    return `diff --git a/${filePath} b/${filePath}\n（二进制文件，暂不支持预览）\n`
  }
  const lines = content.split('\n')
  // 末尾换行会切出一个空串，不算内容行。
  if (lines[lines.length - 1] === '') lines.pop()
  const body = lines.map((l) => `+${l}`).join('\n')
  return [
    `diff --git a/${filePath} b/${filePath}`,
    'new file mode 100644',
    '--- /dev/null',
    `+++ b/${filePath}`,
    `@@ -0,0 +1,${lines.length} @@`,
    body,
    '',
  ].join('\n')
}

/** 暂存文件；`filePath` 省略时暂存全部改动（含删除）。 */
export async function gitStage(dirPath: string, filePath?: string): Promise<void> {
  await run(dirPath, filePath ? ['add', '--', filePath] : ['add', '-A'])
}

/**
 * 取消暂存。未出生的 HEAD（还没有第一次提交）上 `git reset HEAD` 会失败，
 * 这时用 `git rm --cached` 把文件退回未跟踪状态。
 */
export async function gitUnstage(dirPath: string, filePath?: string): Promise<void> {
  const target = filePath ? ['--', filePath] : ['--', '.']
  try {
    await run(dirPath, ['reset', '-q', 'HEAD', ...target])
  } catch (err) {
    if (err instanceof GitError && err.kind === 'unavailable') throw err
    await run(dirPath, ['rm', '-q', '-r', '--cached', ...target])
  }
}

export async function gitCommit(dirPath: string, message: string): Promise<GitCommitResult> {
  const trimmed = message.trim()
  if (!trimmed) throw new GitError('提交信息不能为空', 'failed')
  await run(dirPath, ['commit', '-m', trimmed])
  const out = await run(dirPath, ['rev-parse', '--short', 'HEAD'])
  return { commit: out.trim() }
}

export async function gitBranches(dirPath: string): Promise<GitBranch[]> {
  if (!(await isGitRepo(dirPath))) return []
  const raw = await run(dirPath, ['branch', '--format=%(HEAD)%1f%(refname:short)'])
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => {
      const [head, name] = line.split('\x1f')
      return { name: name ?? '', current: head === '*' }
    })
    .filter((b) => b.name !== '')
}

export async function gitSubmodules(dirPath: string): Promise<GitSubmodule[]> {
  if (!(await isGitRepo(dirPath))) return []
  let raw: string
  try {
    raw = await run(dirPath, ['submodule', 'status'])
  } catch (err) {
    if (err instanceof GitError && err.kind === 'unavailable') throw err
    return []
  }
  return raw
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      // 行格式：`<flag><sha> <path>[ (<describe>)]`
      const flag = line[0] ?? ' '
      const rest = line.slice(1).trim()
      const [sha, ...pathParts] = rest.split(' ')
      if (!sha) return null
      const subPath = pathParts.join(' ').replace(/\s+\(.*\)$/, '')
      return {
        path: subPath,
        name: subPath,
        state:
          flag === '-'
            ? ('uninitialized' as const)
            : flag === '+'
              ? ('modified' as const)
              : flag === 'U'
                ? ('conflicted' as const)
                : ('initialized' as const),
      }
    })
    .filter((s): s is GitSubmodule => s !== null)
}

/** 抓取/拉取/推送/合并/切分支：都是薄封装，供面板顶部工具条使用。 */
export type GitOp = 'fetch' | 'pull' | 'push' | 'merge' | 'checkout'

export async function gitOp(dirPath: string, op: GitOp, branch?: string): Promise<string> {
  const target = (branch ?? '').trim()
  if (op === 'merge' || op === 'checkout') {
    if (!target) throw new GitError('请先在左侧选择一个分支', 'failed')
    if (target.startsWith('-')) throw new GitError('非法的分支名', 'failed')
  }
  if (op === 'fetch') return (await run(dirPath, ['fetch', '--all', '--prune'])).trim()
  if (op === 'pull') return (await pullWithUpstream(dirPath)).trim()
  if (op === 'push') return (await run(dirPath, ['push'])).trim()
  if (op === 'merge') return (await run(dirPath, ['merge', '--no-edit', target])).trim()
  return (await run(dirPath, ['checkout', target])).trim()
}

/**
 * 拉取当前分支。
 *
 * 不能直接 `git pull`：新建项目的本地分支通常**没有 upstream**（远端仓库是服务端建的，
 * 本地是 `git init` 出来的），`git pull` 会报 "There is no tracking information"。
 * 这里先补 upstream（`--set-upstream-to`），再拉；远端还没有同名分支时退化为
 * `pull --allow-unrelated-histories`（服务端建仓时带了 README，与本地历史无关）。
 */
export async function pullWithUpstream(dirPath: string): Promise<string> {  const branch = (await run(dirPath, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
  if (!branch || branch === 'HEAD') {
    throw new GitError('当前处于分离 HEAD 状态，请先切到一个分支再拉取', 'failed')
  }

  // 远端有同名分支 → 建立跟踪关系后正常拉取。
  const remoteHasBranch = await run(dirPath, [
    'ls-remote',
    '--heads',
    'origin',
    `refs/heads/${branch}`,
  ]).then(
    (out) => out.trim() !== '',
    () => false,
  )
  if (!remoteHasBranch) {
    // 远端还没有这个分支：先抓取，让用户看到远端有什么，再提示。
    await run(dirPath, ['fetch', 'origin'])
    throw new GitError(`远端还没有分支 ${branch}，请先上传`, 'failed')
  }

  await run(dirPath, ['fetch', 'origin', branch])
  // 本地还没有任何提交（刚 init）→ 直接快进到远端。
  const hasCommit = await run(dirPath, ['rev-parse', '--verify', 'HEAD']).then(
    () => true,
    () => false,
  )
  if (!hasCommit) {
    return await run(dirPath, ['merge', '--ff-only', `origin/${branch}`])
  }

  // 本地与远端历史无关（服务端建仓带 README）时，`--allow-unrelated-histories` 才能合并。
  const unrelated = await run(dirPath, [
    'merge-base',
    'HEAD',
    `origin/${branch}`,
  ]).then(
    () => false,
    () => true,
  )
  const args = ['merge', '--no-edit']
  if (unrelated) args.push('--allow-unrelated-histories')
  args.push(`origin/${branch}`)
  const out = await run(dirPath, args)
  // 合并成功后补上跟踪关系，之后 `git pull` / `git push` 都不用再指定分支。
  await run(dirPath, ['branch', `--set-upstream-to=origin/${branch}`, branch]).catch(() => '')
  return out
}

/**
 * 把 git 里的某个版本打成 ZIP（`git archive`），写到 `outPath`。
 *
 * 「下载」的语义是**取 git 的内容**，不是导工作区：未提交的改动不会进包，结果与
 * 打包时刻的 HEAD/分支/tag 完全对应，重下同一个 ref 得到同样的内容。
 * 纯本地操作，不需要任何远端凭据。
 */
export async function gitArchive(
  dirPath: string,
  ref: string,
  outPath: string,
): Promise<void> {
  const target = ref.trim() || 'HEAD'
  // 先确认 ref 存在：否则 `git archive` 报的是模糊的 "not a valid object name"。
  await run(dirPath, ['rev-parse', '--verify', `${target}^{commit}`])
  const prefix = path.basename(dirPath).replace(/[\\/:*?"<>|]+/g, '-') + '/'
  await run(dirPath, ['archive', '--format=zip', `--prefix=${prefix}`, `--output=${outPath}`, target])
}

export async function gitLog(dirPath: string, limit = 30): Promise<GitLogEntry[]> {  if (!(await isGitRepo(dirPath))) return []
  let raw: string
  try {
    raw = await run(dirPath, [
      'log',
      `-n${Math.max(1, Math.min(200, limit))}`,
      '--pretty=format:%h%x1f%s%x1f%an%x1f%aI',
    ])
  } catch (err) {
    // 还没有任何提交的仓库：返回空列表，让面板显示空状态而不是报错。
    if (err instanceof GitError && err.kind === 'unavailable') throw err
    return []
  }
  return raw
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const [hash, subject, author, date] = line.split('\x1f')
      return { hash: hash ?? '', subject: subject ?? '', author: author ?? '', date: date ?? '' }
    })
}
