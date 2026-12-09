/**
 * Git 命令日志窗口：显示每条执行的 git 命令、耗时、退出码和输出。
 *
 * 排查"为什么推不上去"时，用户只看到一句 stderr，不知道工具跑了什么命令、在哪个
 * 目录、参数对不对。这个窗口把原始命令和输出都摊开。
 *
 * 令牌已在主进程写入日志前脱敏（`oauth2:***@`），这里不需要再过滤。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/shared/components/ui/button'
import { clearGitCommandLog, getGitCommandLog, readableIpcError } from '@/shared/api'
import type { GitCommandLogEntry } from '@/shared/api'

const POLL_MS = 1000

/** ISO 时间 → `HH:mm:ss.SSS`（本地时区），日志按行看时间更直观。 */
function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '--:--:--'
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

export function GitLogPanel({ onClose }: { onClose: () => void }) {
  const [entries, setEntries] = useState<GitCommandLogEntry[]>([])
  const [error, setError] = useState<string | null>(null)
  const lastIdRef = useRef(0)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const poll = useCallback(async () => {
    try {
      const next = await getGitCommandLog(lastIdRef.current)
      if (next.length === 0) return
      lastIdRef.current = next[next.length - 1]!.id
      setEntries((prev) => [...prev, ...next].slice(-500))
      setError(null)
    } catch (err) {
      setError(readableIpcError(err))
    }
  }, [])

  useEffect(() => {
    void poll()
    const timer = window.setInterval(() => void poll(), POLL_MS)
    return () => window.clearInterval(timer)
  }, [poll])

  // 新日志到达时贴底。日志窗口是"看最新发生了什么"，所以默认始终跟随；
  // 用户主动往上翻（离底部超过 80px）时才暂停跟随，回到底部后自动恢复。
  const followRef = useRef(true)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onScroll = () => {
      followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    }
    el.addEventListener('scroll', onScroll)
    return () => el.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    const el = scrollRef.current
    if (!el || !followRef.current) return
    el.scrollTop = el.scrollHeight
  }, [entries])

  async function handleClear() {
    try {
      await clearGitCommandLog()
      lastIdRef.current = 0
      setEntries([])
      setError(null)
    } catch (err) {
      setError(readableIpcError(err))
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="git-log-panel">
      <div className="flex shrink-0 items-center gap-2 border-b border-border bg-surface-2 px-2 py-1 text-[11px] text-text-dim">
        <span className="font-medium text-text">Git 命令日志</span>
        <span>{entries.length} 条</span>
        <div className="flex-1" />
        <Button
          variant="toolbar"
          size="sm"
          className="h-6 px-2 text-[11px]"
          onClick={() => void handleClear()}
          data-testid="git-log-clear"
        >
          清空
        </Button>
        <Button
          variant="toolbar"
          size="sm"
          className="h-6 px-2 text-[11px]"
          onClick={onClose}
          data-testid="git-log-close"
        >
          关闭
        </Button>
      </div>

      {error && <div className="border-b border-border px-2 py-1 text-[11px] text-status-error">{error}</div>}

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto font-mono text-[11px] leading-5">
        {entries.length === 0 ? (
          <div className="px-3 py-4 text-text-dim">还没有执行过 git 命令</div>
        ) : (
          entries.map((entry) => (
            <div key={entry.id} className="border-b border-border-subtle px-2 py-1">
              <div className="flex items-center gap-2">
                <span className="shrink-0 text-text-dim">{formatTime(entry.at)}</span>
                <span className={entry.code === 0 ? 'text-status-success' : 'text-status-error'}>
                  {entry.code === 0 ? '✓' : '✗'}
                </span>
                <span className="text-text">{entry.command}</span>
                <span className="ml-auto shrink-0 text-text-dim">{entry.durationMs}ms</span>
              </div>
              <div className="truncate text-text-dim" title={entry.cwd}>
                {entry.cwd}
              </div>
              {entry.stdout.trim() !== '' && (
                <pre className="mt-0.5 whitespace-pre-wrap break-all text-text-secondary">
                  {entry.stdout.trim()}
                </pre>
              )}
              {entry.stderr.trim() !== '' && (
                <pre className="mt-0.5 whitespace-pre-wrap break-all text-status-error">
                  {entry.stderr.trim()}
                </pre>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  )
}
