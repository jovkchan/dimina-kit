/**
 * jcgo 登录会话 —— 应用级单例，主进程持有。
 *
 * 为什么放在主进程而不是渲染层：
 *   - 两个窗口（项目列表 / 工作台）必须共享同一个登录态，主进程是它们唯一的
 *     共同祖先；渲染层各自持有一份会立刻分叉。
 *   - token 要落盘加密，`safeStorage` 只在主进程可用。
 *
 * 为什么 deviceCode 固定为 `jcmps-helper-*`：
 *   jcgo 的 `ClientTypeOf` 按 deviceCode 判定客户端类型，同类型只保留最新一条
 *   会话（新登录顶掉旧的）。传空串会被判成 `web`，把用户在浏览器里的管理端
 *   会话踢下线；`jcmps-helper` 前缀走 `helper` 通道，与 web / pda 互不影响。
 */
import { app, safeStorage } from 'electron'
import fs from 'fs'
import path from 'path'

/** jcgo 的登录响应信封：`{ code, msg, data }`，`data` 是 Bearer token。 */
interface LoginEnvelope {
  code: number
  msg?: string
  data?: unknown
}

/** 登录成功后缓存的用户信息，供侧边栏头像与后续接口使用。 */
export interface AuthUser {
  userId: number
  userName: string
  nickName: string
  employeeNo: string
  avatar: string
  deptName: string
  roles: string[]
  permissions: string[]
}

export interface AuthSession {
  token: string
  user: AuthUser
  /** 登录时使用的服务地址，换地址后旧 token 不再可用。 */
  baseUrl: string
}

export interface LoginCredentials {
  username: string
  password: string
}

export interface AuthServiceOptions {
  /** jcgo 主服务地址，如 `http://localhost:8085`。 */
  baseUrl: string
  /** 覆盖落盘路径（测试用）。 */
  storageFile?: string
}

/** 落盘格式：token 用 safeStorage 加密后存 base64，其余字段明文。 */
interface PersistedAuth {
  version: 1
  baseUrl: string
  tokenEnc: string
  user: AuthUser
}

/**
 * 上次登录的账号 —— 与 token 分开存。
 *
 * 退出登录会删掉 token（`jcgo-auth.json`），但账号要留着回填登录框，
 * 否则每次退出后都得重新敲一遍用户名。
 */
interface PersistedLastUser {
  version: 1
  baseUrl: string
  username: string
}

const DEVICE_CODE = 'jcmps-helper-devtools'

function storagePath(opts: AuthServiceOptions): string {
  return opts.storageFile ?? path.join(app.getPath('userData'), 'jcgo-auth.json')
}

/** 上次登录账号的落盘路径（与 token 文件同目录）。 */
function lastUserPath(opts: AuthServiceOptions): string {
  return opts.storageFile
    ? `${opts.storageFile}.last-user.json`
    : path.join(app.getPath('userData'), 'jcgo-last-user.json')
}

/** 去掉末尾斜杠，避免拼出 `//login`。 */
function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '')
}

/**
 * 把 jcgo 的 `{code,msg,data}` 信封解成 token。
 *
 * jcgo 的业务错误走 HTTP 200 + 非 200 的 code（见 bychyContext.Waring），
 * 所以不能只看 HTTP 状态码。
 */
function extractToken(body: unknown): string {
  if (body == null || typeof body !== 'object') {
    throw new Error('登录响应格式不正确')
  }
  const env = body as LoginEnvelope
  if (env.code !== 200) {
    throw new Error(env.msg || `登录失败（code ${env.code}）`)
  }
  if (typeof env.data !== 'string' || env.data === '') {
    throw new Error('登录响应缺少 token')
  }
  return env.data
}

/** `/getInfo` 的 data 形状（只取本服务用到的字段）。 */
interface GetInfoData {
  user?: {
    userId?: string | number
    userName?: string
    nickName?: string
    employeeNo?: string
    avatar?: string
    deptName?: string
  }
  roles?: string[]
  permissions?: string[]
}

