import { AuthChannel } from '../../shared/ipc-channels.js'
import type { Disposable } from '@dimina-kit/electron-deck/main'
import type { AuthService } from '../services/auth/index.js'
import { IpcRegistry } from '../utils/ipc-registry.js'
import type { SenderPolicy } from '../utils/ipc-registry.js'

/**
 * 登录 IPC。
 *
 * 与其它模块不同，这里不按窗口 context 路由：登录态是应用级的，任何受信窗口
 * 读到的都必须是同一份。所以只用一个 sender policy 做信任门，不接
 * `IpcContextSource`。
 */
export interface AuthIpcDeps {
  auth: AuthService
  senderPolicy: SenderPolicy
  /** 登录态变化时广播给所有受信窗口。 */
  broadcast: (session: ReturnType<AuthService['current']>) => void
}

export function registerAuthIpc(deps: AuthIpcDeps): Disposable {
  const { auth, senderPolicy, broadcast } = deps
  return new IpcRegistry(senderPolicy)
    .handle(AuthChannel.GetSession, () => auth.current())
    .handle(AuthChannel.Login, async (_event, credentials: unknown) => {
      const input = credentials as { username?: unknown; password?: unknown } | null
      const session = await auth.login({
        username: typeof input?.username === 'string' ? input.username : '',
        password: typeof input?.password === 'string' ? input.password : '',
      })
      broadcast(session)
      return session
    })
    .handle(AuthChannel.Logout, async () => {
      await auth.logout()
      broadcast(null)
      return null
    })
}
