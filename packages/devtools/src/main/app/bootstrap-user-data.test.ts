/**
 * `userData` must survive the display-name change.
 *
 * Electron derives `userData` from the app name on the first `getPath` call, so
 * `app.setName(DEFAULT_APP_NAME)` alone relocates the project list, settings,
 * auth session and compile output — every existing install would look empty
 * after the rename. `pinUserDataDir` reads the still-package-derived path and
 * pins it before the rename.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const stubs = vi.hoisted(() => ({
  hasSwitch: vi.fn(() => false),
  getPath: vi.fn(() => '/tmp/legacy-userdata'),
  setPath: vi.fn(),
  setName: vi.fn(),
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    commandLine: { getSwitchValue: vi.fn(() => ''), hasSwitch: stubs.hasSwitch },
    getPath: stubs.getPath,
    setPath: stubs.setPath,
    setName: stubs.setName,
  },
  protocol: { registerSchemesAsPrivileged: vi.fn() },
  default: {},
}))

let pinUserDataDir: typeof import('./bootstrap.js').pinUserDataDir

beforeEach(async () => {
  vi.resetModules()
  stubs.hasSwitch.mockClear()
  stubs.getPath.mockClear()
  stubs.setPath.mockClear()
  ;({ pinUserDataDir } = await import('./bootstrap.js'))
})

describe('pinUserDataDir', () => {
  it('pins userData to the path Electron derived from the package name', () => {
    pinUserDataDir()
    expect(stubs.setPath).toHaveBeenCalledWith('userData', '/tmp/legacy-userdata')
  })

  it('leaves an explicit --user-data-dir alone (e2e workers, portable runs)', () => {
    stubs.hasSwitch.mockReturnValue(true)
    pinUserDataDir()
    expect(stubs.setPath).not.toHaveBeenCalled()
  })
})
