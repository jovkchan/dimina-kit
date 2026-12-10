import { useEffect, useState } from 'react'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import {
  getAuthServers,
  saveAuthServers,
  testAuthServers,
  type ServerProfileValue,
  type ServerProbeResult,
  type ServerTestResult,
} from '@/shared/api'
import { readableIpcError } from '@/shared/api'

/**
 * 服务端环境维护（登录页「维护」打开的小窗口）。
 *
 * 一个环境 = 主服务基址 + mps 基址。UAT / 正式是同一个网关，mps 走
 * `{主服务}/mps`（与前端 `/japi/mps/...` 一致），所以留空即可；本地调试因
 * 8085 / 8092 分端口才需要单独填。
 *
 * 保存即生效：主进程会换登录地址并丢弃旧会话，登录页的下拉随事件刷新。
 */
export default function ServerSettings() {
  const [profiles, setProfiles] = useState<ServerProfileValue[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<ServerTestResult | null>(null)

  useEffect(() => {
    getAuthServers()
      .then((s) => {
        setProfiles(s.profiles)
        setSelectedId(s.selectedId ?? s.profiles[0]?.id ?? null)
      })
      .catch((err) => setError(readableIpcError(err)))
  }, [])

  const selected = profiles.find((p) => p.id === selectedId) ?? null

  function patch(patchValue: Partial<ServerProfileValue>): void {
    if (!selected) return
    setProfiles((prev) => prev.map((p) => (p.id === selected.id ? { ...p, ...patchValue } : p)))
    setSaved(false)
  }

  function add(): void {
    const id = `env-${Date.now().toString(36)}`
    setProfiles((prev) => [...prev, { id, label: '新环境', baseUrl: '' }])
    setSelectedId(id)
    setSaved(false)
  }

  function remove(): void {
    if (!selected) return
    const next = profiles.filter((p) => p.id !== selected.id)
    setProfiles(next)
    setSelectedId(next[0]?.id ?? null)
    setSaved(false)
  }

  async function save(): Promise<void> {
    try {
      const state = await saveAuthServers({ profiles, selectedId })
      setProfiles(state.profiles)
      setSelectedId(state.selectedId)
      setError('')
      setSaved(true)
    } catch (err) {
      setError(readableIpcError(err))
    }
  }

  /**
   * 测试当前环境的两个基址。
   *
   * 这是"mps 地址留空但实际在另一个端口"的唯一早期发现点：保存本身不会失败
   * （地址格式合法），要等用户看到空的线上应用列表才知道配错了。
   */
  async function test(): Promise<void> {
    if (!selected) return
    setTesting(true)
    setTestResult(null)
    try {
      setTestResult(
        await testAuthServers({
          baseUrl: selected.baseUrl,
          ...(selected.mpsBaseUrl ? { mpsBaseUrl: selected.mpsBaseUrl } : {}),
        }),
      )
      setError('')
    } catch (err) {
      setError(readableIpcError(err))
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="flex h-screen flex-col bg-surface text-text">
      <div className="flex flex-1 min-h-0">
        <div className="w-[168px] shrink-0 border-r border-border flex flex-col">
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {profiles.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedId(p.id)}
                aria-pressed={p.id === selectedId}
                className={[
                  'w-full text-left px-2 py-1.5 rounded text-[12px] truncate',
                  p.id === selectedId ? 'bg-[var(--qd-primary-soft)] text-text' : 'text-text-secondary hover:bg-bg',
                ].join(' ')}
              >
                {p.label || '（未命名）'}
              </button>
            ))}
          </div>
          <div className="p-2 border-t border-border flex gap-2">
            <Button size="xs" variant="outline" onClick={add}>新增</Button>
            <Button size="xs" variant="ghost" onClick={remove} disabled={!selected}>删除</Button>
          </div>
        </div>

        <div className="flex-1 min-w-0 p-4 space-y-3 overflow-y-auto">
          {!selected && <p className="text-[12px] text-text-secondary">还没有环境，点左下角「新增」。</p>}
          {selected && (
            <>
              <label className="block space-y-1">
                <span className="text-[12px] text-text-secondary">名称</span>
                <Input
                  aria-label="名称"
                  value={selected.label}
                  onChange={(e) => patch({ label: e.target.value })}
                  className="h-8 px-2 text-[12px]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[12px] text-text-secondary">主服务地址</span>
                <Input
                  aria-label="主服务地址"
                  placeholder="http://127.0.0.1:8085 或 https://<域名>/japi"
                  value={selected.baseUrl}
                  onChange={(e) => patch({ baseUrl: e.target.value })}
                  className="h-8 px-2 text-[12px] font-mono"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[12px] text-text-secondary">mps 地址</span>
                <Input
                  aria-label="mps 地址"
                  placeholder="留空 = 主服务地址 + /mps"
                  value={selected.mpsBaseUrl ?? ''}
                  onChange={(e) => patch({ mpsBaseUrl: e.target.value })}
                  className="h-8 px-2 text-[12px] font-mono"
                />
                <span className="block text-[11px] text-text-dim">
                  本地调试填 http://127.0.0.1:8092；UAT / 正式同一个网关，留空即可。
                </span>
              </label>
            </>
          )}

          {error && (
            <div role="alert" className="rounded px-3 py-2 text-[12px] bg-danger-bg text-status-error">
              {error}
            </div>
          )}

          {testResult && (
            <div
              data-testid="server-test-result"
              className="rounded px-3 py-2 text-[12px] space-y-1 bg-surface-2"
            >
              <ProbeRow label="主服务" result={testResult.auth} />
              <ProbeRow label="mps" result={testResult.mps} />
            </div>
          )}
        </div>
      </div>

      <div className="shrink-0 border-t border-border px-4 py-2 flex items-center gap-3">
        {saved && <span className="text-[11px] text-status-success">已保存</span>}
        <div className="ml-auto flex gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => void test()}
            disabled={!selected || testing}
            data-testid="server-test-button"
          >
            {testing ? '测试中…' : '测试连接'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => window.close()}>关闭</Button>
          <Button size="sm" onClick={() => void save()} disabled={profiles.length === 0}>保存</Button>
        </div>
      </div>
    </div>
  )
}

/** 一行探测结果：地址 + 结论。失败时把实际请求地址显示出来，用户照着改。 */
function ProbeRow({ label, result }: { label: string; result: ServerProbeResult }) {
  return (
    <div className="flex items-start gap-2">
      <span className={result.ok ? 'text-status-success' : 'text-status-error'}>
        {result.ok ? '✓' : '✗'}
      </span>
      <span className="shrink-0 text-text-secondary">{label}</span>
      <span className="min-w-0 break-all font-mono text-[11px] text-text-dim">{result.url}</span>
      {result.error && <span className="shrink-0 text-status-error">{result.error}</span>}
    </div>
  )
}
