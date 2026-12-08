import { useEffect, useState, type FormEvent } from 'react'
import {
  getAuthServers,
  getLastUsername,
  login,
  onServersChanged,
  openServersWindow,
  readableIpcError,
  saveAuthServers,
  type AuthServersState,
} from '@/shared/api'

/**
 * 登录页 —— 应用启动后的第一个界面。
 *
 * 登录成功后主进程会关闭本窗口并打开项目列表，所以这里不需要做跳转；失败时把
 * 主进程抛出的 message 展示出来。
 *
 * 服务端环境必须**在登录前**可选：账号只在某个环境里存在，而设置页要登录后才进
 * 得去。下拉切换立刻生效（主进程换登录地址并丢弃旧会话）；维护交给一个独立的
 * 小窗口（`auth:openServersWindow`），不在这里内联展开——那会把账号密码挤走。
 */
export default function LoginScreen() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [servers, setServers] = useState<AuthServersState | null>(null)

  // 回填上次登录的账号：退出登录后不该让用户重新敲一遍用户名。
  useEffect(() => {
    getLastUsername()
      .then((name) => { if (name) setUsername(name) })
      .catch(() => {})
    getAuthServers()
      .then(setServers)
      .catch((err) => setError(readableIpcError(err)))
    // 维护窗口保存后主进程会推一份新的环境列表过来。
    return onServersChanged(setServers)
  }, [])

  const selected =
    servers?.profiles.find((p) => p.id === servers.selectedId) ?? servers?.profiles[0] ?? null

  async function handleServerChange(id: string): Promise<void> {
    if (!servers) return
    try {
      setServers(await saveAuthServers({ profiles: servers.profiles, selectedId: id }))
      setError('')
    } catch (err) {
      setError(readableIpcError(err))
    }
  }

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (submitting) return
    setError('')
    setSubmitting(true)
    try {
      await login({ username, password })
      // 主进程负责关窗 + 开主窗口，这里不再做任何事。
    } catch (err) {
      setError(readableIpcError(err))
      setSubmitting(false)
    }
  }

  const fieldClass =
    'w-full rounded-md border border-border bg-surface-input px-3 py-2 text-sm text-text outline-none focus:border-accent disabled:opacity-60'

  return (
    <div className="flex h-full flex-col items-center justify-center bg-bg px-8">
      <form onSubmit={handleSubmit} className="w-full max-w-[320px]">
        <h1 className="mb-1 text-lg font-medium text-text">登录</h1>
        <p className="mb-6 text-xs text-text-secondary">使用 账号登录开发者工具</p>

        <div className="mb-4">
          <label className="mb-1 block text-xs text-text-secondary" htmlFor="server">
            服务端
          </label>
          <div className="flex items-center gap-2">
            <select
              id="server"
              aria-label="服务端环境"
              value={selected?.id ?? ''}
              disabled={submitting || !servers}
              onChange={(e) => void handleServerChange(e.target.value)}
              className={`${fieldClass} flex-1`}
            >
              {(!servers || servers.profiles.length === 0) && <option value="">（未配置）</option>}
              {servers?.profiles.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
            <button
              type="button"
              className="shrink-0 text-xs text-text-secondary hover:text-text"
              onClick={() => void openServersWindow()}
            >
              维护
            </button>
          </div>
        </div>

        <label className="mb-1 block text-xs text-text-secondary" htmlFor="username">
          账号
        </label>
        <input
          id="username"
          type="text"
          autoFocus
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          disabled={submitting}
          className={`${fieldClass} mb-4`}
        />

        <label className="mb-1 block text-xs text-text-secondary" htmlFor="password">
          密码
        </label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={submitting}
          className={`${fieldClass} mb-4`}
        />

        {error && (
          <div role="alert" className="mb-4 rounded-md bg-danger-bg px-3 py-2 text-xs text-status-error">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || !username.trim() || !password}
          className="w-full rounded-md bg-accent px-3 py-2 text-sm font-medium text-text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? '登录中…' : '登录'}
        </button>
      </form>
    </div>
  )
}
