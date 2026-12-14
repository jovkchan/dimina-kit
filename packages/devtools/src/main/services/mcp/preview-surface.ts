/**
 * The preview surface MCP drives: the simulator popped out into its own
 * window, plus the two refresh paths that do not require a window at all.
 *
 * MCP never touches a `BrowserWindow` itself — the objects live in the main
 * process only. This module is the narrow structural slice the tools call, and
 * `app.ts` satisfies it from the ACTIVE project window's context, so a tool
 * call always acts on the project the user is working in.
 *
 * `open`/`close` reuse `ViewManager.setSimulatorDetached`, the same entry the
 * toolbar button uses: the simulator `WebContentsView` is re-homed, never
 * rebuilt, so the page stack / form state / scroll position survive.
 */

export interface McpPreviewState {
  /** True while the simulator lives in its own window. */
  detached: boolean
  /** Project the live simulator belongs to, or null when none is attached. */
  projectPath: string | null
  /** Visible page route (`pagePath?k=v`); empty when unknown. */
  route: string
}

export interface McpPreviewSurface {
  /** Pop the simulator out (or focus the window already showing it). */
  open(): boolean
  /** Bring the simulator back into the main window. */
  close(): boolean
  /** Focus the detached window; false when there is none. */
  focus(): boolean
  state(): McpPreviewState
  /** Style-only hot swap; false when no live render guest can take it. */
  refreshStyles(): boolean
  /** Run one real recompile; `supported: false` for adapters without `rebuild`. */
  rebuild(): Promise<{ supported: boolean }>
}

/**
 * Structural slice of the workbench context a preview call reads. Kept
 * structural so this module never imports `workbench-context`.
 */
export interface McpPreviewContext {
  views: {
    setSimulatorDetached(detached: boolean): boolean
    isSimulatorDetached(): boolean
    getSimulatorWindow(): { focus(): void; isDestroyed(): boolean } | null
    getSimulatorProjectPath(): string | null
    getSimulatorCurrentRoute(): string
    refreshSimulatorStyles(): boolean
  }
  workspace: {
    getSession(): { rebuild?: () => Promise<void> } | null
  }
}

export function createPreviewSurfaceForMcp(ctx: McpPreviewContext): McpPreviewSurface {
  return {
    open: () => ctx.views.setSimulatorDetached(true),
    close: () => ctx.views.setSimulatorDetached(false),
    focus: () => {
      const win = ctx.views.getSimulatorWindow()
      if (!win || win.isDestroyed()) return false
      win.focus()
      return true
    },
    state: () => ({
      detached: ctx.views.isSimulatorDetached(),
      projectPath: ctx.views.getSimulatorProjectPath(),
      route: ctx.views.getSimulatorCurrentRoute(),
    }),
    refreshStyles: () => ctx.views.refreshSimulatorStyles(),
    rebuild: async () => {
      const session = ctx.workspace.getSession()
      // A host adapter predating `session.rebuild` must degrade discernibly
      // instead of throwing an opaque "not a function".
      if (!session || typeof session.rebuild !== 'function') return { supported: false }
      await session.rebuild()
      return { supported: true }
    },
  }
}
