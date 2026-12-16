import http from 'node:http'
import type { Socket } from 'node:net'
import { WebSocket, WebSocketServer } from 'ws'

export interface DevtoolsProxy {
  port: number
  close: () => void
}

export function createDevtoolsProxy(devicePort: number): Promise<DevtoolsProxy> {
  return new Promise((resolve, reject) => {
    const sockets = new Set<Socket>()
    const pairs = new Set<{ client: WebSocket; upstream: WebSocket }>()
    const wss = new WebSocketServer({ noServer: true })
    let proxyPort = 0

    const server = http.createServer((req, res) => {
      if (req.url === '/json/protocol') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ version: { major: '1', minor: '3' }, domains: [] }))
        return
      }
      if (req.url === '/json' || req.url === '/json/list' || req.url === '/json/version') {
        const upstream = http.get(
          { host: '127.0.0.1', port: devicePort, path: req.url },
          (upstreamRes) => {
            let body = ''
            upstreamRes.setEncoding('utf8')
            upstreamRes.on('data', (chunk: string) => {
              body += chunk
            })
            upstreamRes.on('end', () => {
              const rewritten = body.replaceAll(
                `127.0.0.1:${devicePort}`,
                `127.0.0.1:${proxyPort}`,
              )
              res.writeHead(upstreamRes.statusCode ?? 200, {
                'Content-Type': 'application/json',
              })
              res.end(rewritten)
            })
          },
        )
        upstream.on('error', () => {
          res.writeHead(502, { 'Content-Type': 'text/plain' })
          res.end('device WebView CDP unavailable')
        })
        return
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('not found')
    })

    server.on('connection', (socket) => {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
    })

    server.on('upgrade', (req, socket, head) => {
      wss.handleUpgrade(req, socket, head, (client) => {
        const upstream = new WebSocket(`ws://127.0.0.1:${devicePort}${req.url ?? '/'}`)
        const queue: Array<[unknown, boolean]> = []
        const pair = { client, upstream }
        pairs.add(pair)
        client.on('message', (data, isBinary) => {
          if (upstream.readyState === WebSocket.OPEN) {
            upstream.send(data, { binary: isBinary })
          } else {
            queue.push([data, isBinary])
          }
        })
        upstream.on('open', () => {
          for (const [data, isBinary] of queue) {
            upstream.send(data as never, { binary: isBinary })
          }
          queue.length = 0
        })
        upstream.on('message', (data, isBinary) => {
          if (client.readyState === WebSocket.OPEN) {
            client.send(data, { binary: isBinary })
          }
        })
        const cleanup = () => {
          pairs.delete(pair)
          try {
            client.close()
          } catch { /* already closed */ }
          try {
            upstream.close()
          } catch { /* already closed */ }
        }
        client.on('close', cleanup)
        upstream.on('close', cleanup)
        client.on('error', () => {
          try {
            upstream.terminate()
          } catch { /* already closed */ }
        })
        upstream.on('error', () => {
          try {
            client.terminate()
          } catch { /* already closed */ }
        })
      })
    })

    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        reject(new Error('无法分配本地 DevTools 代理端口'))
        return
      }
      proxyPort = address.port
      resolve({
        port: proxyPort,
        close: () => {
          for (const { client, upstream } of pairs) {
            try {
              client.terminate()
            } catch { /* already closed */ }
            try {
              upstream.terminate()
            } catch { /* already closed */ }
          }
          pairs.clear()
          for (const socket of sockets) socket.destroy()
          sockets.clear()
          wss.close()
          server.close()
        },
      })
    })
  })
}

export function fetchDevtoolsTarget(proxyPort: number): Promise<{ id: string; title: string }> {
  return new Promise((resolve, reject) => {
    const request = http.get(
      { host: '127.0.0.1', port: proxyPort, path: '/json', timeout: 4000 },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          body += chunk
        })
        res.on('end', () => {
          try {
            const targets = JSON.parse(body) as Array<{ id?: string; title?: string; type?: string }>
            const target = targets.find((item) => item.type === 'page') ?? targets[0]
            if (!target?.id) {
              reject(new Error('设备 WebView 没有可调试的页面'))
              return
            }
            resolve({ id: target.id, title: target.title ?? '' })
          } catch (error) {
            reject(new Error(`设备 WebView 调试目标解析失败：${error instanceof Error ? error.message : String(error)}`))
          }
        })
      },
    )
    request.on('timeout', () => {
      request.destroy(new Error('读取设备 WebView 调试目标超时'))
    })
    request.on('error', reject)
  })
}
