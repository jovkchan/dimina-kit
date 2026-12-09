/**
 * 一键上传 overlay 面板的渲染层契约。
 *
 * 为什么这个面板必须存在（而不是工作台里的 DOM 弹窗）：工作台的编辑器和模拟器是
 * 原生 WebContentsView，永远画在页面 DOM 之上 —— DOM 弹窗会被整块盖住，用户看到
 * 的就是"点了按钮没有弹窗"。project-create / device-picker 当初也是因此改成
 * overlay 面板。
 *
 * CONTRACT:
 *  - 收到 `quickUpload:init` 之前不渲染任何东西（面板是复用的，上一次的输入不能
 *    残留到下一次打开）。
 *  - 确认后进入忙碌态：按钮禁用，避免重复提交把同一份改动提交两次。
 *  - 失败原因显示在对话框里且**保持打开**：用户改个版本号就能重试，关掉等于把
 *    输入全丢了。
 *  - 取消时通知主进程隐藏面板（否则 overlay 会一直盖在窗口上）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, fireEvent, act, screen } from '@testing-library/react'

const api = vi.hoisted(() => ({
  notifyOverlayReady: vi.fn(),
  onQuickUploadInit: vi.fn(),
  onQuickUploadFailed: vi.fn(),
  submitQuickUpload: vi.fn(),
  cancelQuickUpload: vi.fn(),
}))

vi.mock('@/shared/api', () => api)

import QuickUploadPanel from './quick-upload-panel'

/** 捕获面板注册的两个订阅回调，测试里手动触发。 */
let initHandler: ((payload: { dirPath: string; appId: string; name?: string }) => void) | null
let failedHandler: ((message: string) => void) | null

beforeEach(() => {
  vi.clearAllMocks()
  initHandler = null
  failedHandler = null
  api.onQuickUploadInit.mockImplementation((handler: typeof initHandler) => {
    initHandler = handler
    return () => {}
  })
  api.onQuickUploadFailed.mockImplementation((handler: typeof failedHandler) => {
    failedHandler = handler
    return () => {}
  })
})

async function openPanel() {
  render(<QuickUploadPanel />)
  await act(async () => {
    initHandler?.({ dirPath: 'D:/proj', appId: 'jymp0da9199b8c6fcefb', name: '测试小程序' })
  })
}

describe('一键上传 overlay 面板', () => {
  it('收到 init 之前不渲染（复用的面板不能残留上一次的输入）', () => {
    render(<QuickUploadPanel />)
    expect(screen.queryByTestId('quick-upload-dialog')).toBeNull()
  })

  it('收到 init 后渲染对话框，并上报 overlay 就绪', async () => {
    await openPanel()
    expect(screen.getByTestId('quick-upload-dialog')).toBeInTheDocument()
    expect(api.notifyOverlayReady).toHaveBeenCalled()
  })

  it('确认后进入忙碌态：按钮禁用，避免重复提交', async () => {
    await openPanel()
    fireEvent.change(screen.getByLabelText('版本号'), { target: { value: 'v1.0.0' } })
    await act(async () => {
      fireEvent.click(screen.getByTestId('quick-upload-confirm'))
    })

    expect(api.submitQuickUpload).toHaveBeenCalledWith({ message: '', tag: 'v1.0.0' })
    const confirm = screen.getByTestId('quick-upload-confirm') as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
  })

  it('失败原因显示在对话框里，且对话框保持打开（可改后重试）', async () => {
    await openPanel()
    fireEvent.change(screen.getByLabelText('版本号'), { target: { value: 'v1.0.0' } })
    await act(async () => {
      fireEvent.click(screen.getByTestId('quick-upload-confirm'))
    })
    await act(async () => {
      failedHandler?.('代码已上传，但发布 v1.0.0 失败：版本号已存在')
    })

    expect(screen.getByTestId('quick-upload-dialog')).toBeInTheDocument()
    expect(screen.getByText(/代码已上传，但发布 v1\.0\.0 失败/)).toBeInTheDocument()
    // 失败后必须能再点一次，否则用户只能关掉重来。
    expect((screen.getByTestId('quick-upload-confirm') as HTMLButtonElement).disabled).toBe(false)
  })

  it('取消时通知主进程隐藏面板', async () => {
    await openPanel()
    await act(async () => {
      fireEvent.click(screen.getByText('取消'))
    })

    expect(api.cancelQuickUpload).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('quick-upload-dialog')).toBeNull()
  })
})
