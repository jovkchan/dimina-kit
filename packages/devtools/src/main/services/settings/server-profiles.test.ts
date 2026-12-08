/**
 * 服务端环境解析：设置里选中哪个环境，登录与 mps 请求就都指向它。
 *
 * UAT / 正式是同一个网关（mps 走 `/mps` 前缀，与前端 `/japi/mps/...` 一致），
 * 所以 mps 地址留空必须自动补 `/mps`；本地调试分端口时才用显式值。
 */
import { describe, it, expect } from 'vitest'
import {
  resolveMpsBaseUrl,
  resolveServerEndpoints,
  type ServerSettings,
  type WorkbenchSettings,
} from './index.js'

function settingsWith(server: ServerSettings): WorkbenchSettings {
  return {
    cdp: { enabled: false, port: 9222 },
    mcp: { enabled: false, port: 7789 },
    compile: { autoBuild: true },
    preview: { autoReload: true },
    theme: 'system',
    lastCreateBaseDir: null,
    server,
    git: { baseUrl: '', group: '', tokenEnc: null },
  }
}

describe('resolveMpsBaseUrl', () => {
  it('留空时用 {主服务}/mps（UAT / 正式同一网关）', () => {
    expect(resolveMpsBaseUrl({ baseUrl: 'https://dcm.example.com/japi' })).toBe(
      'https://dcm.example.com/japi/mps',
    )
  })

  it('显式值时原样使用（本地 8092），并去掉结尾斜杠', () => {
    expect(
      resolveMpsBaseUrl({ baseUrl: 'http://127.0.0.1:8085', mpsBaseUrl: 'http://127.0.0.1:8092/' }),
    ).toBe('http://127.0.0.1:8092')
  })

  it('主服务地址结尾带斜杠时不会拼出双斜杠', () => {
    expect(resolveMpsBaseUrl({ baseUrl: 'https://h/japi/' })).toBe('https://h/japi/mps')
  })
})

describe('resolveServerEndpoints', () => {
  it('选中项决定两个基址', () => {
    const endpoints = resolveServerEndpoints(
      settingsWith({
        profiles: [
          { id: 'local', label: '本地', baseUrl: 'http://127.0.0.1:8085', mpsBaseUrl: 'http://127.0.0.1:8092' },
          { id: 'prod', label: '正式', baseUrl: 'https://dcm.example.com/japi' },
        ],
        selectedId: 'prod',
      }),
    )
    expect(endpoints).toEqual({
      authBaseUrl: 'https://dcm.example.com/japi',
      mpsBaseUrl: 'https://dcm.example.com/japi/mps',
    })
  })

  it('selectedId 失效时回落到第一个环境，而不是没有服务端', () => {
    const endpoints = resolveServerEndpoints(
      settingsWith({
        profiles: [{ id: 'local', label: '本地', baseUrl: 'http://127.0.0.1:8085' }],
        selectedId: 'gone',
      }),
    )
    expect(endpoints?.authBaseUrl).toBe('http://127.0.0.1:8085')
    expect(endpoints?.mpsBaseUrl).toBe('http://127.0.0.1:8085/mps')
  })

  it('没有任何环境时返回 null（调用方回落到 env / 默认）', () => {
    expect(resolveServerEndpoints(settingsWith({ profiles: [], selectedId: null }))).toBeNull()
  })
})
