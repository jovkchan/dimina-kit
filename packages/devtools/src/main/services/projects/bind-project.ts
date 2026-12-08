/**
 * 把「服务端应用」和「本地源码目录」绑在一起。
 *
 * 数据模型只有两件事：
 *   - 服务端应用 = 一个 appId（名称只是显示用）；
 *   - 本地项目 = 一个目录，目录里 `project.config.json` 的 `appid` 决定它属于哪个应用。
 *
 * 所以"绑定"不是新建一份映射表，而是**把 appId 写进目录自己的配置**——写完之后
 * `listProjects()` 读到的 appId 与 /v1/dev/app/list 对得上，卡片自然从"未绑定"
 * 变成普通项目，不存在第二份会漂移的状态。
 *
 * 拒绝两种破坏性输入：
 *   - 目录已绑定**另一个** appId（会悄悄把一个应用的项目指到另一个应用上）；
 *   - 目录不是小程序项目（没有 app.json / project.config.json）。
 * 同一 appId 重复绑定是幂等的（用户重复点不该报错）。
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Project, ProjectsProvider } from './types.js'

export interface BindProjectInput {
  appId: string
  dirPath: string
}

export interface BindProjectCtx {
  projectsProvider: ProjectsProvider
}

function readJson(file: string): Record<string, unknown> {
  if (!fs.existsSync(file)) return {}
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function readAppId(dirPath: string): string | null {
  // 与 `project-repository` 的读取口径一致：private 覆盖 public。
  const pub = readJson(path.join(dirPath, 'project.config.json')).appid
  const priv = readJson(path.join(dirPath, 'project.private.config.json')).appid
  for (const v of [priv, pub]) {
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return null
}

export async function bindProjectToApp(
  input: BindProjectInput,
  ctx: BindProjectCtx,
): Promise<Project> {
  const appId = (input.appId ?? '').trim()
  const dirPath = (input.dirPath ?? '').trim()
  if (!appId) throw new Error('缺少 appId')
  if (!dirPath) throw new Error('请选择项目源码目录')

  const dirError = await ctx.projectsProvider.validateProjectDir?.(dirPath)
  if (dirError) throw new Error(dirError)

  const current = readAppId(dirPath)
  if (current && current !== appId) {
    throw new Error(`该目录已绑定另一个应用（${current}），请换一个目录或先清理其 project.config.json`)
  }

  if (current !== appId) {
    const cfgPath = path.join(dirPath, 'project.config.json')
    const cfg = readJson(cfgPath)
    fs.writeFileSync(cfgPath, JSON.stringify({ ...cfg, appid: appId }, null, 2))
  }

  // 登记后 `listProjects()` 会从配置里读到 appId，卡片即变成普通项目。
  return await ctx.projectsProvider.addProject(dirPath)
}
