import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CompileLogEntry } from '@dimina-kit/inspect'
import {
  ConnectedAppDataPanel,
  ConnectedStoragePanel,
  CompilePanel,
} from '@dimina-kit/inspect/panel'
import {
  getDeviceDebugSnapshot,
  onDeviceDebugEvent,
  type DeviceDebugLogEntry,
  type DeviceDebugStatus,
} from '@/shared/api'
import { invokeDeviceDebugSource, reloadDeviceDebug } from '@/shared/api/device-debug-api'
import { Button } from '@/shared/components/ui/button'
import { createDeviceDebugSources } from './device-debug-sources'
import { DeviceWxmlTab } from './device-debug-wxml-tab'

type DebugTabId = 'wxml' | 'appdata' | 'storage' | 'console' | 'compile'

const DEBUG_TABS: Array<{ id: DebugTabId; label: string }> = [
  { id: 'wxml', label: 'WXML' },
  { id: 'appdata', label: 'AppData' },
  { id: 'storage', label: 'Storage' },
  { id: 'console', label: 'Console' },
  { id: 'compile', label: '编译' },
]

const MAX_LOGS = 2000

function formatTime(ts: number): string {
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return '--:--:--'
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

const SOURCE_LABEL: Record<DeviceDebugLogEntry['source'], string> = {
  host: 'HOST',
  service: 'SERVICE',
  render: 'RENDER',
}

const SOURCE_CLASS: Record<DeviceDebugLogEntry['source'], string> = {
  host: 'bg-blue-500/15 text-blue-500',
  service: 'bg-emerald-500/15 text-emerald-500',
  render: 'bg-violet-500/15 text-violet-500',
}

function initialStatus(): DeviceDebugStatus {
  return { running: false, phase: 'idle', message: '等待开始真机调试' }
}

function ConsoleLogs({ entries }: { entries: DeviceDebugLogEntry[] }) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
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

  return (
    <div
      ref={scrollRef}
      className="min-h-0 flex-1 overflow-auto bg-bg px-2 py-1 font-mono text-[12px] leading-5"
      data-testid="device-debug-logs"
    >
      {entries.length === 0 ? (
        <div className="px-2 py-4 text-[12px] text-text-dim">等待日志…</div>
      ) : (
        entries.map((entry) => (
          <div key={entry.seq} className="flex items-start gap-1.5 rounded px-1 hover:bg-surface-2">
            <span className="shrink-0 text-text-dim">{formatTime(entry.ts)}</span>
            <span className={`mt-0.5 shrink-0 rounded px-1 text-[10px] leading-4 ${SOURCE_CLASS[entry.source]}`}>
              {SOURCE_LABEL[entry.source]}
            </span>
            <span
              className={`min-w-0 flex-1 whitespace-pre-wrap break-all ${
                entry.level === 'error'
                  ? 'text-red-500'
                  : entry.level === 'warn'
                    ? 'text-amber-500'
                    : 'text-text'
              }`}
            >
              {entry.text}
            </span>
          </div>
        ))
      )}
    </div>
  )
}

