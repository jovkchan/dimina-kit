import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, fireEvent, act } from '@testing-library/react'
import { ProjectToolbar } from './project-toolbar'
import { buildDockModel, buildDockRegistry } from '../layout/dock-layout'

const apiMocks = vi.hoisted(() => ({
  prepareTooltip: vi.fn(),
  setGitPanelVisible: vi.fn(),
  setSettingsVisible: vi.fn(),
  getAuthSession: vi.fn(() => Promise.resolve(null)),
  onAuthSessionChanged: vi.fn(() => () => {}),
}))

const deviceDebugMocks = vi.hoisted(() => ({
  getDeviceDebugStatus: vi.fn(),
  toggleDeviceDebug: vi.fn(),
  onDeviceDebugEvent: vi.fn((_handler: (event: unknown) => void) => () => {}),
}))

vi.mock('@/shared/api', () => apiMocks)
vi.mock('@/shared/api/device-debug-api', () => ({
  getDeviceDebugStatus: deviceDebugMocks.getDeviceDebugStatus,
  toggleDeviceDebug: deviceDebugMocks.toggleDeviceDebug,
  onDeviceDebugEvent: deviceDebugMocks.onDeviceDebugEvent,
}))

function renderToolbar(gitTarget: { dirPath: string; appId?: string; name?: string }) {
  return render(
    <ProjectToolbar
      compileDropdownRef={React.createRef<HTMLDivElement>()}
      compileModeLabel="普通编译"
      compileModesReady
      showCompilePanel={false}
      onToggleCompilePanel={() => {}}
      onRelaunch={() => {}}
      compileStatus={{ status: 'ready', message: '编译完成' }}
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
      gitTarget={gitTarget}
    />,
  )
}

async function flush() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('ProjectToolbar 真机调试开关', () => {
  beforeEach(() => {
    deviceDebugMocks.getDeviceDebugStatus.mockReset()
    deviceDebugMocks.getDeviceDebugStatus.mockResolvedValue({
      running: false,
      phase: 'idle',
      message: '未开始真机调试',
    })
    deviceDebugMocks.toggleDeviceDebug.mockReset()
    deviceDebugMocks.onDeviceDebugEvent.mockReset()
    deviceDebugMocks.onDeviceDebugEvent.mockReturnValue(() => {})
  })

  it('sits between the compile status and panel visibility toggles and starts debugging the project', async () => {
    deviceDebugMocks.toggleDeviceDebug.mockResolvedValue({
      running: true,
      phase: 'starting',
      message: '准备真机调试…',
      dirPath: '/abs/project',
      appId: 'wx123',
      name: 'demo',
    })
    const { container } = renderToolbar({ dirPath: '/abs/project', appId: 'wx123', name: 'demo' })
    await flush()

    const button = container.querySelector<HTMLButtonElement>('[data-testid="device-debug-toggle"]')
    const simulatorToggle = container.querySelector('[data-testid="layout-toolbar-toggle-simulator"]')
    expect(button).not.toBeNull()
    expect(simulatorToggle).not.toBeNull()
    expect(
      button!.compareDocumentPosition(simulatorToggle!) & Node.DOCUMENT_POSITION_FOLLOWING,
      '真机调试开关必须位于编译状态之后、模拟器/编辑器/调试器可见性按钮之前',
    ).toBeTruthy()

    await act(async () => {
      fireEvent.click(button!)
      await Promise.resolve()
    })
    expect(deviceDebugMocks.toggleDeviceDebug).toHaveBeenCalledWith({
      dirPath: '/abs/project',
      appId: 'wx123',
      name: 'demo',
    })
    expect(button!.textContent).toContain('停止调试')
    expect(button!.getAttribute('data-active')).toBe('true')
  })

  it('disables starting when the project has no appId (no request is sent)', async () => {
    const { container } = renderToolbar({ dirPath: '/abs/project' })
    await flush()
    const button = container.querySelector<HTMLButtonElement>('[data-testid="device-debug-toggle"]')
    expect(button?.disabled).toBe(true)
    await act(async () => {
      fireEvent.click(button!)
      await Promise.resolve()
    })
    expect(deviceDebugMocks.toggleDeviceDebug).not.toHaveBeenCalled()
  })

  it('tracks main-process status events while the debug session is running', async () => {
    let handler: ((event: unknown) => void) | undefined
    deviceDebugMocks.onDeviceDebugEvent.mockImplementation((next: (event: unknown) => void) => {
      handler = next
      return () => {}
    })
    const { container } = renderToolbar({ dirPath: '/abs/project', appId: 'wx123' })
    await flush()
    expect(handler).toBeTypeOf('function')
    await act(async () => {
      handler?.({
        type: 'status',
        status: { running: true, phase: 'running', message: '真机运行中：demo' },
      })
      await Promise.resolve()
    })
    const button = container.querySelector<HTMLButtonElement>('[data-testid="device-debug-toggle"]')
    expect(button?.getAttribute('data-active')).toBe('true')
    expect(button?.textContent).toContain('停止调试')
  })
})
