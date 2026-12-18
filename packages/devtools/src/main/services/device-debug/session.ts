import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { app } from 'electron'
import type { WebSocket } from 'ws'
import type {
  DeviceDebugEvent,
  DeviceDebugLogEntry,
  DeviceDebugSnapshot,
  DeviceDebugStatus,
  DeviceDebugTarget,
} from '../../../shared/device-debug.js'
import {
  addAbstractForward,
  addPortForward,
  disableWebViewMultiprocess,
  forceStopBase,
  getBasePid,
  getInstalledBaseVersion,
  installBaseApk,
  pickAdbDevice,
  removePortForward,
  resolveAdbPath,
  resolveBaseApkPath,
  startBaseActivity,
} from './adb.js'
import { buildDebugPackage, type DebugPackageBundle } from './package.js'
import { createDeviceDebugLogcatCollector } from './logcat-collector.js'
import { createDeviceDebugWsClient } from './session-ws.js'
import type { DeviceDebugSessionUser } from './session-user.js'
import {
  createDevtoolsProxy,
  fetchDevtoolsTarget,
  type DevtoolsProxy,
} from './devtools-proxy.js'

export const BASE_APP_VERSION_CODE = 10
export const BASE_WS_PORT = 39080
const MAX_LOGS = 2000
const MAX_PACKAGE_BYTES = 96 * 1024 * 1024

export interface DeviceDebugManager {
  getStatus: () => DeviceDebugStatus
  getSnapshot: () => DeviceDebugSnapshot
  toggle: (target: DeviceDebugTarget, user?: DeviceDebugSessionUser | null) => Promise<DeviceDebugStatus>
  reload: () => Promise<DeviceDebugStatus>
  stop: () => Promise<DeviceDebugStatus>
  dispose: () => void
  serviceEval: (script: string) => Promise<string>
  renderEval: (script: string) => Promise<string>
  getDevtoolsEndpoint: () => Promise<{ port: number; targetPath: string }>
}

