/**
 * HTTP + SSE server entry for the MCP transport.
 *
 * Exposes an HTTP/SSE endpoint (`/sse` for the stream, `/message` for
 * outbound JSON-RPC messages) that the Model Context Protocol SDK drives.
 * Tool registration lives in `./tool-registry` and `./tools/*`; this file
 * only wires up transports and lifecycle.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js'
import { createServer } from 'http'
import fs from 'node:fs'
import path from 'node:path'
import { toDisposable, type Disposable } from '@dimina-kit/electron-deck/main'
import { devtoolsPackageRoot } from '../../utils/paths.js'
import { connectTarget, setCdpPort } from './target-manager.js'
import { recordMcpFailed, recordMcpStarted, recordMcpStopped } from './status.js'
import { registerCommonTargetTools } from './tool-registry.js'
import { registerCheckTools } from './tools/check-tools.js'
import { registerContextTools } from './tools/context-tools.js'
import { registerFileTools } from './tools/file-tools.js'
import { registerGitTools } from './tools/git-tools.js'
import { registerPreviewTools } from './tools/preview-tools.js'
import { registerProjectTools, type McpProjectHost } from './tools/project-tools.js'
import { registerSimulatorTools } from './tools/simulator-tools.js'
import { registerSkillsTools } from './tools/skills-tools.js'
import { registerUploadTools } from './tools/upload-tools.js'
import { registerWorkbenchTools } from './tools/workbench-tools.js'
import type { McpPreviewSurface } from './preview-surface.js'
import type { McpProjectFsHost } from './project-fs-surface.js'
import type { McpSkillsHost } from './skills.js'
import type { McpGitHost } from './tools/git-tools.js'
import type { McpUploadHost } from './upload-surface.js'
import type { McpCheckHost } from './project-checks.js'

/**
 * Everything the tool surface needs from the main process. Assembled once by
 * the app; each host resolves the CURRENT project per call, so a tool call
 * always acts on the project the user is working in.
 */
export interface McpServerHosts {
  project: McpProjectHost
  preview: McpPreviewSurface
  skills: McpSkillsHost
  files: McpProjectFsHost
  git: McpGitHost
  upload: McpUploadHost
  checks: McpCheckHost
}

/**
 * 版本号从包根目录的 package.json 读。
 *
 * 不能用 `require('../../../../package.json')`：esbuild 把整个主进程打成
 * `dist/main/index.bundle.js` 一个文件，相对跳转的层数按源码位置算，打包后
 * 会指到 asar 外面 —— 打包版启动直接 `Cannot find module '../../../../package.json'`。
 * `devtoolsPackageRoot` 是按包名向上找 package.json，tsc 多文件、bundle、asar
 * 三种形态都对。
 */
const pkg = JSON.parse(
  fs.readFileSync(path.join(devtoolsPackageRoot, 'package.json'), 'utf8'),
) as { version: string }

function buildServer(hosts: McpServerHosts): McpServer {
  const server = new McpServer({
    name: '@dimina-kit/devtools',
    version: pkg.version,
  })

  // Simulator tools: shared target ops + simulator-specific
  registerCommonTargetTools(server, 'simulator')
  registerSimulatorTools(server)

  // Workbench main-window tools: shared target ops + workbench-specific
  registerCommonTargetTools(server, 'workbench')
  registerWorkbenchTools(server)

  // Cross-target: AI orientation overview
  registerContextTools(server)

  // Project lifecycle (open/close/status/wait/compile logs).
  registerProjectTools(server, hosts.project)

  // Preview window: pop out / focus / refresh.
  registerPreviewTools(server, hosts.preview)

  // SKILLS: Markdown guidance (project > user > builtin).
  registerSkillsTools(server, hosts.skills)

  // Project files: list / read / write / delete, sandboxed to the project.
  registerFileTools(server, hosts.files)

  // Git: inspect, stage, commit, push (writes require confirm).
  registerGitTools(server, hosts.git)

  // Upload: preview the chain, then run it (requires confirm).
  registerUploadTools(server, hosts.upload)

  // Structural checks: read-only validation of the project.
  registerCheckTools(server, hosts.checks)

  return server
}

export function startMcpServer(
  resolvedCdpPort: number,
  mcpPort: number,
  hosts: McpServerHosts,
): Disposable {
  setCdpPort(resolvedCdpPort)

  // Connect to both targets (non-blocking)
  connectTarget('simulator').catch(() => {})
  connectTarget('workbench').catch(() => {})

  const transports = new Map<string, SSEServerTransport>()

  const httpServer = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://localhost`)

    if (req.method === 'GET' && url.pathname === '/sse') {
      const transport = new SSEServerTransport('/message', res)
      transports.set(transport.sessionId, transport)
      res.on('close', () => transports.delete(transport.sessionId))
      try {
        // A fresh McpServer PER CONNECTION: the SDK's Protocol is strictly
        // 1:1 with its transport (`connect()` throws "Already connected to a
        // transport" if `this._transport` is already set), so reusing one
        // global server across concurrent SSE clients breaks every
        // connection after the first. Registration only builds tool-call
        // closures over already-shared module-level state (target-manager's
        // CDP connections/listeners) — it has no per-call side effects, so
        // building N servers is cheap and duplicates nothing.
        await buildServer(hosts).connect(transport)
      } catch (err) {
        transports.delete(transport.sessionId)
        // `connect()` calls `transport.start()` (writes the SSE 200 + headers)
        // BEFORE it can throw, so a post-start failure here has already sent
        // headers — writeHead would itself throw. End the response instead so
        // the client's stream closes cleanly rather than hanging forever with
        // an open connection nothing will ever write to again.
        if (!res.headersSent) res.writeHead(500).end('MCP connect failed')
        else res.end()
        console.error('[MCP] SSE connect failed:', err)
      }
    } else if (req.method === 'POST' && url.pathname === '/message') {
      const sessionId = url.searchParams.get('sessionId') ?? ''
      const transport = transports.get(sessionId)
      if (transport) {
        await transport.handlePostMessage(req, res)
      } else {
        res.writeHead(404).end()
      }
    } else {
      res.writeHead(404).end()
    }
  })

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`[MCP] Port ${mcpPort} already in use — MCP server not started`)
      recordMcpFailed('port-in-use')
    } else {
      console.error('[MCP] Server error:', err)
      recordMcpFailed(err.message)
    }
  })

  httpServer.listen(mcpPort, '127.0.0.1', () => {
    console.log(`[MCP] SSE server listening on http://127.0.0.1:${mcpPort}/sse`)
    recordMcpStarted(mcpPort)
  })

  return toDisposable(() => {
    transports.clear()
    httpServer.close()
    recordMcpStopped()
  })
}
