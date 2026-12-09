/**
 * mps（小程序发布管理服务）客户端 —— 只做 devtools 需要的调用。
 *
 * 为什么走 `/v1/dev/app` 而不是管理端的 `/v1/app`：
 *   - `/v1/app` 要求权限码 `mps:app:edit`，普通开发者没有；发给他们又会顺带获得
 *     改/停别人应用的能力（该组的 PUT 只按 id 更新）。
 *   - `/v1/dev/*` 只校验登录，新建时服务端强制「负责人 = 当前登录用户」，
 *     正好对应"谁建的就谁管"，也不多给任何越权能力。
 */
export interface MpsAppCreator {
  /** 新建应用，返回服务端生成的 appId。失败时抛出可直接展示给用户的错误。 */
  createApp(name: string): Promise<string>
  /** 我负责的应用（`/v1/dev/app/list`），用于项目列表与服务端对账。 */
  listApps(): Promise<RemoteApp[]>
  /**
   * 触发服务端编译已推送的 tag（`POST /v1/dev/version/submit`）。
   * 服务端用自己那份仓库令牌 clone(tag) → 编译 → 产物入 MinIO。
   */
  submitVersion(
    appId: string,
    gitTag: string,
    changelog?: string,
    versionName?: string,
  ): Promise<{ versionId?: number }>
  /**
   * 仓库地址 + 推送凭据（`GET /v1/dev/app/repo`）。
   *
   * 地址与令牌都由服务端下发：客户端不配置 GitLab 基址/group/令牌，也不落盘 ——
   * `pushUrl` 只在这次 push 里用一次。
   */
  getRepo(appId: string): Promise<MpsRepoInfo>
}

/** 服务端下发的仓库信息。 */
export interface MpsRepoInfo {
  appId: string
  /** 只读展示用的仓库地址（不含令牌）。 */
  repoUrl: string
  /** 带用户专用令牌的推送地址；用完即弃，不落盘。 */
  pushUrl: string
  branch: string
}

/** 服务端应用（只取列表用的字段）。 */
export interface RemoteApp {
  appId: string
  name: string
  description?: string
  status?: string
}

export interface MpsDeps {
  /** mps 基址（UAT/正式是 `{主服务}/mps`；本地是 8092）。 */
  baseUrl: string
  /** jcgo 会话 token（`<userId>:<uuid>`），与登录拿到的是同一个。 */
  token: string
}

interface MpsEnvelope {
  code?: number
  msg?: string
  data?: { appId?: unknown; versionId?: unknown }
}

interface MpsListEnvelope {
  code?: number
  msg?: string
  data?: unknown
}

/** 会话失效（401）时抛这个，调用方据此把用户送回登录窗口。 */
export class MpsAuthError extends Error {
  constructor(message = '登录已过期，请重新登录后重试') {
    super(message)
    this.name = 'MpsAuthError'
  }
}

/** 把 HTTP 状态 + 服务端信封翻译成用户能看懂的报错。 */
function mpsError(status: number, body: MpsEnvelope | null): Error {
  if (status === 401 || body?.code === 401) return new MpsAuthError()
  if (status === 403 || body?.code === 403) return new Error(body?.msg || '没有权限执行该操作')
  const msg = body?.msg && body.msg.trim() ? body.msg.trim() : `服务端返回 HTTP ${status}`
  return new Error(msg)
}

/**
 * 请求超时。服务没启动时 `fetch` 在部分网络环境下不会立刻失败（连接被丢弃而不是
 * 拒绝），界面就会一直转圈 —— 用户看到的是"点了没反应/卡死"。给一个上限，
 * 超时后按网络错误报出来。
 */
const MPS_TIMEOUT_MS = 15_000

/** 从请求地址里取 origin，用于告诉用户"连的是哪个服务"。 */
function originOf(url: string): string {
  try {
    return new URL(url).origin
  } catch {
    return url
  }
}

/**
 * 网络层失败（服务没起、DNS 不通、超时）翻译成可展示的错误。
 *
 * 这类失败和"服务端返回了错误码"是两件事：后者有 msg 可显示，前者只有
 * `fetch failed` / `ECONNREFUSED` 这种对用户毫无意义的字符串。不翻译的话，
 * 用户只会看到"发布失败：fetch failed"，无从判断是服务没启动还是网络问题。
 */
