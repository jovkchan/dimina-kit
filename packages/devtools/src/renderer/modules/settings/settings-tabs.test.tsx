import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, fireEvent, screen } from '@testing-library/react'

const apiMocks = vi.hoisted(() => ({
  setSettingsVisible: vi.fn(() => Promise.resolve()),
  onSettingsInit: vi.fn((_cb: (payload: unknown) => void) => () => {}),
  emitProjectSettingsChanged: vi.fn(),
  notifyOverlayReady: vi.fn(),
  getProjectOwner: vi.fn(() => Promise.resolve({ appId: null, owner: null, reason: 'no-appid' })),
}))

vi.mock('@/shared/api', () => apiMocks)

import Settings from './settings'

describe('Settings: tab switching', () => {
  it('clicking 项目配置 switches the visible panel', () => {
    render(<Settings />)
    // The project tab renders facts only for an open project, so seed one —
    // otherwise the panel legitimately shows 未打开项目 and there is no
    // 本地目录 row to assert on.
    const handler = apiMocks.onSettingsInit.mock.calls.at(-1)?.[0] as
      | ((p: unknown) => void)
      | undefined
    handler?.({
      projectPath: 'D:\\proj\\demo',
      projectSettings: { uploadWithSourceMap: false },
      projectInfo: {
        path: 'D:\\proj\\demo',
        name: 'demo-app',
        appId: 'wx123',
        type: 'miniprogram',
        pageCount: 1,
        entryPagePath: 'pages/index/index',
        miniprogramRoot: null,
      },
    })

    expect(screen.queryByText('本地目录')).toBeNull()
    const tab = screen.getByText('项目配置')
    fireEvent.pointerDown(tab)
    fireEvent.mouseDown(tab)
    fireEvent.mouseUp(tab)
    fireEvent.click(tab)
    expect(screen.queryByText('本地目录')).not.toBeNull()
  })
})
