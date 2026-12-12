/**
 * Canonical server-side path for the "新建项目" flow.
 *
 * `createProject(input, ctx)`:
 *  1. validates `input.name` (non-empty after trim).
 *  2. resolves `input.templateId` (default 'blank') against `ctx.templates`.
 *  3. resolves the target directory:
 *     - `input.parentDir` → `<parentDir>/<appId>`（appId 由服务端生成，目录名
 *       直接与后台应用对齐；单机模式没有 appId 时退化为项目名 slug）；
 *     - `input.path` → 该路径本身（宿主自带创建对话框时用）。
 *     Target must not exist OR exist but be an empty directory.
 *  4. copies the template `source` directory into the target, or invokes
 *     `template.generate(target, { name })` for programmatic templates.
 *  5. rewrites `<target>/project.config.json`'s `projectname` to
 *     `encodeURIComponent(input.name)` — same encoding project-repository's
 *     `readProjectName`/`writeProjectName` use for the edit path — and its
 *     `appid` to the server-generated one.
 *  6. registers the project with `ctx.projectsProvider.addProject(target)`
 *     and returns the resulting Project.
 */
import fs from 'node:fs'
import path from 'node:path'
import type {
  CreateProjectInput,
  Project,
  ProjectTemplate,
  ProjectsProvider,
} from './types.js'

export interface CreateProjectCtx {
  templates: ProjectTemplate[]
  projectsProvider: ProjectsProvider
  /**
   * 在服务端登记应用并返回 appId（"新建小程序 = 后台新增一个 appId"）。
   *
   * 提供时先服务端后本地：服务端失败则不落任何本地目录，避免出现"本地有项目、
   * 服务端没有"的不一致。未提供（单机/离线模式）才允许纯本地创建。
   */
  createRemoteApp?: (name: string) => Promise<string>
}

const DEFAULT_TEMPLATE_ID = 'blank'

/** Non-empty-after-trim `input.name`, or throws. */
function resolveName(rawName: string | undefined): string {
  const name = (rawName ?? '').trim()
  if (name.length === 0) {
    throw new Error('Project name cannot be empty')
  }
  return name
}

/** `input.path` does-not-exist OR exists+empty, or throws. */
function validateTargetPath(target: unknown): asserts target is string {
  if (!target || typeof target !== 'string') {
    throw new Error('Project path is required')
  }
  if (!fs.existsSync(target)) return
  const stat = fs.statSync(target)
  if (!stat.isDirectory()) {
    throw new Error(`Project path exists and is not a directory: ${target}`)
  }
  const entries = fs.readdirSync(target)
  if (entries.length > 0) {
    throw new Error(
      `Project path is not empty (refusing to overwrite): ${target}`,
    )
  }
}

/**
 * 父目录必须已经存在：它只是放新项目的地方，不替用户凭空造目录层级。
 * 在调服务端创建应用**之前**校验——否则父目录不合法时会在后台留下一个没有
 * 本地目录的孤儿应用。
 */
function validateParentDir(parentDir: string): void {
  if (!fs.existsSync(parentDir)) {
    throw new Error(`Parent directory does not exist: ${parentDir}`)
  }
  if (!fs.statSync(parentDir).isDirectory()) {
    throw new Error(`Parent path is not a directory: ${parentDir}`)
  }
}

/**
 * 项目名 → 目录名（只在单机模式没有 appId 时用）。保留 CJK 与 unicode 字母，
 * 去掉各平台文件系统不允许的字符，合并空白与连续分隔符。
 */
export function slugifyDirName(name: string): string {
  return name
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
}

/** Look up `templateId` (default 'blank') and confirm it can materialise a project. */
function resolveTemplate(
  templates: ProjectTemplate[],
  templateId: string | undefined,
): ProjectTemplate {
  const id = templateId ?? DEFAULT_TEMPLATE_ID
  const template = templates.find((t) => t.id === id)
  if (!template) {
    throw new Error(`Template not found: ${id}`)
  }
  if (!template.source && !template.generate) {
    throw new Error(
      `Template '${id}' has neither a source directory nor a generate function`,
    )
  }
  return template
}

