/**
 * Git 命令日志：把每条执行的 git 命令、耗时、退出状态和输出记下来，供面板的
 * 「日志」窗口展示。
 *
 * 为什么需要它：git 失败时用户只看到一句 stderr，不知道工具到底跑了什么命令、
 * 参数对不对、是不是在正确的目录里。有了这份日志，排查"为什么推不上去"不用再猜。
 *
 * 设计：
 *  - 进程内环形缓冲（最多 500 条），不落盘 —— 这是调试信息，不是审计日志；
 *  - 每条记录带单调递增 id，渲染层按 id 增量拉取，避免重复渲染；
 *  - 订阅者（主进程 → 渲染层推送）可选，面板没打开时不产生任何 IPC 流量。
 */
export interface GitLogEntry {
  id: number
  /** 执行时刻（ISO 8601）。 */
  at: string
  /** 工作目录。 */
  cwd: string
  /** 完整命令行（`git <args>`），已做敏感信息脱敏。 */
  command: string
  /** 耗时（毫秒）。 */
  durationMs: number
  /** 退出码；成功为 0。 */
  code: number
  /** 标准输出（截断到 8KB）。 */
  stdout: string
  /** 标准错误（截断到 8KB）。 */
  stderr: string
}

const MAX_ENTRIES = 500
const MAX_OUTPUT = 8 * 1024

let nextId = 1
const entries: GitLogEntry[] = []
type Listener = (entry: GitLogEntry) => void
const listeners = new Set<Listener>()

/**
 * 脱敏：URL 里的 `oauth2:<token>@` 换成 `oauth2:***@`。
 *
 * 推送地址带令牌，日志一旦泄露就等于泄露凭据 —— 这里在**写入日志前**就替换掉，
 * 而不是指望展示层过滤。
 */
export function redactSecrets(text: string): string {
  return text
    .replace(/(oauth2:)[^@\s]+(@)/g, '$1***$2')
    .replace(/(https?:\/\/)[^/@\s]+:[^/@\s]+@/g, '$1***@')
    .replace(/(PRIVATE-TOKEN:\s*)\S+/gi, '$1***')
}

function truncate(text: string): string {
  if (text.length <= MAX_OUTPUT) return text
  return `${text.slice(0, MAX_OUTPUT)}\n…（已截断，共 ${text.length} 字符）`
}

/** 记录一条命令执行结果，并推给订阅者。 */
export function recordGitCommand(entry: Omit<GitLogEntry, 'id' | 'at'>): void {
  const record: GitLogEntry = {
    id: nextId++,
    at: new Date().toISOString(),
    ...entry,
    command: redactSecrets(entry.command),
    stdout: truncate(redactSecrets(entry.stdout)),
    stderr: truncate(redactSecrets(entry.stderr)),
  }
  entries.push(record)
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES)
  for (const listener of listeners) {
    try {
      listener(record)
    } catch {
      // 订阅者异常不能影响 git 操作本身。
    }
  }
}

/** 取日志；`sinceId` 用于增量拉取（只返回 id 更大的）。 */
export function getGitLog(sinceId = 0): GitLogEntry[] {
  return entries.filter((e) => e.id > sinceId)
}

export function clearGitLog(): void {
  entries.length = 0
}

/** 订阅新日志（主进程内部用，例如推给渲染层）。返回取消订阅函数。 */
export function subscribeGitLog(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
