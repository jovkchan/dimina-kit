import { WorkbenchSettingsChannel } from '../../../shared/ipc-channels'
import { SettingsChannel } from '../../../shared/ipc-channels-overlays'
import { invoke, invokeStrict, on, send } from './ipc-transport'

export type ThemeSource = 'system' | 'dark' | 'light'

/** 一个可切换的服务端环境（主服务 + 可选的 mps 基址）。 */
export interface ServerProfileValue {
  id: string
  label: string
  baseUrl: string
  /** 留空 = `{baseUrl}/mps`（UAT / 正式同一网关）；本地调试才单独填。 */
  mpsBaseUrl?: string
}

export interface ServerSettingsValue {
  profiles: ServerProfileValue[]
  selectedId: string | null
}

export interface CdpSettings {
  enabled: boolean
  port: number
}

export interface McpSettings {
  enabled: boolean
  port: number
}

export interface CompileSettings {
  /** Watch project files and auto-recompile on change. */
  autoBuild: boolean
}

export interface PreviewSettings {
  /** Reload the simulator once a watcher-triggered rebuild lands. */
  autoReload: boolean
}

export interface WorkbenchSettingsValue {
  cdp: CdpSettings
  mcp: McpSettings
  compile: CompileSettings
  preview: PreviewSettings
  theme: ThemeSource
  /** Required by the main-process save schema — kept on the renderer value so a
   * `saveWorkbenchSettings({ ...settings })` before `getWorkbenchSettings()`
   * backfills is not rejected for a missing field. Round-tripped untouched. */
  lastCreateBaseDir: string | null
  /** 服务端环境列表 + 当前选中项（登录与新建应用都走它）。 */
  server: ServerSettingsValue
}

export interface CdpStatus {
  configured: boolean
  port: number
  active: boolean
  activePort: number | null
  implicitDevDefault?: boolean
}

export interface McpStatus {
  configured: boolean
  configuredPort: number
  running: boolean
  activePort: number | null
  error: string | null
}

/** App version + whether this build can self-update. */
export interface AppVersionInfo {
  version: string
  canCheckUpdates: boolean
}

/** Result of a user-initiated update check. */
export interface UpdateCheckOutcome {
  status: 'up-to-date' | 'installed' | 'failed' | 'unavailable'
  version?: string
  error?: string
}

export interface ProjectSettingsPatch {
  uploadWithSourceMap?: boolean
}

/** Project facts shown in the 项目配置 tab. */
export interface ProjectInfo {
  path: string
  name: string
  appId: string | null
  type: 'miniprogram' | 'minigame'
  pageCount: number
  entryPagePath: string
  miniprogramRoot: string | null
}

/** Who owns the project's appId, as far as the server can tell. */
export interface ProjectOwner {
  userName: string
  nickName: string
  employeeNo: string
  deptName: string
  /** True when the owner is the signed-in user. */
  isCurrentUser: boolean
}

export interface ProjectOwnerResult {
  appId: string | null
  owner: ProjectOwner | null
  /** Why `owner` is null: no appid, not logged in, not the owner, or lookup failed. */
  reason: 'no-appid' | 'not-logged-in' | 'not-owner' | 'lookup-failed' | null
  error?: string
}

export interface SettingsInitPayload {
  projectPath: string
  projectSettings?: {
    uploadWithSourceMap: boolean
  }
  projectInfo?: ProjectInfo
}

export interface WorkbenchSettingsInitPayload {
  settings: WorkbenchSettingsValue
}

// ── Embedded project settings overlay ───────────────────────────────────────

/**
 * Show (`true`) or hide (`false`) the embedded project-settings overlay.
 * Drives the main-process `settings:setVisible` handler — `true` shows the
 * overlay and triggers the `settings:init` payload push, `false` hides it.
 */
export function setSettingsVisible(visible: boolean): Promise<void> {
  return invoke<void>(SettingsChannel.SetVisible, visible)
}

