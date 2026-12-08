/**
 * 设置分区：仓库级 user.name / user.email 与 `.gitignore`。
 *
 * 写的是**仓库级**配置（`git config --local`），不动用户的全局 git 配置；
 * `.gitignore` 直接写文件。对应微信开发者工具「设置」里的忽略列表等。
 */
import { useEffect, useState } from 'react'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { getGitConfig, readableIpcError, saveGitConfig } from '@/shared/api'
import type { GitConfig } from '../../../../../../shared/git'

export function GitSettingsPanel({ dirPath }: { dirPath: string }) {
  const [config, setConfig] = useState<GitConfig | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getGitConfig(dirPath)
      .then((next) => {
        if (!cancelled) setConfig(next)
      })
      .catch((err) => {
        if (!cancelled) setError(readableIpcError(err))
      })
    return () => {
      cancelled = true
    }
  }, [dirPath])

  async function handleSave() {
    if (!config || busy) return
    setBusy(true)
    try {
      await saveGitConfig(dirPath, config)
      setNotice('已保存')
      setError(null)
    } catch (err) {
      setError(readableIpcError(err))
    } finally {
      setBusy(false)
    }
  }

  if (!config) {
    return (
      <div className="px-3 py-2 text-[12px] text-text-dim">
        {error ?? '加载中…'}
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-3" data-testid="git-settings-panel">
      <label className="flex flex-col gap-1 text-[12px] text-text-secondary">
        用户名（仓库级 user.name）
        <Input
          aria-label="用户名"
          value={config.userName}
          onChange={(e) => setConfig({ ...config, userName: e.target.value })}
          className="h-7 text-[12px]"
        />
      </label>
      <label className="flex flex-col gap-1 text-[12px] text-text-secondary">
        邮箱（仓库级 user.email）
        <Input
          aria-label="邮箱"
          value={config.userEmail}
          onChange={(e) => setConfig({ ...config, userEmail: e.target.value })}
          className="h-7 text-[12px]"
        />
      </label>
      <label className="flex min-h-0 flex-1 flex-col gap-1 text-[12px] text-text-secondary">
        忽略列表（.gitignore）
        <textarea
          aria-label="忽略列表"
          value={config.ignore}
          onChange={(e) => setConfig({ ...config, ignore: e.target.value })}
          placeholder={'node_modules/\ndist/\n*.log'}
          className="min-h-40 flex-1 resize-none border border-border bg-surface-input px-2 py-1 font-mono text-[12px] text-text outline-none focus:border-[var(--qd-primary)]"
        />
      </label>
      <div className="flex items-center gap-2">
        {notice && <span className="text-[11px] text-status-success">{notice}</span>}
        {error && <span className="text-[11px] text-status-error">{error}</span>}
        <div className="flex-1" />
        <Button
          size="sm"
          onClick={() => void handleSave()}
          disabled={busy}
          data-testid="git-settings-save"
          className="h-7 text-[12px]"
        >
          保存
        </Button>
      </div>
    </div>
  )
}
