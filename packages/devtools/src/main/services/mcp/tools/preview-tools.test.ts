/**
 * Preview tools: the three refresh modes must stay distinguishable.
 *
 * Contracts pinned here:
 *  - `preview_open` reports failure when there is no live simulator, instead
 *    of pretending a window was created
 *  - `preview_focus` never creates a window; it reports `focused: false`
 *  - `preview_refresh` mode=styles reports failure when no guest can take the
 *    hot swap, so the caller falls back instead of assuming it applied
 *  - mode=rebuild surfaces an unsupported adapter and a failed rebuild as
 *    errors, never as success
 *  - mode=reload reloads the page through the simulator CDP client
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerPreviewTools } from './preview-tools.js'
import type { McpPreviewSurface } from '../preview-surface.js'
import { getTargetState } from '../target-manager.js'

interface ToolResult {
  content: { type: string; text: string }[]
  isError?: boolean
}
type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>

function captureTools(preview: McpPreviewSurface) {
  const handlers = new Map<string, ToolHandler>()
  const server = {
    tool(name: string, _desc: string, _schema: unknown, handler: ToolHandler) {
      handlers.set(name, handler)
    },
  } as unknown as Parameters<typeof registerPreviewTools>[0]
  registerPreviewTools(server, preview)
  function call(name: string, args: Record<string, unknown> = {}) {
    const handler = handlers.get(name)
    if (!handler) throw new Error(`tool not registered: ${name}`)
    return handler(args)
  }
  return { handlers, call }
}

function parse(result: ToolResult): Record<string, unknown> {
  return JSON.parse(result.content[0]!.text) as Record<string, unknown>
}

function makePreview(overrides: Partial<McpPreviewSurface> = {}): McpPreviewSurface {
  return {
    open: vi.fn(() => true),
    close: vi.fn(() => true),
    focus: vi.fn(() => true),
    state: vi.fn(() => ({ detached: true, projectPath: '/p/demo', route: 'pages/index/index' })),
    refreshStyles: vi.fn(() => true),
    rebuild: vi.fn(async () => ({ supported: true })),
    ...overrides,
  }
}

function injectSimulatorClient() {
  const state = getTargetState('simulator')
  state.connected = true
  state.client = {
    Page: { reload: vi.fn().mockResolvedValue(undefined) },
  } as unknown as NonNullable<typeof state.client>
  return state.client
}

beforeEach(() => {
  injectSimulatorClient()
})

afterEach(() => {
  const state = getTargetState('simulator')
  state.connected = false
  state.client = null
})

describe('preview_open', () => {
  it('reports the resulting state when the simulator pops out', async () => {
    const preview = makePreview()
    const { call } = captureTools(preview)
    const result = await call('preview_open')
    expect(preview.open).toHaveBeenCalled()
    expect(parse(result)).toMatchObject({ opened: true, detached: true })
  })

  it('fails instead of claiming a window when no simulator is live', async () => {
    const preview = makePreview({ open: vi.fn(() => false) })
    const { call } = captureTools(preview)
    const result = await call('preview_open')
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('no live simulator')
  })
})

describe('preview_focus', () => {
  it('reports focused=false when there is no detached window', async () => {
    const preview = makePreview({ focus: vi.fn(() => false) })
    const { call } = captureTools(preview)
    const result = await call('preview_focus')
    expect(parse(result).focused).toBe(false)
    expect(result.isError).toBeUndefined()
  })
})

describe('preview_refresh', () => {
  it('reloads the page for mode=reload', async () => {
    const preview = makePreview()
    const { call } = captureTools(preview)
    const result = await call('preview_refresh', { mode: 'reload' })
    expect(parse(result)).toMatchObject({ mode: 'reload', applied: 'reload' })
    expect(getTargetState('simulator').client!.Page.reload).toHaveBeenCalledWith({ ignoreCache: false })
  })

  it('reports a failed style hot swap so the caller can fall back', async () => {
    const preview = makePreview({ refreshStyles: vi.fn(() => false) })
    const { call } = captureTools(preview)
    const result = await call('preview_refresh', { mode: 'styles' })
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('mode=reload or mode=rebuild')
  })

  it('reports an adapter without explicit rebuild support', async () => {
    const preview = makePreview({ rebuild: vi.fn(async () => ({ supported: false })) })
    const { call } = captureTools(preview)
    const result = await call('preview_refresh', { mode: 'rebuild' })
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('does not support an explicit rebuild')
  })

  it('surfaces a failed rebuild as an error', async () => {
    const preview = makePreview({
      rebuild: vi.fn(async () => { throw new Error('compile failed') }),
    })
    const { call } = captureTools(preview)
    const result = await call('preview_refresh', { mode: 'rebuild' })
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('compile failed')
  })

  it('reports success for a completed rebuild and reloads the page', async () => {
    const preview = makePreview()
    const { call } = captureTools(preview)
    const result = await call('preview_refresh', { mode: 'rebuild' })
    expect(parse(result)).toMatchObject({ mode: 'rebuild', applied: 'rebuild', reloaded: true })
    expect(getTargetState('simulator').client!.Page.reload).toHaveBeenCalledWith({ ignoreCache: false })
  })

  it('reports a rebuild whose page reload failed, so the caller does not trust stale output', async () => {
    const preview = makePreview()
    const state = getTargetState('simulator')
    state.client = {
      Page: { reload: vi.fn().mockRejectedValue(new Error('not connected')) },
    } as unknown as NonNullable<typeof state.client>
    const { call } = captureTools(preview)

    const result = await call('preview_refresh', { mode: 'rebuild' })
    expect(result.isError).toBeUndefined()
    expect(parse(result)).toMatchObject({
      mode: 'rebuild',
      applied: 'rebuild',
      reloaded: false,
      reloadError: 'not connected',
    })
  })
})
