import { WebSocket } from 'ws'
import type { DeviceDebugLogEntry } from '../../../shared/device-debug.js'

const CONNECT_TIMEOUT_MS = 20_000
const CONNECT_RETRY_MS = 300

interface PendingRequest {
  resolve: (value: Record<string, unknown>) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

export interface DeviceDebugWsClient {
  connectWithRetry: (
    gen: number,
    port: number,
    token: string,
    isCurrent: (gen: number) => boolean,
  ) => Promise<WebSocket>
  send: (
    socket: WebSocket,
    message: Record<string, unknown>,
    timeoutMs: number,
  ) => Promise<Record<string, unknown>>
  attach: (
    socket: WebSocket,
    options: {
      gen: number
      isCurrent: (gen: number) => boolean
      isRunning: () => boolean
      emitLog: (
        source: DeviceDebugLogEntry['source'],
        level: DeviceDebugLogEntry['level'],
        text: string,
      ) => void
    },
  ) => void
  rejectPending: (message: string) => void
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function createDeviceDebugWsClient(): DeviceDebugWsClient {
  let pending = new Map<string, PendingRequest>()
  let requestSeq = 0

  function rejectPending(message: string): void {
    for (const request of pending.values()) {
      clearTimeout(request.timer)
      request.reject(new Error(message))
    }
    pending = new Map()
  }

  function send(
    socket: WebSocket,
    message: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const id = `req-${++requestSeq}`
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error('等待底座响应超时'))
      }, timeoutMs)
      pending.set(id, { resolve, reject, timer })
      try {
        socket.send(JSON.stringify({ ...message, requestId: id }))
      } catch (error) {
        clearTimeout(timer)
        pending.delete(id)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  function attach(
    socket: WebSocket,
    options: {
      gen: number
      isCurrent: (gen: number) => boolean
      isRunning: () => boolean
      emitLog: (
        source: DeviceDebugLogEntry['source'],
        level: DeviceDebugLogEntry['level'],
        text: string,
      ) => void
    },
  ): void {
    const { gen, isCurrent, isRunning, emitLog } = options
    socket.on('message', (data) => {
      if (!isCurrent(gen)) return
      let message: Record<string, unknown>
      try {
        message = JSON.parse(String(data)) as Record<string, unknown>
      } catch {
        return
      }
      const type = typeof message.type === 'string' ? message.type : ''
      if (type === 'log') {
        const level = message.level === 'error' || message.level === 'warn' ? message.level : 'info'
        emitLog('host', level, String(message.text ?? ''))
        return
      }
      const requestId = typeof message.requestId === 'string' ? message.requestId : ''
      if (requestId && pending.has(requestId)) {
        const request = pending.get(requestId)!
        pending.delete(requestId)
        clearTimeout(request.timer)
        if (type === 'error' || message.ok === false) {
          request.reject(new Error(String(message.message ?? '底座返回错误')))
        } else {
          request.resolve(message)
        }
        return
      }
      if (type === 'error') {
        emitLog('host', 'error', String(message.message ?? '底座返回错误'))
      }
    })
    socket.on('error', (error) => {
      if (!isCurrent(gen)) return
      emitLog('host', 'warn', `调试通道错误：${error.message}`)
    })
    socket.on('close', () => {
      if (!isCurrent(gen) || !isRunning()) return
      emitLog('host', 'warn', '调试通道已断开')
    })
  }

  function connectOnce(
    gen: number,
    port: number,
    token: string,
    isCurrent: (gen: number) => boolean,
  ): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}`)
      let settled = false
      const timer = setTimeout(() => {
        fail(new Error('连接底座超时'))
      }, CONNECT_TIMEOUT_MS)

      function fail(error: Error): void {
        if (settled) return
        settled = true
        clearTimeout(timer)
        socket.terminate()
        reject(error)
      }

      socket.once('open', () => {
        if (!isCurrent(gen)) {
          fail(new Error('调试会话已停止'))
          return
        }
        socket.send(JSON.stringify({ type: 'hello', token }))
      })
      socket.on('message', (data) => {
        if (settled) return
        let message: Record<string, unknown>
        try {
          message = JSON.parse(String(data)) as Record<string, unknown>
        } catch {
          return
        }
        if (message.type === 'hello_ok') {
          settled = true
          clearTimeout(timer)
          resolve(socket)
        } else if (message.type === 'error') {
          fail(new Error(String(message.message ?? '底座鉴权失败')))
        }
      })
      socket.once('error', (error) => {
        fail(error instanceof Error ? error : new Error(String(error)))
      })
      socket.once('close', () => {
        if (!settled) fail(new Error('底座连接已关闭'))
      })
    })
  }

  async function connectWithRetry(
    gen: number,
    port: number,
    token: string,
    isCurrent: (gen: number) => boolean,
  ): Promise<WebSocket> {
    const deadline = Date.now() + CONNECT_TIMEOUT_MS
    let lastError: Error = new Error('连接底座超时')
    while (Date.now() < deadline && isCurrent(gen)) {
      try {
        return await connectOnce(gen, port, token, isCurrent)
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error))
        if (!isCurrent(gen)) break
        await delay(CONNECT_RETRY_MS)
      }
    }
    throw lastError
  }

  return { connectWithRetry, send, attach, rejectPending }
}