/** Broadcast a project-settings patch from the embedded settings overlay. */
export function emitProjectSettingsChanged(patch: ProjectSettingsPatch): void {
  send(SettingsChannel.ProjectSettingsChanged, patch)
}

/** Subscribe to the `settings:init` payload sent into the overlay on open. */
export function onSettingsInit(
  handler: (payload: SettingsInitPayload) => void,
): () => void {
  return on<[SettingsInitPayload]>(SettingsChannel.Init, (payload) => handler(payload))
}

/**
 * Ask who owns the open project's appId.
 *
 * The server's `/v1/dev/app/list` only returns apps the caller is responsible
 * for, so a match means the signed-in user owns it; no match means it belongs
 * to someone else. Resolved on demand (not in the init payload) because it
 * needs a network round trip.
 */
export function getProjectOwner(): Promise<ProjectOwnerResult> {
  return invoke<ProjectOwnerResult>(SettingsChannel.GetProjectOwner)
}

// ── Standalone workbench-settings window ─────────────────────────────────────

/** Read the current devtools (global) settings. */
export function getWorkbenchSettings(): Promise<WorkbenchSettingsValue> {
  return invokeStrict<WorkbenchSettingsValue>(WorkbenchSettingsChannel.Get)
}

/** Persist the workbench (global) settings. */
export function saveWorkbenchSettings(
  settings: WorkbenchSettingsValue,
): Promise<{ success: boolean }> {
  return invoke<{ success: boolean }>(WorkbenchSettingsChannel.Save, settings)
}

/** Apply a theme override without persisting it. */
export function setWorkbenchTheme(theme: ThemeSource): Promise<void> {
  return invoke<void>(WorkbenchSettingsChannel.SetTheme, theme)
}

/** Relaunch the devtools process so startup-only settings take effect. */
export function restartWorkbench(): Promise<void> {
  return invoke<void>(WorkbenchSettingsChannel.Restart)
}

/**
 * Subscribe to active-color-scheme flips (OS change or in-app SetTheme). The
 * app's CSS reacts to `prefers-color-scheme` on its own; this is for JS
 * consumers (Monaco's theme) that can't observe that media change because
 * Electron doesn't dispatch the renderer's matchMedia change event for
 * programmatic `nativeTheme.themeSource` assignments. Returns an unsubscribe.
 */
export function onThemeChanged(handler: (isDark: boolean) => void): () => void {
  return on<[boolean]>(WorkbenchSettingsChannel.ThemeChanged, (isDark) => handler(isDark))
}

/** Read the current Chrome DevTools Protocol listener status. */
export function getCdpStatus(): Promise<CdpStatus> {
  return invokeStrict<CdpStatus>(WorkbenchSettingsChannel.GetCdpStatus)
}

/** Read the current MCP server runtime status. */
export function getMcpStatus(): Promise<McpStatus> {
  return invokeStrict<McpStatus>(WorkbenchSettingsChannel.GetMcpStatus)
}

/** Read the app version and whether this build can self-update. */
export function getAppInfo(): Promise<AppVersionInfo> {
  return invokeStrict<AppVersionInfo>(WorkbenchSettingsChannel.GetAppInfo)
}

/**
 * Check for an update now. When one exists it is downloaded and installed
 * silently, then the app quits so the installer can replace it.
 */
export function checkForUpdates(): Promise<UpdateCheckOutcome> {
  return invokeStrict<UpdateCheckOutcome>(WorkbenchSettingsChannel.CheckForUpdates)
}

/** Subscribe to init broadcasts for the workbench-settings window. */
export function onWorkbenchSettingsInit(
  handler: (payload: WorkbenchSettingsInitPayload) => void,
): () => void {
  return on<[WorkbenchSettingsInitPayload]>(
    WorkbenchSettingsChannel.Init,
    (payload) => handler(payload),
  )
}
