import { app, shell } from 'electron'
import { spawn } from 'node:child_process'
import type { UpdateChecker, UpdateInfo, UpdateCheckOutcome } from '../../../shared/types.js'
import { UpdateChannel } from '../../../shared/ipc-channels-overlays.js'
import { IpcRegistry, type SenderPolicy } from '../../utils/ipc-registry.js'

/**
 * Run the downloaded installer without showing its wizard, then relaunch the
 * app once it finishes.
 *
 * NSIS installers accept `/S` for a silent install. `detached` + `unref` lets
 * this process exit while the installer keeps running — otherwise quitting the
 * app would kill the installer it just started.
 *
 * Relaunching is the tricky part: the install directory is user-chosen, so it
 * cannot be hardcoded. `process.execPath` is the exe this process is running
 * from, and the installer overwrites exactly that file — so launching the same
 * path after the installer exits starts the NEW version, wherever the user
 * installed it.
 *
 * A non-NSIS artifact (e.g. a plain exe) is opened through the shell instead,
 * which is the previous behaviour and still better than failing outright.
 */
function launchSilentInstaller(
  filePath: string,
  onInstalled: () => void,
): Promise<{ success: boolean; error?: string }> {
  if (!filePath.toLowerCase().endsWith('.exe')) {
    return shell.openPath(filePath).then((failure) =>
      failure ? { success: false, error: failure } : { success: true },
    )
  }
  return new Promise((resolve) => {
    try {
      const child = spawn(filePath, ['/S'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      })
      child.once('error', (err) => resolve({ success: false, error: err.message }))
      // 'spawn' fires once the process exists; waiting for 'exit' would block
      // until the install finishes, which is after this app has quit.
      child.once('spawn', () => {
        child.unref()
        // The installer replaces the exe this process runs from, so it cannot
        // be relaunched until the installer has exited.
        child.once('exit', () => onInstalled())
        resolve({ success: true })
      })
    } catch (err) {
      resolve({ success: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}

/**
 * Relaunch the app from the path this process was started from.
 *
 * Detached + unref so the new instance outlives this one; the caller quits
 * immediately afterwards.
 */
function relaunchFromCurrentPath(): void {
  try {
    const child = spawn(process.execPath, [], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    child.unref()
  } catch (err) {
    console.warn('[UpdateManager] relaunch after install failed:', err)
  }
}

export interface UpdateManagerOptions {
  checker: UpdateChecker
  /** Show the update-available overlay panel, fed the discovered update's info. */
  showUpdatePanel: (info: UpdateInfo) => void
  /** Forward a download-progress tick into the (already-shown) update overlay. */
  notifyDownloadProgress: (percent: number) => void
  /** Hide the update overlay panel — the renderer's close (any path) forwards here. */
  hideUpdatePanel: () => void
  /** Check interval in milliseconds. Default: 1 hour */
  checkInterval?: number
  /** Delay before the first check after startup in ms. Default: 5000 */
  initialDelay?: number
  /** Override the version string passed to the checker. Default: app.getVersion() */
  getCurrentVersion?: () => string
  /**
   * Optional sender gate. When provided, IpcRegistry rejects invocations
   * whose `event.sender` is not whitelisted (same C-stage policy used by
   * every other workbench-built-in). Omitted in unit tests that mock
   * electron without a real WebContents.
   */
  senderPolicy?: SenderPolicy
}

export class UpdateManager {
  private checker: UpdateChecker
  private showUpdatePanel: (info: UpdateInfo) => void
  private notifyDownloadProgress: (percent: number) => void
  private hideUpdatePanel: () => void
  private getCurrentVersion: () => string
  private latestUpdate: UpdateInfo | null = null
  private downloadedPath: string | null = null
  /**
   * Whether this instance has already emitted `Available` once. The periodic
   * check fires forever (interval default 1h), and downstream UI (a downstream host shell
   * renders a native toast / Notification) is not idempotent — every event
   * stacks. We dedupe at the source: at most one Available per instance
   * lifetime, regardless of how the upstream `info.version` shifts. The user
   * already knows "an update exists"; tracking minor version bumps mid-
   * session is not worth duplicating the toast.
   */
  private hasNotified = false
  private timer: ReturnType<typeof setInterval> | null = null
  private initialTimer: ReturnType<typeof setTimeout> | null = null
  private ipc: IpcRegistry
  /**
   * Set by `dispose()`. Clearing the timers only stops FUTURE ticks — an
   * in-flight `checkAndNotify()` invocation (already past its `await
   * this.check()`) has no timer left to cancel it, and would otherwise call
   * `showUpdatePanel` after dispose has torn down the overlay panel that
   * owns (e.g. `views.disposeAll()` destroying its WebContentsView).
   */
  private disposed = false

  constructor(opts: UpdateManagerOptions) {
    this.checker = opts.checker
    this.showUpdatePanel = opts.showUpdatePanel
    this.notifyDownloadProgress = opts.notifyDownloadProgress
    this.hideUpdatePanel = opts.hideUpdatePanel
    this.getCurrentVersion = opts.getCurrentVersion ?? (() => app.getVersion())
    this.ipc = new IpcRegistry(opts.senderPolicy)
    this.registerIpc()
    this.startPeriodicCheck(opts.checkInterval ?? 60 * 60 * 1000, opts.initialDelay ?? 5000)
  }

  private registerIpc(): void {
    this.ipc
      .handle(UpdateChannel.Check, async () => this.check())
      .handle(UpdateChannel.Download, async () => this.download())
      .handle(UpdateChannel.Install, async () => this.install())
      .on(UpdateChannel.Close, () => this.hideUpdatePanel())
  }

  async check(): Promise<{ hasUpdate: boolean; info?: UpdateInfo }> {
    try {
      const currentVersion = this.getCurrentVersion()
      const info = await this.checker.checkForUpdates(currentVersion)
      if (info) {
        // The periodic timer re-runs check() forever (see startPeriodicCheck),
        // including after the user already downloaded this same update but
        // before they clicked Install. Only invalidate downloadedPath when the
        // update identity actually changed — unconditionally nulling it here
        // would silently no-op a later install() (it's a bare `if (this.downloadedPath)`)
        // for anyone who takes longer than one check interval to act. Compare
        // downloadUrl too, not just version: a re-uploaded/replaced asset can
        // keep the same version string under a different URL, and reusing the
        // stale downloadedPath would then install bytes that were never
        // actually verified against this checkForUpdates() result.
        const isSameUpdate =
          this.latestUpdate?.version === info.version &&
          this.latestUpdate?.downloadUrl === info.downloadUrl
        this.latestUpdate = info
        if (!isSameUpdate) this.downloadedPath = null
        return { hasUpdate: true, info }
      }
      return { hasUpdate: false }
    } catch (err) {
      console.warn('[UpdateManager] check failed:', err)
      return { hasUpdate: false }
    }
  }

  async download(): Promise<{ success: boolean; filePath?: string; error?: string }> {
    if (!this.latestUpdate) {
      return { success: false, error: 'No update available' }
    }
    try {
      const filePath = await this.checker.downloadUpdate(this.latestUpdate, (percent) => {
        this.notifyDownloadProgress(percent)
      })
      this.downloadedPath = filePath
      return { success: true, filePath }
    } catch (err) {
      console.warn('[UpdateManager] download failed:', err)
      return { success: false, error: String(err) }
    }
  }

  async install(): Promise<{ success: boolean; error?: string }> {
    if (!this.downloadedPath) {
      return { success: false, error: 'No update downloaded' }
    }
    // shell.openPath() resolves (never rejects) with an empty string on
    // success or an error message on failure — it was previously fired
    // fire-and-forget immediately followed by app.quit(), so a failure (e.g.
    // no application associated with the installer) silently closed the app
    // without ever launching the installer, and the renderer had no way to
    // know anything went wrong.
    const failure = await shell.openPath(this.downloadedPath)
    if (failure) {
      console.warn('[UpdateManager] install failed:', failure)
      return { success: false, error: failure }
    }
    app.quit()
    return { success: true }
  }

  /**
   * Check, download and install in one call — the "检查更新" button path.
   *
   * Unlike the periodic check (which only shows a panel), this runs the whole
   * chain because the user explicitly asked for it. The installer runs with
   * `/S` (silent), and once it exits the app is relaunched from the same path
   * so the user lands back in the NEW version without touching anything.
   */
  async checkAndInstallSilently(): Promise<UpdateCheckOutcome> {
    const result = await this.check()
    if (!result.hasUpdate || !result.info) {
      return { status: 'up-to-date' }
    }
    const version = result.info.version

    const downloaded = await this.download()
    if (!downloaded.success || !downloaded.filePath) {
      return { status: 'failed', error: downloaded.error ?? 'download failed' }
    }

    const launched = await launchSilentInstaller(downloaded.filePath, () => {
      // Runs after the installer exits: the exe on disk is now the new
      // version, so relaunching the same path starts it.
      relaunchFromCurrentPath()
    })
    if (!launched.success) {
      return { status: 'failed', error: launched.error }
    }
    // Quit so the installer can replace the files this process holds open.
    // The relaunch above is detached and survives this exit.
    setTimeout(() => app.quit(), 800)
    return { status: 'installed', version }
  }

  dispose(): Promise<void> {
    this.disposed = true
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    if (this.initialTimer) {
      clearTimeout(this.initialTimer)
      this.initialTimer = null
    }
    return this.ipc.dispose()
  }

  private startPeriodicCheck(interval: number, initialDelay: number): void {
    this.initialTimer = setTimeout(() => void this.checkAndNotify(), initialDelay)
    this.timer = setInterval(() => void this.checkAndNotify(), interval)
  }

  private async checkAndNotify(): Promise<void> {
    const result = await this.check()
    // dispose() only cancels the timers that SCHEDULE future ticks — a tick
    // already in flight (past this await) has nothing left to cancel it, and
    // must not call into a torn-down panel/registry after the fact.
    if (this.disposed) return
    if (!result.hasUpdate || !result.info) return
    if (this.hasNotified) return
    this.hasNotified = true
    this.showUpdatePanel(result.info)
  }
}

/**
 * The live UpdateManager, published for the settings window.
 *
 * Settings IPC is registered per window and has no handle on the app
 * bootstrap, so the one live manager is published here instead. Null when the
 * host supplied no `updateChecker` (dev runs, embedded hosts) — the settings
 * UI then reports that this build cannot check for updates.
 */
let activeUpdateManager: UpdateManager | null = null

export function setActiveUpdateManager(manager: UpdateManager | null): void {
  activeUpdateManager = manager
}

export function getActiveUpdateManager(): UpdateManager | null {
  return activeUpdateManager
}
