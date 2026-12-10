/**
 * 服务端环境解析：设置里选中哪个环境，登录与 mps 请求就都指向它。
 *
 * UAT / 正式是同一个网关（mps 走 `/mps` 前缀，与前端 `/japi/mps/...` 一致），
 * 所以 mps 地址留空必须自动补 `/mps`；本地调试分端口时才用显式值。
 */
import { describe, it, expect } from 'vitest'
import {
  parseServerSettings,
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

/**
 * 打包产物首次启动时设置文件里没有 `server` 字段。曾经这里按 `!app.isPackaged`
 * 决定要不要预置「本地」，而打包模式 + 未配置远端环境 = **空列表** →
 * `resolveServerEndpoints` 返回 null → mps 基址回落到 `{登录地址}/mps`。
 * 本地调试时 mps 在 8092，于是新建/列表全部 404，界面表现是"登录正常、头像正常，
 * 但新建小程序不请求后端、也拿不到线上列表"。
 *
 * 不变量：**环境列表永远不为空**，地址始终是明确的。
 */
describe('parseServerSettings — 环境列表永不为空', () => {
  it('设置文件缺 server 字段时预置「本地」（打包产物同样适用）', () => {
    const parsed = parseServerSettings(undefined)
    expect(parsed.profiles.length).toBeGreaterThan(0)
    expect(parsed.profiles[0]!.id).toBe('local')
    expect(parsed.selectedId).toBe('local')
  })

  it('server.profiles 是空数组时同样预置「本地」', () => {
    const parsed = parseServerSettings({ profiles: [], selectedId: null })
    expect(parsed.profiles.length).toBeGreaterThan(0)
    expect(parsed.selectedId).toBe('local')
  })

  it('预置的「本地」把 mps 指到 8092，而不是 {登录地址}/mps', () => {
    const parsed = parseServerSettings(undefined)
    const endpoints = resolveServerEndpoints(settingsWith(parsed))
    expect(endpoints?.authBaseUrl).toBe('http://127.0.0.1:8085')
    expect(endpoints?.mpsBaseUrl).toBe('http://127.0.0.1:8092')
  })

  it('已配置的环境优先，不被「本地」覆盖', () => {
    const parsed = parseServerSettings({
      profiles: [{ id: 'uat', label: 'UAT', baseUrl: 'https://dcm.example.com/japi' }],
      selectedId: 'uat',
    })
    expect(parsed.profiles.map((p) => p.id)).toEqual(['uat'])
    expect(parsed.selectedId).toBe('uat')
  })
})
