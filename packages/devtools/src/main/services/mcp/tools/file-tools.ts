/**
 * Project file tools: list, read, write and delete files inside the project
 * the user is working in.
 *
 * Every path is project-root-relative and sandboxed by
 * `project-fs-surface.ts`. Deletion is the one destructive operation here, so
 * it requires an explicit `confirm: true` — a client that forgets it gets a
 * refusal instead of a removed file.
 */

import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  deleteProjectPath,
  listProjectFiles,
  readProjectFile,
  writeProjectFile,
  type McpProjectFsHost,
} from '../project-fs-surface.js'

function text(payload: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }] }
}

function errorText(message: string) {
  return { content: [{ type: 'text' as const, text: `Error: ${message}` }], isError: true as const }
}

function failure(err: unknown) {
  return errorText(err instanceof Error ? err.message : String(err))
}

export function registerFileTools(server: McpServer, host: McpProjectFsHost): void {
  server.tool(
    'project_list_files',
    'List files and directories inside the open project. Paths are project-root-relative; pass recursive=true to walk subdirectories (node_modules, .git and build output are skipped).',
    {
      path: z.string().optional().default('').describe('Project-relative directory; empty means the project root'),
      recursive: z.boolean().optional().default(false).describe('Walk subdirectories'),
    },
    async ({ path: relDir, recursive }) => {
      try {
        return text({ entries: await listProjectFiles(host, relDir, { recursive }) })
      } catch (err) {
        return failure(err)
      }
    },
  )

  server.tool(
    'project_read_file',
    'Read a UTF-8 text file from the open project. The path is project-root-relative and cannot escape the project.',
    {
      path: z.string().describe('Project-relative file path'),
    },
    async ({ path: relPath }) => {
      try {
        return text({ path: relPath, content: await readProjectFile(host, relPath) })
      } catch (err) {
        return failure(err)
      }
    },
  )

  server.tool(
    'project_write_file',
    'Create or overwrite a UTF-8 text file in the open project. Parent directories are created as needed. The path is project-root-relative and cannot escape the project.',
    {
      path: z.string().describe('Project-relative file path'),
      content: z.string().describe('Full file content to write'),
    },
    async ({ path: relPath, content }) => {
      try {
        await writeProjectFile(host, relPath, content)
        return text({ path: relPath, written: true, bytes: Buffer.byteLength(content, 'utf8') })
      } catch (err) {
        return failure(err)
      }
    },
  )

  server.tool(
    'project_delete_path',
    'Delete a file or directory inside the open project. Destructive: requires confirm=true. The project root itself can never be deleted.',
    {
      path: z.string().describe('Project-relative file or directory path'),
      // Optional so a client that omits it gets the tool's own refusal message
      // instead of a raw JSON-schema validation error.
      confirm: z.boolean().optional().describe('Must be true — deletion is irreversible'),
    },
    async ({ path: relPath, confirm }) => {
      if (confirm !== true) {
        return errorText('refusing to delete without confirm=true')
      }
      try {
        await deleteProjectPath(host, relPath)
        return text({ path: relPath, deleted: true })
      } catch (err) {
        return failure(err)
      }
    },
  )
}
