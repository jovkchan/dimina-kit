import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render } from '@testing-library/react'
import { DeviceDebugWindowApp } from './device-debug-window-app'

const apiMocks = vi.hoisted(() => ({
  getDeviceDebugSnapshot: vi.fn(),
  onDeviceDebugEvent: vi.fn(() => () => {}),
}))

const deviceDebugApiMocks = vi.hoisted(() => ({
  invokeDeviceDebugSource: vi.fn(),
  reloadDeviceDebug: vi.fn(),
  setDeviceDebugDevtoolsView: vi.fn(),
}))

vi.mock('@/shared/api', () => apiMocks)
vi.mock('@/shared/api/device-debug-api', () => deviceDebugApiMocks)
vi.mock('@dimina-kit/inspect/panel', () => ({
  ConnectedAppDataPanel: () => null,
  ConnectedStoragePanel: () => null,
  ConnectedWxmlPanel: () => null,
  CompilePanel: () => null,
}))

async function flush() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('DeviceDebugWindowApp 重载', () => {
  beforeEach(() => {
    apiMocks.getDeviceDebugSnapshot.mockReset()
    apiMocks.onDeviceDebugEvent.mockReset()
    apiMocks.onDeviceDebugEvent.mockReturnValue(() => {})
    deviceDebugApiMocks.reloadDeviceDebug.mockReset()
    deviceDebugApiMocks.invokeDeviceDebugSource.mockReset()
  })

  it('reloads the latest package from the header and guards concurrent clicks', async () => {
    apiMocks.getDeviceDebugSnapshot.mockResolvedValue({
      status: { running: true, phase: 'running', message: '真机运行中：demo @ pages/index/index' },
      logs: [],
    })
    let resolveReload!: (value: unknown) => void
    deviceDebugApiMocks.reloadDeviceDebug.mockReturnValue(new Promise((resolve) => {
      resolveReload = resolve
    }))
    const { getByTestId } = render(<DeviceDebugWindowApp />)
    await flush()

    const button = getByTestId('device-debug-reload') as HTMLButtonElement
    expect(button.disabled).toBe(false)
    expect(button.textContent).toBe('重载')

    fireEvent.click(button)
    expect(deviceDebugApiMocks.reloadDeviceDebug).toHaveBeenCalledTimes(1)
    expect(button.disabled).toBe(true)
    expect(button.textContent).toContain('重载中')

    await act(async () => {
      resolveReload({ running: true, phase: 'running', message: '真机运行中：demo @ pages/index/index' })
      await Promise.resolve()
    })
    expect(button.disabled).toBe(false)
    expect(button.textContent).toBe('重载')
  })

  it('disables reload while the device session is not running', async () => {
    apiMocks.getDeviceDebugSnapshot.mockResolvedValue({
      status: { running: false, phase: 'idle', message: '未开始真机调试' },
      logs: [],
    })
    const { getByTestId } = render(<DeviceDebugWindowApp />)
    await flush()

    const button = getByTestId('device-debug-reload') as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })
})
