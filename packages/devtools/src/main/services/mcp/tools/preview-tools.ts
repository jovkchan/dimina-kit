/**
 * Preview window tools: pop the simulator out into its own window, bring it
 * back, focus it, and refresh what it shows.
 *
 * Refresh is deliberately three distinct modes rather than one boolean:
 *   - `reload`  — reload the page, keeping the current build output
 *   - `rebuild` — run a real recompile, then let the normal rebuild path
 *                 reflect it (the caller must not assume a reload happened)
 *   - `styles`  — hot-swap stylesheets in place, preserving page stack and
 *                 form state
 * Collapsing these into "refresh" would let a caller believe it verified new
 * code while only the old build was reloaded.
 */

import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { getClient } from '../target-manager.js'
import type { McpPreviewSurface } from '../preview-surface.js'

function text(payload: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }] }
}

function errorText(message: string) {
  return { content: [{ type: 'text' as const, text: `Error: ${message}` }], isError: true as const }
}

export function registerPreviewTools(server: McpServer, preview: McpPreviewSurface): void {
  server.tool(
    'preview_state',
    'Report the preview surface: whether the simulator is popped out into its own window, which project it belongs to, and the visible page route.',
    {},
    async () => text(preview.state()),
  )

  server.tool(
    'preview_open',
    'Pop the simulator out into its own window (or focus the window already showing it). The simulator view is re-homed, not rebuilt, so page stack and form state survive.',
    {},
    async () => {
      const opened = preview.open()
      if (!opened) return errorText('no live simulator to pop out — open a project first')
      return text({ ...preview.state(), opened: true })
    },
  )

  server.tool(
    'preview_close',
    'Bring the simulator back into the main window and close its detached window.',
    {},
    async () => {
      const closed = preview.close()
      if (!closed) return errorText('could not move the simulator back into the main window')
      return text({ ...preview.state(), closed: true })
    },
  )

  server.tool(
    'preview_focus',
    'Focus the detached preview window. Reports `focused: false` when no detached window exists — it never creates one.',
    {},
    async () => {
      const focused = preview.focus()
      return text({ ...preview.state(), focused })
    },
  )

  server.tool(
    'preview_refresh',
    'Refresh the preview. mode=reload reloads the page against the current build; mode=rebuild runs a real recompile (the rebuild path then reflects it); mode=styles hot-swaps stylesheets in place, preserving page stack and form state.',
    {
      mode: z.enum(['reload', 'rebuild', 'styles']).describe('Which refresh path to run'),
    },
    async ({ mode }) => {
      if (mode === 'styles') {
        const swapped = preview.refreshStyles()
        if (!swapped) {
          return errorText(
            'no live render guest to hot-swap styles into — use mode=reload or mode=rebuild',
          )
        }
        return text({ mode, applied: 'styles' })
      }

      if (mode === 'rebuild') {
        try {
          const result = await preview.rebuild()
          if (!result.supported) {
            return errorText('this compilation adapter does not support an explicit rebuild')
          }
        } catch (err) {
          return errorText(`rebuild failed: ${err instanceof Error ? err.message : String(err)}`)
        }
        // An explicit rebuild reports `hotReload: false` (the renderer's own
        // relaunch is what re-attaches there), so nothing would show the new
        // build. Reload the page here, and say so when that was not possible —
        // otherwise the caller believes it is looking at the new output.
        let reloaded = true
        let reloadError: string | null = null
        try {
          await getClient('simulator').Page.reload({ ignoreCache: false })
        } catch (err) {
          reloaded = false
          reloadError = err instanceof Error ? err.message : String(err)
        }
        return text({ mode, applied: 'rebuild', reloaded, ...(reloadError ? { reloadError } : {}) })
      }

      try {
        await getClient('simulator').Page.reload({ ignoreCache: false })
      } catch (err) {
        return errorText(err instanceof Error ? err.message : String(err))
      }
      return text({ mode, applied: 'reload' })
    },
  )
}
