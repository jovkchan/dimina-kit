import { BrowserWindow } from 'electron'
import path from 'path'
import { mainPreloadPath } from '../../utils/paths.js'
import { simDeskBg } from '../../utils/theme.js'
import { applyNavigationHardening } from '../navigation-hardening.js'

/** 独立窗口顶部工具栏的高度（与主窗口 HEADER_H 一致）。 */
export const SIMULATOR_TOOLBAR_H = 40

/**
 * 模拟器「独立窗口」。
 *
 * 窗口加载 `entries/simulator-toolbar` —— 那是**完整的**模拟器面板（工具栏 +
 * 设备区 + 底部路径栏），复用主窗口同一个 `SimulatorPanel` 组件。所以弹出后
 * 看到的是完整界面，而不是一个光秃秃的设备。
 *
 * 设备区本身是空占位：真正的模拟器是主进程的 WebContentsView，由
 * `native-simulator-view.ts` 的 `rehome` 搬进这个窗口，铺在占位区上。
 * 模拟器 WCV 是同一个 WebContents，所以页面栈 / 表单 / 滚动位置全部保留。
 */
export function createSimulatorWindow(
  parent: BrowserWindow | null,
  rendererDir: string,
): BrowserWindow {
  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 480,
    minHeight: 360,
    title: '模拟器',
    backgroundColor: simDeskBg(),
    // 独立窗口的意义就是能挪到另一块屏幕 / 并排看，所以不设 parent。
    // （设了 parent 在 Windows 上会变成「始终置顶于父窗口」，反而碍事。）
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      preload: mainPreloadPath,
    },
  })

  applyNavigationHardening(win.webContents, rendererDir)
  void win.loadFile(path.join(rendererDir, 'entries/simulator-toolbar/index.html'))
  win.once('ready-to-show', () => win.show())
  return win
}

