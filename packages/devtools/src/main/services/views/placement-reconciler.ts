import type { BrowserWindow, WebContentsView } from 'electron'
import * as layout from '../layout/index.js'
import { reconcile, createInitialState } from '@dimina-kit/electron-deck/layout'
import type {
  ActualView,
  DesiredView,
  PlacementSnapshot,
} from '@dimina-kit/electron-deck/layout'
import { applyViewOps, type ViewOpTarget } from './apply-view-ops.js'
import { createNativeViewTreeHost } from './native-view-tree.js'
import type { DevtoolsExtra } from '../../../shared/view-ids.js'
import type { ViewManagerContext } from './view-manager.js'

/**
 * The per-view wiring the reconciler needs to converge the main-process view
 * tree. Each view domain registers exactly one slot; the reconciler owns no
 * view references itself, so the domain's own `let viewRef` stays the single
 * source of truth (the slot exposes accessors into it, never a copy).
 */
export interface ViewSlot {
  /** The live WebContentsView for this slot, or null when not yet created. */
  getView(): WebContentsView | null
  /**
   * When true, force the desired placement to hidden — the view-creation site
   * has not produced the WCV yet, so the reconciler must never record an attach
   * that addChildView can't perform. The creation site calls `reconcileNow()`
   * to re-open the gate.
   */
  gateHidden?(): boolean
  /** Lazily create the view on attach (host-toolbar); used instead of getView. */
  ensureView?(): WebContentsView | null
  /** Domain-specific setBounds (simulator zoom rides here). */
  applyBounds?(
    view: WebContentsView,
    bounds: layout.Bounds,
    extra: DevtoolsExtra | undefined,
  ): void
  /**
   * Create the lazily-built view BEFORE reconcile when its desired placement is
   * visible, so the setBounds op — which the core emits before attach — lands
   * on a live view rather than a not-yet-created one.
   */
  ensureLazy?(desired: DesiredView<DevtoolsExtra> | undefined): void
}

/**
 * Level-triggered placement reconciler (docs/view-placement-reconciler.md). The
 * renderer publishes a window-level snapshot into `baseDesired`;
 * settings/popover are main-owned and live in `overlayDesired`. Any change
 * merges the two, runs the pure reconcile core, and applies the ordered ops
 * through `viewTarget`. `epochCounter` is a single monotonic tick — main is the
 * only (serial) reconcile caller, so the core's stale-epoch guard passes by
 * construction; `rendererGeneration` is the high-water mark that drives both
 * the reset on a genuinely newer generation and the hard rejection of a
 * snapshot from behind it (see `setPlacementSnapshot`).
 */
export interface PlacementReconciler {
  registerView(viewId: string, slot: ViewSlot): void
  reconcileNow(): void
  /**
   * Apply the renderer's window-level placement snapshot — the single source of
   * truth for every managed native view's bounds/visibility/z-order.
   */
  setPlacementSnapshot(snapshot: PlacementSnapshot<DevtoolsExtra>): void
  /** Size a detached view for renderer-side intrinsic measurement. */
  prepareView(viewId: string, view: WebContentsView, bounds: layout.Bounds): void
  /** Detach and close one concrete view instance through the native-tree owner. */
  destroyView(viewId: string, view: WebContentsView | null): void
  /**
   * 把某个 view 搬到另一个窗口（模拟器「独立窗口」）。
   *
   * 只换父窗口，不重建 WebContents —— 模拟器的页面栈 / 表单 / 滚动位置全部保留。
   * 搬完后调用方需要重新 `reconcileNow()`，让 bounds 按新窗口的坐标系重算。
   */
  rehomeView(viewId: string, target: BrowserWindow): boolean
  /**
   * Point ONE view at a different host window without disturbing any other
   * view's attach bookkeeping. A live instance is moved; otherwise only the
   * recorded host changes, so the next attach lands in `target`.
   *
   * Used by the device-picker overlay: while the simulator lives in its own
   * window the picker must open THERE (over the simulator WCV), not in the
   * project window the user is not looking at.
   */
  setViewHost(viewId: string, target: BrowserWindow): void
  /** 当前宿主窗口（默认主窗口；模拟器独立后是那个独立窗口）。 */
  hostWindow(): BrowserWindow
  /**
   * 把某个 view 标记为「由外部窗口接管」。
   *
   * 被接管的 view 不再参与本 reconciler 的 reconcile —— 否则渲染层每帧推送的
   * placement 快照（坐标属于主窗口）会不断覆盖独立窗口里设好的 bounds。
   * 传 null 解除接管，下一次 reconcile 会按快照重新挂回主窗口。
   */
  setDetachedView(viewId: string, detached: boolean): void
  /** 该 view 当前是否被外部窗口接管。 */
  isDetachedView(viewId: string): boolean
  setBaseDesired(viewId: string, desired: DesiredView<DevtoolsExtra>): void
  deleteBaseDesired(viewId: string): void
  setOverlayDesired(viewId: string, desired: DesiredView<DevtoolsExtra>): void
  deleteOverlayDesired(viewId: string): void
  hasOverlayDesired(viewId: string): boolean
  /**
   * Hand out a fresh generation seed for a renderer bootstrap (see
   * renderer-placement-generation.ts). Strictly exceeds both the current
   * high-water mark (`rendererGeneration`, which a full renderer reload does
   * NOT reset — this reconciler lives in the long-lived main process) and
   * every previously allocated seed, so a reload that races ahead of its own
   * previous session's accepted snapshots can never be handed a value that
   * `setPlacementSnapshot` would reject as stale.
   */
  allocateGeneration(): number
}