function toAuthUser(data: GetInfoData | undefined): AuthUser {
  const u = data?.user ?? {}
  return {
    userId: Number(u.userId ?? 0),
    userName: u.userName ?? '',
    nickName: u.nickName ?? '',
    employeeNo: u.employeeNo ?? '',
    avatar: u.avatar ?? '',
    deptName: u.deptName ?? '',
    roles: Array.isArray(data?.roles) ? data.roles : [],
    permissions: Array.isArray(data?.permissions) ? data.permissions : [],
  }
}

export interface AuthService {
  /** 当前会话；未登录为 null。 */
  current(): AuthSession | null
  /** 登录并缓存会话。失败时抛出可展示的错误消息。 */
  login(credentials: LoginCredentials): Promise<AuthSession>
  /** 退出登录：调 `/logout` 作废服务端会话，并清掉本地缓存。 */
  logout(): Promise<void>
  /**
   * 启动时恢复会话。
   *
   * 只读本地文件是不够的：token 可能已在服务端过期、被踢下线，或用户改了密码。
   * 所以恢复后立刻用 token 调一次 `/getInfo` 验证：
   *   - 200        → 会话有效，顺带刷新用户信息（昵称/头像可能已改）
   *   - 401 / 403  → 会话已失效，清掉本地缓存，返回 null（回登录页）
   *   - 网络错误    → 保留本地会话（离线可用），下次请求再暴露失效
   */
  restore(): Promise<AuthSession | null>
  /** 当前服务地址。 */
  baseUrl(): string
  /**
   * 切换登录服务地址（登录窗口里选环境 / 本地↔UAT↔正式）。
   *
   * token 与地址绑定，所以切换时丢弃当前会话并清掉落盘凭证 —— 否则会把一个
   * 只对旧服务有效的 token 发到新环境去。地址没变时是 no-op（不会误登出）。
   */
  switchServer(baseUrl: string): void
  /** 上次登录的账号（用于回填登录框）；没有则返回空串。 */
  lastUsername(): string
  /**
   * 会话被服务端判定失效（401/403）时调用：清掉本地会话与落盘凭证。
   *
   * 与 `logout()` 的区别：不调 `/logout`（token 已经无效，再调只会多一次失败请求），
   * 只做本地清理，让调用方可以立刻把用户送回登录窗口。
   */
  invalidate(): void
}

