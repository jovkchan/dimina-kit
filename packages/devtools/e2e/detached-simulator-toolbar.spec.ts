/**
 * REAL-ELECTRON proof for the detached simulator window's toolbar controls.
 *
 * The detached window renders its own `SimulatorPanel` (toolbar + page-path
 * bar); the simulator itself is the SAME simulator WebContentsView, rehomed
 * into that window by main. Three couplings have to hold for the toolbar to be
 * live there:
 *
 *  A. State pushes reach BOTH windows. Only main is the authority on device /
 *     orientation / zoom, so a control that changes state must get the new
 *     state pushed back — to the detached window too. Without it the controlled
 *     `<select>` snaps back to its stale value ("the click does nothing").
 *  B. Zoom reaches the WCV. While detached the simulator is skipped by the
 *     main-window placement reconcile, which is what normally carries
 *     `extra.zoom`; the detached window's own bounds publish must carry it.
 *  C. The device picker opens in the DETACHED window (a separate overlay
 *     WebContentsView), not in the project window the user is not looking at.
 *
 * The spec also proves the reverse trip: returning to the main window restores
 * the picker's host and keeps both toolbars on the same state.
 *
 * jsdom has no WebContentsView, no window hosting, no zoom factor and no real
 * layout — only real Electron can prove any of this.
 */
import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Page as PwPage,
} from '@playwright/test'
import path from 'path'
import fs from 'fs'
import { fileURLToPath } from 'url'
import { addProject, refreshProjectList, findMainWindow, findWorkbenchWindow, closeProject, DEMO_APP_DIR } from './helpers'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

let electronApp: ElectronApplication
let project: PwPage

test.beforeAll(async () => {
  const appPath = path.resolve(__dirname, 'electron-entry.js')
  const userDataDir = path.join(
    process.env.DIMINA_DEVTOOLS_DATA_DIR ??
      path.resolve(__dirname, '..', 'node_modules', '.cache', 'devtools-e2e'),
    'userdata',
    'detached-simulator-toolbar',
  )
  fs.rmSync(userDataDir, { recursive: true, force: true })
  electronApp = await _electron.launch({
    args: [appPath, `--user-data-dir=${userDataDir}`],
    env: {
      ...process.env,
      NODE_ENV: 'test',
      // The login gate is orthogonal to the simulator: an empty base URL (not
      // undefined) makes `main/index.ts`'s `?? default` keep '' and app.ts skip
      // the auth window, so this spec drives the project window directly.
      DIMINA_AUTH_BASE_URL: '',
    },
  })
  // Offscreen + blur so the spec never steals focus.
  await electronApp.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) { win.setPosition(-2000, -2000); win.blur() }
  })

  const listWindow = await findMainWindow(electronApp)
  await addProject(listWindow, DEMO_APP_DIR)
  await refreshProjectList(listWindow)
  await listWindow.getByText(DEMO_APP_DIR, { exact: true }).first().click()
  project = await findWorkbenchWindow(electronApp, { projectDir: DEMO_APP_DIR, timeoutMs: 60_000 })
  await project.waitForLoadState('domcontentloaded')
  await project.waitForSelector('[data-deck-group]', { timeout: 60_000 })

  // The simulator WCV attaches only after the first compile; detaching before
  // that is a no-op (there is no view to rehome).
  await expect
    .poll(
      () => electronApp.evaluate(({ webContents }) =>
        webContents.getAllWebContents().some((wc) => {
          try { return wc.getURL().includes('simulator.html') } catch { return false }
        }),
      ),
      { timeout: 60_000 },
    )
    .toBe(true)
})

test.afterAll(async () => {
  try { await closeProject(electronApp) } catch { /* best effort */ }
  await electronApp.close()
})

interface SimInfo {
  id: number
  zoomFactor: number
  host: string
  bounds: { x: number; y: number; width: number; height: number } | null
  guest: { w: number; h: number } | null
}

/**
 * Main-side view of the simulator: which window hosts it, the rect it got, its
 * zoom and the guest viewport. `host: 'none'` means the WCV exists but NO window
 * adopted it — it loads and paints nothing.
 */
