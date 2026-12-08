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
  data?: { appId?: unknown }
}

interface MpsListEnvelope {
  code?: number
  msg?: string
  data?: unknown
}

/** 把 HTTP 状态 + 服务端信封翻译成用户能看懂的报错。 */
function mpsError(status: number, body: MpsEnvelope | null): Error {
  if (status === 401 || body?.code === 401) return new Error('登录已过期，请重新登录后重试')
  if (status === 403 || body?.code === 403) return new Error(body?.msg || '没有权限执行该操作')
  const msg = body?.msg && body.msg.trim() ? body.msg.trim() : `服务端返回 HTTP ${status}`
  return new Error(msg)
}

export function createMpsAppCreator(deps: MpsDeps): MpsAppCreator {
  const base = deps.baseUrl.trim().replace(/\/+$/, '')
  return {
    async createApp(name: string): Promise<string> {
      const res = await fetch(`${base}/v1/dev/app`, {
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
      const res = await fetch(`${base}/v1/dev/app/list`, {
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
  }
}
