import { AuthChannel } from '../../../shared/ipc-channels'
import { invoke, on } from './ipc-transport'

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

/** 读当前登录态；未登录返回 null。 */
export function getAuthSession(): Promise<AuthSession | null> {
  return invoke<AuthSession | null>(AuthChannel.GetSession)
}

/** 上次登录的账号（回填登录框）；没有则返回空串。 */
export function getLastUsername(): Promise<string> {
  return invoke<string>(AuthChannel.GetLastUsername)
}

/** 登录。失败时 reject，message 可直接展示给用户。 */
export function login(credentials: LoginCredentials): Promise<AuthSession> {
  return invoke<AuthSession>(AuthChannel.Login, credentials)
}

/** 退出登录。 */
export function logout(): Promise<null> {
  return invoke<null>(AuthChannel.Logout)
}

/** 订阅登录态变化（任一窗口登录/登出都会收到）。返回取消订阅函数。 */
export function onAuthSessionChanged(
  listener: (session: AuthSession | null) => void,
): () => void {
  return on(AuthChannel.SessionChanged, (session) => {
    listener((session as AuthSession | null) ?? null)
  })
}