async function simInfo(): Promise<SimInfo | null> {
  return electronApp.evaluate(async ({ webContents, BrowserWindow }) => {
    const sim = webContents.getAllWebContents().find((wc) => {
      try { return wc.getURL().includes('simulator.html') } catch { return false }
    })
    if (!sim) return null
    let host = 'none'
    let bounds: { x: number; y: number; width: number; height: number } | null = null
    for (const win of BrowserWindow.getAllWindows()) {
      const stack = [win.contentView]
      while (stack.length) {
        const v = stack.pop() as unknown as {
          webContents?: { id: number }
          children?: unknown[]
          getBounds?: () => { x: number; y: number; width: number; height: number }
        }
        if (v?.webContents?.id === sim.id) {
          host = `${win.id}:${win.getTitle()}`
          try { bounds = v.getBounds?.() ?? null } catch { /* gone */ }
        }
        for (const c of (v?.children ?? [])) stack.push(c)
      }
    }
    let guest: { w: number; h: number } | null = null
    for (const wc of webContents.getAllWebContents()) {
      if (wc.hostWebContents?.id !== sim.id) continue
      try {
        guest = await wc.executeJavaScript('({ w: innerWidth, h: innerHeight })')
      } catch { /* guest still loading */ }
    }
    return { id: sim.id, zoomFactor: sim.getZoomFactor(), host, bounds, guest }
  })
}

/** The simulator's own DeviceShell state: is the shell mounted and how many render guests? */
async function shellState(): Promise<{ root: boolean; guests: number; w: number; h: number }> {
  return electronApp.evaluate(async ({ webContents }) => {
    const sim = webContents.getAllWebContents().find((wc) => {
      try { return wc.getURL().includes('simulator.html') } catch { return false }
    })
    if (!sim) return { root: false, guests: 0, w: 0, h: 0 }
    return sim
      .executeJavaScript(
        '({ root: !!document.querySelector(".device-shell-root"), guests: document.querySelectorAll("webview").length, w: innerWidth, h: innerHeight })',
      )
      .catch(() => ({ root: false, guests: 0, w: 0, h: 0 }))
  })
}

/** The detached simulator window, detaching first when it is not open yet. */
async function ensureDetached(): Promise<PwPage> {
  const existing = electronApp.windows().find((p) => p.url().includes('simulator-toolbar'))
  if (existing) {
    await existing.waitForSelector('[data-testid="orientation-select"]', { timeout: 20_000 })
    return existing
  }
  await project.locator('[data-testid="sim-toggle-detached"]').click()
  const opened = await electronApp.waitForEvent('window', {
    predicate: (p) => p.url().includes('simulator-toolbar'),
    timeout: 20_000,
  })
  await opened.waitForLoadState('domcontentloaded')
  await opened.waitForSelector('[data-testid="orientation-select"]', { timeout: 20_000 })
  return opened
}

/** Which window hosts the device-picker overlay view. */
async function pickerHost(): Promise<string> {
  return electronApp.evaluate(({ webContents, BrowserWindow }) => {
    const picker = webContents.getAllWebContents().find((wc) => {
      try { return wc.getURL().includes('device-picker') } catch { return false }
    })
    if (!picker) return 'none'
    for (const win of BrowserWindow.getAllWindows()) {
      const stack = [win.contentView]
      while (stack.length) {
        const v = stack.pop() as unknown as { webContents?: { id: number }; children?: unknown[] }
        if (v?.webContents?.id === picker.id) return `${win.id}:${win.getTitle()}`
        for (const c of (v?.children ?? [])) stack.push(c)
      }
    }
    return 'none'
  })
}

