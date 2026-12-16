import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildDebugPackage, resolveCompileArtifactDir } from './package.js'

function zipEntryNames(zip: Buffer): string[] {
  let eocd = -1
  for (let i = zip.length - 22; i >= 0; i -= 1) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('zip EOCD not found')
  const count = zip.readUInt16LE(eocd + 10)
  let offset = zip.readUInt32LE(eocd + 16)
  const names: string[] = []
  for (let i = 0; i < count; i += 1) {
    if (zip.readUInt32LE(offset) !== 0x02014b50) throw new Error('invalid central directory')
    const nameLen = zip.readUInt16LE(offset + 28)
    const extraLen = zip.readUInt16LE(offset + 30)
    const commentLen = zip.readUInt16LE(offset + 32)
    names.push(zip.subarray(offset + 46, offset + 46 + nameLen).toString('utf8'))
    offset += 46 + nameLen + extraLen + commentLen
  }
  return names
}

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('buildDebugPackage', () => {
  it('packages the latest compile artifact under main/ and excludes source maps', () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mpsdebug-package-'))
    tempDirs.push(tempRoot)
    const projectDir = path.join(tempRoot, 'project')
    const userDataDir = path.join(tempRoot, 'userData')
    const appId = 'wx_test_app'
    const artifactDir = resolveCompileArtifactDir({ projectDir, appId, userDataDir })
    fs.mkdirSync(path.join(artifactDir, 'main', 'pages', 'index'), { recursive: true })
    fs.writeFileSync(
      path.join(artifactDir, 'main', 'app-config.json'),
      JSON.stringify({ app: { pages: ['pages/index/index'] }, projectName: 'Demo Project' }),
    )
    fs.writeFileSync(path.join(artifactDir, 'main', 'logic.js'), 'console.log("latest")\n')
    fs.writeFileSync(path.join(artifactDir, 'main', 'logic.js.map'), '{}')
    fs.writeFileSync(path.join(artifactDir, 'main', 'pages', 'index', 'index.js'), 'Page({})\n')

    const outputDir = path.join(userDataDir, 'dimina-fe-output')
    const hash = createHash('sha1').update(path.resolve(projectDir)).digest('hex').slice(0, 12)
    expect(path.dirname(artifactDir)).toBe(path.join(outputDir, hash))

    const bundle = buildDebugPackage({ projectDir, appId, userDataDir })
    expect(bundle.entryPage).toBe('pages/index/index')
    expect(bundle.name).toBe('Demo Project')
    expect(bundle.appId).toBe(appId)
    expect(bundle.buildId).toMatch(/^[0-9a-f]{12}$/)

    const names = zipEntryNames(bundle.zip)
    expect(names).toContain('main/app-config.json')
    expect(names).toContain('main/logic.js')
    expect(names).toContain('main/pages/index/index.js')
    expect(names).not.toContain('main/logic.js.map')
  })

  it('fails loudly when the project has not been compiled yet', () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mpsdebug-package-'))
    tempDirs.push(tempRoot)
    expect(() =>
      buildDebugPackage({
        projectDir: path.join(tempRoot, 'missing-project'),
        appId: 'wx_missing',
        userDataDir: path.join(tempRoot, 'userData'),
      }),
    ).toThrow(/未找到项目编译产物/)
  })
})
