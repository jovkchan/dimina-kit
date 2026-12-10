import type { CompileConfig, CompileModeSnapshot, Project, ProjectPatch } from '@/shared/types'
import type {
  CustomCreateProjectDialogResult,
  OpenEditProjectDialogReply,
} from '../../../shared/types'
import type { ProjectCreateDefaults } from '../../../shared/ipc-channels'
import { ProjectsChannel, DialogChannel, ProjectChannel, SessionChannel } from '../../../shared/ipc-channels'
import { invoke, invokeStrict, on } from './ipc-transport'
import type { CompileLogEntry } from '@dimina-kit/inspect'

export interface AppInfo {
  appId: string
}

export type ProjectOpenResult =
  | { success: true; appInfo: AppInfo; port: number }
  | { success: false; error: string }

export interface ProjectPagesResult {
  pages: string[]
  entryPagePath?: string
}

export interface ProjectStatus {
  status: string
  message: string
  /** True when the rebuild was triggered by the file watcher — the simulator should reload. */
  hotReload?: boolean
  /** Freshly-read page list, carried on a hot-reload status so the launch dropdown stays current. Absent when the read failed or wasn't attempted. */
  pages?: string[]
  /** Present (`'dead'`) once the project's file watcher has stopped — saves no longer trigger an automatic rebuild. */
  watcher?: 'dead'
}

/**
 * Post-compile SESSION runtime lifecycle for the active app (mirrors main's
 * `SessionRuntimeStatusPayload`). A successful compile only means the
 * resource tree exists; this tracks whether the simulator actually booted.
 */
export interface SessionRuntimeStatusPayload {
  appId: string
  phase: 'launching' | 'running' | 'launch-failed' | 'crashed'
  pageFallback?: { requested: string; resolved: string }
  reason?: string
  /** e.g. 'timeout' | 'logic-bundle-unreachable' | 'service-host-navigation-failed' | 'service-host-crashed'. */
  code?: string
}

// The per-line dmcc compile-log entry shape lives in @dimina-kit/inspect
// (shared with CompilePanel); re-exported here so existing importers keep
// their `from '.../project-api'` path. Pushed by the main process on
// `project:compileLog` (see `RendererNotifier.compileLog`); `at` is the
// main-process capture timestamp.
export type { CompileLogEntry }

/** Enumerate all known projects from the workspace store. */
export function listProjects(): Promise<Project[]> {
  return invokeStrict<Project[]>(ProjectsChannel.List)
}

/** Prompt the user for a directory and return the chosen absolute path. */
export function chooseProjectDirectory(): Promise<string | null> {
  return invoke<string | null>(DialogChannel.OpenDirectory)
}

/** Register a new project rooted at `dirPath` in the workspace store. */
export function addProject(dirPath: string): Promise<Project> {
  return invokeStrict<Project>(ProjectsChannel.Add, dirPath)
}

/** Remove a project (by its root path) from the workspace store. */
export function removeProject(projectPath: string): Promise<void> {
  return invoke<void>(ProjectsChannel.Remove, projectPath)
}

/**
 * Apply an edit (name / icon) to an existing project record. Strict: the
 * caller shows the failure instead of silently keeping the old values on
 * screen. `projectPath` identifies the record and is not itself editable.
 */
export function updateProject(
  projectPath: string,
  patch: ProjectPatch,
): Promise<Project> {
  return invokeStrict<Project>(ProjectsChannel.Update, projectPath, patch)
}

/** Start a compile session for the given project. */
export function openProject(projectPath: string): Promise<ProjectOpenResult> {
  return invokeStrict<ProjectOpenResult>(ProjectChannel.Open, projectPath)
}

/** Tear down the active compile session. */
export function closeProject(): Promise<void> {
  return invoke<void>(ProjectChannel.Close)
}

/** Read the list of pages (plus the entry page) compiled for the project. */
export function getProjectPages(projectPath: string): Promise<ProjectPagesResult> {
  return invokeStrict<ProjectPagesResult>(ProjectChannel.GetPages, projectPath)
}

/** Read the persisted compile config for the given project. */
export function getCompileConfig(projectPath: string): Promise<CompileConfig> {
  return invokeStrict<CompileConfig>(ProjectChannel.GetCompileConfig, projectPath)
}

/** Persist an updated compile config for the given project. */
export function saveCompileConfig(
  projectPath: string,
  config: CompileConfig,
): Promise<void> {
  return invokeStrict<void>(ProjectChannel.SaveCompileConfig, projectPath, config)
}

/** Read the open project's `CompileModeStore` snapshot: its revision plus id-based state. */
export function getCompileModeState(projectPath: string): Promise<CompileModeSnapshot> {
  return invokeStrict<CompileModeSnapshot>(ProjectChannel.GetCompileModeState, projectPath)
}

/**
 * Run one real recompile of the active session (the 重新编译 button). Strict:
 * rejects on build failure so the caller can keep the current session instead
 * of hard-resetting onto a build that doesn't exist. `{ supported: false }`
 * means the host adapter has no real rebuild — callers fall back to the
 * reattach-only relaunch.
 */
export function rebuildProject(): Promise<{ supported: boolean } | undefined> {
  return invokeStrict<{ supported: boolean } | undefined>(ProjectChannel.Rebuild)
}

/**
 * Subscribe to compile-status broadcasts from the main process. Returns an
 * unsubscribe function matching the removeListener contract.
 */
export function onProjectStatus(
  handler: (status: ProjectStatus) => void,
): () => void {
  return on<[ProjectStatus]>(ProjectChannel.Status, (status) => handler(status))
}

