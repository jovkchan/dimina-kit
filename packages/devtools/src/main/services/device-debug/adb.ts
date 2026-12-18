import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

export interface AdbDevice {
  serial: string
  model?: string
  state: string
}

export interface AdbExecResult {
  stdout: string
  stderr: string
}

export function resolveAdbPath(): string {
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb'
  const candidates: string[] = []
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (resourcesPath) candidates.push(path.join(resourcesPath, 'platform-tools', exe))
  const androidHome = process.env.ANDROID_HOME?.trim()
  const androidSdkRoot = process.env.ANDROID_SDK_ROOT?.trim()
  if (androidHome) candidates.push(path.join(androidHome, 'platform-tools', exe))
  if (androidSdkRoot) candidates.push(path.join(androidSdkRoot, 'platform-tools', exe))
  const localAppData = process.env.LOCALAPPDATA?.trim()
  if (localAppData) candidates.push(path.join(localAppData, 'Android', 'Sdk', 'platform-tools', exe))
  const home = process.env.HOME?.trim() || process.env.USERPROFILE?.trim()
  if (home) {
    candidates.push(path.join(home, 'Android', 'Sdk', 'platform-tools', exe))
    candidates.push(path.join(home, 'Library', 'Android', 'sdk', 'platform-tools', exe))
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return exe
}

export function runAdb(
  adbPath: string,
  args: string[],
  timeoutMs = 15_000,
): Promise<AdbExecResult> {
  return new Promise((resolve, reject) => {
    execFile(
      adbPath,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const out = String(stdout ?? '')
        const err = String(stderr ?? '')
        if (error) {
          const detail = err.trim() || out.trim() || error.message
          reject(new Error(detail))
          return
        }
        resolve({ stdout: out, stderr: err })
      },
    )
  })
}

export async function runAdbShell(
  adbPath: string,
  serial: string,
  args: string[],
  timeoutMs = 15_000,
): Promise<string> {
  const result = await runAdb(adbPath, ['-s', serial, 'shell', ...args], timeoutMs)
  return result.stdout.trim()
}

export function parseAdbDevices(output: string): AdbDevice[] {
  const devices: AdbDevice[] = []
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('List of devices') || line.startsWith('*')) continue
    const parts = line.split(/\s+/)
    const serial = parts[0]
    const state = parts[1]
    if (!serial || !state) continue
    const modelPart = parts.find((part) => part.startsWith('model:'))
    devices.push({
      serial,
      state,
      ...(modelPart ? { model: modelPart.slice('model:'.length) } : {}),
    })
  }
  return devices
}

export async function listAdbDevices(adbPath: string): Promise<AdbDevice[]> {
  const result = await runAdb(adbPath, ['devices', '-l'], 15_000)
  return parseAdbDevices(result.stdout)
}

export async function pickAdbDevice(adbPath: string): Promise<{ device: AdbDevice; devices: AdbDevice[] }> {
  const devices = await listAdbDevices(adbPath)
  const online = devices.filter((device) => device.state === 'device')
  if (online.length === 0) {
    const unauthorized = devices.find((device) => device.state === 'unauthorized')
    if (unauthorized) {
      throw new Error('Android 设备未授权：请在手机上确认 USB 调试授权后重试')
    }
    const offline = devices.find((device) => device.state === 'offline')
    if (offline) {
      throw new Error('Android 设备处于离线状态，请重新连接数据线或重启 adb')
    }
    throw new Error('未发现已连接的 Android 设备，请通过 USB 或 WiFi 连接并开启 USB 调试')
  }
  return { device: online[0]!, devices: online }
}

export async function getInstalledBaseVersion(adbPath: string, serial: string): Promise<number | null> {
  const output = await runAdbShell(adbPath, serial, ['dumpsys', 'package', 'com.jinyi.mpsdebug'], 20_000)
  const match = output.match(/versionCode=(\d+)/)
  return match ? Number(match[1]) : null
}

// Old system WebViews on some Android 12 devices stop spawning sandboxed renderers after
// repeated base launches; single-process mode avoids the device-wide renderer zygote.
export async function disableWebViewMultiprocess(adbPath: string, serial: string): Promise<boolean> {
  try {
    const output = await runAdbShell(
      adbPath,
      serial,
      ['cmd', 'webviewupdate', 'disable-multiprocess'],
      15_000,
    )
    return /success/i.test(output)
  } catch {
    return false
  }
}

export async function installBaseApk(adbPath: string, serial: string, apkPath: string): Promise<void> {
  const rendererPids = await listBaseRendererPids(adbPath, serial)
  await forceStopBase(adbPath, serial)
  await waitForProcessesExit(adbPath, serial, rendererPids)
  const result = await runAdb(adbPath, ['-s', serial, 'install', '-r', apkPath], 180_000)
  const output = `${result.stdout}\n${result.stderr}`
  if (!/Success/i.test(output)) {
    throw new Error(`底座 APK 安装失败：${output.trim() || 'adb install 未返回 Success'}`)
  }
}

