/**
 * mps 客户端契约：新建应用走 `/v1/dev/app`（只校验登录，负责人=自己），
 * 只要出任何问题都必须抛出**可直接展示**的错误 —— IPC 层会把它弹成原生对话框。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createMpsAppCreator } from './index.js'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('createMpsAppCreator — /v1/dev/app', () => {
  it('POST {mps}/v1/dev/app，带 Bearer token 与 {name}，返回 data.appId', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({ code: 200, msg: '操作成功', data: { appId: 'jymp0123456789abcdef' } }))
    vi.stubGlobal('fetch', fetchMock)

    const creator = createMpsAppCreator({ baseUrl: 'http://127.0.0.1:8092/', token: '42:abc' })
    const appId = await creator.createApp('看板')

    expect(appId).toBe('jymp0123456789abcdef')
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url, '基址结尾的斜杠不能重复').toBe('http://127.0.0.1:8092/v1/dev/app')
    expect(init?.method).toBe('POST')
    expect((init?.headers as Record<string, string>).authorization).toBe('Bearer 42:abc')
    expect(JSON.parse(String(init?.body))).toEqual({ name: '看板' })
  })

  it('UAT/正式走网关前缀（{主服务}/mps）时同样可用', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({ code: 200, data: { appId: 'jymp01' } }))
    vi.stubGlobal('fetch', fetchMock)

    await createMpsAppCreator({ baseUrl: 'https://host/japi/mps', token: 't' }).createApp('x')

    expect(fetchMock.mock.calls[0]![0]).toBe('https://host/japi/mps/v1/dev/app')
  })

  it('401 翻译成“登录已过期”，而不是裸 HTTP 码', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ code: 401, msg: '未登录或会话已过期' }, 401)))

    await expect(
      createMpsAppCreator({ baseUrl: 'http://h', token: 't' }).createApp('x'),
    ).rejects.toThrow(/登录已过期/)
  })

  it('403 带上服务端 msg（例如没有权限码时能看懂原因）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ code: 403, msg: '无权限: mps:app:edit' }, 403)))

    await expect(
      createMpsAppCreator({ baseUrl: 'http://h', token: 't' }).createApp('x'),
    ).rejects.toThrow('无权限: mps:app:edit')
  })

  it('500 但带了 msg 时用 msg，没有 msg 时给出 HTTP 状态', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ code: 500, msg: '创建 Git 仓库失败，应用未创建' }, 500)))
    await expect(
      createMpsAppCreator({ baseUrl: 'http://h', token: 't' }).createApp('x'),
    ).rejects.toThrow('创建 Git 仓库失败，应用未创建')

    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 502 })))
    await expect(
      createMpsAppCreator({ baseUrl: 'http://h', token: 't' }).createApp('x'),
    ).rejects.toThrow(/HTTP 502/)
  })

  it('响应缺 appId 时明确报错（不能静默返回空 id）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ code: 200, data: {} })))

    await expect(
      createMpsAppCreator({ baseUrl: 'http://h', token: 't' }).createApp('x'),
    ).rejects.toThrow(/未返回 appId/)
  })
})

/**
 * 服务没启动时 `fetch` 只会抛 `fetch failed` —— 对用户毫无意义，界面看起来就是
 * "点了没反应/卡死"。这些用例钉住：网络层失败必须翻译成能照着做的提示，并且
 * 请求必须有超时上限（连接被丢弃而不是拒绝时不会自己失败）。
 */
describe('createMpsAppCreator — 服务不可达', () => {
  function refused(): Error {
    const err = new TypeError('fetch failed')
    ;(err as { cause?: unknown }).cause = { code: 'ECONNREFUSED' }
    return err
  }

  it('连接被拒绝时提示"请确认服务已启动"，并带上连的地址', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(refused())))

    await expect(
      createMpsAppCreator({ baseUrl: 'http://127.0.0.1:8092', token: 't' }).createApp('x'),
    ).rejects.toThrow('无法连接服务端（http://127.0.0.1:8092），请确认服务已启动')
  })

  it('超时提示"连接服务端超时"，而不是一直转圈', async () => {
    const timeout = new Error('The operation was aborted due to timeout')
    timeout.name = 'TimeoutError'
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(timeout)))

    await expect(
      createMpsAppCreator({ baseUrl: 'http://h', token: 't' }).submitVersion('jymp01', 'v1.0.0'),
    ).rejects.toThrow(/连接服务端超时（http:\/\/h）/)
  })

  it('DNS 解析失败时提示检查网络或服务地址', async () => {
    const err = new TypeError('fetch failed')
    ;(err as { cause?: unknown }).cause = { code: 'ENOTFOUND' }
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(err)))

    await expect(
      createMpsAppCreator({ baseUrl: 'https://nope.invalid', token: 't' }).listApps(),
    ).rejects.toThrow(/无法解析服务端地址（https:\/\/nope\.invalid）/)
  })

  it('每个请求都带超时信号（否则连接被丢弃时会永远等下去）', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse({ code: 200, data: { appId: 'jymp01' } }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await createMpsAppCreator({ baseUrl: 'http://h', token: 't' }).createApp('x')

    expect(fetchMock.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal)
  })
})

describe('createMpsAppCreator — /v1/dev/app/list', () => {
  const fetchMock = (rows: unknown) =>
    vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify({ code: 200, msg: '操作成功', data: rows }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )

  it('把服务端行映射成 {appId,name}（camelCase，与 model.App 的 json tag 一致），并丢掉没有 appId 的行', async () => {
    vi.stubGlobal('fetch', fetchMock([
      { appId: 'jymp-a', name: '看板', status: '0' },
      { appId: '', name: '坏数据' },
      { name: '缺 id' },
    ]))

    const apps = await createMpsAppCreator({ baseUrl: 'http://h', token: 't' }).listApps()

    expect(apps).toEqual([{ appId: 'jymp-a', name: '看板', status: '0' }])
  })

  it('401 时抛出可展示的错误（列表页会退回"没有远端应用"）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ code: 401, msg: '未登录' }, 401)))

    await expect(
      createMpsAppCreator({ baseUrl: 'http://h', token: 't' }).listApps(),
    ).rejects.toThrow(/登录已过期/)
  })
})
