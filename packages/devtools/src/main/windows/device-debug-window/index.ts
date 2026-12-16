import { BrowserWindow } from 'electron'
import path from 'node:path'
import { mainPreloadPath } from '../../utils/paths.js'
import { themeBg } from '../../utils/theme.js'
import { applyNavigationHardening } from '../navigation-hardening.js'

export function createDeviceDebugWindow(rendererDir: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 920,
    height: 680,
    minWidth: 520,
    minHeight: 320,
    title: '真机调试',
    backgroundColor: themeBg(),
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      preload: mainPreloadPath,
    },
  })
  win.setMenu(null)
  win.on('page-title-updated', (event) => event.preventDefault())
  applyNavigationHardening(win.webContents, rendererDir)
  win.once('ready-to-show', () => win.show())
  void win.loadFile(path.join(rendererDir, 'entries/device-debug/index.html'))
  return win
}
