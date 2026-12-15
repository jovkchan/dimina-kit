import { app } from 'electron'
// eslint-disable-next-line no-restricted-syntax -- grandfathered(workbench-context): shrink-only
import type { WorkbenchContext } from '../services/workbench-context.js'
import type { ProjectSettings } from '../services/projects/project-repository.js'
import {
  loadWorkbenchSettings,
  saveWorkbenchSettings,
  applyTheme,
  type WorkbenchSettings,
  type ThemeSource,
} from '../services/settings/index.js'
import { WorkbenchSettingsChannel } from '../../shared/ipc-channels.js'
import { SettingsChannel } from '../../shared/ipc-channels-overlays.js'
import { DEFAULT_CDP_PORT } from '../../shared/constants.js'
import { getMcpStatus } from '../services/mcp/status.js'
import { applyMcpRuntimeSettings } from '../services/mcp/runtime.js'
import { createMpsAppCreator } from '../services/mps/index.js'
import { getActiveUpdateManager } from '../services/update/index.js'
import { getAppVersion } from '../utils/app-version.js'
import {
  SettingsProjectSettingsChangedSchema,
  SettingsSetVisibleSchema,
  WorkbenchSettingsSaveSchema,
  WorkbenchSettingsSetThemeSchema,
} from '../../shared/ipc-schemas.js'
import type { Disposable } from '@dimina-kit/electron-deck/main'
import type { WorkbenchModule } from '../services/module.js'
import { validate } from '../utils/ipc-schema.js'
import { IpcRegistry } from '../utils/ipc-registry.js'
import { toIpcContextSource, type IpcInput } from '../utils/ipc-context-source.js'

type SettingsIpcCtx = Pick<
  WorkbenchContext,
  'views' | 'notify' | 'workspace' | 'rendererDir' | 'senderPolicy' | 'auth' | 'mpsBaseUrl'
>

export function registerSettingsIpc(input: IpcInput<SettingsIpcCtx>): Disposable {
  return new IpcRegistry(toIpcContextSource(input))
    .handleRouted(WorkbenchSettingsChannel.Get, () => {
      return loadWorkbenchSettings()
    })
    .handleRouted(WorkbenchSettingsChannel.Save, (_ctx, _e, ...args: unknown[]) => {
      const [settings] = validate(
        WorkbenchSettingsChannel.Save,
        WorkbenchSettingsSaveSchema,
        args,
      )
      saveWorkbenchSettings(settings as WorkbenchSettings)
      applyTheme((settings.theme as ThemeSource | undefined) ?? 'system')
      // MCP is reconciled here rather than at boot only: the switch and the
      // port are meant to take effect on save, without restarting the app.
      applyMcpRuntimeSettings((settings as WorkbenchSettings).mcp)
      return { success: true }
    })
    .handleRouted(WorkbenchSettingsChannel.SetTheme, (_ctx, _e, ...args: unknown[]) => {
      const [theme] = validate(
        WorkbenchSettingsChannel.SetTheme,
        WorkbenchSettingsSetThemeSchema,
        args,
      )
      applyTheme(theme)
    })
    .handleRouted(WorkbenchSettingsChannel.Restart, () => {
      app.relaunch()
      app.quit()
    })
    .handleRouted(WorkbenchSettingsChannel.GetCdpStatus, () => {
      const settings = loadWorkbenchSettings()
      const switchValue = app.commandLine.getSwitchValue('remote-debugging-port')
      const implicitDevDefault = !app.isPackaged && !settings.cdp.enabled && switchValue === String(DEFAULT_CDP_PORT)
      return {
        configured: settings.cdp.enabled,
        port: settings.cdp.port,
        active: !!switchValue,
        activePort: switchValue ? parseInt(switchValue, 10) : null,
        implicitDevDefault,
      }
    })
    .handleRouted(WorkbenchSettingsChannel.GetMcpStatus, () => {
      const settings = loadWorkbenchSettings()
      const runtime = getMcpStatus()
      return {
        configured: settings.mcp.enabled,
        configuredPort: settings.mcp.port,
        running: runtime.running,
        activePort: runtime.port,
        error: runtime.error,
      }
    })
    .handleRouted(WorkbenchSettingsChannel.GetAppInfo, () => ({
      version: getAppVersion(),
      // A dev run or an embedded host without a checker cannot self-update;
      // the settings UI hides the button rather than offering a dead action.
      canCheckUpdates: getActiveUpdateManager() !== null,
    }))
    .handleRouted(WorkbenchSettingsChannel.CheckForUpdates, async () => {
      const manager = getActiveUpdateManager()
      if (!manager) {
        return { status: 'unavailable' as const }
      }
      return manager.checkAndInstallSilently()
    })
    .handleRouted(SettingsChannel.SetVisible, async (ctx, _e, ...args: unknown[]) => {
      const [visible] = validate(SettingsChannel.SetVisible, SettingsSetVisibleSchema, args)
      if (visible) {
        await ctx.views.showSettings()
        const projectPath = ctx.workspace.getProjectPath()
        ctx.notify.settingsInit({
          projectPath,
          projectSettings: ctx.workspace.getProjectSettings(projectPath),
          projectInfo: projectPath ? ctx.workspace.getProjectInfo(projectPath) : undefined,
        })
      } else {
        ctx.views.hideSettings()
      }
    })
    .onRouted(SettingsChannel.ProjectSettingsChanged, (ctx, _e, ...args: unknown[]) => {
      const [patch] = validate(
        SettingsChannel.ProjectSettingsChanged,
        SettingsProjectSettingsChangedSchema,
        args,
      )
      ctx.workspace.updateProjectSettings(
        ctx.workspace.getProjectPath(),
        patch as Partial<ProjectSettings>,
      )
    })
    .handleRouted(SettingsChannel.GetProjectOwner, async (ctx) => {
      const projectPath = ctx.workspace.getProjectPath()
      const appId = projectPath ? ctx.workspace.getProjectInfo(projectPath).appId : null
      const session = ctx.auth?.current()
      if (!appId || !session) {
        return { appId, owner: null, reason: appId ? 'not-logged-in' : 'no-appid' }
      }
      const mpsBaseUrl = ctx.mpsBaseUrl ?? `${ctx.auth!.baseUrl()}/mps`
      try {
        const apps = await createMpsAppCreator({ baseUrl: mpsBaseUrl, token: session.token }).listApps()
        const match = apps.find((app) => app.appId === appId)
        // `/v1/dev/app/list` only returns apps the caller is responsible for, so
        // a match means the signed-in user owns it. No match means the app
        // belongs to someone else (or is not visible to this account).
        return {
          appId,
          owner: match
            ? {
                userName: session.user.userName,
                nickName: session.user.nickName,
                employeeNo: session.user.employeeNo,
                deptName: session.user.deptName,
                isCurrentUser: true,
              }
            : null,
          reason: match ? null : 'not-owner',
        }
      } catch (err) {
        return {
          appId,
          owner: null,
          reason: 'lookup-failed',
          error: err instanceof Error ? err.message : String(err),
        }
      }
    })
}

export const settingsModule: WorkbenchModule = {
  setup: (ctx) => registerSettingsIpc(ctx),
}
