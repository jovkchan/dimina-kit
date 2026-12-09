/**
 * 一键上传对话框的 IPC 边界。
 *
 * 为什么是原生 overlay 面板而不是工作台里的 DOM 弹窗：工作台的编辑器和模拟器是
 * 原生 WebContentsView，永远画在页面 DOM 之上 —— DOM 弹窗会被整块盖住，用户看到
 * 的就是"点了按钮没有弹窗"。project-create / device-picker 当初也是因此改成
 * overlay 面板，这里沿用同一套。
 *
 * 上传本身在主进程执行（暂存 → 提交 → 推送 → 发布），所以对话框能一直开着显示
 * 失败原因，用户改完版本号可以直接重试，而不是关掉之后才在别处看到报错。
 */
import type { WorkbenchModule } from '../services/module.js'
import type { ViewManager } from '../services/views/view-manager.js'
import type { RendererNotifier } from '../services/notifications/renderer-notifier.js'
import { QuickUploadChannel } from '../../shared/ipc-channels-overlays.js'
import { QuickUploadShowSchema, QuickUploadSubmitSchema } from '../../shared/ipc-schemas.js'
import type { Disposable } from '@dimina-kit/electron-deck/main'
import { BrowserWindow, type WebContents } from 'electron'
import { validate } from '../utils/ipc-schema.js'
import { IpcRegistry, type SenderPolicy } from '../utils/ipc-registry.js'
import { toIpcContextSource, type IpcInput } from '../utils/ipc-context-source.js'
import { quickUpload } from '../services/git/quick-upload.js'
import { createMpsAppCreator } from '../services/mps/index.js'

/** Module-local narrow deps — deliberately NOT `Pick<WorkbenchContext, ...>`. */
export interface QuickUploadIpcDeps {
  views: Pick<ViewManager, 'showQuickUploadDialog' | 'hideQuickUploadDialog'>
  notify: Pick<RendererNotifier, 'quickUploadInit' | 'quickUploadFailed' | 'quickUploadDone'>
  senderPolicy?: SenderPolicy
  /** 登录会话：提交作者 = 当前用户；触发服务端编译要用会话 token。 */
  auth?: {
    current(): {
      token: string
      baseUrl: string
      user: { userName: string; nickName?: string; employeeNo?: string }
    } | null
  } | null
  /** mps 基址（`/mps` 或本地 8092）。 */
  mpsBaseUrl?: string
  /** 会话失效（401）时调用：清会话 + 回登录窗口。 */
  onSessionExpired?: () => void
}

export function registerQuickUploadIpc(input: IpcInput<QuickUploadIpcDeps>): Disposable {
  /**
   * 当前对话框的目标项目。上传是异步的，失败时要用它把错误推回同一个对话框 ——
   * 所以它由主进程持有，而不是让渲染层每次重传（重传的可能是过期目标）。
   */
  let target: { dirPath: string; appId: string } | null = null
  /** 发起上传的项目窗口渲染进程：完成提示要发回这里（主窗口此时是隐藏的）。 */
  let requester: WebContents | null = null

  return new IpcRegistry(toIpcContextSource(input))
    .onRouted(QuickUploadChannel.Show, (ctx, event, ...args: unknown[]) => {
      const [data] = validate(QuickUploadChannel.Show, QuickUploadShowSchema, args)
      target = { dirPath: data.dirPath, appId: data.appId }
      // 打开项目后主窗口是隐藏的：面板必须挂在**发起请求的项目窗口**上，否则
      // 渲染了也看不见（用户看到的就是"点了没弹窗"）。
      const host = BrowserWindow.fromWebContents(event.sender)
      requester = event.sender
      ctx.views.showQuickUploadDialog(data, host)
    })
    .onRouted(QuickUploadChannel.Cancel, (ctx) => {
      target = null
      requester = null
      ctx.views.hideQuickUploadDialog()
    })
    .onRouted(QuickUploadChannel.Submit, async (ctx, _event, ...args: unknown[]) => {
      const [form] = validate(QuickUploadChannel.Submit, QuickUploadSubmitSchema, args)
      const current = target
      if (!current) throw new Error('上传目标已失效，请重新打开上传对话框')

      const session = ctx.auth?.current()
      if (!session) throw new Error('未登录，无法上传')

      const user = session.user
      try {
        const result = await quickUpload({
          dirPath: current.dirPath,
          appId: current.appId,
          message: form.message,
          tag: form.tag,
          versionName: form.versionName,
          changelog: form.changelog,
          author: {
            name: user.nickName?.trim() || user.userName,
            email: `${(user.employeeNo || user.userName).replace(/\s+/g, '')}@dimina.local`,
          },
          server: createMpsAppCreator({
            baseUrl: ctx.mpsBaseUrl ?? `${session.baseUrl}/mps`,
            token: session.token,
          }),
        })
        target = null
        ctx.views.hideQuickUploadDialog()
        if (requester) ctx.notify.quickUploadDone(requester, { tag: result.tag, steps: result.steps })
        requester = null
      } catch (err) {
        // 失败不关对话框：用户改个版本号就能重试，关掉等于把输入全丢了。
        ctx.notify.quickUploadFailed(err instanceof Error ? err.message : String(err))
      }
    })
  // OverlayChannel.Ready 只在 tooltip.ts 注册一次 —— 每个 overlay 渲染进程
  // （包括这个）都通过那一个监听器上报就绪，这里再注册会重复 markOverlayReady。
}

export const quickUploadModule: WorkbenchModule = {
  setup: (ctx) => registerQuickUploadIpc(ctx),
}
