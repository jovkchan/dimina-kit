/**
 * MCP (Model Context Protocol) server entry point.
 *
 * The server speaks SSE over HTTP and exposes:
 *   - simulator_* / workbench_* — reach into the simulator and workbench
 *     renderers via CDP
 *   - project_*                 — open/close/compile status and logs
 *   - preview_*                 — pop the simulator out, focus, refresh
 *   - skills_*                  — Markdown guidance (project > user > builtin)
 *   - project_*_file / _path    — sandboxed project file access
 *
 * See also:
 *   - `./server.ts`           HTTP/SSE transport + tool wiring
 *   - `./runtime.ts`          start/stop/restart on settings change
 *   - `./tool-registry.ts`    shared tool shapes (screenshot/console/eval/...)
 *   - `./tools/*-tools.ts`    kind-specific tools
 *   - `./target-manager.ts`   dual-target CDP connection + reconnect
 */

export { startMcpServer, type McpServerHosts } from './server.js'
export { createMcpRuntime, setActiveMcpRuntime, applyMcpRuntimeSettings, type McpRuntime, type McpRuntimeSettings } from './runtime.js'
export { createPreviewSurfaceForMcp, type McpPreviewContext, type McpPreviewSurface, type McpPreviewState } from './preview-surface.js'
export { listSkills, readSkill, type McpSkillsHost, type SkillEntry, type SkillSource } from './skills.js'
export {
  deleteProjectPath,
  listProjectFiles,
  readProjectFile,
  writeProjectFile,
  type McpProjectFsHost,
  type ProjectFileEntry,
} from './project-fs-surface.js'
export type { McpProjectHost, McpProjectTarget } from './tools/project-tools.js'
export type { McpGitHost } from './tools/git-tools.js'
export {
  planUpload,
  resolveProjectAppId,
  runUpload,
  type McpUploadHost,
  type McpUploadSession,
  type UploadPlan,
  type UploadRequest,
} from './upload-surface.js'
export {
  checkProject,
  type CheckFinding,
  type CheckReport,
  type CheckSeverity,
  type McpCheckHost,
} from './project-checks.js'
export { getMcpStatus, type McpRuntimeStatus } from './status.js'
// Every project window owns its own native-host state and its own renderer, so
// each registers its facts and MCP resolves the active window on every use.
export {
  registerMcpWindow,
  setActiveMcpWindowResolver,
  noteActiveBridgeId,
  noteActiveMcpWindowChanged,
  activeMcpWindow,
  getNativeOverviewProvider,
  type McpWindowFacts,
} from './target-manager.js'
export { createOpenForMcp, createTargetForMcp, type McpOpenedProject } from './opened-project.js'