function networkError(url: string, err: unknown): Error {
  const origin = originOf(url)
  const name = err instanceof Error ? err.name : ''
  const code = (err as { cause?: { code?: string } })?.cause?.code ?? ''
  if (name === 'TimeoutError' || name === 'AbortError') {
    return new Error(`连接服务端超时（${origin}），请确认服务已启动且网络可用`, { cause: err })
  }
  if (code === 'ECONNREFUSED') {
    return new Error(`无法连接服务端（${origin}），请确认服务已启动`, { cause: err })
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return new Error(`无法解析服务端地址（${origin}），请检查网络或服务地址配置`, { cause: err })
  }
  const detail = err instanceof Error ? err.message : String(err)
  return new Error(`无法连接服务端（${origin}）：${detail}`, { cause: err })
}

/** 带超时与网络错误翻译的 fetch。所有 mps 请求都必须走这里。 */
async function mpsFetch(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(MPS_TIMEOUT_MS) })
  } catch (err) {
    throw networkError(url, err)
  }
}

export function createMpsAppCreator(deps: MpsDeps): MpsAppCreator {
  const base = deps.baseUrl.trim().replace(/\/+$/, '')
  return {
    async createApp(name: string): Promise<string> {
      const res = await mpsFetch(`${base}/v1/dev/app`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${deps.token}`,
        },
        body: JSON.stringify({ name }),
      })
      let body: MpsEnvelope | null
      try {
        body = (await res.json()) as MpsEnvelope
      } catch {
        body = null
      }
      if (!res.ok) throw mpsError(res.status, body)
      const appId = body?.data?.appId
      if (typeof appId !== 'string' || appId.length === 0) {
        throw new Error('服务端未返回 appId')
      }
      return appId
    },

    async listApps(): Promise<RemoteApp[]> {
      const res = await mpsFetch(`${base}/v1/dev/app/list`, {
        headers: { authorization: `Bearer ${deps.token}` },
      })
      let body: MpsListEnvelope | null
      try {
        body = (await res.json()) as MpsListEnvelope
      } catch {
        body = null
      }
      if (!res.ok) throw mpsError(res.status, (body as MpsEnvelope | null) ?? null)
      const rows = Array.isArray(body?.data) ? (body!.data as Array<Record<string, unknown>>) : []
      // 字段名跟服务端 `model.App` 的 json tag 一致（camelCase）：appId / name /
      // description / status。写成 snake_case 会静默拿到空 appId 再被过滤掉 ——
      // 表现就是"列表永远是空的"。
      return rows
        .map((row) => ({
          appId: typeof row.appId === 'string' ? row.appId : '',
          name: typeof row.name === 'string' ? row.name : '',
          ...(typeof row.description === 'string' ? { description: row.description } : {}),
          ...(typeof row.status === 'string' ? { status: row.status } : {}),
        }))
        .filter((app) => app.appId !== '')
    },

    async submitVersion(appId: string, gitTag: string, changelog?: string, versionName?: string) {
      const res = await mpsFetch(`${base}/v1/dev/version/submit`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${deps.token}`,
        },
        body: JSON.stringify({
          appId,
          gitTag,
          ...(changelog ? { changelog } : {}),
          ...(versionName ? { versionName } : {}),
        }),
      })
      let body: MpsEnvelope | null
      try {
        body = (await res.json()) as MpsEnvelope
      } catch {
        body = null
      }
      if (!res.ok) throw mpsError(res.status, body)
      const versionId = body?.data?.versionId
      return typeof versionId === 'number' ? { versionId } : {}
    },

    async getRepo(appId: string): Promise<MpsRepoInfo> {
      const res = await mpsFetch(`${base}/v1/dev/app/repo?appId=${encodeURIComponent(appId)}`, {
        headers: { authorization: `Bearer ${deps.token}` },
      })
      let body: MpsListEnvelope | null
      try {
        body = (await res.json()) as MpsListEnvelope
      } catch {
        body = null
      }
      if (!res.ok) throw mpsError(res.status, (body as MpsEnvelope | null) ?? null)
      const data = (body?.data ?? {}) as Record<string, unknown>
      const repoUrl = typeof data.repoUrl === 'string' ? data.repoUrl : ''
      const pushUrl = typeof data.pushUrl === 'string' ? data.pushUrl : ''
      if (!repoUrl || !pushUrl) throw new Error('服务端未返回仓库地址')
      return {
        appId,
        repoUrl,
        pushUrl,
        branch: typeof data.branch === 'string' && data.branch ? data.branch : 'main',
      }
    },
  }
}