/** Ensure `target` exists, then copy the template's `source` tree or run its `generate`. */
async function materializeTemplate(
  target: string,
  template: ProjectTemplate,
  name: string,
): Promise<void> {
  fs.mkdirSync(target, { recursive: true })
  if (template.generate) {
    await template.generate(target, { name })
    return
  }
  if (!template.source) return
  if (!fs.existsSync(template.source.path)) {
    throw new Error(
      `Template source missing on disk: ${template.source.path}`,
    )
  }
  // 不能用 `fs.promises.cp` / `fs.cpSync`：打包后模板在 `app.asar` 里，
  // 而 `cp` 的目录遍历走原生文件系统调用，读不到 asar 虚拟层 —— 表现就是
  // 打包版新建项目报 `ENOENT, templates/xxx not found in .../app.asar`。
  // `readdir` / `readFile` / `writeFile` 都支持 asar，所以手动递归复制。
  await copyTree(template.source.path, target)
}

/**
 * 递归复制目录树（asar 安全）。
 *
 * 只处理普通文件与目录：模板里没有符号链接，遇到其它类型直接跳过而不是
 * 抛错 —— 打包后 asar 对 `lstat` 的返回与真实文件系统不完全一致。
 */
async function copyTree(from: string, to: string): Promise<void> {
  const entries = await fs.promises.readdir(from, { withFileTypes: true })
  await fs.promises.mkdir(to, { recursive: true })
  for (const entry of entries) {
    const src = path.join(from, entry.name)
    const dest = path.join(to, entry.name)
    if (entry.isDirectory()) {
      await copyTree(src, dest)
    } else if (entry.isFile()) {
      await fs.promises.copyFile(src, dest)
    }
  }
}

/**
 * Rewrite `<target>/project.config.json`'s `projectname` / `appid` (best-effort:
 * create the file if the template didn't ship one — gives the user a working
 * starting point even for tiny generators).
 *
 * `projectname` encodes with `encodeURIComponent`, the same convention
 * project-repository's `readProjectName`/`writeProjectName` use (aligned with
 * WeChat DevTools: non-ASCII names go through URL encoding). Writing the raw
 * name here would make this the one path that disagrees with the rename path,
 * so a name with `%` or non-ASCII characters would come back different after
 * an edit.
 *
 * `appid` is the server-generated id and is left untouched when the caller has
 * none (offline create): overwriting a template placeholder with an empty value
 * would make the project unbuildable for no reason.
 */
function writeProjectConfig(target: string, name: string, appId?: string): void {
  const cfgPath = path.join(target, 'project.config.json')
  let cfg: Record<string, unknown> = {}
  if (fs.existsSync(cfgPath)) {
    try {
      cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as Record<
        string,
        unknown
      >
    } catch {
      cfg = {}
    }
  }
  cfg.projectname = encodeURIComponent(name)
  if (appId) cfg.appid = appId
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2))
}

export async function createProject(
  input: CreateProjectInput,
  ctx: CreateProjectCtx,
): Promise<Project> {
  const name = resolveName(input.name)

  const template = resolveTemplate(ctx.templates, input.templateId)

  const parentDir = (input.parentDir ?? '').trim()
  // 明确给了目标目录（宿主自带对话框）时先按老流程校验，省掉一次服务端调用。
  if (!parentDir) validateTargetPath(input.path)
  else validateParentDir(parentDir)

  // 先服务端后本地：appId 由服务端生成，落库失败就不建本地目录。
  const appId = ctx.createRemoteApp ? await ctx.createRemoteApp(name) : undefined

  // 目录名 = appId：后台应用与本地目录天然一一对应，不需要另存映射。
  // 单机模式（无 appId）退化成项目名 slug，仍然给出可用的目录名。
  const target = parentDir
    ? path.join(parentDir, appId ?? slugifyDirName(name))
    : (input.path as string)
  if (parentDir) {
    if (!path.basename(target)) {
      throw new Error(`Cannot derive a directory name for project: ${name}`)
    }
    validateTargetPath(target)
  }

  await materializeTemplate(target, template, name)
  writeProjectConfig(target, name, appId)

  // register with provider — this is what makes the new project appear
  // in the list immediately after the dialog closes.
  const created = await ctx.projectsProvider.addProject(target)
  return created
}
