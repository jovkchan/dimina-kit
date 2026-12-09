/**
 * 工具栏「上传并发布」入口 + 一键上传对话框的表单契约。
 *
 * CONTRACT:
 *  - 工具栏有一个 `aria-label="上传并发布"` 的图标按钮，点击调用 `onQuickUpload`
 *    （由 ProjectRuntime 打开原生 overlay 对话框）。没有它，用户只能打开版本控制
 *    面板手动暂存/提交/推送/发布四步。
 *  - 对话框的确认按钮只要求**版本号**：改动可能早就提交推送过，这次只剩发布，
 *    逼用户再写一条提交说明没有意义。有改动却没写说明时由主进程拒绝。
 *  - 确认时把四个字段一起交给调用方（提交说明 / 版本号 / 版本名 / 变更说明），
 *    空的可选项不传，避免把空串写进服务端版本记录。
 *
 * 真实会挡住的 bug：
 *  - 按钮没接 `onQuickUpload`：点了没反应，用户以为功能坏了。
 *  - 确认按钮不校验版本号：没有 tag，服务端不会编译，代码推上去了却没有版本。
 *  - 把空串当版本名传下去：服务端版本列表显示空白名字。
 */
import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, fireEvent, act, screen } from '@testing-library/react'
import { ProjectToolbar } from './project-toolbar'
import { QuickUploadDialog } from '@/modules/quick-upload/quick-upload-dialog'
import { buildDockModel, buildDockRegistry } from '../layout/dock-layout'

const apiMocks = vi.hoisted(() => ({
  getToolbarActions: vi.fn(() => Promise.resolve([])),
  invokeToolbarAction: vi.fn(() => Promise.resolve()),
  onToolbarActionsChanged: vi.fn(() => () => {}),
  setSettingsVisible: vi.fn(() => Promise.resolve()),
  prepareTooltip: vi.fn(),
  getAuthSession: vi.fn(() => Promise.resolve(null)),
  onAuthSessionChanged: vi.fn(() => () => {}),
}))

vi.mock('@/shared/api', () => apiMocks)

async function renderToolbar(onQuickUpload?: () => void) {
  const utils = render(
    <ProjectToolbar
      compileDropdownRef={React.createRef<HTMLDivElement>()}
      compileModeLabel="普通编译"
      compileModesReady
      showCompilePanel={false}
      onToggleCompilePanel={() => {}}
      onRelaunch={() => {}}
      compileStatus={{ status: 'ready', message: '' }}
      dockModel={buildDockModel(null, 375, new Set())}
      dockRegistry={buildDockRegistry()}
      layout={{
        state: {
          dockTree: null,
          simulatorAlignment: 'left',
          devtoolsPosition: 'inEditor',
          editorDevtoolsPosition: 'belowEditor',
        },
        setDockTree: () => {},
        setSimulatorAlignment: () => {},
        setDevtoolsPosition: () => {},
        setEditorDevtoolsPosition: () => {},
      }}
      simPanelWidth={375}
      gitTarget={{ dirPath: '/abs/project' }}
      {...(onQuickUpload ? { onQuickUpload } : {})}
    />,
  )
  await act(async () => {
    await Promise.resolve()
  })
  return utils
}

describe('工具栏一键上传入口', () => {
  it('点击「上传并发布」按钮调用 onQuickUpload', async () => {
    const onQuickUpload = vi.fn()
    const { container } = await renderToolbar(onQuickUpload)
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="上传并发布"]')
    expect(
      button,
      '工具栏必须有一键上传入口 —— 否则用户只能打开版本控制面板手动走四步',
    ).not.toBeNull()

    await act(async () => {
      fireEvent.click(button!)
      await Promise.resolve()
    })

    expect(onQuickUpload).toHaveBeenCalledTimes(1)
  })

  it('没有 onQuickUpload 时按钮置灰（不假装可用）', async () => {
    const { container } = await renderToolbar()
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="上传并发布"]')
    expect(button?.disabled).toBe(true)
  })
})

describe('一键上传对话框', () => {
  function renderDialog(onConfirm = vi.fn()) {
    const utils = render(
      <QuickUploadDialog busy={false} error={null} onCancel={() => {}} onConfirm={onConfirm} />,
    )
    return { ...utils, onConfirm }
  }

  it('只填版本号就能确认：改动可能早就提交推送过，只剩发布', () => {
    renderDialog()
    const confirm = screen.getByTestId('quick-upload-confirm') as HTMLButtonElement
    expect(confirm.disabled).toBe(true)

    fireEvent.change(screen.getByLabelText('版本号'), { target: { value: 'v1.0.0' } })
    expect(
      confirm.disabled,
      '提交说明不是硬要求 —— 没有改动时根本不会提交，逼用户写说明没有意义',
    ).toBe(false)
  })

  it('确认时把四个字段一起交出去，空的可选项不传', () => {
    const { onConfirm } = renderDialog()
    fireEvent.change(screen.getByLabelText('提交说明'), { target: { value: '修复首页' } })
    fireEvent.change(screen.getByLabelText('版本号'), { target: { value: 'v1.0.0' } })
    fireEvent.click(screen.getByTestId('quick-upload-confirm'))

    expect(onConfirm).toHaveBeenCalledWith({ message: '修复首页', tag: 'v1.0.0' })
  })

  it('填了版本名和变更说明时一并传出', () => {
    const { onConfirm } = renderDialog()
    fireEvent.change(screen.getByLabelText('提交说明'), { target: { value: '修复首页' } })
    fireEvent.change(screen.getByLabelText('版本号'), { target: { value: 'v1.0.0' } })
    fireEvent.change(screen.getByLabelText('版本名'), { target: { value: '春节版' } })
    fireEvent.change(screen.getByLabelText('变更说明'), { target: { value: '首页改版' } })
    fireEvent.click(screen.getByTestId('quick-upload-confirm'))

    expect(onConfirm).toHaveBeenCalledWith({
      message: '修复首页',
      tag: 'v1.0.0',
      versionName: '春节版',
      changelog: '首页改版',
    })
  })

  it('失败原因显示在对话框里（不静默吞掉）', () => {
    render(
      <QuickUploadDialog
        busy={false}
        error="代码已上传，但发布 v1.0.0 失败：tag 已存在"
        onCancel={() => {}}
        onConfirm={() => {}}
      />,
    )
    expect(screen.getByText(/代码已上传，但发布 v1\.0\.0 失败/)).toBeInTheDocument()
  })
})
