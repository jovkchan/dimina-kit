import { SimulatorChannel, SimulatorCustomApiChannel, type SimulatorToolbarState } from '../../shared/ipc-channels.js'
import {
  SimulatorAttachNativeSchema,
  SimulatorCustomApiInvokeSchema,
  SimulatorSetDeviceInfoSchema,
  SimulatorSoftReloadSchema,
} from '../../shared/ipc-schemas.js'
// eslint-disable-next-line no-restricted-syntax -- grandfathered(workbench-context): shrink-only
import type { WorkbenchContext } from '../services/workbench-context.js'
import type { Disposable } from '@dimina-kit/electron-deck/main'
import { validate } from '../utils/ipc-schema.js'
import { IpcRegistry } from '../utils/ipc-registry.js'
import { toIpcContextSource, type IpcInput } from '../utils/ipc-context-source.js'

type SimulatorIpcCtx = Pick<
  WorkbenchContext,
  'views' | 'notify' | 'senderPolicy' | 'simulatorApis' | 'bridge'
>

export function registerSimulatorIpc(input: IpcInput<SimulatorIpcCtx>): Disposable {
  return new IpcRegistry(toIpcContextSource(input))
    .handleRouted(SimulatorChannel.AttachNative, (ctx, _e, ...args: unknown[]) => {
      const [simulatorUrl, simWidth] = validate(SimulatorChannel.AttachNative, SimulatorAttachNativeSchema, args)
      return ctx.views.attachNativeSimulator(simulatorUrl, simWidth)
    })
    .handleRouted(SimulatorChannel.SoftReload, (ctx, _e, ...args: unknown[]) => {
      const [simulatorUrl] = validate(SimulatorChannel.SoftReload, SimulatorSoftReloadSchema, args)
      return ctx.views.softReloadNativeSimulator(simulatorUrl)
    })
    .handleRouted(SimulatorChannel.Detach, (ctx) => {
      ctx.views.detachSimulator()
    })
    .handleRouted(SimulatorChannel.SetDetached, (ctx, _e, ...args: unknown[]) => {
      const detached = args[0] === true
      const ok = ctx.views.setSimulatorDetached(detached)
      // 用户点独立窗口的 × 时主进程会自己搬回，那条路径也要让按钮复位，
      // 所以状态以主进程为准、由它推送，而不是渲染层乐观更新。
      ctx.notify.simulatorDetachedChanged(ctx.views.isSimulatorDetached())
      return ok
    })
    .handleRouted(SimulatorChannel.GetToolbarState, (ctx) => ctx.views.getSimulatorToolbarState())
    .handleRouted(SimulatorChannel.GetCurrentPage, (ctx) => ctx.views.getSimulatorCurrentRoute())
    .handleRouted(SimulatorChannel.SetOrientation, (ctx, _e, ...args: unknown[]) => {
      const o = args[0]
      if (o !== 'portrait' && o !== 'landscape') return
      ctx.views.setSimulatorOrientation(o)
    })
    .handleRouted(SimulatorChannel.SetZoom, (ctx, _e, ...args: unknown[]) => {
      const z = args[0]
      if (z === 'auto' || typeof z === 'number') ctx.views.setSimulatorZoom(z)
    })
    .handleRouted(SimulatorChannel.SyncToolbarState, (ctx, _e, ...args: unknown[]) => {
      const patch = args[0]
      if (patch && typeof patch === 'object') {
        ctx.views.syncSimulatorToolbarState(patch as Partial<SimulatorToolbarState>)
      }
    })
    .handleRouted(SimulatorChannel.SetDetachedBounds, (ctx, _e, ...args: unknown[]) => {
      const b = args[0] as { x?: unknown; y?: unknown; width?: unknown; height?: unknown; zoom?: unknown } | undefined
      if (!b) return
      const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
      // Zoom rides along: the detached window measures its own device region and
      // derives the (possibly auto-fit) percentage, and the main-window reconcile
      // path that normally carries `extra.zoom` is skipped while detached.
      const zoom = typeof b.zoom === 'number' && Number.isFinite(b.zoom) && b.zoom > 0
        ? Math.min(400, b.zoom)
        : undefined
      ctx.views.setSimulatorDetachedBounds({
        x: num(b.x),
        y: num(b.y),
        width: Math.max(0, num(b.width)),
        height: Math.max(0, num(b.height)),
      }, zoom)
    })
    .handleRouted(SimulatorChannel.SetDeviceInfo, (ctx, _e, ...args: unknown[]) => {
      const [device] = validate(SimulatorChannel.SetDeviceInfo, SimulatorSetDeviceInfoSchema, args)
      // Cache the selection (rides the next NATIVE_HOST_ENABLED reply for a
      // race-free DeviceShell init) and push DEVICE_CHANGE to the live simulator
      // WCV so the DeviceShell resizes the bezel + re-renders status bar / notch.
      // `setDevice` also pushes `hostEnvUpdate` + `pageResize` to every running
      // service host, so `wx.getSystemInfoSync()` and `Page.onResize` follow
      // the selection without a relaunch.
      ctx.bridge?.setDevice(device)
      // Re-push the CSS env(safe-area-inset-*) override to attached render-host
      // guests so notch-aware page layout updates without a reload.
      ctx.views.reapplySafeArea(device)
    })
    .handleRouted(SimulatorCustomApiChannel.Invoke, (ctx, _e, ...args: unknown[]) => {
      const [name, params] = validate(SimulatorCustomApiChannel.Invoke, SimulatorCustomApiInvokeSchema, args)
      return ctx.simulatorApis.invoke(name, params)
    })
}
