import { AuthChannel } from '../../../shared/ipc-channels'
import { invoke, invokeStrict, on } from './ipc-transport'

/** 与主进程 `services/auth` 的 `AuthUser` 保持一致（跨进程传输的纯数据）。 */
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
  baseUrl: string
}

export interface LoginCredentials {
  username: string
  password: string
}

/**
 * 服务端环境（登录前就要能选 / 维护）。
 *
 * 复用 `settings-api` 的类型：登录窗口与设置页看到的是同一份列表，定义分裂会让
 * 两边对"可选环境"的理解不一致。
 */
export type { ServerProfileValue, ServerSettingsValue } from './settings-api'

export interface AuthServersState {
  profiles: import('./settings-api').ServerProfileValue[]
  selectedId: string | null
  /** 当前生效的登录地址（切换后立刻变）。 */
  authBaseUrl: string
  /** 当前生效的 mps 地址（新建应用用）。 */
  mpsBaseUrl: string
}

/** 读服务端环境列表 + 选中项 + 生效地址。 */
export function getAuthServers(): Promise<AuthServersState> {
  return invoke<AuthServersState>(AuthChannel.GetServers)
}

/** 保存并**立即切换**（会丢弃旧环境会话），返回生效后的端点。 */
export function saveAuthServers(input: {
  profiles: import('./settings-api').ServerProfileValue[]
  selectedId: string | null
}): Promise<AuthServersState> {
  // 同 login：非法条目会被主进程拒绝，错误必须冒到登录页，不能吞成 undefined。
  return invokeStrict<AuthServersState>(AuthChannel.SaveServers, input)
}

/** 打开「服务端环境维护」小窗口。 */
export function openServersWindow(): Promise<null> {
  return invokeStrict<null>(AuthChannel.OpenServersWindow)
}

/** 单个基址的探测结果。 */
export interface ServerProbeResult {
  /** 实际请求的地址（含探活路径），失败时用户能照着改。 */
  url: string
  ok: boolean
  error?: string
}

export interface ServerTestResult {
  auth: ServerProbeResult
  mps: ServerProbeResult
}

/**
 * 探测一个环境是否可用（主服务 + mps 各打一次探活地址）。
 *
 * 配置阶段就能发现"mps 地址留空但实际在另一个端口"这类错误，而不是等用户看到
 * 空的线上应用列表再猜。
 */
export function testAuthServers(input: {
  baseUrl: string
  mpsBaseUrl?: string
}): Promise<ServerTestResult> {
  return invokeStrict<ServerTestResult>(AuthChannel.TestServers, input)
}

/** 环境列表/选中项变化（维护窗口保存后）→ 登录页刷新下拉。 */
export function onServersChanged(listener: (state: AuthServersState) => void): () => void {
  return on(AuthChannel.ServersChanged, (state) => {
    listener(state as AuthServersState)
  })
}

/** 读当前登录态；未登录返回 null。 */
export function getAuthSession(): Promise<AuthSession | null> {
  return invoke<AuthSession | null>(AuthChannel.GetSession)
}

/** 上次登录的账号（回填登录框）；没有则返回空串。 */
export function getLastUsername(): Promise<string> {
  return invoke<string>(AuthChannel.GetLastUsername)
}

/**
 * 登录。失败时 reject，message 可直接展示给用户。
 *
 * 必须走 `invokeStrict`：宽松版把错误吞成 `undefined`，登录页拿到一个"成功"的
 * undefined 后既不报错也不关窗 —— 表现就是按钮卡在「登录中…」且没有任何提示。
 */
export function login(credentials: LoginCredentials): Promise<AuthSession> {
  return invokeStrict<AuthSession>(AuthChannel.Login, credentials)
}

/** 退出登录。 */
export function logout(): Promise<null> {
  return invokeStrict<null>(AuthChannel.Logout)
}

/** 订阅登录态变化（任一窗口登录/登出都会收到）。返回取消订阅函数。 */
export function onAuthSessionChanged(
  listener: (session: AuthSession | null) => void,
): () => void {
  return on(AuthChannel.SessionChanged, (session) => {
    listener((session as AuthSession | null) ?? null)
  })
}
