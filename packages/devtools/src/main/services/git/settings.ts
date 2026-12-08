/**
 * 发布用 git 的配置：GitLab 基址 + group + 令牌。
 *
 * 仓库地址由 appId 推导（与 mps 服务端同一条规则 `{baseUrl}/{group}/{appId}`），
 * 所以这里不存任何仓库地址，客户端也没有改地址的入口。
 *
 * 令牌是**内部工具共用的那份服务令牌**（按项目决定），因此：
 *  - 落盘用 `safeStorage` 加密（与登录 token 同一套），绝不写进项目目录；
 *  - 只在执行 git 命令的瞬间拼进 URL，用完即弃，日志里不出现。
 */
import { safeStorage } from 'electron'
import path from 'node:path'
import { app } from 'electron'
import { loadWorkbenchSettings, saveWorkbenchSettings } from '../settings/index.js'

export interface GitSettings {
  baseUrl: string
  group: string
  /** 是否已配置令牌（不回传明文）。 */
  hasToken: boolean
}

export interface GitSettingsInput {
  baseUrl: string
  group: string
  /** 省略表示不改动已保存的令牌；空字符串表示清除。 */
  token?: string
}

function encryptToken(token: string): string {
  if (!token) return ''
  return safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(token).toString('base64')
    : Buffer.from(token, 'utf8').toString('base64')
}

function decryptToken(enc: string | null): string {
  if (!enc) return ''
  const buf = Buffer.from(enc, 'base64')
  return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8')
}

export function readGitSettings(): GitSettings {
  const git = loadWorkbenchSettings().git
  return { baseUrl: git.baseUrl, group: git.group, hasToken: git.tokenEnc !== null && git.tokenEnc !== '' }
}

export function saveGitSettings(input: GitSettingsInput): GitSettings {
  const settings = loadWorkbenchSettings()
  const next: typeof settings.git = {
    baseUrl: input.baseUrl.trim().replace(/\/+$/, ''),
    group: input.group.trim().replace(/^\/+|\/+$/g, ''),
    tokenEnc: settings.git.tokenEnc,
  }
  if (typeof input.token === 'string') {
    next.tokenEnc = input.token.trim() ? encryptToken(input.token.trim()) : null
  }
  saveWorkbenchSettings({ ...settings, git: next })
  return readGitSettings()
}

/** 供 git 操作使用：明文令牌只在主进程内存里出现。 */
export function readGitToken(): string {
  return decryptToken(loadWorkbenchSettings().git.tokenEnc)
}

/**
 * `{baseUrl}/{group}/{appId}`；任一段缺失时返回 null（调用方给出"未配置 Git 发布"
 * 的可读提示，而不是拼出一个半截地址去联网）。
 */
export function resolveGitRepoUrl(appId: string): string | null {
  const { baseUrl, group } = loadWorkbenchSettings().git
  const id = appId.trim()
  if (!baseUrl || !group || !id) return null
  return `${baseUrl}/${group}/${id}`
}

/**
 * 带令牌的推送地址（`https://oauth2:<token>@host/...`）。**只在内存里用一次**：
 * 不能落盘、不能进日志，也不能出现在 `git remote -v` 里（推送时通过参数传入，
 * 不写进发布副本的 remote 配置）。
 */
export function resolveGitAuthUrl(repoUrl: string): string | null {
  const token = readGitToken()
  if (!token) return null
  const i = repoUrl.indexOf('://')
  if (i < 0) return null
  return `${repoUrl.slice(0, i + 3)}oauth2:${token}@${repoUrl.slice(i + 3)}.git`
}

/** 发布副本目录：每个 appId 一个，和用户自己的仓库完全分开。 */
export function resolveReleaseDir(appId: string): string {
  return path.join(app.getPath('userData'), 'release', appId.replace(/[\\/:*?"<>|]+/g, '-'))
}
