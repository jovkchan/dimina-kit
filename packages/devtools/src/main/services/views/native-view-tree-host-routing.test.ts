/**
 * Pins the per-view host routing of the native child-tree owner: a view can be
 * pinned to a non-main window BEFORE it exists (`setHost`), which is how the
 * device-picker overlay opens inside the detached simulator window instead of
 * the project window the user is not looking at.
 */
import { describe, it, expect, vi } from 'vitest'
import type { BrowserWindow, WebContentsView } from 'electron'
import { createNativeViewTreeHost } from './native-view-tree.js'
import type { ViewSlot } from './placement-reconciler.js'

function makeWindow(id: number) {
  const contentView = {
    label: `win-${id}`,
    children: [] as unknown[],
    addChildView: vi.fn(),
    removeChildView: vi.fn(),
  }
  return {
    id,
    contentView,
    isDestroyed: () => false,
  }
}

function makeView(id: number): WebContentsView {
  return {
    id,
    webContents: { id, isDestroyed: () => false, close: vi.fn() },
  } as unknown as WebContentsView
}

function setup() {
  const mainWindow = makeWindow(1)
  const simWindow = makeWindow(2)
  const view = makeView(50)
  const slots = new Map<string, ViewSlot>([['devicePicker', { getView: () => view }]])
  const host = createNativeViewTreeHost(
    { windows: { mainWindow: mainWindow as unknown as BrowserWindow } },
    slots,
  )
  return { mainWindow, simWindow, view, host }
}

describe('native child-tree host routing', () => {
  it('attaches to the main window when no host was recorded', () => {
    const { mainWindow, view, host } = setup()

    expect(host.addChildView({ id: 'devicePicker' })).toBe(true)

    expect(mainWindow.contentView.addChildView).toHaveBeenCalledWith(view)
  })

  it('setHost pins the NEXT attach to that window (view not created yet)', () => {
    const { mainWindow, simWindow, view, host } = setup()

    host.setHost('devicePicker', simWindow as unknown as BrowserWindow)
    expect(host.addChildView({ id: 'devicePicker' })).toBe(true)

    expect(simWindow.contentView.addChildView).toHaveBeenCalledWith(view)
    expect(mainWindow.contentView.addChildView).not.toHaveBeenCalled()
  })

  it('rehome moves the live view back and records the new host for later attaches', () => {
    const { mainWindow, simWindow, view, host } = setup()
    host.setHost('devicePicker', simWindow as unknown as BrowserWindow)
    host.addChildView({ id: 'devicePicker' })

    expect(host.rehome('devicePicker', mainWindow as unknown as BrowserWindow)).toBe(true)
    expect(simWindow.contentView.removeChildView).toHaveBeenCalledWith(view)
    expect(mainWindow.contentView.addChildView).toHaveBeenCalledWith(view)

    // A later attach (e.g. after a detach/re-attach cycle) stays on the main window.
    host.addChildView({ id: 'devicePicker' })
    expect(mainWindow.contentView.addChildView).toHaveBeenCalledTimes(2)
  })
})
