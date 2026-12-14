/**
 * The 项目配置 tab must show the project's real facts and let the user copy
 * the appid.
 *
 * Contracts pinned here:
 *  - the appid row renders the value from the init payload
 *  - a project without an appid says 未配置 instead of showing an empty row
 *  - the copy button writes the appid to the clipboard and reports 已复制
 *  - with no project open the tab says so instead of rendering blank rows
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, fireEvent, screen, waitFor } from '@testing-library/react'

const apiMocks = vi.hoisted(() => ({
  setSettingsVisible: vi.fn(() => Promise.resolve()),
  onSettingsInit: vi.fn((_cb: (payload: unknown) => void) => () => {}),
  emitProjectSettingsChanged: vi.fn(),
  notifyOverlayReady: vi.fn(),
  getProjectOwner: vi.fn((): Promise<unknown> => Promise.resolve({
    appId: 'wx1234567890',
    owner: {
      userName: 'dev',
      nickName: '开发者',
      employeeNo: 'E1',
      deptName: '研发部',
      isCurrentUser: true,
    },
    reason: null,
  })),
}))

vi.mock('@/shared/api', () => apiMocks)

import Settings from './settings'

const writeText = vi.fn(() => Promise.resolve())

beforeEach(() => {
  writeText.mockClear()
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  })
})

function openProjectTab() {
  const tab = screen.getByText('项目配置')
  fireEvent.pointerDown(tab)
  fireEvent.mouseDown(tab)
  fireEvent.mouseUp(tab)
  fireEvent.click(tab)
}

function emitInit(payload: unknown) {
  const handler = apiMocks.onSettingsInit.mock.calls.at(-1)?.[0] as
    | ((p: unknown) => void)
    | undefined
  handler?.(payload)
}

describe('Settings: 项目配置 tab', () => {
  it('shows the appid and project facts from the init payload', () => {
    render(<Settings />)
    emitInit({
      projectPath: 'D:\\proj\\demo',
      projectSettings: { uploadWithSourceMap: false },
      projectInfo: {
        path: 'D:\\proj\\demo',
        name: 'demo-app',
        appId: 'wx1234567890',
        type: 'miniprogram',
        pageCount: 3,
        entryPagePath: 'pages/index/index',
        miniprogramRoot: null,
      },
    })
    openProjectTab()

    expect(screen.getByText('wx1234567890')).toBeTruthy()
    expect(screen.getByText('demo-app')).toBeTruthy()
    expect(screen.getByText('小程序')).toBeTruthy()
    expect(screen.getByText('3')).toBeTruthy()
    expect(screen.getByText('pages/index/index')).toBeTruthy()
  })

  it('says 未配置 when the project has no appid', () => {
    render(<Settings />)
    emitInit({
      projectPath: 'D:\\proj\\demo',
      projectSettings: { uploadWithSourceMap: false },
      projectInfo: {
        path: 'D:\\proj\\demo',
        name: 'demo-app',
        appId: null,
        type: 'miniprogram',
        pageCount: 1,
        entryPagePath: 'pages/index/index',
        miniprogramRoot: null,
      },
    })
    openProjectTab()

    expect(screen.getByText('未配置')).toBeTruthy()
    // No copy button for a value that does not exist.
    expect(screen.queryByLabelText('复制AppID')).toBeNull()
  })

  it('copies the appid and reports 已复制', async () => {
    render(<Settings />)
    emitInit({
      projectPath: 'D:\\proj\\demo',
      projectSettings: { uploadWithSourceMap: false },
      projectInfo: {
        path: 'D:\\proj\\demo',
        name: 'demo-app',
        appId: 'wx1234567890',
        type: 'miniprogram',
        pageCount: 1,
        entryPagePath: 'pages/index/index',
        miniprogramRoot: null,
      },
    })
    openProjectTab()

    fireEvent.click(screen.getByLabelText('复制AppID'))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('wx1234567890'))
    await waitFor(() => expect(screen.getByText('已复制')).toBeTruthy())
  })

  it('says 未打开项目 when no project is open', () => {
    render(<Settings />)
    emitInit({ projectPath: '', projectSettings: { uploadWithSourceMap: false } })
    openProjectTab()

    expect(screen.getByText('未打开项目')).toBeTruthy()
    expect(screen.queryByText('AppID')).toBeNull()
  })

  it('shows the owner as the signed-in user when the server lists the app', async () => {
    render(<Settings />)
    emitInit({
      projectPath: 'D:\\proj\\demo',
      projectSettings: { uploadWithSourceMap: false },
      projectInfo: {
        path: 'D:\\proj\\demo',
        name: 'demo-app',
        appId: 'wx1234567890',
        type: 'miniprogram',
        pageCount: 1,
        entryPagePath: 'pages/index/index',
        miniprogramRoot: null,
      },
    })
    openProjectTab()

    await waitFor(() => expect(screen.getByText('开发者（我）')).toBeTruthy())
  })

  it('says the app does not belong to the current account when the server omits it', async () => {
    apiMocks.getProjectOwner.mockResolvedValueOnce({
      appId: 'wx1234567890',
      owner: null,
      reason: 'not-owner',
    })
    render(<Settings />)
    emitInit({
      projectPath: 'D:\\proj\\demo',
      projectSettings: { uploadWithSourceMap: false },
      projectInfo: {
        path: 'D:\\proj\\demo',
        name: 'demo-app',
        appId: 'wx1234567890',
        type: 'miniprogram',
        pageCount: 1,
        entryPagePath: 'pages/index/index',
        miniprogramRoot: null,
      },
    })
    openProjectTab()

    await waitFor(() => expect(screen.getByText('不属于当前账号')).toBeTruthy())
  })

  it('does not query the owner when the project has no appid', () => {
    apiMocks.getProjectOwner.mockClear()
    render(<Settings />)
    emitInit({
      projectPath: 'D:\\proj\\demo',
      projectSettings: { uploadWithSourceMap: false },
      projectInfo: {
        path: 'D:\\proj\\demo',
        name: 'demo-app',
        appId: null,
        type: 'miniprogram',
        pageCount: 1,
        entryPagePath: 'pages/index/index',
        miniprogramRoot: null,
      },
    })
    openProjectTab()

    expect(apiMocks.getProjectOwner).not.toHaveBeenCalled()
  })
})
