import { useEffect, useState, type FormEvent } from 'react'
import { getLastUsername, login } from '@/shared/api'

/**
 * 登录页 —— 应用启动后的第一个界面。
 *
 * 登录成功后主进程会关闭本窗口并打开项目列表，所以这里不需要做跳转；
 * 失败时把主进程抛出的 message 原样展示（它已经是可读的中文）。
 */
export default function LoginScreen() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // 回填上次登录的账号：退出登录后不该让用户重新敲一遍用户名。
  useEffect(() => {
    getLastUsername()
      .then((name) => { if (name) setUsername(name) })
      .catch(() => {})
  }, [])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    setError('')
    setSubmitting(true)
    try {
      await login({ username, password })
      // 主进程负责关窗 + 开主窗口，这里不再做任何事。
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSubmitting(false)
    }
  }

  return (
    <div className="flex h-full flex-col items-center justify-center bg-bg px-8">
      <form onSubmit={handleSubmit} className="w-full max-w-[300px]">
        <h1 className="mb-1 text-lg font-medium text-text">登录</h1>
        <p className="mb-6 text-xs text-text-secondary">使用 账号登录开发者工具</p>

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
          className="mb-4 w-full rounded-md border border-border bg-surface-input px-3 py-2 text-sm text-text outline-none focus:border-accent disabled:opacity-60"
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
          className="mb-4 w-full rounded-md border border-border bg-surface-input px-3 py-2 text-sm text-text outline-none focus:border-accent disabled:opacity-60"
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
