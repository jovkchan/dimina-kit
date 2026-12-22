/**
 * `scripts/write-version-manifest.mjs` produces the MinIO `version.json` that
 * `createMinioVersionChecker` consumes. The manifest must list each platform's
 * package under `downloads` (keyed `${platform}-${arch}`), and must keep the
 * top-level `downloadUrl`/`sha256` mirroring the Windows package for Windows
 * clients that predate `downloads`.
 */
import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const scriptPath = path.join(packageRoot, 'scripts/write-version-manifest.mjs')
const { version } = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  version: string
}

function makeReleaseDir(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jymps-manifest-'))
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content)
  }
  return dir
}

function runScript(releaseDir: string, extraEnv: Record<string, string> = {}) {
  return spawnSync(process.execPath, [scriptPath], {
    cwd: packageRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      JYMPS_RELEASE_DIR: releaseDir,
      JYMPS_UPGRADE_BASE_URL: 'https://bucket.example/upgrade',
      ...extraEnv,
    },
  })
}

function sha256(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex')
}

describe('write-version-manifest.mjs', () => {
  it('lists win/mac packages under downloads and mirrors Windows at top level', () => {
    const exe = `jymps_win_64x_${version}.exe`
    const macArm = `jymps-${version}-mac-arm64.dmg`
    const macX64 = `jymps-${version}-mac-x64.dmg`
    const dir = makeReleaseDir({
      [exe]: 'windows-bytes',
      [macArm]: 'arm64-bytes',
      [macX64]: 'x64-bytes',
      'unrelated.txt': 'ignored',
    })

    const result = runScript(dir, { JYMPS_MANDATORY: '1', JYMPS_RELEASE_NOTES: '修复若干问题' })

    expect(result.status, result.stderr).toBe(0)
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8'))
    expect(manifest).toMatchObject({
      version,
      downloadUrl: `https://bucket.example/upgrade/${exe}`,
      sha256: sha256('windows-bytes'),
      releaseNotes: '修复若干问题',
      mandatory: true,
      downloads: {
        'win32-x64': {
          downloadUrl: `https://bucket.example/upgrade/${exe}`,
          sha256: sha256('windows-bytes'),
        },
        'darwin-arm64': {
          downloadUrl: `https://bucket.example/upgrade/${macArm}`,
          sha256: sha256('arm64-bytes'),
        },
        'darwin-x64': {
          downloadUrl: `https://bucket.example/upgrade/${macX64}`,
          sha256: sha256('x64-bytes'),
        },
      },
    })
  })

  it('omits the legacy Windows top-level fields when only macOS packages are present', () => {
    const macArm = `jymps-${version}-mac-arm64.dmg`
    const dir = makeReleaseDir({ [macArm]: 'arm64-bytes' })

    const result = runScript(dir)

    expect(result.status, result.stderr).toBe(0)
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8'))
    expect(manifest.downloadUrl).toBeUndefined()
    expect(manifest.sha256).toBeUndefined()
    expect(manifest.downloads).toEqual({
      'darwin-arm64': {
        downloadUrl: `https://bucket.example/upgrade/${macArm}`,
        sha256: sha256('arm64-bytes'),
      },
    })
  })

  it('fails when the release directory has no package for this version', () => {
    const dir = makeReleaseDir({ 'jymps-0.0.1-other.exe': 'stale' })

    const result = runScript(dir)

    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('no packages')
  })
})