function idleStatus(): DeviceDebugStatus {
  return { running: false, phase: 'idle', message: '未开始真机调试' }
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

export function createDeviceDebugManager(options: {
  onEvent: (event: DeviceDebugEvent) => void
}): DeviceDebugManager {
  const logs: DeviceDebugLogEntry[] = []
  let status = idleStatus()
  let generation = 0
  let ws: WebSocket | null = null
  let logSeq = 0
  let adbPath: string | null = null
  let serial: string | null = null
  let localPort: number | null = null
  let cdpForwardPort: number | null = null
  let cdpProxy: DevtoolsProxy | null = null
  let currentTarget: DeviceDebugTarget | null = null
  let reloadingGen: number | null = null

  function emit(event: DeviceDebugEvent): void {
    options.onEvent(event)
  }

  function emitStatus(): void {
    emit({ type: 'status', status: getStatus() })
  }

  function getStatus(): DeviceDebugStatus {
    return { ...status }
  }

  function emitLog(source: DeviceDebugLogEntry['source'], level: DeviceDebugLogEntry['level'], text: string): void {
    const trimmed = text.trimEnd()
    if (!trimmed) return
    const entry: DeviceDebugLogEntry = { seq: ++logSeq, ts: Date.now(), source, level, text: trimmed }
    logs.push(entry)
    if (logs.length > MAX_LOGS) logs.splice(0, logs.length - MAX_LOGS)
    emit({ type: 'log', entry })
  }

  function setStatus(patch: Partial<DeviceDebugStatus>): void {
    status = { ...status, ...patch }
    emitStatus()
  }

  function isCurrent(gen: number): boolean {
    return gen === generation
  }

  const wsClient = createDeviceDebugWsClient()
  const logcatCollector = createDeviceDebugLogcatCollector({
    isCurrent,
    isRunning: () => status.running,
    emitLog,
  })

  function detachResources(): { adbPath: string; serial: string; ports: number[] } | null {
    logcatCollector.stop()
    wsClient.rejectPending('调试会话已停止')
    const socket = ws
    ws = null
    if (socket) {
      try {
        socket.terminate()
      } catch {
        // already closed
      }
    }
    const proxy = cdpProxy
    cdpProxy = null
    if (proxy) proxy.close()
    const ports = [localPort, cdpForwardPort].filter((port): port is number => port !== null)
    const detached = adbPath && serial && ports.length > 0
      ? { adbPath, serial, ports }
      : null
    adbPath = null
    serial = null
    localPort = null
    cdpForwardPort = null
    reloadingGen = null
    return detached
  }

  async function removeForwards(forward: { adbPath: string; serial: string; ports: number[] }): Promise<void> {
    for (const port of forward.ports) {
      await removePortForward(forward.adbPath, forward.serial, port)
    }
  }

  async function stop(): Promise<DeviceDebugStatus> {
    generation += 1
    const previous = status
    const forward = detachResources()
    currentTarget = null
    if (forward) await removeForwards(forward)
    status = {
      running: false,
      phase: 'idle',
      message: '已停止真机调试',
      ...(previous.dirPath ? { dirPath: previous.dirPath } : {}),
      ...(previous.appId ? { appId: previous.appId } : {}),
      ...(previous.name ? { name: previous.name } : {}),
    }
    emitStatus()
    return getStatus()
  }

  async function buildAndInstallPackage(
    gen: number,
    socket: WebSocket,
    target: DeviceDebugTarget,
    mode: 'start' | 'reload',
  ): Promise<DebugPackageBundle> {
    const assertCurrent = () => {
      if (!isCurrent(gen)) throw new Error('调试会话已停止')
    }
    setStatus({
      phase: 'package',
      message: mode === 'reload' ? '打包并重载最新调试包…' : '打包当前项目的最新编译产物…',
    })
    const bundle = buildDebugPackage({
      projectDir: target.dirPath,
      appId: target.appId,
      ...(target.name ? { name: target.name } : {}),
      userDataDir: app.getPath('userData'),
    })
    assertCurrent()
    if (bundle.zip.length > MAX_PACKAGE_BYTES) {
      throw new Error(`调试包过大（${(bundle.zip.length / 1024 / 1024).toFixed(1)} MB）`)
    }
    const action = mode === 'reload' ? '重载' : '上传'
    emitLog(
      'host',
      'info',
      `${action}最新调试包：${bundle.appId} → ${bundle.entryPage}（${(bundle.zip.length / 1024).toFixed(1)} KB，${bundle.buildId}）`,
    )
    setStatus({
      phase: 'package',
      message:
        mode === 'reload'
          ? `重载调试包并重启小程序（${bundle.entryPage}）…`
          : `上传调试包并启动小程序（${bundle.entryPage}）…`,
    })
    await wsClient.send(
      socket,
      {
        type: 'package_install',
        appId: bundle.appId,
        name: bundle.name,
        path: bundle.entryPage,
        versionCode: bundle.versionCode,
        versionName: bundle.versionName,
        buildId: bundle.buildId,
        zipBase64: bundle.zip.toString('base64'),
      },
      180_000,
    )
    assertCurrent()
    return bundle
  }

  async function startSession(
    gen: number,
    target: DeviceDebugTarget,
    user?: DeviceDebugSessionUser | null,
  ): Promise<void> {
    const assertCurrent = () => {
      if (!isCurrent(gen)) throw new Error('调试会话已停止')
    }

    setStatus({ phase: 'device', message: '查找已连接的 Android 设备…' })
    const adb = resolveAdbPath()
    adbPath = adb
    const { device } = await pickAdbDevice(adb)
    assertCurrent()
    const deviceSerial = device.serial
    serial = deviceSerial
    const deviceLabel = device.model ? `${device.model} (${deviceSerial})` : deviceSerial
    setStatus({
      phase: 'device',
      device: deviceSerial,
      deviceModel: device.model,
      message: `已连接设备：${deviceLabel}`,
    })
    emitLog('host', 'info', `使用设备：${deviceLabel}`)

    const singleProcessWebView = await disableWebViewMultiprocess(adb, deviceSerial)
    assertCurrent()
    if (singleProcessWebView) {
      emitLog('host', 'info', '设备 WebView 已切换为单进程模式以兼容调试底座')
    }

    setStatus({ phase: 'base', message: '检查 JYMPS 调试底座版本…' })
    const installedVersion = await getInstalledBaseVersion(adb, deviceSerial)
    assertCurrent()
    if (installedVersion !== BASE_APP_VERSION_CODE) {
      const apkPath = resolveBaseApkPath()
      if (!apkPath) {
        throw new Error('设备未安装最新版 JYMPS 调试底座，且本机找不到底座 APK，请先构建 mpsdebug')
      }
      emitLog('host', 'info', `安装/更新底座：${installedVersion ?? '未安装'} → ${BASE_APP_VERSION_CODE}`)
      setStatus({ phase: 'base', message: '安装/更新 JYMPS 调试底座…' })
      await installBaseApk(adb, deviceSerial, apkPath)
      assertCurrent()
    } else {
      emitLog('host', 'info', `底座版本已是最新（${installedVersion}）`)
    }

    setStatus({ phase: 'launch', message: '启动 JYMPS 调试底座…' })
    const token = randomBytes(16).toString('hex')
    await forceStopBase(adb, deviceSerial)
    assertCurrent()
    await startBaseActivity(adb, deviceSerial, BASE_WS_PORT, token)
    assertCurrent()
    emitLog('host', 'info', '底座已启动')

    const port = await getFreePort()
    assertCurrent()
    localPort = port
    await addPortForward(adb, deviceSerial, port, BASE_WS_PORT)
    assertCurrent()
    setStatus({
      phase: 'connect',
      localPort: port,
      message: `连接底座调试通道 127.0.0.1:${port}…`,
    })
    const socket = await wsClient.connectWithRetry(gen, port, token, isCurrent)
    assertCurrent()
    ws = socket
    wsClient.attach(socket, {
      gen,
      isCurrent,
      isRunning: () => status.running,
      emitLog,
    })

    if (user) {
      setStatus({ phase: 'connect', message: `同步客户端登录用户：${user.name}…` })
      await wsClient.send(socket, { type: 'mock_user', user }, 10_000)
      assertCurrent()
      emitLog(
        'host',
        'info',
        `已同步客户端登录用户：${user.name}${user.workCode ? `（${user.workCode}）` : ''}`,
      )
    }

    const bundle = await buildAndInstallPackage(gen, socket, target, 'start')
    assertCurrent()

    setStatus({
      phase: 'running',
      message: `真机运行中：${bundle.name} @ ${bundle.entryPage}`,
      error: undefined,
    })
    emitLog('host', 'info', `小程序已启动：${bundle.appId} @ ${bundle.entryPage}`)
    logcatCollector.start(gen, adb, deviceSerial)
  }

  async function toggle(
    target: DeviceDebugTarget,
    user?: DeviceDebugSessionUser | null,
  ): Promise<DeviceDebugStatus> {
    if (status.running) {
      return stop()
    }
    generation += 1
    const gen = generation
    const stale = detachResources()
    if (stale) void removeForwards(stale)
    logs.length = 0
    emit({ type: 'clear' })
    currentTarget = target
    status = {
      running: true,
      phase: 'starting',
      message: '准备真机调试…',
      dirPath: target.dirPath,
      appId: target.appId,
      ...(target.name ? { name: target.name } : {}),
    }
    emitStatus()
    void startSession(gen, target, user).catch((error: unknown) => {
      const forward = detachResources()
      if (forward) void removeForwards(forward)
      if (!isCurrent(gen)) return
      const message = error instanceof Error ? error.message : String(error)
      emitLog('host', 'error', message)
      status = {
        ...status,
        running: false,
        phase: 'error',
        message,
        error: message,
      }
      emitStatus()
    })
    return getStatus()
  }

  async function reload(): Promise<DeviceDebugStatus> {
    const socket = ws
    const target = currentTarget
    if (!status.running || !socket) throw new Error('真机调试未运行')
    if (status.phase !== 'running') throw new Error('真机调试尚未运行完成')
    if (!target) throw new Error('缺少当前调试项目信息')
    const gen = generation
    if (reloadingGen === gen) throw new Error('正在重载中')
    reloadingGen = gen
    try {
      const bundle = await buildAndInstallPackage(gen, socket, target, 'reload')
      if (!isCurrent(gen)) return getStatus()
      status = {
        ...status,
        running: true,
        phase: 'running',
        message: `真机运行中：${bundle.name} @ ${bundle.entryPage}`,
        error: undefined,
      }
      emitLog('host', 'info', `小程序已重载：${bundle.appId} @ ${bundle.entryPage}`)
      emitStatus()
      return getStatus()
    } catch (error) {
      if (isCurrent(gen)) {
        const message = error instanceof Error ? error.message : String(error)
        emitLog('host', 'error', `重载失败：${message}`)
        status = { ...status, running: true, phase: 'running', message: `重载失败：${message}` }
        emitStatus()
      }
      throw error
    } finally {
      if (reloadingGen === gen) reloadingGen = null
    }
  }

  async function evalOnDevice(type: 'service_eval' | 'render_eval', script: string): Promise<string> {
    const socket = ws
    if (!socket || !status.running) throw new Error('真机调试未运行')
    const result = await wsClient.send(socket, { type, script }, 15_000)
    return String(result.value ?? '')
  }

  async function createDevtoolsEndpoint(): Promise<{ port: number; targetPath: string }> {
    const adb = adbPath
    const deviceSerial = serial
    if (!adb || !deviceSerial) throw new Error('真机调试未运行')
    const pid = await getBasePid(adb, deviceSerial)
    if (!pid) throw new Error('底座 APP 未运行，无法打开渲染 HTML')
    const forwardPort = await getFreePort()
    await addAbstractForward(adb, deviceSerial, forwardPort, `webview_devtools_remote_${pid}`)
    cdpForwardPort = forwardPort
    try {
      const proxy = await createDevtoolsProxy(forwardPort)
      cdpProxy = proxy
      const target = await fetchDevtoolsTarget(proxy.port)
      return { port: proxy.port, targetPath: `/devtools/page/${target.id}` }
    } catch (error) {
      cdpProxy?.close()
      cdpProxy = null
      if (cdpForwardPort === forwardPort) cdpForwardPort = null
      await removePortForward(adb, deviceSerial, forwardPort)
      throw error
    }
  }

  async function getDevtoolsEndpoint(): Promise<{ port: number; targetPath: string }> {
    const proxy = cdpProxy
    if (proxy) {
      try {
        const target = await fetchDevtoolsTarget(proxy.port)
        return { port: proxy.port, targetPath: `/devtools/page/${target.id}` }
      } catch {
        proxy.close()
        cdpProxy = null
        const stalePort = cdpForwardPort
        cdpForwardPort = null
        if (stalePort !== null && adbPath && serial) {
          void removePortForward(adbPath, serial, stalePort)
        }
      }
    }
    return createDevtoolsEndpoint()
  }

  return {
    getStatus,
    getSnapshot: () => ({ status: getStatus(), logs: [...logs] }),
    toggle,
    reload,
    stop,
    dispose: () => {
      generation += 1
      currentTarget = null
      const forward = detachResources()
      if (forward) void removeForwards(forward)
    },
    serviceEval: (script) => evalOnDevice('service_eval', script),
    renderEval: (script) => evalOnDevice('render_eval', script),
    getDevtoolsEndpoint: () => getDevtoolsEndpoint(),
  }
}
