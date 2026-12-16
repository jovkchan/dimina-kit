import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { zipDirectory } from './zip-dir.js'

export interface DebugPackageBundle {
  zip: Buffer
  appId: string
  name: string
  entryPage: string
  versionCode: number
  versionName: string
  buildId: string
}

export function resolveCompileArtifactDir(input: {
  projectDir: string
  appId: string
  userDataDir: string
}): string {
  const hash = createHash('sha1').update(path.resolve(input.projectDir)).digest('hex').slice(0, 12)
  return path.join(input.userDataDir, 'dimina-fe-output', hash, input.appId)
}

export function buildDebugPackage(input: {
  projectDir: string
  appId: string
  name?: string
  userDataDir: string
}): DebugPackageBundle {
  const artifactDir = resolveCompileArtifactDir(input)
  const appConfigPath = path.join(artifactDir, 'main', 'app-config.json')
  const logicPath = path.join(artifactDir, 'main', 'logic.js')
  if (!fs.existsSync(appConfigPath) || !fs.existsSync(logicPath)) {
    throw new Error(`未找到项目编译产物（${artifactDir}），请先编译项目`)
  }

  let appConfig: { app?: { pages?: unknown }; projectName?: unknown }
  try {
    appConfig = JSON.parse(fs.readFileSync(appConfigPath, 'utf8')) as typeof appConfig
  } catch (error) {
    throw new Error(
      `编译产物 app-config.json 解析失败：${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
  const pages = Array.isArray(appConfig.app?.pages) ? appConfig.app?.pages : []
  const entryPage = typeof pages[0] === 'string' ? pages[0] : ''
  if (!entryPage) throw new Error('编译产物缺少首页路径（app.pages[0]）')

  const zip = zipDirectory({
    rootDir: artifactDir,
    exclude: (relativePath) => relativePath.endsWith('.map') || relativePath.endsWith('/.DS_Store'),
  })
  const name = input.name?.trim()
    || (typeof appConfig.projectName === 'string' ? appConfig.projectName.trim() : '')
    || input.appId
  const buildId = createHash('sha1').update(zip).digest('hex').slice(0, 12)
  return {
    zip,
    appId: input.appId,
    name,
    entryPage,
    versionCode: 1,
    versionName: 'debug',
    buildId,
  }
}
