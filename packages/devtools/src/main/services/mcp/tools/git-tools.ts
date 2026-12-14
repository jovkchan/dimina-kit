/**
 * Git tools: inspect the working tree, stage, commit and push.
 *
 * These wrap the existing `services/git` entry points rather than shelling out
 * again, so the MCP surface and the version-control panel share one
 * implementation (same porcelain parsing, same error messages, same
 * `GIT_TERMINAL_PROMPT=0` behaviour).
 *
 * Read-only tools are free to call. Anything that writes history or reaches the
 * remote requires `confirm: true`: an AI client that forgets it gets a refusal
 * instead of a commit or a push.
 */

import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { gitCommit, gitDiff, gitLog, gitStage, gitStatus } from '../../git/index.js'
import { gitPushOrigin } from '../../git/ops.js'

export interface McpGitHost {
  /** Root of the project the user is working in; '' when none is open. */
  projectRoot(): string
}

function text(payload: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }] }
}

function errorText(message: string) {
  return { content: [{ type: 'text' as const, text: `Error: ${message}` }], isError: true as const }
}

function failure(err: unknown) {
  return errorText(err instanceof Error ? err.message : String(err))
}

function requireRoot(host: McpGitHost): string {
  const root = host.projectRoot()
  if (!root) throw new Error('no project is open — open a project before using git')
  return root
}

export function registerGitTools(server: McpServer, host: McpGitHost): void {
  server.tool(
    'git_status',
    'Report the working tree: branch, upstream, ahead/behind, origin URL and per-file staged/worktree status. `isRepo: false` means the project is not a git repository.',
    {},
    async () => {
      try {
        return text(await gitStatus(requireRoot(host)))
      } catch (err) {
        return failure(err)
      }
    },
  )

  server.tool(
    'git_diff',
    'Show the unified diff of one file. staged=true reads the index, otherwise the working tree. Untracked files are rendered as a whole-file addition.',
    {
      path: z.string().describe('Repository-relative file path'),
      staged: z.boolean().optional().default(false).describe('Read the staged (index) side'),
    },
    async ({ path: filePath, staged }) => {
      try {
        // Default applied here as well as in the schema: a client that omits
        // the field must read the working tree, not the index.
        const readStaged = staged ?? false
        return text({
          path: filePath,
          staged: readStaged,
          diff: await gitDiff(requireRoot(host), filePath, readStaged),
        })
      } catch (err) {
        return failure(err)
      }
    },
  )

  server.tool(
    'git_log',
    'List recent commits (newest first).',
    {
      limit: z.number().int().min(1).max(200).optional().default(20).describe('Max commits to return'),
    },
    async ({ limit }) => {
      try {
        return text({ commits: await gitLog(requireRoot(host), limit) })
      } catch (err) {
        return failure(err)
      }
    },
  )

  server.tool(
    'git_stage',
    'Stage changes. Pass `path` to stage one file, or omit it to stage everything (including deletions).',
    {
      path: z.string().optional().describe('Repository-relative file path; omit to stage all changes'),
    },
    async ({ path: filePath }) => {
      try {
        const root = requireRoot(host)
        await gitStage(root, filePath)
        return text({ staged: filePath ?? '*', status: await gitStatus(root) })
      } catch (err) {
        return failure(err)
      }
    },
  )

  server.tool(
    'git_commit',
    'Commit the staged changes. Requires confirm=true. Returns the short commit hash; an empty message is refused.',
    {
      message: z.string().describe('Commit message'),
      // Optional so an unconfirmed call reaches the tool's own refusal instead
      // of failing schema validation with a raw type error.
      confirm: z.boolean().optional().describe('Must be true — this writes history'),
    },
    async ({ message, confirm }) => {
      if (confirm !== true) return errorText('refusing to commit without confirm=true')
      try {
        const root = requireRoot(host)
        const result = await gitCommit(root, message)
        return text({ ...result, status: await gitStatus(root) })
      } catch (err) {
        return failure(err)
      }
    },
  )

  server.tool(
    'git_push',
    'Push the current branch to origin (sets upstream). Requires confirm=true. When the remote has commits the local branch lacks, the existing push path merges the upstream first and retries.',
    {
      confirm: z.boolean().optional().describe('Must be true — this publishes to the remote'),
    },
    async ({ confirm }) => {
      if (confirm !== true) return errorText('refusing to push without confirm=true')
      try {
        const root = requireRoot(host)
        const output = await gitPushOrigin(root)
        return text({ pushed: output, status: await gitStatus(root) })
      } catch (err) {
        return failure(err)
      }
    },
  )
}
