import { AuthChannel } from '../../shared/ipc-channels.js'
import type { Disposable } from '@dimina-kit/electron-deck/main'
import type { AuthService } from '../services/auth/index.js'
import type { ServerProfile } from '../services/settings/index.js'
import { IpcRegistry } from '../utils/ipc-registry.js'
import type { SenderPolicy } from '../utils/ipc-registry.js'
import { AuthSaveServersSchema, AuthTestServersSchema } from '../../shared/ipc-schemas.js'
import { validate } from '../utils/ipc-schema.js'
import { resolveMpsBaseUrl } from '../services/settings/index.js'
import { probeServer, type ServerProbeResult } from './probe.js'

export type { ServerProbeResult }

export interface ServerTestResult {
  auth: ServerProbeResult
  mps: ServerProbeResult
}

/** 登录前/后共用的服务端环境读写口（实现在 app.ts，那里能同时改设置与 auth）。 */
export interface AuthServersState {
  profiles: ServerProfile[]
  selectedId: string | null
  authBaseUrl: string
  mpsBaseUrl: string
}

export interface AuthServerBridge {
  get(): AuthServersState
  /** 落盘 + 立即切换登录地址；返回生效后的端点。 */
  save(input: { profiles: ServerProfile[]; selectedId: string | null }): AuthServersState
}

/**
 * 注册服务端环境通道（登录窗口的临时 registry 与登录后的应用级 registry 共用）。
 *
 * 抽成函数是为了让"登录前能维护"与"登录后设置页能维护"走同一套校验与切换逻辑：
 * 两处各写一遍必然分叉（一边切换后清了会话、另一边没清）。
 */
export function registerAuthServerHandlers(
  registry: IpcRegistry,
  auth: AuthService,
  servers: AuthServerBridge,
  broadcast: (session: ReturnType<AuthService['current']>) => void,
  deps: {
    /** 打开维护窗口（只有登录阶段注册这一项）。 */
    openServersWindow?: () => void
    /** 环境变化后推给所有窗口，登录页据此刷新下拉。 */
    broadcastServers?: (state: AuthServersState) => void
  } = {},
): void {
  if (deps.openServersWindow) {
    registry.handle(AuthChannel.OpenServersWindow, () => {
      deps.openServersWindow?.()
      return null
    })
  }
  registry
    .handle(AuthChannel.GetServers, () => servers.get())
    .handle(AuthChannel.SaveServers, (_event, raw: unknown) => {
      const [input] = validate(AuthChannel.SaveServers, AuthSaveServersSchema, [raw])
      const next = servers.save({
        profiles: input.profiles as ServerProfile[],
        selectedId: input.selectedId,
      })
      // 换了后端地址（或原本就没登录）时把"未登录"推给所有窗口，避免界面还挂着
      // 上一个环境的用户名。
      if (!auth.current()) broadcast(null)
      deps.broadcastServers?.(next)
      return next
    })
    .handle(AuthChannel.TestServers, async (_event, raw: unknown) => {
      const [input] = validate(AuthChannel.TestServers, AuthTestServersSchema, [raw])
      const authBase = input.baseUrl.trim().replace(/\/+$/, '')
      const mpsBase = resolveMpsBaseUrl({
        baseUrl: authBase,
        ...(input.mpsBaseUrl ? { mpsBaseUrl: input.mpsBaseUrl } : {}),
      })
      // 两个探活路径都取"服务端一定会应答"的地址：主服务根路径、mps 的应用列表
      // （未登录返回 401，同样证明地址通）。
      const [authResult, mpsResult] = await Promise.all([
        probeServer(authBase),
        probeServer(`${mpsBase}/v1/dev/app/list`),
      ])
      return { auth: authResult, mps: mpsResult } satisfies ServerTestResult
    })
}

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
  /**
   * 服务端环境（登录前就要能选 / 维护）。未提供时相关通道不注册 —— 单机模式
   * 没有服务端可选。
   */
  servers?: AuthServerBridge
}

export function registerAuthIpc(deps: AuthIpcDeps): Disposable {
  const { auth, senderPolicy, broadcast, servers } = deps
  const registry = new IpcRegistry(senderPolicy)
    .handle(AuthChannel.GetSession, () => auth.current())    .handle(AuthChannel.Login, async (_event, credentials: unknown) => {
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
  if (servers) {
    registerAuthServerHandlers(registry, auth, servers, broadcast)
  }
  return registry
}
