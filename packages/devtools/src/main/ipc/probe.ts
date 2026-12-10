/**
 * 服务端基址探活。
 *
 * 判定标准是「服务端有应答」而不是「返回 2xx」：主服务根路径与 mps 的应用列表
 * 都可能要求鉴权（401）或没有该路由（404），但**能返回状态码就说明地址是对的**。
 * 真正要抓的是连不上（ECONNREFUSED / 超时）—— 那才是端口填错的表现。
 *
 * 为什么需要：主服务填 8085、mps 实际在 8092 时，`mpsBaseUrl` 留空会静默回落到
 * `{主服务}/mps` → 404，用户登录正常、头像正常，却一个线上应用都看不到。
 */

/** 单个基址的探测结果。 */
export interface ServerProbeResult {
  /** 实际请求的地址（含探活路径），失败时用户能照着改。 */
  url: string
  ok: boolean
  /** 失败原因（HTTP 状态 / 网络错误）。 */
  error?: string
}

/** 探活超时：配置页不该因为一个不可达地址卡住。 */
const PROBE_TIMEOUT_MS = 6000

export async function probeServer(url: string): Promise<ServerProbeResult> {
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    // 401/403/404 都算"地址通"：服务在，只是这个探活路径要鉴权或不存在。
    return { url, ok: true, ...(res.ok ? {} : { error: `HTTP ${res.status}（地址可达）` }) }
  } catch (err) {
    const code = (err as { cause?: { code?: string } })?.cause?.code ?? ''
    const name = err instanceof Error ? err.name : ''
    const reason =
      name === 'TimeoutError' || name === 'AbortError'
        ? '连接超时'
        : code === 'ECONNREFUSED'
          ? '连接被拒绝（端口没有服务）'
          : code === 'ENOTFOUND' || code === 'EAI_AGAIN'
            ? '域名解析失败'
            : err instanceof Error
              ? err.message
              : String(err)
    return { url, ok: false, error: reason }
  }
}
