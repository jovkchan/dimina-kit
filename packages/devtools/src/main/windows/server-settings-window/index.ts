import { BrowserWindow } from 'electron'
import path from 'path'
import { mainPreloadPath } from '../../utils/paths.js'
import { themeBg } from '../../utils/theme.js'
import { applyNavigationHardening } from '../navigation-hardening.js'

/**
 * 服务端环境维护小窗口（登录页「维护」打开）。
 *
 * 为什么单独开窗而不是在登录页内联展开：登录页只有一屏，内联编辑会把账号密码
 * 挤走；维护是一次性动作，独立小窗 + 明确的「保存/关闭」更清楚。
 *
 * 与登录窗口同样的加固：不挂应用菜单、禁用右键菜单、只允许加载 renderer 目录下
 * 的 file:// 页面。
 */
export function createServerSettingsWindow(
  rendererDir: string,
  parent: BrowserWindow,
): BrowserWindow {
  const win = new BrowserWindow({
    width: 560,
    height: 400,
    parent,
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    title: '服务端环境',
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
  // 页面自带的 <title> 会把窗口标题改回应用名；这里保留「服务端环境」。
  win.on('page-title-updated', (event) => event.preventDefault())
  win.webContents.on('context-menu', (event) => event.preventDefault())
  applyNavigationHardening(win.webContents, rendererDir)

  win.once('ready-to-show', () => win.show())
  void win.loadFile(path.join(rendererDir, 'entries/server-settings/index.html'))
  return win
}