test('the detached simulator window drives device / orientation / zoom, and hands the picker back on return', async () => {
  test.setTimeout(300_000)

  // A fresh project opens on the kit default device (Nexus 7 — the device
  // table's own DEFAULT_DEVICE is iPhone X) with the simulator already open in
  // the dock, so no control is needed to get a running device.
  await expect(project.locator('[data-testid="device-picker-button"]')).toContainText('Nexus 7')
  await expect(project.locator('[data-deck-panel-body="simulator"]')).toHaveCount(1)

  await project.locator('[data-testid="sim-toggle-detached"]').click()
  const simWindow = await (async () => {
    const found = await electronApp.waitForEvent('window', {
      predicate: (p) => p.url().includes('simulator-toolbar'),
      timeout: 20_000,
    }).catch(() => undefined)
    if (!found) throw new Error('detached simulator window never opened')
    await found.waitForLoadState('domcontentloaded')
    return found
  })()
  await simWindow.waitForSelector('[data-testid="orientation-select"]', { timeout: 20_000 })

  const detachedHost = await simInfo().then((s) => s?.host ?? '')
  expect(detachedHost, 'the simulator WCV must be rehomed into the detached window').toContain('模拟器')

  // Subscribe to the toolbar-state push THIS window receives.
  await simWindow.evaluate(() => {
    const ipc = (window as unknown as { devtools: { ipc: { on: (c: string, h: (...a: unknown[]) => void) => () => void } } }).devtools.ipc
    const g = window as unknown as { __pushEvents: unknown[]; __pushOff: () => void }
    g.__pushEvents = []
    g.__pushOff = ipc.on('simulator:toolbar-state-changed', (s: unknown) => g.__pushEvents.push(s))
  })

  // A. Orientation: the select must keep the picked value (a stale push would
  //    snap it back) and the device must actually rotate.
  await simWindow.locator('[data-testid="orientation-select"]').selectOption('portrait')
  await expect
    .poll(() => simWindow.locator('[data-testid="orientation-select"]').inputValue(), { timeout: 10_000 })
    .toBe('portrait')
  await expect
    .poll(async () => (await simInfo())?.guest ?? null, { timeout: 15_000 })
    .toMatchObject({})
  const portrait = (await simInfo())?.guest
  expect(portrait, 'the guest must have a measured viewport').not.toBeNull()
  expect(portrait!.h, `portrait must be taller than wide (got ${JSON.stringify(portrait)})`).toBeGreaterThan(portrait!.w)
  const pushes = await simWindow.evaluate(() => (window as unknown as { __pushEvents?: unknown[] }).__pushEvents?.length ?? 0)
  expect(pushes, 'the detached window must receive toolbar-state pushes').toBeGreaterThan(0)

  // B. Zoom: the WCV (not just the select) must follow.
  await simWindow.locator('select').nth(1).selectOption('50')
  await expect
    .poll(async () => (await simInfo())?.zoomFactor ?? 1, { timeout: 10_000 })
    .toBeCloseTo(0.5, 2)

  // C. Device picker opens over the simulator in the detached window.
  await simWindow.locator('[data-testid="device-picker-button"]').click()
  await expect.poll(() => pickerHost(), { timeout: 10_000 }).toContain('模拟器')
  const pickerPage = electronApp.windows().find((p) => p.url().includes('device-picker'))
  expect(pickerPage, 'the picker window must exist').toBeDefined()
  await pickerPage!.locator('[aria-label="iPhone SE"]').click()

  // The pick updates the detached toolbar (device name), and the device itself.
  await expect
    .poll(async () => simWindow.locator('[data-testid="device-picker-button"]').innerText(), { timeout: 10_000 })
    .toContain('iPhone SE')
  const state = await simWindow.evaluate(async () => {
    const ipc = (window as unknown as { devtools: { ipc: { invoke: (c: string) => Promise<unknown> } } }).devtools.ipc
    return ipc.invoke('simulator:get-toolbar-state')
  })
  expect(state).toMatchObject({ deviceName: 'iPhone SE', orientation: 'portrait', zoom: 50 })

  // Return to the main window: the project toolbar shows the same state, and
  // the picker is hosted by the project window again.
  await simWindow.evaluate(() => (window as unknown as { __pushOff?: () => void }).__pushOff?.())
  await simWindow.locator('[data-testid="sim-toggle-detached"]').click()
  await expect
    .poll(
      () => project.evaluate(() => {
        const orientation = document.querySelector('[data-testid="orientation-select"]') as HTMLSelectElement | null
        const zoom = document.querySelectorAll('select')[1] as HTMLSelectElement | undefined
        return { orientation: orientation?.value, zoom: zoom?.value }
      }),
      { timeout: 15_000 },
    )
    .toEqual({ orientation: 'portrait', zoom: '50' })

  await project.locator('[data-testid="device-picker-button"]').click()
  await expect
    .poll(async () => {
      const host = await pickerHost()
      const projectWinId = await electronApp.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('entries/workbench'))?.id,
      )
      return host.startsWith(`${projectWinId}:`)
    }, { timeout: 10_000 })
    .toBe(true)
})

/**
 * The detached window is a first-class surface, not just a device shell:
 *
 *  D. Its page-path bar must be populated on arrival. The detached window has no
 *     launch URL of its own, so it can only be seeded by asking main for the
 *     current route — waiting for the next navigation push leaves it blank until
 *     the user clicks something.
 *  E. Its debug button must be wired. `SimulatorPanel` defaults
 *     `onOpenInternalDevtools` to a no-op, so an entry that forgets to pass it
 *     renders a button that silently does nothing.
 *  F. While detached, the position presets must be editor-relative. A
 *     simulator-relative rebuild re-inserts an EMPTY simulator placeholder in a
 *     window that no longer hosts the simulator.
 */