export function DeviceDebugWindowApp() {
  const [status, setStatus] = useState<DeviceDebugStatus>(initialStatus)
  const [entries, setEntries] = useState<DeviceDebugLogEntry[]>([])
  const [tab, setTab] = useState<DebugTabId>('console')
  const [compileLogs, setCompileLogs] = useState<CompileLogEntry[]>([])
  const [reloading, setReloading] = useState(false)
  const [devtoolsReloadSignal, setDevtoolsReloadSignal] = useState(0)
  const lastSeqRef = useRef(0)
  const sources = useMemo(() => createDeviceDebugSources(), [])
  const running = status.running

  useEffect(() => {
    if (tab !== 'compile' || !running) return
    let alive = true
    let inFlight = false
    const load = async () => {
      if (inFlight) return
      inFlight = true
      try {
        const logs = await invokeDeviceDebugSource<CompileLogEntry[]>('compile:snapshot')
        if (alive) setCompileLogs(logs)
      } catch {
        // 会话刚启动/停止时忽略瞬时失败
      } finally {
        inFlight = false
      }
    }
    void load()
    const timer = window.setInterval(() => void load(), 1000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [tab, running])

  const appendEntry = useCallback((entry: DeviceDebugLogEntry) => {
    if (entry.seq <= lastSeqRef.current) return
    lastSeqRef.current = entry.seq
    setEntries((prev) => [...prev, entry].slice(-MAX_LOGS))
  }, [])

  useEffect(() => {
    let alive = true
    const off = onDeviceDebugEvent((event) => {
      if (event.type === 'clear') {
        lastSeqRef.current = 0
        setEntries([])
        return
      }
      if (event.type === 'status') {
        setStatus(event.status)
        return
      }
      appendEntry(event.entry)
    })
    getDeviceDebugSnapshot()
      .then((snapshot) => {
        if (!alive) return
        setStatus(snapshot.status)
        const maxSnapshotSeq = snapshot.logs.reduce((max, entry) => Math.max(max, entry.seq), 0)
        lastSeqRef.current = Math.max(lastSeqRef.current, maxSnapshotSeq)
        setEntries((prev) => {
          const bySeq = new Map<number, DeviceDebugLogEntry>()
          for (const entry of snapshot.logs) bySeq.set(entry.seq, entry)
          for (const entry of prev) {
            if (entry.seq > maxSnapshotSeq) bySeq.set(entry.seq, entry)
          }
          return [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-MAX_LOGS)
        })
      })
      .catch(() => {})
    return () => {
      alive = false
      off()
    }
  }, [appendEntry])

  const handleReload = useCallback(async () => {
    if (reloading) return
    setReloading(true)
    try {
      await reloadDeviceDebug()
      setDevtoolsReloadSignal((value) => value + 1)
    } catch {
      // 主进程已通过状态和日志说明重载失败
    } finally {
      setReloading(false)
    }
  }, [reloading])

  const messageTone = status.phase === 'error'
    ? 'text-red-500'
    : running
      ? 'text-emerald-500'
      : 'text-text-dim'

  return (
    <div className="flex h-screen flex-col bg-bg text-text" data-testid="device-debug-window">
      <div className="flex shrink-0 flex-col gap-1 border-b border-border bg-surface-2 px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold">真机调试</span>
          <span
            className={`inline-flex items-center gap-1.5 text-[12px] ${messageTone}`}
            data-testid="device-debug-status"
          >
            <span
              className={`size-2 rounded-full ${status.phase === 'error' ? 'bg-red-500' : running ? 'bg-emerald-500' : 'bg-text-dim'}`}
            />
            {status.phase === 'error' ? '失败' : running ? '运行中' : '未运行'}
          </span>
          <span className="truncate text-[12px] text-text-dim" data-testid="device-debug-message">
            {status.message}
          </span>
          <div className="flex-1" />
          <Button
            variant="toolbar"
            size="sm"
            className="h-6 px-2 text-[11px]"
            disabled={!running || status.phase !== 'running' || reloading}
            onClick={() => void handleReload()}
            data-testid="device-debug-reload"
          >
            {reloading ? '重载中…' : '重载'}
          </Button>
          <Button
            variant="toolbar"
            size="sm"
            className="h-6 px-2 text-[11px]"
            onClick={() => setEntries([])}
            data-testid="device-debug-clear"
          >
            清空
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[11px] text-text-dim">
          {status.name || status.appId ? <span>项目：{status.name || status.appId}</span> : null}
          {status.device ? (
            <span>设备：{status.deviceModel ? `${status.deviceModel} (${status.device})` : status.device}</span>
          ) : null}
          {status.localPort ? <span>WS：127.0.0.1:{status.localPort}</span> : null}
          <span>{entries.length} 条日志</span>
        </div>
      </div>

      <div
        className="flex shrink-0 items-center gap-1 border-b border-border bg-surface-2 px-2 py-1"
        role="tablist"
        data-testid="device-debug-tabs"
      >
        {DEBUG_TABS.map((item) => {
          const active = tab === item.id
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`device-debug-tab-${item.id}`}
              onClick={() => setTab(item.id)}
              className={`h-7 rounded-[var(--qd-radius-md)] px-2.5 text-[12px] transition-colors ${
                active
                  ? 'bg-surface font-medium text-text'
                  : 'text-text-dim hover:bg-surface hover:text-text'
              }`}
            >
              {item.label}
            </button>
          )
        })}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-bg">
        {tab === 'wxml' ? (
          <DeviceWxmlTab
            source={sources.wxml}
            running={running}
            reloadSignal={devtoolsReloadSignal}
          />
        ) : null}
        {tab === 'appdata' ? (
          <ConnectedAppDataPanel
            source={sources.appdata}
            active
            enabled={running}
            isRuntimeRunning={running}
          />
        ) : null}
        {tab === 'storage' ? (
          <ConnectedStoragePanel
            source={sources.storage}
            active
            enabled={running}
            isRuntimeRunning={running}
          />
        ) : null}
        {tab === 'console' ? <ConsoleLogs entries={entries} /> : null}
        {tab === 'compile' ? (
          <CompilePanel events={[]} logs={compileLogs} onClear={() => setCompileLogs([])} />
        ) : null}
      </div>
    </div>
  )
}
