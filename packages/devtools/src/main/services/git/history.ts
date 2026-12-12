/**
 * 历史与设置：提交详情、git 配置读写。
 *
 * 与 `ops.ts` 分开：这里读的是"历史/配置"，不改工作区状态（除了 `.gitignore` 与
 * user.name/email 这类配置写入）。
 */
import { execFile } from 'node:child_process'
import fsSync from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import type { GitCommitDetail, GitCommitFile, GitConfig } from '../../../shared/git.js'
import { recordGitCommand } from './log.js'
import { GitError } from './index.js'

const execFileAsync = promisify(execFile)

async function run(cwd: string, args: string[]): Promise<string> {
  const startedAt = Date.now()
  const command = `git ${args.join(' ')}`
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      maxBuffer: 32 * 1024 * 1024,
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

/** 提交 hash 只允许十六进制（防止把任意字符串拼进命令）。 */
function assertHash(hash: string): string {
  const value = hash.trim()
  if (!/^[0-9a-fA-F]{4,40}$/.test(value)) {
    throw new GitError(`非法的提交哈希：${hash}`, 'failed')
  }
  return value
}

/**
 * 一次提交的详情：元信息 + 变更文件清单（含每个文件的增删行数）。
 *
 * 用 `--numstat` 拿增删行数、`--name-status` 拿状态字母，两者按路径对齐；
 * 重命名在 numstat 里是 `old => new` 形式，这里统一取新路径。
 */
export async function gitCommitDetail(dirPath: string, hash: string): Promise<GitCommitDetail> {
  const target = assertHash(hash)

  const meta = await run(dirPath, [
    'show',
    '-s',
    '--format=%H%x1f%h%x1f%s%x1f%b%x1f%an%x1f%ae%x1f%aI%x1f%cn%x1f%cI%x1f%D',
    target,
  ])
  const [
    fullHash = '',
    shortHash = '',
    subject = '',
    body = '',
    author = '',
    authorEmail = '',
    authorDate = '',
    committer = '',
    committerDate = '',
    refsRaw = '',
  ] = meta.split('\x1f')

  const numstat = await run(dirPath, ['show', '--numstat', '--format=', target])
  const nameStatus = await run(dirPath, ['show', '--name-status', '--format=', target])

  const statusByPath = new Map<string, string>()
  for (const line of nameStatus.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const parts = trimmed.split('\t')
    const status = parts[0] ?? ''
    // 重命名/复制：`R100\told\tnew` → 取新路径。
    const filePath = parts.length >= 3 ? parts[2] : parts[1]
    if (filePath) statusByPath.set(filePath, status[0] ?? 'M')
  }

  const files: GitCommitFile[] = []
  let additions = 0
  let deletions = 0
  for (const line of numstat.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const [addRaw, delRaw, ...pathParts] = trimmed.split('\t')
    const rawPath = pathParts.join('\t')
    if (!rawPath) continue
    // `old => new` / `dir/{a => b}/f` 统一取新路径。
    const filePath = rawPath.includes('=>')
      ? rawPath.replace(/^.*=>\s*/, '').replace(/[{}]/g, '').replace(/\/\//g, '/').trim()
      : rawPath
    const add = addRaw === '-' ? 0 : Number(addRaw) || 0
    const del = delRaw === '-' ? 0 : Number(delRaw) || 0
    additions += add
    deletions += del
    files.push({
      path: filePath,
      status: statusByPath.get(filePath) ?? statusByPath.get(rawPath) ?? 'M',
      additions: add,
      deletions: del,
    })
  }

  return {
    hash: fullHash.trim(),
    shortHash: shortHash.trim(),
    subject: subject.trim(),
    body: body.trim(),
    author: author.trim(),
    authorEmail: authorEmail.trim(),
    authorDate: authorDate.trim(),
    committer: committer.trim(),
    committerDate: committerDate.trim(),
    refs: refsRaw
      .split(',')
      .map((r) => r.trim())
      .filter((r) => r !== ''),
    files,
    additions,
    deletions,
  }
}

/** 单个文件在某次提交里的 diff（历史详情里展开用）。 */
export async function gitCommitFileDiff(
  dirPath: string,
  hash: string,
  filePath: string,
): Promise<string> {
  const target = assertHash(hash)
  return await run(dirPath, ['show', '--no-color', '--format=', target, '--', filePath])
}

// ── 设置 ─────────────────────────────────────────────────────────────────

function ignoreFile(dirPath: string): string {
  return path.join(dirPath, '.gitignore')
}

export async function gitConfig(dirPath: string): Promise<GitConfig> {
  const read = async (key: string): Promise<string> => {
    try {
      return (await run(dirPath, ['config', '--get', key])).trim()
    } catch (err) {
      if (err instanceof GitError && err.kind === 'unavailable') throw err
      return ''
    }
  }
  let ignore: string
  try {
    ignore = await fs.readFile(ignoreFile(dirPath), 'utf-8')
  } catch {
    ignore = ''
  }
  return {
    userName: await read('user.name'),
    userEmail: await read('user.email'),
    ignore,
  }
}

/**
 * 保存设置。`user.name` / `user.email` 写**仓库级**配置（`--local`），不动用户的
 * 全局配置；`.gitignore` 直接写文件。
 */
export async function saveGitConfig(dirPath: string, config: GitConfig): Promise<void> {
  const name = config.userName.trim()
  const email = config.userEmail.trim()
  if (name) await run(dirPath, ['config', '--local', 'user.name', name])
  if (email) await run(dirPath, ['config', '--local', 'user.email', email])
  await fs.writeFile(ignoreFile(dirPath), config.ignore, 'utf-8')
}
