/**
 * 版本控制浮层：贴在项目窗口顶部、向下展开的面板（不可拖动，关闭即消失）。
 *
 * 为什么是独立 BrowserWindow 而不是工作台里的 div：工作台的编辑器和模拟器是原生
 * WebContentsView，永远画在页面 DOM 之上，页面内的浮层会被整块盖住。一个
 * `frame:false` 的子窗口在视觉上与"盖上来的一层"一致，又不受 WCV 合成顺序影响。
 *
 * 定位：顶边 = 父窗口内容区上沿（也就是工作台工具栏那一行），宽度铺满，高度约
 * 内容区 60%。每个项目窗口一个实例，重复打开只换目标并聚焦。
 */
import { BrowserWindow } from 'electron'
import path from 'path'
import { mainPreloadPath } from '../../utils/paths.js'
import { themeBg } from '../../utils/theme.js'
import { applyNavigationHardening } from '../navigation-hardening.js'

export interface GitPanelTarget {
  dirPath: string
  appId?: string
  name?: string
}

/** 面板占内容区高度的比例（其余部分是遮罩）。 */
export const GIT_PANEL_HEIGHT_RATIO = 0.9

const instances = new WeakMap<BrowserWindow, BrowserWindow>()
/** 当前所有打开的浮层窗口（关闭时不依赖"是哪个 context 处理的请求"）。 */
const openWindows = new Set<BrowserWindow>()

/**
 * 浮层窗口的 webContents id 集合。
 *
 * 主进程的 sender policy 只信任"自己拥有的"发送者（主窗口、设置窗口、各个 overlay
 * 视图）。浮层是独立 BrowserWindow，不在那个名单里，导致面板里所有 `git:*` 调用被
 * 拒（日志：`IPC sender rejected`）。这里暴露一个精确的判定：只有本模块创建的浮层
 * 窗口才被认可，不扩大任何其它窗口的权限。
 */
const trustedWebContents = new Set<number>()

export function isGitPanelSender(webContentsId: number): boolean {
  return trustedWebContents.has(webContentsId)
}

function boundsFor(parent: BrowserWindow) {
  // 窗口铺满整个内容区：页面里再画遮罩 + 90% 高的面板。这样遮罩能盖住编辑器/
  // 模拟器（它们是原生 WCV，页面内的 div 盖不住，但**另一个窗口**可以）。
  const area = parent.getContentBounds()
  return { x: area.x, y: area.y, width: area.width, height: area.height }
}

function pageUrl(rendererDir: string, target: GitPanelTarget): string {
  const query = new URLSearchParams({ dirPath: target.dirPath })
  if (target.appId) query.set('appId', target.appId)
  if (target.name) query.set('name', target.name)
  const filePath = path.join(rendererDir, 'entries/git-panel/index.html').replace(/\\/g, '/')
  return `file:///${filePath.replace(/^\/+/, '')}?${query.toString()}`
}

export function openGitPanelWindow(
  parent: BrowserWindow,
  rendererDir: string,
  target: GitPanelTarget,
): BrowserWindow {
  const existing = instances.get(parent)
  if (existing && !existing.isDestroyed()) {
    existing.setBounds(boundsFor(parent))
    // 换项目时要换目标：重新加载比在页面里做同步简单，也不会留下旧状态。
    void existing.loadURL(pageUrl(rendererDir, target))
    existing.show()
    existing.focus()
    return existing
  }

  const win = new BrowserWindow({
    ...boundsFor(parent),
    parent,
    frame: false,
    movable: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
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
  win.webContents.on('context-menu', (event) => event.preventDefault())
  applyNavigationHardening(win.webContents, rendererDir)

  // 父窗口移动/缩放时跟随，避免浮层脱位。父窗口先销毁时不再计算 bounds。
  const follow = () => {
    if (win.isDestroyed() || parent.isDestroyed()) return
    win.setBounds(boundsFor(parent))
  }
  parent.on('move', follow)
  parent.on('resize', follow)

  // webContents id 必须在窗口销毁**之前**取好：'closed' 触发时 webContents 已经
  // 一起销毁，再读 `win.webContents.id` 会抛 "Object has been destroyed"（主进程
  // 未捕获异常弹窗）。
  const wcId = win.webContents.id
  trustedWebContents.add(wcId)
  openWindows.add(win)
  instances.set(parent, win)

  win.on('closed', () => {
    trustedWebContents.delete(wcId)
    openWindows.delete(win)
    if (!parent.isDestroyed()) {
      parent.off('move', follow)
      parent.off('resize', follow)
    }
    if (instances.get(parent) === win) instances.delete(parent)
  })

  win.once('ready-to-show', () => win.show())
  void win.loadURL(pageUrl(rendererDir, target))
  return win
}

export function closeGitPanelWindow(): void {
  // 不按父窗口查：`git:setPanelVisible` 可能由**另一个**窗口的 context 处理
  // （router 解析到谁取决于注册顺序），按父窗口找实例会找不到而使"关闭"无效。
  // 浮层本来就是"全局最多这几个"，直接全关，行为可预期。
  // 先快照再关：`close()` 会同步触发 'closed'，边遍历边删会漏掉后面的窗口。
  for (const win of [...openWindows]) {
    if (!win.isDestroyed()) win.close()
  }
  openWindows.clear()
}
