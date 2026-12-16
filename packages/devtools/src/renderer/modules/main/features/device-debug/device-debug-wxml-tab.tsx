import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { WxmlPanelSource } from '@dimina-kit/inspect'
import { ConnectedWxmlPanel } from '@dimina-kit/inspect/panel'
import { Button } from '@/shared/components/ui/button'
import { setDeviceDebugDevtoolsView } from '@/shared/api/device-debug-api'
import type { DeviceElementInspection } from './device-debug-sources'

type WxmlViewMode = 'tree' | 'html'

function DevtoolsHost({ reloadToken }: { reloadToken: number }) {
  const hostRef = useRef<HTMLDivElement | null>(null)

  const publish = useCallback((reload = false) => {
    const el = hostRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    void setDeviceDebugDevtoolsView({
      visible: true,
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      ...(reload ? { reload: true } : {}),
    }).catch(() => {})
  }, [])

  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    publish()
    const observer = new ResizeObserver(() => publish())
    observer.observe(el)
    return () => {
      observer.disconnect()
      void setDeviceDebugDevtoolsView({ visible: false, x: 0, y: 0, width: 0, height: 0 }).catch(() => {})
    }
  }, [publish])

  useEffect(() => {
    if (reloadToken > 0) publish(true)
  }, [publish, reloadToken])

  return (
    <div
      ref={hostRef}
      className="min-h-0 flex-1 bg-bg"
      data-testid="device-debug-html-host"
    />
  )
}

export function DeviceWxmlTab({
  source,
  running,
  reloadSignal = 0,
}: {
  source: WxmlPanelSource
  running: boolean
  reloadSignal?: number
}) {
  const [inspection, setInspection] = useState<DeviceElementInspection | null>(null)
  const [filter, setFilter] = useState('')
  const [mode, setMode] = useState<WxmlViewMode>('tree')
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    if (reloadSignal > 0) setReloadToken((value) => value + 1)
  }, [reloadSignal])

  const wrappedSource = useMemo<WxmlPanelSource>(() => ({
    getSnapshot: () => source.getSnapshot(),
    subscribe: (onTree) => source.subscribe(onTree),
    setActive: (on) => source.setActive(on),
    inspect: async (sid) => {
      const next = await source.inspect(sid) as DeviceElementInspection | null
      if (next) setInspection(next)
      return next
    },
    clearInspection: async () => {
      await source.clearInspection?.()
    },
  }), [source])

  const computedEntries = useMemo(() => {
    const computed = inspection?.computed ?? {}
    const query = filter.trim().toLowerCase()
    return Object.entries(computed)
      .filter(([key, value]) => !query || key.toLowerCase().includes(query) || value.toLowerCase().includes(query))
      .sort(([a], [b]) => a.localeCompare(b))
  }, [inspection, filter])

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="device-wxml-tab">
      <div className="flex shrink-0 items-center gap-1 border-b border-border bg-surface-2 px-2 py-1">
        <button
          type="button"
          onClick={() => setMode('tree')}
          data-testid="device-wxml-mode-tree"
          className={`h-6 rounded-[var(--qd-radius-md)] px-2 text-[12px] ${
            mode === 'tree' ? 'bg-surface font-medium text-text' : 'text-text-dim hover:bg-surface hover:text-text'
          }`}
        >
          WXML 结构
        </button>
        <button
          type="button"
          onClick={() => setMode('html')}
          data-testid="device-wxml-mode-html"
          className={`h-6 rounded-[var(--qd-radius-md)] px-2 text-[12px] ${
            mode === 'html' ? 'bg-surface font-medium text-text' : 'text-text-dim hover:bg-surface hover:text-text'
          }`}
        >
          渲染 HTML
        </button>
        {mode === 'html' ? (
          <>
            <div className="flex-1" />
            <Button
              variant="toolbar"
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={() => setReloadToken((value) => value + 1)}
              data-testid="device-wxml-html-refresh"
            >
              刷新
            </Button>
          </>
        ) : null}
      </div>
      {mode === 'html' ? (
        <DevtoolsHost reloadToken={reloadToken} />
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <ConnectedWxmlPanel
              source={wrappedSource}
              active
              enabled={running}
              isRuntimeRunning={running}
            />
          </div>
          {inspection ? (
            <aside
              className="flex w-80 shrink-0 flex-col overflow-hidden border-l border-border bg-bg-panel"
              data-testid="device-wxml-style-panel"
            >
          <div className="flex shrink-0 items-center gap-2 border-b border-border bg-surface-2 px-2.5 py-1.5 text-[11px] text-text-dim">
            <span className="font-medium text-text">样式</span>
            <span>{Math.round(inspection.rect.width)} × {Math.round(inspection.rect.height)}</span>
            <div className="flex-1" />
            <Button
              variant="toolbar"
              size="sm"
              className="h-5 px-1.5 text-[11px]"
              onClick={() => setInspection(null)}
              data-testid="device-wxml-style-close"
            >
              关闭
            </Button>
          </div>
          <div className="shrink-0 border-b border-border-subtle px-2.5 py-1.5">
            <input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="筛选 CSS 属性"
              aria-label="筛选 CSS 属性"
              className="h-6 w-full rounded border border-border bg-bg px-2 text-[11px] text-text outline-none"
            />
          </div>
          {inspection.html ? (
            <pre className="max-h-24 shrink-0 overflow-auto whitespace-pre-wrap break-all border-b border-border-subtle px-2.5 py-1.5 font-mono text-[10px] leading-4 text-text-dim">
              {inspection.html}
            </pre>
          ) : null}
          <div className="min-h-0 flex-1 overflow-auto px-2.5 py-1.5 font-mono text-[11px] leading-[18px]">
            {computedEntries.length === 0 ? (
              <div className="py-3 text-text-dim">无匹配样式</div>
            ) : (
              computedEntries.map(([key, value]) => (
                <div key={key} className="flex gap-1 border-b border-border-subtle/50 py-px">
                  <span className="shrink-0 text-code-blue">{key}</span>
                  <span className="text-text-dim">:</span>
                  <span className="min-w-0 break-all text-text">{value}</span>
                </div>
              ))
            )}
          </div>
        </aside>
          ) : null}
        </div>
      )}
    </div>
  )
}
