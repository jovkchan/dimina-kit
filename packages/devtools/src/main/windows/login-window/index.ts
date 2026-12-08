import { BrowserWindow } from 'electron'
import path from 'path'
import { mainPreloadPath } from '../../utils/paths.js'
import { themeBg } from '../../utils/theme.js'
import { applyNavigationHardening } from '../navigation-hardening.js'

/**
 * 登录窗口 —— 应用启动时的第一个窗口。
 *
 * 登录成功后由调用方关闭它并打开项目列表窗口；登录失败留在原地显示错误。
 * 尺寸固定且不可最大化：登录页只有两个输入框，放大没有意义。
 */
export function createLoginWindow(rendererDir: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 420,
    height: 520,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    title: '登录',
    backgroundColor: themeBg(),
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      preload: mainPreloadPath,
    },
  })

  // 登录窗口不挂应用菜单：菜单里的「打开项目」「开发工具设置」在登录前都不可用，
  // 留着只会让人以为能点。`setMenu(null)` 只影响本窗口，全局菜单仍归主窗口。
  win.setMenu(null)

  // 禁用右键菜单：登录页没有需要复制/检查的内容，右键只会暴露 DevTools 入口。
  win.webContents.on('context-menu', (event) => event.preventDefault())

  // 与主窗口同一套导航限制：只允许加载 renderer 目录下的 file:// 页面。
  applyNavigationHardening(win.webContents, rendererDir)

  win.once('ready-to-show', () => win.show())
  void win.loadFile(path.join(rendererDir, 'entries/login/index.html'))
  return win
}
