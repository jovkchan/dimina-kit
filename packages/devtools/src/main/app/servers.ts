import { app } from 'electron'
import path from 'node:path'
import type { WorkbenchAppInstance } from './app.js'
import { startAutomationServer } from '../services/automation/index.js'
import {
  createMcpRuntime,
  createPreviewSurfaceForMcp,
  setActiveMcpRuntime,
  type McpOpenedProject,
  type McpPreviewContext,
  type McpProjectFsHost,
  type McpProjectTarget,
  type McpRuntime,
  type McpSkillsHost,
  type McpUploadHost,
  type McpUploadSession,
  type McpCheckHost,
} from '../services/mcp/index.js'
import type { McpGitHost } from '../services/mcp/tools/git-tools.js'
import { loadWorkbenchSettings } from '../services/settings/index.js'
import { devtoolsPackageRoot } from '../utils/paths.js'
import type { Disposable } from '@dimina-kit/electron-deck/main'

/** Parse --auto, --auto-port, --project from process.argv. */
function parseAutoArgs(): { auto: boolean; autoPort: number; projectPath: string } {
  const argv = process.argv
  let auto = false
  let autoPort = 9420
  let projectPath = ''

  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === 'auto' || argv[i] === '--auto') auto = true
    if ((argv[i] === '--auto-port' || argv[i] === '--auto_port') && argv[i + 1]) {
      const parsed = parseInt(argv[i + 1]!, 10)
      // 0 → OS-assigned free port (used by parallel e2e workers)
      if (Number.isFinite(parsed) && parsed >= 0) autoPort = parsed
    }
    if (argv[i] === '--project' && argv[i + 1]) {
      projectPath = argv[i + 1]!
    }
  }

  return { auto, autoPort, projectPath }
}

/**
 * The automation server outlives every window: it binds its port at boot,
 * before any project is open, so it cannot capture a context at start and
 * takes `getContext` instead. What that resolver hands back is only the
 * starting point — each connection pins the first project window it reaches
 * and stays there, so window focus cannot redirect a live client.
 */
export async function setupAutomation(
  instance: WorkbenchAppInstance,
  getContext: Parameters<typeof startAutomationServer>[0],
  senders: Parameters<typeof startAutomationServer>[1],
): Promise<Disposable | null> {
  // Start automation server if --auto flag is present
  const autoArgs = parseAutoArgs()
  if (!autoArgs.auto) return null
  const server = await startAutomationServer(getContext, senders, autoArgs.autoPort)
  instance.automationServer = server
  // Stable, parseable line for e2e harnesses that scrape stdout.
  console.log(`[automation] listening on ws://127.0.0.1:${server.port}`)
  return { dispose: () => server.close() }
}

export interface SetupMcpDeps {
  /** The project window a call arriving now is aimed at. */
  currentProject: () => McpProjectTarget
  /** Open a project through the renderer path and hand back its window. */
  openProjectWindow: (project: { path: string; name: string }) => Promise<McpOpenedProject>
  /** The ACTIVE project window's context, for preview window commands. */
  activePreviewContext: () => McpPreviewContext
  /** Login session, or null when the app runs without a login gate. */
  currentSession: () => McpUploadSession | null
  /** mps base URL for the current server environment. */
  mpsBaseUrl: () => string
}

/**
 * Assemble the MCP tool surface and start the server when the setting is on.
 *
 * The returned runtime is what the settings save path drives, so toggling the
 * switch or changing the port takes effect without a restart. Every host
 * resolves the CURRENT project per call — a tool call must act on the project
 * the user is working in, not the one that was open at boot.
 */
export function setupMcp(deps: SetupMcpDeps): McpRuntime {
  const skills: McpSkillsHost = {
    projectRoot: () => deps.currentProject().workspace.getProjectPath(),
    userDir: () => path.join(app.getPath('userData'), 'skills'),
    builtinDir: () => path.join(devtoolsPackageRoot, 'skills'),
  }
  const files: McpProjectFsHost = {
    projectRoot: () => deps.currentProject().workspace.getProjectPath(),
  }
  const git: McpGitHost = {
    projectRoot: () => deps.currentProject().workspace.getProjectPath(),
  }
  const upload: McpUploadHost = {
    projectRoot: () => deps.currentProject().workspace.getProjectPath(),
    // Resolved per call: the user can log in, switch servers or switch
    // projects while a client stays connected.
    session: () => deps.currentSession(),
    mpsBaseUrl: () => deps.mpsBaseUrl(),
  }
  const checks: McpCheckHost = {
    projectRoot: () => deps.currentProject().workspace.getProjectPath(),
  }

  const runtime = createMcpRuntime({
    hosts: {
      project: {
        currentProject: deps.currentProject,
        requestOpenInUi: deps.openProjectWindow,
      },
      // Resolved per call: the preview surface belongs to whichever project
      // window is active, and that changes as windows open and close.
      preview: createPreviewSurfaceForMcp({
        get views() { return deps.activePreviewContext().views },
        get workspace() { return deps.activePreviewContext().workspace },
      }),
      skills,
      files,
      git,
      upload,
      checks,
    },
    resolveCdpPort: () => {
      const cdpPortSwitch = app.commandLine.getSwitchValue('remote-debugging-port')
      return cdpPortSwitch ? parseInt(cdpPortSwitch, 10) : loadWorkbenchSettings().cdp.port
    },
  })

  setActiveMcpRuntime(runtime)
  runtime.apply(loadWorkbenchSettings().mcp)
  return runtime
}