test('the detached window seeds its page path, opens 全局调试, and keeps presets editor-relative', async () => {
  test.setTimeout(300_000)

  const mainPagePath = project.locator('[data-testid="sim-page-path"]').first()
  await expect(mainPagePath).not.toHaveText('—', { timeout: 20_000 })
  const expectedRoute = (await mainPagePath.innerText()).trim()

  await project.locator('[data-testid="sim-toggle-detached"]').click()
  const simWindow = await electronApp
    .waitForEvent('window', { predicate: (p) => p.url().includes('simulator-toolbar'), timeout: 20_000 })
    .catch(() => undefined)
  if (!simWindow) throw new Error('detached simulator window never opened')
  await simWindow.waitForLoadState('domcontentloaded')
  await simWindow.waitForSelector('[data-testid="sim-page-path"]', { timeout: 20_000 })

  // D. Seeded on arrival, without any interaction.
  const detachedPagePath = simWindow.locator('[data-testid="sim-page-path"]')
  await expect(detachedPagePath).toHaveText(expectedRoute, { timeout: 15_000 })

  // E. The debug button opens the app-wide 全局调试 window (title is the seam we
  //    can observe from main; the button itself must be wired in this entry).
  const debugWindows = () =>
    electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().filter((w) => w.getTitle() === '全局调试').length,
    )
  expect(await debugWindows(), '全局调试 must not be open before the click').toBe(0)
  await simWindow.locator('[data-testid="sim-open-internal-devtools"]').click()
  await expect.poll(debugWindows, { timeout: 20_000 }).toBeGreaterThan(0)

  // F. Editor-relative presets, and no simulator placeholder gets re-inserted.
  const belowEditor = project.getByTestId('layout-toolbar-devtools-belowEditor')
  await expect(belowEditor).toBeVisible()
  await expect(project.getByTestId('layout-toolbar-devtools-belowSimulator')).toHaveCount(0)
  await expect(project.getByTestId('layout-toolbar-devtools-inEditor')).toHaveCount(0)

  await belowEditor.click()
  await expect
    .poll(
      () => project.evaluate(() => ({
        simulator: document.querySelectorAll('[data-deck-panel-body="simulator"]').length,
        editor: document.querySelectorAll('[data-deck-panel-body="editor"]').length,
      })),
      { timeout: 15_000 },
    )
    .toEqual({ simulator: 0, editor: 1 })
})

/**
 * A recompile tears down the simulator WCV and builds a fresh one. While the
 * simulator is DETACHED the project window's reconcile skips it (the other
 * window owns it), so nothing in that path adopts the new view — it loaded, but
 * had no host window and painted nothing ("编译成功后独立窗口一片空白").
 *
 * The repair lives in main: it remembers where the view is hosted and the last
 * rect the detached panel measured, and re-homes + restores a rebuilt view
 * without waiting for another publish.
 */
test('a recompile keeps the detached simulator hosted, sized and rendering', async () => {
  test.setTimeout(300_000)

  const simWindow = await ensureDetached()
  await expect.poll(async () => (await shellState()).root, { timeout: 60_000 }).toBe(true)
  const before = await simInfo()
  expect(before, 'the simulator WCV must exist before the recompile').not.toBeNull()
  expect(before!.host, 'the simulator starts out hosted by the detached window').toContain('模拟器')

  await project.locator('[aria-label="重新编译"]').click()

  // The rebuild replaces the WCV: wait for a different webContents id.
  await expect.poll(async () => (await simInfo())?.id ?? before!.id, { timeout: 60_000 }).not.toBe(before!.id)

  const after = await simInfo()
  expect(after!.host, 'the rebuilt view must be hosted by the detached window, not orphaned').toContain('模拟器')
  expect(after!.bounds, 'the rebuilt view must get a rect').not.toBeNull()
  expect(after!.bounds!.width).toBeGreaterThan(0)
  expect(after!.bounds!.height).toBeGreaterThan(0)
  // Same device region as before the rebuild — restored from the last publish.
  expect(after!.bounds).toEqual(before!.bounds)

  // And it really renders again: DeviceShell mounted, render guest attached.
  await expect.poll(async () => (await shellState()).root, { timeout: 60_000 }).toBe(true)
  await expect.poll(async () => (await shellState()).guests, { timeout: 60_000 }).toBeGreaterThan(0)

  // The detached window's own controls still drive the rebuilt WCV.
  await simWindow.locator('select').nth(1).selectOption('75')
  await expect.poll(async () => (await simInfo())?.zoomFactor ?? 1, { timeout: 10_000 }).toBeCloseTo(0.75, 2)
})
