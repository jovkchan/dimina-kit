import { spawn, type ChildProcess } from 'node:child_process'
import type { DeviceDebugLogEntry } from '../../../shared/device-debug.js'
import { getBasePid } from './adb.js'
import { parseChromiumConsoleLine } from './logcat-parser.js'

export interface DeviceDebugLogcatCollector {
  start: (gen: number, adb: string, deviceSerial: string) => void
  stop: () => void
}

export function createDeviceDebugLogcatCollector(options: {
  isCurrent: (gen: number) => boolean
  isRunning: () => boolean
  emitLog: (
    source: DeviceDebugLogEntry['source'],
    level: DeviceDebugLogEntry['level'],
    text: string,
  ) => void
}): DeviceDebugLogcatCollector {
  let logcat: ChildProcess | null = null

  function handleLogcatLine(line: string): void {
    if (!line) return
    const match = line.match(/^([VDIWEF])\/(.+?)\(\s*\d+\):\s?(.*)$/)
    if (!match) return
    const levelChar = match[1]
    const tag = match[2] ?? ''
    const text = match[3] ?? ''
    if (tag.startsWith('QuickJSEngine')) {
      if (!text.includes('[JS]')) return
      const level = levelChar === 'E' ? 'error' : levelChar === 'W' ? 'warn' : 'log'
      options.emitLog('service', level, text)
      return
    }
    if (tag !== 'chromium') return
    const parsed = parseChromiumConsoleLine(text)
    if (!parsed) return
    options.emitLog('render', parsed.level, parsed.text)
  }

  function start(gen: number, adb: string, deviceSerial: string): void {
    void getBasePid(adb, deviceSerial).then((pid) => {
      if (!options.isCurrent(gen)) return
      const args = ['-s', deviceSerial, 'logcat']
      if (pid) args.push(`--pid=${pid}`)
      args.push(
        '-v',
        'brief',
        'QuickJSEngine(cpp):V',
        'chromium:V',
        '*:S',
      )
      const child = spawn(adb, args, { windowsHide: true })
      logcat = child
      let buffer = ''
      child.stdout?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string) => {
        if (!options.isCurrent(gen)) return
        buffer += chunk
        let newlineAt = buffer.indexOf('\n')
        while (newlineAt !== -1) {
          const line = buffer.slice(0, newlineAt).replace(/\r$/, '')
          buffer = buffer.slice(newlineAt + 1)
          handleLogcatLine(line)
          newlineAt = buffer.indexOf('\n')
        }
      })
      child.on('error', (error) => {
        if (options.isCurrent(gen)) options.emitLog('host', 'warn', `logcat 采集失败：${error.message}`)
      })
      child.on('exit', (code) => {
        if (logcat === child) logcat = null
        if (options.isCurrent(gen) && options.isRunning() && code !== 0 && code !== null) {
          options.emitLog('host', 'warn', `logcat 已退出（code=${code}）`)
        }
      })
    })
  }

  function stop(): void {
    const child = logcat
    logcat = null
    if (child && !child.killed) {
      try {
        child.kill()
      } catch {
        // already exited
      }
    }
  }

  return { start, stop }
}