async function listBaseRendererPids(adbPath: string, serial: string): Promise<number[]> {
  const output = await runAdbShell(
    adbPath,
    serial,
    ['dumpsys', 'activity', 'services', 'com.jinyi.mpsdebug'],
    20_000,
  )
  const pids = new Set<number>()
  for (const match of output.matchAll(/app=ProcessRecord\{\S+ (\d+):/g)) {
    const pid = Number(match[1])
    if (Number.isInteger(pid) && pid > 0) pids.add(pid)
  }
  return [...pids]
}

// A stopped base's renderer exits asynchronously; replacing the APK before it is gone can
// leave the device WebView zygote unable to spawn renderer processes until reboot.
async function waitForProcessesExit(
  adbPath: string,
  serial: string,
  pids: number[],
  timeoutMs = 10_000,
): Promise<void> {
  if (pids.length === 0) return
  const deadline = Date.now() + timeoutMs
  while (true) {
    const output = await runAdbShell(adbPath, serial, ['ps', '-A', '-o', 'PID'], 15_000)
    const alive = new Set(output.split(/\s+/).map(Number).filter((pid) => Number.isInteger(pid)))
    if (pids.every((pid) => !alive.has(pid))) return
    if (Date.now() >= deadline) {
      throw new Error(`底座渲染进程未在 ${timeoutMs}ms 内退出，已中止底座安装`)
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 100))
  }
}

export async function forceStopBase(adbPath: string, serial: string): Promise<void> {
  await runAdbShell(adbPath, serial, ['am', 'force-stop', 'com.jinyi.mpsdebug'], 15_000)
}

export async function startBaseActivity(
  adbPath: string,
  serial: string,
  wsPort: number,
  token: string,
): Promise<void> {
  const result = await runAdb(
    adbPath,
    [
      '-s',
      serial,
      'shell',
      'am',
      'start',
      '-W',
      '-n',
      'com.jinyi.mpsdebug/.MainActivity',
      '--ei',
      'ws_port',
      String(wsPort),
      '--es',
      'ws_token',
      token,
    ],
    30_000,
  )
  const output = `${result.stdout}\n${result.stderr}`
  if (/Error:|Exception/i.test(output)) {
    throw new Error(`启动底座失败：${output.trim()}`)
  }
}

export async function addPortForward(
  adbPath: string,
  serial: string,
  localPort: number,
  remotePort: number,
): Promise<void> {
  const result = await runAdb(
    adbPath,
    ['-s', serial, 'forward', `tcp:${localPort}`, `tcp:${remotePort}`],
    15_000,
  )
  const output = `${result.stdout}\n${result.stderr}`.trim()
  if (output && !/\d+/.test(output)) {
    throw new Error(`adb forward 失败：${output}`)
  }
}

export async function addAbstractForward(
  adbPath: string,
  serial: string,
  localPort: number,
  socketName: string,
): Promise<void> {
  const result = await runAdb(
    adbPath,
    ['-s', serial, 'forward', `tcp:${localPort}`, `localabstract:${socketName}`],
    15_000,
  )
  const output = `${result.stdout}\n${result.stderr}`.trim()
  if (output && !/\d+/.test(output)) {
    throw new Error(`adb forward 失败：${output}`)
  }
}

export async function removePortForward(adbPath: string, serial: string, localPort: number): Promise<void> {
  try {
    await runAdb(adbPath, ['-s', serial, 'forward', '--remove', `tcp:${localPort}`], 10_000)
  } catch {
    // Best-effort cleanup: the device may already be gone.
  }
}

export async function getBasePid(adbPath: string, serial: string): Promise<number | null> {
  try {
    const output = await runAdbShell(adbPath, serial, ['pidof', 'com.jinyi.mpsdebug'], 10_000)
    const first = output.split(/\s+/).find((part) => /^\d+$/.test(part))
    return first ? Number(first) : null
  } catch {
    return null
  }
}

export function resolveBaseApkPath(): string | null {
  const candidates: string[] = []
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, 'mpsdebug', 'mpsdebug.apk'))
    candidates.push(path.join(resourcesPath, 'mpsdebug.apk'))
  }
  const cwd = process.cwd()
  candidates.push(path.resolve(cwd, 'mpsdebug/app/build/outputs/apk/debug/app-debug.apk'))
  candidates.push(path.resolve(cwd, '../../mpsdebug/app/build/outputs/apk/debug/app-debug.apk'))
  candidates.push(path.resolve(cwd, '../mpsdebug/app/build/outputs/apk/debug/app-debug.apk'))
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}
