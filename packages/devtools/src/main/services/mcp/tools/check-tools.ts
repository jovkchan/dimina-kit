/**
 * Check tools: structural validation of the open project.
 *
 * `project_check` reports findings with stable codes so a client can act on
 * them without parsing prose. It is read-only — it never writes, compiles or
 * runs anything.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { checkProject, type McpCheckHost } from '../project-checks.js'

function text(payload: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }] }
}

export function registerCheckTools(server: McpServer, host: McpCheckHost): void {
  server.tool(
    'project_check',
    'Validate the open project structure: app.json parses and declares pages, every page has a script and a .wxml, entryPagePath is declared, usingComponents resolve, and project.config.json has an appid. Read-only; findings carry stable codes.',
    {},
    async () => {
      try {
        return text(await checkProject(host))
      } catch (err) {
        return {
          content: [{ type: 'text' as const, text: `Error: ${err instanceof Error ? err.message : String(err)}` }],
          isError: true as const,
        }
      }
    },
  )
}
