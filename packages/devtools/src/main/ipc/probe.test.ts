/**
 * 服务端环境「测试连接」的探测语义。
 *
 * 真实故障：主服务填 8085、mps 实际在 8092，`mpsBaseUrl` 留空会静默回落到
 * `{主服务}/mps` → 404。用户登录正常、头像正常，却一个线上应用都看不到，
 * 只能靠猜端口。这个探测让配置阶段就能发现。
 *
 * 判定标准是「服务端有应答」而不是「返回 2xx」：主服务根路径与 mps 的应用列表
 * 都可能要求鉴权（401）或没有该路由（404），但**能返回状态码就说明地址是对的**。
 * 真正要抓的是连不上（ECONNREFUSED / 超时）—— 那才是端口填错的表现。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { probeServer } from './probe.js'

afterEach(() => {
  vi.unstubAllGlobals()
})

function refused(): Error {
  const err = new TypeError('fetch failed')
  ;(err as { cause?: unknown }).cause = { code: 'ECONNREFUSED' }
  return err
}

describe('probeServer — 地址可达性', () => {
  it('200 视为可达', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('ok', { status: 200 })))
    const result = await probeServer('http://h/health')
    expect(result.ok).toBe(true)
    expect(result.url).toBe('http://h/health')
  })

  it('401 也算可达（服务在，只是要鉴权）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 401 })))
    const result = await probeServer('http://h/v1/dev/app/list')
    expect(result.ok, '401 证明地址是对的，不能报成不可达').toBe(true)
    expect(result.error).toContain('401')
  })

  it('404 也算可达（路由不存在，但服务在）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))
    const result = await probeServer('http://h/mps/v1/dev/app/list')
    expect(result.ok).toBe(true)
    expect(result.error).toContain('404')
  })

  it('连接被拒绝时报不可达，并说明是端口没有服务', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(refused())))
    const result = await probeServer('http://127.0.0.1:8092/v1/dev/app/list')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('端口没有服务')
    expect(result.url, '失败时必须回显实际请求地址').toBe(
      'http://127.0.0.1:8092/v1/dev/app/list',
    )
  })

  it('超时时报不可达', async () => {
    const timeout = new Error('aborted')
    timeout.name = 'TimeoutError'
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(timeout)))
    const result = await probeServer('http://h/x')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('超时')
  })

  it('域名解析失败时报不可达', async () => {
    const err = new TypeError('fetch failed')
    ;(err as { cause?: unknown }).cause = { code: 'ENOTFOUND' }
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(err)))
    const result = await probeServer('https://nope.invalid/x')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('域名解析失败')
  })

  it('探测带超时信号（不可达地址不能把配置页卡住）', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response('', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await probeServer('http://h/x')
    expect(fetchMock.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal)
  })
})