export function createPlacementReconciler(ctx: ViewManagerContext): PlacementReconciler {
  let placementState = createInitialState<DevtoolsExtra>()
  let epochCounter = 0
  let rendererGeneration = 0
  let allocatedGeneration = 0
  const appliedActual = new Map<string, ActualView<DevtoolsExtra>>()
  const baseDesired = new Map<string, DesiredView<DevtoolsExtra>>()
  const overlayDesired = new Map<string, DesiredView<DevtoolsExtra>>()
  const slots = new Map<string, ViewSlot>()
  // 被独立窗口接管的 view。它们不参与 reconcile —— 见 setDetachedView 的说明。
  const detachedViews = new Set<string>()

  // Sole owner of the main window's native child tree. Every attach, detach,
  // reorder and hard destroy passes through this ledger-backed adapter.
  const contentViewHost = createNativeViewTreeHost(ctx, slots)

  function gateReadiness(v: DesiredView<DevtoolsExtra>): DesiredView<DevtoolsExtra> {
    const slot = slots.get(v.viewId)
    if (slot?.gateHidden?.()) return { ...v, placement: { visible: false } }
    return v
  }

  const viewTarget: ViewOpTarget = {
    attach(viewId): void {
      if (ctx.windows.mainWindow.isDestroyed()) return
      const slot = slots.get(viewId)
      if (!slot) return
      const view = slot.ensureView ? slot.ensureView() : slot.getView()
      if (!view) return
      if (!contentViewHost.addChildView({ id: viewId })) return
      const previous = appliedActual.get(viewId)
      appliedActual.set(viewId, {
        attached: true,
        visible: true,
        bounds: previous?.bounds,
        extra: previous?.extra,
      })
    },
    detach(viewId): void {
      if (!contentViewHost.removeChildView({ id: viewId })) return
      appliedActual.delete(viewId)
    },
    setBounds(viewId, bounds, extra): void {
      const slot = slots.get(viewId)
      const view = slot?.getView() ?? null
      if (!view || view.webContents.isDestroyed()) return
      try {
        if (slot?.applyBounds) slot.applyBounds(view, bounds, extra)
        else view.setBounds(bounds)
      } catch {
        return
      }
      const previous = appliedActual.get(viewId)
      appliedActual.set(viewId, {
        attached: previous?.attached ?? false,
        visible: previous?.visible ?? false,
        bounds,
        extra,
      })
    },
    setVisible(viewId, visible): void {
      const view = slots.get(viewId)?.getView() ?? null
      if (!view || view.webContents.isDestroyed()) return
      try { view.setVisible(visible) } catch { return }
      const previous = appliedActual.get(viewId)
      if (!previous) return
      appliedActual.set(viewId, { ...previous, visible })
    },
    reorder(order): void {
      // A single attached view is already in place — nothing to reorder.
      if (order.length <= 1 || ctx.windows.mainWindow.isDestroyed()) return
      for (const viewId of order) contentViewHost.addChildView({ id: viewId })
    },  }

  // Create the lazily-built views (host-toolbar, workbench) BEFORE reconcile so
  // the setBounds op — which the core emits before attach — lands on a live view
  // rather than a not-yet-created one.
  function ensureLazyViews(): void {
    for (const [viewId, slot] of slots) {
      slot.ensureLazy?.(baseDesired.get(viewId))
    }
  }

  function cloneAppliedActual(): Map<string, ActualView<DevtoolsExtra>> {
    return new Map([...appliedActual].map(([viewId, actual]) => [viewId, { ...actual }]))
  }

  function reconcileNow(): void {
    ensureLazyViews()
    const views: DesiredView<DevtoolsExtra>[] = []
    for (const v of baseDesired.values()) {
      // 被独立窗口接管的 view 完全跳过：它的 bounds 由那个窗口自己管，
      // 主窗口的坐标对它没有意义。
      if (detachedViews.has(v.viewId)) continue
      views.push(gateReadiness(v))
    }
    for (const v of overlayDesired.values()) views.push(v)
    placementState = { ...placementState, actual: cloneAppliedActual() }
    const result = reconcile(placementState, {
      generation: rendererGeneration,
      epoch: ++epochCounter,
      views,
    })
    placementState = result.state
    applyViewOps(result.ops, viewTarget)
    // The planner's next state is optimistic. Keep only desired/epoch metadata;
    // appliedActual is updated by successful native effects above.
    placementState = { ...placementState, actual: cloneAppliedActual() }
  }

  function setPlacementSnapshot(snapshot: PlacementSnapshot<DevtoolsExtra>): void {
    // Hard reject a snapshot from BEHIND the current high-water mark — a
    // complete no-op, touching neither `rendererGeneration` nor
    // `baseDesired`. The renderer hands out one shared, strictly monotonic
    // sequence across every screen (see renderer-placement-generation.ts),
    // so under normal operation a lower generation can only be a LATE
    // arrival from an already-superseded source (e.g. a dead screen's
    // delayed `dispose()` empty-snapshot flush racing a successor screen's
    // mount). The previous version of this guard clamped
    // `rendererGeneration` to never regress but still unconditionally
    // applied the stale snapshot's CONTENT into `baseDesired` under the
    // clamped (i.e. current) generation number — which defeated the
    // reconcile core's own generation-regression guard
    // (placement-reconcile.ts: `snapshot.generation < prev.generation`) by
    // never letting it see the snapshot's real, lower generation. That let a
    // dead screen's stale/empty view list silently overwrite a currently
    // active screen's real views. Dropping it here, before it ever reaches
    // `baseDesired`, is what actually gives the stale snapshot zero side
    // effects.
    if (snapshot.generation < rendererGeneration) {
      console.warn(
        `[placement-reconciler] snapshot generation ${snapshot.generation} is behind the current ${rendererGeneration}; dropping without applying its content`,
      )
      return
    }
    rendererGeneration = snapshot.generation
    baseDesired.clear()
    for (const v of snapshot.views) baseDesired.set(v.viewId, v)
    reconcileNow()
  }

  return {
    registerView: (viewId, slot) => { slots.set(viewId, slot) },
    reconcileNow,
    setPlacementSnapshot,
    prepareView: (viewId, view, bounds) => {
      if (slots.get(viewId)?.getView() !== view || view.webContents.isDestroyed()) return
      try { view.setBounds(bounds) } catch { return }
      appliedActual.set(viewId, { attached: false, visible: false, bounds })
    },
    destroyView: (viewId, view) => {
      contentViewHost.destroyView(viewId, view)
      appliedActual.delete(viewId)
      placementState.actual.delete(viewId)
    },
    rehomeView: (viewId, target) => {
      const ok = contentViewHost.rehome(viewId, target)
      if (ok) {
        // 换了宿主窗口，之前记录的 bounds 属于旧窗口坐标系，必须作废，
        // 否则下一次 reconcile 会拿旧坐标去 setBounds。
        //
        // 同时清掉**所有** view 的 applied 记录：`removeChildView` 只摘掉了
        // 被搬走的那个，但主窗口里其它 view（editor / console）的 visible /
        // attached 状态在账本里还是旧值，reconcile 会认为它们「已经挂好且
        // 可见」而跳过 attach / setVisible —— 表现为编辑器区域一片空白。
        // 清空后 reconcile 会按 desired 重新 attach + setVisible + setBounds。
        appliedActual.clear()
        placementState.actual.clear()
      }
      return ok
    },
    setViewHost: (viewId, target) => {
      const view = slots.get(viewId)?.getView() ?? null
      if (view && !view.webContents.isDestroyed()) {
        // A live instance: move it. Unlike `rehomeView` this keeps the other
        // views' `appliedActual` intact — nothing else changed window, and
        // wiping the table would force a needless re-attach of every view.
        if (contentViewHost.rehome(viewId, target)) {
          appliedActual.delete(viewId)
          placementState.actual.delete(viewId)
        }
        return
      }
      // No instance yet: the next attach must land in `target`.
      contentViewHost.setHost(viewId, target)
    },
    hostWindow: () => contentViewHost.hostWindow(),
    setDetachedView: (viewId, detached) => {
      if (detached) {
        detachedViews.add(viewId)
        // 从「已应用」账本里摘掉：它现在挂在另一个窗口，主窗口的账本不该再
        // 认为它在这里，否则解除接管时 reconcile 会以为已经挂好而跳过 attach。
        appliedActual.delete(viewId)
        placementState.actual.delete(viewId)
      } else {
        detachedViews.delete(viewId)
      }
    },
    isDetachedView: (viewId) => detachedViews.has(viewId),
    setBaseDesired: (viewId, desired) => { baseDesired.set(viewId, desired) },
    deleteBaseDesired: (viewId) => { baseDesired.delete(viewId) },
    setOverlayDesired: (viewId, desired) => { overlayDesired.set(viewId, desired) },
    deleteOverlayDesired: (viewId) => { overlayDesired.delete(viewId) },
    hasOverlayDesired: (viewId) => overlayDesired.has(viewId),
    allocateGeneration: () => {
      allocatedGeneration = Math.max(allocatedGeneration, rendererGeneration) + 1
      return allocatedGeneration
    },
  }
}