export function createAuthService(opts: AuthServiceOptions): AuthService {
  let baseUrl = normalizeBaseUrl(opts.baseUrl)
  const file = storagePath(opts)
  const lastUserFile = lastUserPath(opts)
  let session: AuthSession | null = null

  function rememberUsername(username: string): void {
    try {
      const payload: PersistedLastUser = { version: 1, baseUrl, username }
      fs.mkdirSync(path.dirname(lastUserFile), { recursive: true })
      fs.writeFileSync(lastUserFile, JSON.stringify(payload, null, 2))
    } catch {
      // 记不住账号不影响登录本身。
    }
  }

  function persist(next: AuthSession): void {
    const payload: PersistedAuth = {
      version: 1,
      baseUrl: next.baseUrl,
      tokenEnc: safeStorage.isEncryptionAvailable()
        ? safeStorage.encryptString(next.token).toString('base64')
        : Buffer.from(next.token, 'utf8').toString('base64'),
      user: next.user,
    }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(payload, null, 2), { mode: 0o600 })
  }

  function clearPersisted(): void {
    try {
      fs.rmSync(file, { force: true })
    } catch {
      // 删不掉不影响内存态；下次登录会覆盖。
    }
  }

  async function postJson(url: string, body: unknown, token?: string): Promise<unknown> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (token) headers.Authorization = `Bearer ${token}`
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    })
    // jcgo 的业务错误也是 200，所以这里只拦真正的网络/协议错误。
    const text = await res.text()
    if (!text) return null
    try {
      return JSON.parse(text)
    } catch {
      throw new Error(`服务返回了非 JSON 响应（HTTP ${res.status}）`)
    }
  }

  async function getJson(url: string, token: string): Promise<{ status: number; body: unknown }> {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    const text = await res.text()
    if (!text) return { status: res.status, body: null }
    try {
      return { status: res.status, body: JSON.parse(text) }
    } catch {
      throw new Error(`服务返回了非 JSON 响应（HTTP ${res.status}）`)
    }
  }

  return {
    current: () => session,
    baseUrl: () => baseUrl,

    switchServer(next: string) {
      const normalized = normalizeBaseUrl(next)
      if (normalized === baseUrl) return
      baseUrl = normalized
      session = null
      clearPersisted()
    },

    lastUsername() {
      try {
        const data = JSON.parse(fs.readFileSync(lastUserFile, 'utf8')) as PersistedLastUser
        if (data.version !== 1) return ''
        // 换了后端地址，旧账号不属于这个系统。
        if (normalizeBaseUrl(data.baseUrl) !== baseUrl) return ''
        return typeof data.username === 'string' ? data.username : ''
      } catch {
        return ''
      }
    },

    async login(credentials) {
      const username = credentials.username.trim()
      if (!username || !credentials.password) {
        throw new Error('请输入账号和密码')
      }

      let body: unknown
      try {
        body = await postJson(`${baseUrl}/login`, {
          username,
          password: credentials.password,
          // 验证码当前关闭（sys.account.captchaEnabled=false），传空即可。
          code: '',
          uuid: '',
          // 走 helper 通道，避免顶掉浏览器里的管理端会话。
          deviceCode: DEVICE_CODE,
        })
      } catch (err) {
        throw new Error(
          `无法连接服务（${baseUrl}）：${err instanceof Error ? err.message : String(err)}`,
          { cause: err },
        )
      }

      const token = extractToken(body)

      // /getInfo 会补齐 role / permission 并写回 session；失败不阻断登录，
      // 只是头像与权限暂时为空。
      let user = toAuthUser(undefined)
      try {
        const info = await getJson(`${baseUrl}/getInfo`, token)
        const env = info.body as LoginEnvelope | null
        if (env && env.code === 200) {
          user = toAuthUser(env.data as GetInfoData)
        }
      } catch {
        // 忽略：登录本身已成功。
      }
      if (!user.userName) user = { ...user, userName: username }

      session = { token, user, baseUrl }
      persist(session)
      rememberUsername(username)
      return session
    },

    async logout() {
      const token = session?.token
      session = null
      clearPersisted()
      if (!token) return
      try {
        await postJson(`${baseUrl}/logout`, {}, token)
      } catch {
        // 服务端不可达时本地已登出，不再向调用方报错。
      }
    },

    invalidate() {
      // token 已被服务端判定失效，不需要再调 /logout。
      session = null
      clearPersisted()
    },

    async restore() {
      let raw: string
      try {
        raw = fs.readFileSync(file, 'utf8')
      } catch {
        return null
      }

      let restored: AuthSession
      try {
        const data = JSON.parse(raw) as PersistedAuth
        if (data.version !== 1 || !data.tokenEnc) return null
        // 服务地址变了，旧 token 属于另一个后端，不能复用。
        if (normalizeBaseUrl(data.baseUrl) !== baseUrl) return null
        const token = safeStorage.isEncryptionAvailable()
          ? safeStorage.decryptString(Buffer.from(data.tokenEnc, 'base64'))
          : Buffer.from(data.tokenEnc, 'base64').toString('utf8')
        if (!token) return null
        restored = { token, user: data.user, baseUrl }
      } catch {
        // 解密失败（换机器 / 换系统账户）或文件损坏：当作未登录。
        return null
      }

      // 本地有 token 不代表服务端还认它：过期、被踢、改密码都会让它失效。
      // 用 /getInfo 验一次，顺便刷新昵称/头像。
      try {
        const info = await getJson(`${baseUrl}/getInfo`, restored.token)
        const env = info.body as LoginEnvelope | null
        if (info.status === 401 || info.status === 403 || (env && env.code === 401)) {
          clearPersisted()
          return null
        }
        if (env && env.code === 200) {
          restored = { ...restored, user: toAuthUser(env.data as GetInfoData) }
          session = restored
          persist(restored)
          return restored
        }
        // 其它业务错误（如 500）：保留本地会话，不把用户挡在门外。
      } catch {
        // 网络不可达：离线可用，保留本地会话。
      }

      session = restored
      return restored
    },
  }
}
