/**
 * Upload tools: preview what an upload would do, then run it.
 *
 * `upload_plan` is the preview — it reports the appId, whether there are
 * changes, whether a push is needed, and any blocker (not a repo, no appId,
 * not logged in). `upload_run` performs the chain and requires `confirm: true`.
 *
 * The split exists because the chain has irreversible steps: it commits,
 * pushes and asks the server to build a version. A client that only wants to
 * know whether it can upload must not trigger any of that.
 */

import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { planUpload, runUpload, type McpUploadHost } from '../upload-surface.js'

function text(payload: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }] }
}

function errorText(message: string) {
  return { content: [{ type: 'text' as const, text: `Error: ${message}` }], isError: true as const }
}

function failure(err: unknown) {
  return errorText(err instanceof Error ? err.message : String(err))
}

export function registerUploadTools(server: McpServer, host: McpUploadHost): void {
  server.tool(
    'upload_plan',
    'Preview an upload without changing anything: reports the project appId, whether there are uncommitted changes, whether a push is needed, and any blocker (not a git repo, missing appid, not logged in).',
    {},
    async () => {
      try {
        return text(await planUpload(host))
      } catch (err) {
        return failure(err)
      }
    },
  )

  server.tool(
    'upload_run',
    'Run the one-click upload: stage and commit pending changes, push the branch, tag the version and ask the server to build it. Requires confirm=true. Call upload_plan first — this is irreversible.',
    {
      message: z.string().describe('Commit message; required when there are changes to commit'),
      tag: z.string().describe('Version tag, e.g. 1.0.0'),
      versionName: z.string().optional().describe('Display name for the version'),
      changelog: z.string().optional().describe('Release notes'),
      confirm: z.boolean().optional().describe('Must be true — this commits, pushes and publishes'),
    },
    async ({ message, tag, versionName, changelog, confirm }) => {
      if (confirm !== true) return errorText('refusing to upload without confirm=true')
      try {
        const result = await runUpload(host, { message, tag, versionName, changelog })
        return text(result)
      } catch (err) {
        return failure(err)
      }
    },
  )
}
