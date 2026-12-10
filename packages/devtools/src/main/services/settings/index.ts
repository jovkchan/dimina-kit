import { app, nativeTheme } from 'electron'
import fs from 'fs'
import path from 'path'
import { DEFAULT_CDP_PORT } from '../../../shared/constants.js'

export type ThemeSource = 'system' | 'dark' | 'light'

/**
 * 一个可切换的服务端环境。
 *
 * 主服务（jcgo）与 mps（小程序发布管理）在 UAT / 正式是**同一个网关**，mps 走
 * `/mps` 前缀（前端也是这么调：`/japi/mps/v1/...`），所以 `mpsBaseUrl` 留空时
 * 自动取 `{baseUrl}/mps`。本地调试两者分端口（8085 / 8092）且没有网关，才需要
 * 单独填。
 */
export interface ServerProfile {
  id: string
  label: string
  /** 主服务基址：登录 `/login`、`/getInfo` 等。 */
  baseUrl: string
  /** mps 基址；留空 = `{baseUrl}/mps`。 */
  mpsBaseUrl?: string
}

export interface ServerSettings {
  profiles: ServerProfile[]
  /** 当前选中的环境 id；null 表示未选（回落到 env / 默认）。 */
  selectedId: string | null
}

/** 本地调试的两条地址（mps 与主服务分端口）。 */
export const LOCAL_SERVER_PROFILE: ServerProfile = {
  id: 'local',
  label: '本地',
  baseUrl: 'http://127.0.0.1:8085',
  mpsBaseUrl: 'http://127.0.0.1:8092',
}

/**
 * 内置环境。UAT / 正式留了位置，域名确定后填进这两个常量即自动预置
 * （留空则不生成该条目，避免同事选到一个空地址）。
 */
export const UAT_SERVER_BASE_URL = ''
export const PROD_SERVER_BASE_URL = ''

/** 全新安装的默认环境列表：开发包带「本地」，打包产物只带已配置的远端环境。 */
export function defaultServerProfiles(opts: { includeLocal: boolean }): ServerProfile[] {
  const out: ServerProfile[] = []
  if (opts.includeLocal) out.push({ ...LOCAL_SERVER_PROFILE })
  if (UAT_SERVER_BASE_URL) out.push({ id: 'uat', label: 'UAT', baseUrl: UAT_SERVER_BASE_URL })
  if (PROD_SERVER_BASE_URL) out.push({ id: 'prod', label: '正式', baseUrl: PROD_SERVER_BASE_URL })
  return out
}

/** `{主服务}/mps`，去重斜杠。 */
export function resolveMpsBaseUrl(profile: Pick<ServerProfile, 'baseUrl' | 'mpsBaseUrl'>): string {
  const explicit = (profile.mpsBaseUrl ?? '').trim()
  if (explicit) return explicit.replace(/\/+$/, '')
  return `${profile.baseUrl.trim().replace(/\/+$/, '')}/mps`
}

export interface WorkbenchSettings {
  cdp: {
    enabled: boolean
    port: number
  }
  mcp: {
    enabled: boolean
    port: number
  }
  compile: {
    /** Watch project files and auto-recompile on change. */
    autoBuild: boolean
  }
  preview: {
    /** Reload the simulator once a watcher-triggered rebuild lands. Independent
     * of `compile.autoBuild`: "auto-compile on save, reload manually" is valid
     * and preserves the running page stack / form state across a save. */
    autoReload: boolean
  }
  theme: ThemeSource
  /**
   * Parent directory used to pre-fill the "新建项目" dialog's target path.
   * Updated whenever a project is successfully created. `null` until the
   * first create; the dialog then falls back to a platform default
   * (Documents).
   */
  lastCreateBaseDir: string | null
    /** 服务端环境列表 + 当前选中的环境。 */
    server: ServerSettings
  /**
   * 发布用 git（GitLab）配置。地址由 appId 推导，故只存基址与 group；
   * 令牌用 safeStorage 加密后存 `tokenEnc`（见 `services/git/settings.ts`）。
   */
  git: {
    baseUrl: string
    group: string
    tokenEnc: string | null
  }
}

const DEFAULTS: WorkbenchSettings = {
  cdp: {
    enabled: false,
    port: DEFAULT_CDP_PORT,
  },
  mcp: {
    enabled: false,
    port: 7789,
  },
  compile: {
    autoBuild: true,
  },
  preview: {
    autoReload: true,
  },
  theme: 'system',
  server: {
    // `loadWorkbenchSettings` replaces this with the platform-aware default
    // (dev builds include 本地); the constant here only exists so the type has
    // a value when the file is unreadable.
    profiles: [],
    selectedId: null,
  },
  lastCreateBaseDir: null,
  git: {
    // 空 = 未配置：上传按钮会提示先填 GitLab 基址/group/令牌。
    baseUrl: '',
    group: '',
    tokenEnc: null,
  },
}

function getSettingsFile(): string {
  return path.join(app.getPath('userData'), 'dimina-workbench-settings.json')
}

/** Accept `value` only when it is a real boolean, else `fallback`. A bare `??`
 * chain guards only null/undefined, so a hand-edited or corrupt config with a
 * stringy `"false"` would pass through and read as truthy downstream — silently
 * keeping a toggle ON when the user meant OFF. */
function pickBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

