import type { BrowserWindow, WebContentsView } from 'electron'
import type { ViewSlot } from './placement-reconciler.js'

/**
 * Single native child-tree owner for devtools. It resolves the current concrete
 * instance dynamically because a stable viewId may be rebuilt, and updates its
 * order ledger only after the corresponding Electron call succeeds.
 */
interface NativeViewRef { readonly id: string }

export interface NativeViewTreeHost {
  addChildView(ref: NativeViewRef): boolean
  removeChildView(ref: NativeViewRef): boolean
  readonly isDestroyed: boolean
  children(): readonly NativeViewRef[]
  /** Detach and close a concrete instance, then remove it from the ledger. */
  destroyView(viewId: string, view: WebContentsView | null): void
  /**
   * 把某个 view 从当前宿主窗口搬到另一个窗口（独立窗口 / 收回）。
   *
   * 只做 `removeChildView` + `addChildView`，**不碰 webContents** —— 这正是
   * 「独立窗口」能保留模拟器运行状态（页面栈、表单、滚动位置）的原因：
   * WebContents 是同一个对象，只是换了父窗口。
   *
   * 返回 false 表示该 view 当前没有挂载（或目标窗口已销毁），调用方应保持原状。
   */
  rehome(viewId: string, target: BrowserWindow): boolean
  /**
   * Record `viewId`'s host window WITHOUT moving anything.
   *
   * Used when a view must be created in a specific window (the device picker
   * opening over the detached simulator window): the next attach lands there
   * even though no instance exists yet.
   */
  setHost(viewId: string, target: BrowserWindow): void
  /** 当前宿主窗口（默认主窗口，独立窗口模式下是那个独立窗口）。 */
  hostWindow(): BrowserWindow
}

export function createNativeViewTreeHost(
  ctx: { windows: { mainWindow: BrowserWindow } },
  slots: Map<string, ViewSlot>,
): NativeViewTreeHost {
  const order: string[] = []
  const mounted = new Map<string, WebContentsView>()
  /**
   * 每个 view 各自的宿主窗口。
   *
   * 必须是 per-view 而不是一个全局 `host`：模拟器被弹出到独立窗口时，编辑器 /
   * DevTools / 工具栏仍然留在主窗口。用一个全局变量会让 `rehome` 把**所有**
   * view 的宿主一起改掉，于是切编辑器时它出现在独立窗口里。
   *
   * 没有条目的 view 默认挂在主窗口。
   */
  const viewHosts = new Map<string, BrowserWindow>()

  function hostOf(viewId: string): BrowserWindow {
    const h = viewHosts.get(viewId)
    if (h && !h.isDestroyed()) return h
    return ctx.windows.mainWindow
  }

  function resolve(id: string): WebContentsView | null {
    return slots.get(id)?.getView() ?? null
  }

  return {
    addChildView(ref: NativeViewRef): boolean {
      const view = resolve(ref.id)
      const win = hostOf(ref.id)
      if (!view || view.webContents.isDestroyed() || win.isDestroyed()) return false
      try {
        win.contentView.addChildView(view)
      } catch {
        return false
      }
      const i = order.indexOf(ref.id)
      if (i >= 0) order.splice(i, 1)
      order.push(ref.id)
      mounted.set(ref.id, view)
      return true
    },
    removeChildView(ref: NativeViewRef): boolean {
      const view = mounted.get(ref.id) ?? null
      const win = hostOf(ref.id)
      if (!view || win.isDestroyed()) return false
      try {
        win.contentView.removeChildView(view)
      } catch {
        return false
      }
      const i = order.indexOf(ref.id)
      if (i >= 0) order.splice(i, 1)
      mounted.delete(ref.id)
      return true
    },
    get isDestroyed() {
      return ctx.windows.mainWindow.isDestroyed()
    },
    children: () => order.map((id) => ({ id })),
    destroyView(viewId: string, view: WebContentsView | null): void {
      const isMountedInstance = view !== null && mounted.get(viewId) === view
      const win = hostOf(viewId)
      if (view && !win.isDestroyed()) {
        try { win.contentView.removeChildView(view) } catch { /* detached */ }
      }
      if (isMountedInstance) {
        const i = order.indexOf(viewId)
        if (i >= 0) order.splice(i, 1)
        mounted.delete(viewId)
      }
      viewHosts.delete(viewId)
      if (view) {
        try {
          if (!view.webContents.isDestroyed()) view.webContents.close()
        } catch { /* destroyed concurrently */ }
      }
    },
    rehome(viewId: string, target: BrowserWindow): boolean {
      const view = mounted.get(viewId) ?? resolve(viewId)
      if (!view || view.webContents.isDestroyed() || target.isDestroyed()) return false
      const from = hostOf(viewId)
      // 先从旧宿主摘下（可能本来就没挂），再挂到新宿主。两步都容错：
      // 旧宿主已销毁时 removeChildView 会抛，忽略即可 —— 目标窗口才是结果。
      if (!from.isDestroyed()) {
        try { from.contentView.removeChildView(view) } catch { /* already detached */ }
      }
      try {
        target.contentView.addChildView(view)
      } catch {
        return false
      }
      // 只改这一个 view 的宿主 —— 其它 view 留在原窗口。
      viewHosts.set(viewId, target)
      // 只把被搬走的这个 view 从 order 里摘掉，**不要清空整个 order**：
      // order 是主窗口的 z-order 账本，清空会让其它 view（editor / console）
      // 的层级关系丢失，下一次 addChildView 时它们可能被排到错误的位置，
      // 表现为「编辑器被调试面板盖住」。
      const i = order.indexOf(viewId)
      if (i >= 0) order.splice(i, 1)
      mounted.set(viewId, view)
      return true
    },
    setHost(viewId: string, target: BrowserWindow): void {
      if (target.isDestroyed()) return
      viewHosts.set(viewId, target)
    },
    hostWindow: () => ctx.windows.mainWindow,
  }
}
