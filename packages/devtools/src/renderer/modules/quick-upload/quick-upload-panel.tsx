/**
 * 一键上传对话框（原生 overlay 面板的渲染层）。
 *
 * 为什么是独立 overlay 而不是工作台里的 DOM 弹窗：工作台的编辑器和模拟器是原生
 * WebContentsView，永远画在页面 DOM 之上 —— DOM 弹窗会被整块盖住，用户看到的就是
 * "点了按钮没有弹窗"。project-create / device-picker 也是同一套。
 *
 * 状态归属：表单（提交说明/版本号/版本名/变更说明）由这里持有；上传本身在主进程
 * 执行，失败原因推回来显示在同一个对话框里，用户改完版本号可以直接重试。
 */
import { useEffect, useState } from 'react'
import {
  notifyOverlayReady,
  onQuickUploadInit,
  onQuickUploadFailed,
  submitQuickUpload,
  cancelQuickUpload,
  type QuickUploadTargetPayload,
} from '@/shared/api'
import { QuickUploadDialog } from '@/modules/quick-upload/quick-upload-dialog'

export default function QuickUploadPanel() {
  const [target, setTarget] = useState<QuickUploadTargetPayload | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const offInit = onQuickUploadInit((payload) => {
      // 每次打开都是新会话：上一次的失败原因和忙碌状态不能带过来。
      setTarget(payload)
      setBusy(false)
      setError(null)
    })
    const offFailed = onQuickUploadFailed((message) => {
      setBusy(false)
      setError(message)
    })
    notifyOverlayReady()
    return () => {
      offInit()
      offFailed()
    }
  }, [])

  if (!target) return null

  function handleCancel() {
    if (busy) return
    setTarget(null)
    setError(null)
    cancelQuickUpload()
  }

  function handleConfirm(form: {
    message: string
    tag: string
    versionName?: string
    changelog?: string
  }) {
    setBusy(true)
    setError(null)
    submitQuickUpload(form)
  }

  return (
    <QuickUploadDialog
      projectName={target.name}
      busy={busy}
      error={error}
      onCancel={handleCancel}
      onConfirm={handleConfirm}
    />
  )
}