export function loadWorkbenchSettings(): WorkbenchSettings {
  try {
    const data = JSON.parse(fs.readFileSync(getSettingsFile(), 'utf-8'))
    const theme = (['system', 'dark', 'light'] as ThemeSource[]).includes(data.theme)
      ? (data.theme as ThemeSource)
      : DEFAULTS.theme
    return {
      cdp: {
        enabled: data.cdp?.enabled ?? DEFAULTS.cdp.enabled,
        port: data.cdp?.port ?? DEFAULTS.cdp.port,
      },
      mcp: {
        enabled: data.mcp?.enabled ?? DEFAULTS.mcp.enabled,
        port: data.mcp?.port ?? DEFAULTS.mcp.port,
      },
      compile: {
        // Legacy files persisted a single `compile.watch`; the new schema
        // splits it into `compile.autoBuild` (recompile on save) and
        // `preview.autoReload` (reload the simulator afterwards). Prefer the new
        // key, fall back to the legacy one so an old settings file keeps its
        // "auto-compile" choice; `preview.autoReload` defaults to true (the old
        // always-reload behavior) when the file predates the split.
        autoBuild: pickBool(data.compile?.autoBuild, pickBool(data.compile?.watch, DEFAULTS.compile.autoBuild)),
      },
      preview: {
        autoReload: pickBool(data.preview?.autoReload, DEFAULTS.preview.autoReload),
      },
      theme,
      lastCreateBaseDir:
        typeof data.lastCreateBaseDir === 'string'
          ? data.lastCreateBaseDir
          : DEFAULTS.lastCreateBaseDir,
      server: parseServerSettings(data.server),
      git: parseGitSettings(data.git),
    }
  } catch {
    return {
      ...DEFAULTS,
      cdp: { ...DEFAULTS.cdp },
      mcp: { ...DEFAULTS.mcp },
      compile: { ...DEFAULTS.compile },
      preview: { ...DEFAULTS.preview },
      server: parseServerSettings(undefined),
      git: { ...DEFAULTS.git },
    }
  }
}

/** 容错解析 git 配置：字段类型不对就当空值，令牌只认字符串。 */
function parseGitSettings(raw: unknown): WorkbenchSettings['git'] {
  const src = raw as { baseUrl?: unknown; group?: unknown; tokenEnc?: unknown } | undefined
  return {
    baseUrl: typeof src?.baseUrl === 'string' ? src.baseUrl : '',
    group: typeof src?.group === 'string' ? src.group : '',
    tokenEnc: typeof src?.tokenEnc === 'string' && src.tokenEnc !== '' ? src.tokenEnc : null,
  }
}

/** 容错解析：非法条目丢弃，列表为空时回落到平台默认环境。 */
export function parseServerSettings(raw: unknown): ServerSettings {
  const src = raw as { profiles?: unknown; selectedId?: unknown } | undefined
  const list = Array.isArray(src?.profiles) ? (src.profiles as ServerProfile[]) : []
  const profiles = sanitizeServerProfiles(list)
  // 列表**永远不能为空**：空列表会让 `resolveServerEndpoints` 返回 null，mps 基址
  // 于是回落到 `{登录地址}/mps` —— 本地调试时 mps 在另一个端口（8092），请求全部
  // 404，表现就是"登录正常、头像正常，但新建/列表都不请求后端"。
  // 打包产物优先用已配置的远端环境；一个都没配时退回「本地」，至少地址是明确的，
  // 登录页也不会显示「(未配置)」。
  const effective =
    profiles.length > 0
      ? profiles
      : defaultServerProfiles({ includeLocal: true })
  return {
    profiles: effective,
    selectedId: pickSelectedId(effective, typeof src?.selectedId === 'string' ? src.selectedId : null),
  }
}

/**
 * 清洗环境列表：丢掉 baseUrl 为空的条目、trim 地址、去重 id。
 *
 * 空 baseUrl 的条目一旦被选中，登录会打到一个空地址上（表现就是"点了没反应"），
 * 所以宁可在写盘时丢掉，也不让它进列表。
 */
export function sanitizeServerProfiles(list: ServerProfile[]): ServerProfile[] {
  const seen = new Set<string>()
  const out: ServerProfile[] = []
  for (const p of list) {
    const id = (p?.id ?? '').trim()
    const label = (p?.label ?? '').trim()
    const baseUrl = (p?.baseUrl ?? '').trim()
    if (!id || !label || !baseUrl || seen.has(id)) continue
    seen.add(id)
    const mpsBaseUrl = (p.mpsBaseUrl ?? '').trim()
    out.push({ id, label, baseUrl, ...(mpsBaseUrl ? { mpsBaseUrl } : {}) })
  }
  return out
}

/** 选中项必须存在，否则落到第一个（没有环境则 null）。 */
export function pickSelectedId(profiles: ServerProfile[], selectedId: string | null): string | null {
  if (selectedId && profiles.some((p) => p.id === selectedId)) return selectedId
  return profiles[0]?.id ?? null
}

/**
 * 当前生效的服务端地址：选中的环境 → `{baseUrl}` / `{mps}`。
 *
 * 不是「两个独立配置」：UAT / 正式 是同一个网关，mps 走 `/mps` 前缀（与前端
 * `/japi/mps/...` 一致）；只有本地调试因为分端口才显式给了 mps 地址。
 */
export function resolveServerEndpoints(
  settings: WorkbenchSettings,
): { authBaseUrl: string; mpsBaseUrl: string } | null {
  const profile =
    settings.server.profiles.find((p) => p.id === settings.server.selectedId) ??
    settings.server.profiles[0]
  if (!profile) return null
  return { authBaseUrl: profile.baseUrl, mpsBaseUrl: resolveMpsBaseUrl(profile) }
}

export function saveWorkbenchSettings(settings: WorkbenchSettings): void {
  fs.writeFileSync(getSettingsFile(), JSON.stringify(settings, null, 2))
}

export function applyTheme(theme: ThemeSource): void {
  nativeTheme.themeSource = theme
}
