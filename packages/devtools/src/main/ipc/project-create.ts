import type { WorkbenchModule } from '../services/module.js'
import type { ViewManager } from '../services/views/view-manager.js'
import type { RendererNotifier } from '../services/notifications/renderer-notifier.js'
import { ProjectCreateChannel } from '../../shared/ipc-channels-overlays.js'
import { ProjectCreateShowSchema, ProjectCreateSubmitSchema } from '../../shared/ipc-schemas.js'
import type { Disposable } from '@dimina-kit/electron-deck/main'
import { validate } from '../utils/ipc-schema.js'
import { IpcRegistry, type SenderPolicy } from '../utils/ipc-registry.js'
import { toIpcContextSource, type IpcInput } from '../utils/ipc-context-source.js'

/** Module-local narrow deps — deliberately NOT `Pick<WorkbenchContext, ...>`
 * (the gate in eslint.config.* is shrink-only; see its message). */
export interface ProjectCreateIpcDeps {
  views: Pick<ViewManager, 'showProjectCreateDialog' | 'hideProjectCreateDialog'>
  notify: Pick<RendererNotifier, 'projectCreateSubmitted' | 'projectCreateFailed'>
  senderPolicy?: SenderPolicy
}

export function registerProjectCreateIpc(input: IpcInput<ProjectCreateIpcDeps>): Disposable {
  return new IpcRegistry(toIpcContextSource(input))
    .onRouted(ProjectCreateChannel.Show, (ctx, _event, ...args: unknown[]) => {
      const [data] = validate(ProjectCreateChannel.Show, ProjectCreateShowSchema, args)
      ctx.views.showProjectCreateDialog(data)
    })
    .onRouted(ProjectCreateChannel.Cancel, (ctx) => {
      ctx.views.hideProjectCreateDialog()
    })
    .onRouted(ProjectCreateChannel.Submit, (ctx, _event, ...args: unknown[]) => {
      // 校验失败必须让用户看见：`onRouted` 走的是 `ipcMain.on`，抛错只会进主进程
      // 日志，渲染层永远收不到 —— 表现就是"点创建后对话框消失、界面卡住、没有任何
      // 请求"。这里自己校验，失败时把原因推回列表页显示。
      let payload: { name: string; parentDir: string; templateId: string }
      try {
        const [input] = validate(ProjectCreateChannel.Submit, ProjectCreateSubmitSchema, args)
        payload = input
      } catch (err) {
        ctx.views.hideProjectCreateDialog()
        ctx.notify.projectCreateFailed(err instanceof Error ? err.message : String(err))
        return
      }
      ctx.views.hideProjectCreateDialog()
      ctx.notify.projectCreateSubmitted(payload)
    })
  // OverlayChannel.Ready is registered once, in tooltip.ts — every overlay
  // renderer (this one included) funnels readiness through that single
  // listener, so a second registration here would double-fire markOverlayReady.
}

export const projectCreateModule: WorkbenchModule = {
  setup: (ctx) => registerProjectCreateIpc(ctx),
}