/**
 * Subscribe to per-line compile-log pushes from the main process (mirrors
 * `onProjectStatus`). Returns the transport unsubscribe function.
 */
export function onCompileLog(
  handler: (entry: CompileLogEntry) => void,
): () => void {
  return on<[CompileLogEntry]>(ProjectChannel.CompileLog, (entry) => handler(entry))
}

/**
 * Subscribe to session runtime-lifecycle broadcasts from the main process
 * (mirrors `onProjectStatus`). Returns the transport unsubscribe function.
 */
export function onSessionRuntimeStatus(
  handler: (status: SessionRuntimeStatusPayload) => void,
): () => void {
  return on<[SessionRuntimeStatusPayload]>(SessionChannel.RuntimeStatus, (status) => handler(status))
}

/** Capture a screenshot of the simulator and save it as a thumbnail. */
export function captureThumbnail(projectPath: string): Promise<string | null> {
  return invoke<string | null>(ProjectChannel.CaptureThumbnail, projectPath)
}

/** Load a previously saved thumbnail for the given project. */
export function getThumbnail(projectPath: string): Promise<string | null> {
  return invoke<string | null>(ProjectChannel.GetThumbnail, projectPath)
}

// ── create-project IPC wrappers ─────────────────────────────────────────

/**
 * Wire-level shape sent over IPC. Mirrors `ProjectTemplate` from the main
 * process minus the (non-serialisable) `generate` function, which is
 * stripped by `sanitizeTemplates` at the IPC boundary.
 */
export interface ProjectTemplateInfo {
  id: string
  name: string
  description?: string
  icon?: string
  source?: { type: 'directory'; path: string }
}

export interface CreateProjectInput {
  name: string
  /**
   * 父目录：实际目录由主进程决定（服务端 appId 做目录名，单机模式用项目名
   * slug）。宿主自带创建对话框时可以只给明确的 `path`。
   */
  parentDir?: string
  path?: string
  templateId?: string
  extra?: Record<string, unknown>
}

/** List the merged + sanitized template catalog for the create-project dialog. */
export function listTemplates(): Promise<ProjectTemplateInfo[]> {
  return invokeStrict<ProjectTemplateInfo[]>(ProjectsChannel.ListTemplates)
}

/**
 * Ask main to open the host-supplied "新建项目" dialog hook. Resolves to:
 *  - `null` — no hook configured or user cancelled; renderer should show the built-in dialog.
 *  - `{ ready }` — host has already created the project; devtools just refreshes the list.
 *  - `CreateProjectInput` — host collected inputs; devtools materialises the template locally.
 */
export function openCreateProjectDialog(): Promise<CustomCreateProjectDialogResult> {
  return invoke<CustomCreateProjectDialogResult>(ProjectsChannel.OpenCreateDialog)
}

/**
 * Ask main to open the host-supplied "编辑项目" dialog hook for `projectPath`.
 * Resolves to:
 *  - `null` — no hook configured; renderer should show the built-in dialog.
 *  - `{ result: null }` — hook ran, user cancelled; renderer does nothing.
 *  - `{ result: { updated } }` — host already persisted the edit; refresh the list.
 *  - `{ result: { name?, iconUrl? } }` — host collected a patch; apply it via `updateProject`.
 */
export function openEditProjectDialog(projectPath: string): Promise<OpenEditProjectDialogReply> {
  return invoke<OpenEditProjectDialogReply>(ProjectsChannel.OpenEditDialog, projectPath)
}

/** Scaffold and register a new project. Returns the created Project. */
export function createProject(input: CreateProjectInput): Promise<Project> {
  return invokeStrict<Project>(ProjectsChannel.Create, input)
}

/** 服务端应用（`/v1/dev/app/list`），用于与本地项目对账。 */
export interface RemoteProject {
  appId: string
  name: string
  description?: string
  status?: string
}

/**
 * 服务端应用列表 + 这次实际请求的 mps 地址。
 *
 * 带上 `mpsBaseUrl` / `error` 是为了让"一个应用都没有"可诊断：地址配错（主服务
 * 8085、mps 实际在 8092）时以前只返回空数组，界面看起来和"确实没有应用"一模一样。
 */
export interface RemoteProjectsResult {
  apps: RemoteProject[]
  /** 本次请求用的 mps 基址；未登录时为 null。 */
  mpsBaseUrl: string | null
  /** 拉取失败的原因（服务端不可达、地址配错…）；成功时不带。 */
  error?: string
}

/**
 * 我负责的服务端应用。未登录 / 服务端不可达时主进程返回空数组 —— 列表页不因此
 * 报错，只是看不到"未拉取"那一栏。
 */
export function listRemoteProjects(): Promise<RemoteProjectsResult> {
  return invoke<RemoteProjectsResult>(ProjectsChannel.ListRemote)
}

/**
 * 把服务端应用绑定到本地源码目录：写该目录 `project.config.json` 的 appid 并登记。
 * 绑定后它就是一个普通项目（appId 与服务端一致）。
 */
export function bindRemoteProject(input: { appId: string; dirPath: string }): Promise<Project> {
  return invokeStrict<Project>(ProjectsChannel.BindRemote, input)
}

/**
 * Get the parent-directory baseline used to pre-fill the new-project dialog.
 * Resolves to a persisted "last used" base (after the first successful
 * create) or a platform default (Documents/home) for the first run.
 */
export function getCreateProjectDefaults(): Promise<ProjectCreateDefaults> {
  return invokeStrict<ProjectCreateDefaults>(ProjectsChannel.GetCreateDefaults)
}
