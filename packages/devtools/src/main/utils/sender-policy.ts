import type { WebContents } from 'electron'
// eslint-disable-next-line no-restricted-syntax -- grandfathered(workbench-context): shrink-only
import type { WorkbenchContext } from '../services/workbench-context.js'
import { isGitPanelSender } from '../windows/git-panel-window/index.js'
import type { SenderPolicy } from './ipc-registry.js'

/**
 * Default workbench sender white-list.
 *
 * An IPC message is accepted only when its `event.sender` matches one of
 * the WebContents the main process itself created and trusts:
 * - the main window's renderer
 * - the optional workbench settings BrowserWindow's renderer (when open)
 * - the settings overlay view (when open)
 * - the popover and tooltip overlay views (when open)
 *
 * The simulator webview is intentionally NOT on this list. Anything it
 * needs from main (currently just the custom-apis bridge — see
 * `installCustomApisBridge` in `src/preload/runtime/custom-apis.ts`) reaches
 * the host without being white-listed here via the native-host path:
 * the simulator is a top-level WebContentsView (no embedder), and its
 * custom-api traffic is dispatched by a `ctx.simulatorApis`-backed
 * `ipcMain.on` listener bound to that exact simWc in view-manager
 * `attachNativeCustomApiBridge` — it gates on the precise sender id rather
 * than this white-list. (Historically a `<webview>` simulator proxied through
 * the trusted main-window renderer via `ipcRenderer.sendToHost` + `<webview>.send`;
 * that renderer-proxied path no longer exists — native-host is the sole runtime.)
 * Keeping the guest off this list contains the blast radius if the
 * simulator content is ever compromised.
 *
 * Host-owned BrowserWindows registered via `instance.registerTrustedWindow`
 * are additionally accepted via `ctx.trustedWindowSenderIds`.
 *
 * Any other sender — including a stale/destroyed sender or an unknown
 * iframe — is rejected.
 */
export function createWorkbenchSenderPolicy(
  ctx: Pick<WorkbenchContext, 'windows' | 'views' | 'trustedWindowSenderIds'>,
): SenderPolicy {
  const ownsSender = createWorkbenchOwnedSenderCheck(ctx)
  return (sender: WebContents) => {
    if (ownsSender(sender)) return true
    if (sender.isDestroyed()) return false
    // Host-registered trusted windows (registerTrustedWindow). The map is
    // app-wide, so this is the one accepted sender no single context owns.
    return ctx.trustedWindowSenderIds.has(sender.id)
  }
}
/**
 * The senders this context structurally OWNS: its own main-window renderer,
 * its own settings window and the overlay views mounted inside it. Deliberately
 * excludes `trustedWindowSenderIds` — that map is shared by the whole app, so
 * every context would claim the same host window and ownership would stop being
 * unique. `createWindowContextRouter` routes on this check first for exactly
 * that reason.
 */
export function createWorkbenchOwnedSenderCheck(
  ctx: Pick<WorkbenchContext, 'windows' | 'views'>,
): SenderPolicy {
  return (sender: WebContents) => {
    if (sender.isDestroyed()) return false

    // Main window renderer
    if (ctx.windows.isMainSender(sender.id)) return true

    // 版本控制浮层窗口：它属于创建它的项目窗口上下文（headless 独立窗口），
    // 所以 resolve() 与 policy 都要认它 —— 少了这一条，浮层里的 `git:*` 会在
    // router.resolve() 阶段就返回 null，被 IpcRegistry 以 sender rejected 拒掉。
    if (isGitPanelSender(sender.id)) return true

    // Standalone settings BrowserWindow renderer
    if (ctx.windows.isSettingsWindowSender(sender.id)) return true

    // Settings overlay view (mounted inside the main window)
    const settingsViewId = ctx.views.getSettingsWebContentsId()
    if (settingsViewId != null && sender.id === settingsViewId) return true

    // Popover overlay view
    const popoverViewId = ctx.views.getPopoverWebContentsId()
    if (popoverViewId != null && sender.id === popoverViewId) return true

    // Tooltip overlay view. It loads only the bundled local renderer and needs
    // the shared overlay-ready + intrinsic-measurement channels.
    const tooltipViewId = ctx.views.getTooltipWebContentsId()
    if (tooltipViewId != null && sender.id === tooltipViewId) return true

    // Project-create-dialog overlay view. Devtools-owned bundled renderer
    // (the WCV that replaced the Radix DOM-portal dialog), same trust level
    // as settings/popover/tooltip.
    const projectCreateDialogViewId = ctx.views.getProjectCreateDialogWebContentsId()
    if (projectCreateDialogViewId != null && sender.id === projectCreateDialogViewId) return true

    // Update-available overlay view. Same devtools-owned trust level.
    const updateDialogViewId = ctx.views.getUpdateDialogWebContentsId()
    if (updateDialogViewId != null && sender.id === updateDialogViewId) return true

    // Device-picker overlay view. Same devtools-owned trust level — the
    // simulator toolbar's device selector, moved out of the main renderer's
    // DOM so the simulator WCV can't occlude it.
    const devicePickerViewId = ctx.views.getDevicePickerWebContentsId()
    if (devicePickerViewId != null && sender.id === devicePickerViewId) return true

    // 一键上传对话框 overlay view。同样是 devtools 自己打包的本地页面。
    const quickUploadViewId = ctx.views.getQuickUploadDialogWebContentsId()
    if (quickUploadViewId != null && sender.id === quickUploadViewId) return true

    // 模拟器独立窗口。它加载的是 devtools 自己的 `entries/simulator-toolbar`
    // 页面（完整模拟器面板），需要读工具栏状态、改方向 / 缩放、收回模拟器。
    // 与 settings / popover 同一信任级别 —— 都是 devtools 打包的本地页面。
    const simulatorWindowId = ctx.views.getSimulatorWindowWebContentsId?.()
    if (simulatorWindowId != null && sender.id === simulatorWindowId) return true

    // 版本控制浮层窗口：独立 BrowserWindow（盖住工具栏那行、向下展开）。
    // 只承认本进程创建的浮层窗口，不动其它窗口的权限。
    if (isGitPanelSender(sender.id)) return true

    // The host-toolbar overlay is DELIBERATELY NOT trusted here. The host loads
    // arbitrary content into it, so granting it the global white-list would open
    // all ~72 IpcRegistry channels to that content. Its one channel (the reverse
    // size-advertiser) is instead a raw `ipcMain.on` gated on its exact wc id in
    // `registerViewsIpc` — same blast-radius containment as the simulator guest.

    // The simulator (a top-level WebContentsView under native-host) is also
    // DELIBERATELY off this white-list; its custom-api traffic is gated on the
    // exact simWc id elsewhere (see file header). There is no longer a
    // renderer-proxied <webview> simulator path.

    return false
  }
}
