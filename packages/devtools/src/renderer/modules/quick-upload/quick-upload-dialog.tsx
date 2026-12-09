/**
 * 一键上传对话框：收集提交说明与版本号，确认后由主进程执行
 * 「暂存 → 提交 → 推送 → 发布（打 tag + 触发编译）」。
 *
 * 为什么单独一个组件：这个入口在项目工具栏上（不在版本控制面板里），用户改完代码
 * 直接点一下就能交上去，不需要打开 Git 面板、勾选文件、再点提交、再点发布。
 * 版本号必填 —— 一键上传的终点是发布，不是只推到 Git。
 */
import { useState } from 'react'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'

export interface QuickUploadInput {
  /** 提交说明（git commit message）。没有改动可提交时用不到，所以可空。 */
  message: string
  /** 版本号（git tag），发布必填。 */
  tag: string
  /** 版本名（服务端版本列表显示），留空则用版本号。 */
  versionName?: string
  /** 变更说明（服务端版本记录）。 */
  changelog?: string
}

export function QuickUploadDialog({
  projectName,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  /** 目标项目名（显示在标题里，避免用户搞错上传到哪个项目）。 */
  projectName?: string
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (input: QuickUploadInput) => void
}) {
  const [title, setTitle] = useState('')
  const [tag, setTag] = useState('')
  const [versionName, setVersionName] = useState('')
  const [changelog, setChangelog] = useState('')

  // 只有版本号是硬要求：改动可能早就提交推送过了，这时只剩发布这一步，
  // 逼用户再写一条提交说明没有意义。
  const canConfirm = !!tag.trim()

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--color-overlay)]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="上传并发布"
        data-testid="quick-upload-dialog"
        className="flex w-[460px] max-w-[90%] flex-col gap-3 border border-border bg-bg p-4 shadow-[var(--qd-shadow-lg)]"
      >
        <div className="text-[14px] font-medium text-text">
          上传并发布{projectName ? ` · ${projectName}` : ''}
        </div>
        <label className="flex flex-col gap-1 text-[12px] text-text-secondary">
          提交说明（有改动时使用）
          <Input
            aria-label="提交说明"
            placeholder="本次改动做了什么…"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="h-8 text-[12px]"
          />
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-text-secondary">
          版本号（git tag）
          <Input
            aria-label="版本号"
            placeholder="v1.0.0"
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            className="h-8 text-[12px]"
          />
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-text-secondary">
          版本名（可选，显示在版本列表）
          <Input
            aria-label="版本名"
            placeholder="留空则用版本号"
            value={versionName}
            onChange={(e) => setVersionName(e.target.value)}
            className="h-8 text-[12px]"
          />
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-text-secondary">
          变更说明（可选）
          <textarea
            aria-label="变更说明"
            placeholder="本次发布包含哪些改动…"
            value={changelog}
            onChange={(e) => setChangelog(e.target.value)}
            className="h-16 resize-none border border-border bg-surface-input px-2 py-1 text-[12px] text-text outline-none focus:border-[var(--qd-primary)]"
          />
        </label>
        {error && <div className="text-[11px] text-status-error">{error}</div>}
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button
            variant="outline"
            size="sm"
            onClick={onCancel}
            disabled={busy}
            className="h-7 text-[12px]"
          >
            取消
          </Button>
          <Button
            size="sm"
            onClick={() =>
              onConfirm({
                message: title.trim(),
                tag: tag.trim(),
                ...(versionName.trim() ? { versionName: versionName.trim() } : {}),
                ...(changelog.trim() ? { changelog: changelog.trim() } : {}),
              })
            }
            disabled={busy || !canConfirm}
            data-testid="quick-upload-confirm"
            className="h-7 text-[12px]"
          >
            {busy ? '上传中…' : '上传并发布'}
          </Button>
        </div>
      </div>
    </div>
  )
}
