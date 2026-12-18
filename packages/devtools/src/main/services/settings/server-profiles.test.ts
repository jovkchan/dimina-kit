/**
 * 服务端环境解析：只有一个线上正式环境，登录与 mps 请求都指向它。
 *
 * mps 走 `/mps` 前缀（与前端 `/japi/mps/...` 一致），留空时自动补 `/mps`。
 */
import { describe, it, expect } from 'vitest'
import {
  PROD_SERVER_BASE_URL,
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
describe('parseServerSettings — 只保留线上正式环境', () => {
  const prodProfile = { id: 'prod', label: '正式', baseUrl: PROD_SERVER_BASE_URL }

  it('设置文件缺 server 字段时默认正式环境', () => {
    expect(parseServerSettings(undefined)).toEqual({
      profiles: [prodProfile],
      selectedId: 'prod',
    })
  })

  it('server.profiles 是空数组时同样默认正式环境', () => {
    expect(parseServerSettings({ profiles: [], selectedId: null })).toEqual({
      profiles: [prodProfile],
      selectedId: 'prod',
    })
  })

  it('正式环境通过 {登录地址}/mps 访问 mps', () => {
    const endpoints = resolveServerEndpoints(settingsWith(parseServerSettings(undefined)))
    expect(endpoints).toEqual({
      authBaseUrl: 'https://dcms.jinyi-food.com/japi',
      mpsBaseUrl: 'https://dcms.jinyi-food.com/japi/mps',
    })
  })

  it('旧配置里的本地、开发或历史选择都不再生效', () => {
    expect(parseServerSettings({
      profiles: [
        { id: 'local', label: '本地', baseUrl: 'http://127.0.0.1:8085', mpsBaseUrl: 'http://127.0.0.1:8092' },
        { id: 'uat', label: 'UAT', baseUrl: 'https://uat.example.com/japi' },
        {
          id: 'env-dev',
          label: '开发',
          baseUrl: 'http://10.0.8.24:8085',
          mpsBaseUrl: 'http://10.0.8.24:8092',
        },
      ],
      selectedId: 'env-dev',
    })).toEqual({
      profiles: [prodProfile],
      selectedId: 'prod',
    })
  })
})
