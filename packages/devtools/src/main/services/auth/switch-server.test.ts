/**
 * 登录窗口里切换服务端环境：`switchServer` 是唯一入口，规则必须钉死 ——
 *
 *  - 地址变化 ⇒ 立即换基址 + 丢弃会话 + 清掉落盘 token。
 *    不清 token 的话，下次启动 `restore()` 会把 A 环境的 token 发到 B 环境去。
 *  - 地址没变 ⇒ no-op（在同一个环境里反复点保存不能把用户登出）。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createAuthService } from './index.js'

let storageFile: string

beforeEach(() => {
  storageFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dimina-auth-')), 'jcgo-auth.json')
})

afterEach(() => {
  fs.rmSync(path.dirname(storageFile), { recursive: true, force: true })
})

function service(baseUrl: string) {
  return createAuthService({ baseUrl, storageFile })
}

describe('AuthService.switchServer', () => {
  it('切换后 baseUrl 立刻生效（登录请求打到新环境）', () => {
    const auth = service('http://127.0.0.1:8085')

    auth.switchServer('https://uat.example.com/japi/')

    expect(auth.baseUrl()).toBe('https://uat.example.com/japi')
  })

  it('切换会清掉落盘凭证，避免把旧环境的 token 带到新环境', () => {
    const auth = service('http://127.0.0.1:8085')
    // 模拟"上个环境已登录"的落盘记录。
    fs.writeFileSync(storageFile, JSON.stringify({ version: 1, baseUrl: 'http://127.0.0.1:8085', tokenEnc: 'x', user: {} }))

    auth.switchServer('https://uat.example.com/japi')

    expect(fs.existsSync(storageFile), '旧环境的 token 文件必须删掉').toBe(false)
  })

  it('地址没变时是 no-op（同一个环境点保存不会把人登出）', () => {
    const auth = service('http://127.0.0.1:8085/')
    fs.writeFileSync(storageFile, JSON.stringify({ version: 1, baseUrl: 'http://127.0.0.1:8085', tokenEnc: 'x', user: {} }))

    auth.switchServer('http://127.0.0.1:8085')

    expect(auth.baseUrl()).toBe('http://127.0.0.1:8085')
    expect(fs.existsSync(storageFile), '同地址切换不应删凭证').toBe(true)
  })
})
