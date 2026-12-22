/**
 * The MinIO manifest checker decides whether a packaged app upgrades.
 *
 * Contracts pinned here:
 *  - a manifest newer than the running version reports an update, carrying the
 *    download URL, notes, mandatory flag and checksum
 *  - an equal or older manifest reports nothing (no update loop)
 *  - an unreachable or malformed manifest reports nothing — a broken update
 *    server must never block startup
 *  - a manifest missing `version` or `downloadUrl` is ignored
 *  - version comparison is numeric, not lexical (`0.10.0` > `0.9.0`)
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '/tmp/jymps-update-test') },
  default: {},
}))

import { compareVersions, createMinioVersionChecker } from './minio-version-checker.js'

let server: http.Server | null = null
let baseUrl = ''
let manifestBody: string | null = null
let manifestStatus = 200

beforeEach(async () => {
  manifestBody = null
  manifestStatus = 200
  server = http.createServer((req, res) => {
    if (req.url === '/version.json') {
      res.writeHead(manifestStatus, { 'content-type': 'application/json' })
      res.end(manifestBody ?? '')
      return
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  const { port } = server!.address() as AddressInfo
  baseUrl = `http://127.0.0.1:${port}`
})

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()))
    server = null
  }
})

function checker(platform: NodeJS.Platform = 'win32', arch = 'x64') {
  return createMinioVersionChecker({
    manifestUrl: `${baseUrl}/version.json`,
    timeoutMs: 2000,
    platform,
    arch,
  })
}

describe('checkForUpdates', () => {
  it('reports a newer manifest with its download URL and metadata', async () => {
    manifestBody = JSON.stringify({
      version: '0.6.3',
      downloadUrl: 'https://example.com/jymps_win_64x_0.6.3.exe',
      releaseNotes: '修复若干问题',
      mandatory: true,
      sha256: 'abc123',
    })

    const info = await checker().checkForUpdates('0.6.2')

    expect(info).toEqual({
      version: '0.6.3',
      downloadUrl: 'https://example.com/jymps_win_64x_0.6.3.exe',
      releaseNotes: '修复若干问题',
      mandatory: true,
      sha256: 'abc123',
    })
  })

  it('reports nothing when the manifest matches the running version', async () => {
    manifestBody = JSON.stringify({
      version: '0.6.2',
      downloadUrl: 'https://example.com/jymps_win_64x_0.6.2.exe',
    })
    expect(await checker().checkForUpdates('0.6.2')).toBeNull()
  })

  it('reports nothing when the manifest is older', async () => {
    manifestBody = JSON.stringify({
      version: '0.6.1',
      downloadUrl: 'https://example.com/jymps_win_64x_0.6.1.exe',
    })
    expect(await checker().checkForUpdates('0.6.2')).toBeNull()
  })

  it('reports nothing when the manifest is unreachable', async () => {
    manifestStatus = 500
    expect(await checker().checkForUpdates('0.6.2')).toBeNull()
  })

  it('reports nothing when the manifest is not valid JSON', async () => {
    manifestBody = '{ not json'
    expect(await checker().checkForUpdates('0.6.2')).toBeNull()
  })

  it('reports nothing when version or downloadUrl is missing', async () => {
    manifestBody = JSON.stringify({ version: '0.6.3' })
    expect(await checker().checkForUpdates('0.6.2')).toBeNull()

    manifestBody = JSON.stringify({ downloadUrl: 'https://example.com/x.exe' })
    expect(await checker().checkForUpdates('0.6.2')).toBeNull()
  })

  it('treats a leading v in the manifest version as equal', async () => {
    manifestBody = JSON.stringify({
      version: 'v0.6.2',
      downloadUrl: 'https://example.com/x.exe',
    })
    expect(await checker().checkForUpdates('0.6.2')).toBeNull()
  })

  it('falls back to the legacy top-level downloadUrl on Windows only', async () => {
    manifestBody = JSON.stringify({
      version: '0.6.3',
      downloadUrl: 'https://example.com/jymps_win_64x_0.6.3.exe',
      sha256: 'legacy-digest',
    })

    expect(await checker('win32', 'x64').checkForUpdates('0.6.2')).toEqual({
      version: '0.6.3',
      downloadUrl: 'https://example.com/jymps_win_64x_0.6.3.exe',
      sha256: 'legacy-digest',
    })
    // A macOS client must never be handed the Windows installer by a legacy manifest.
    expect(await checker('darwin', 'arm64').checkForUpdates('0.6.2')).toBeNull()
    expect(await checker('darwin', 'x64').checkForUpdates('0.6.2')).toBeNull()
  })
})

describe('platform package selection', () => {
  const multiPlatformManifest = JSON.stringify({
    version: '0.7.0',
    downloadUrl: 'https://example.com/jymps_win_64x_0.7.0.exe',
    sha256: 'win-digest',
    downloads: {
      'win32-x64': {
        downloadUrl: 'https://example.com/jymps_win_64x_0.7.0.exe',
        sha256: 'win-digest',
      },
      'darwin-arm64': {
        downloadUrl: 'https://example.com/jymps-0.7.0-mac-arm64.dmg',
        sha256: 'arm64-digest',
      },
      'darwin-x64': {
        downloadUrl: 'https://example.com/jymps-0.7.0-mac-x64.dmg',
        sha256: 'x64-digest',
      },
    },
  })

  it('macOS arm64 picks its own dmg and digest from downloads', async () => {
    manifestBody = multiPlatformManifest

    expect(await checker('darwin', 'arm64').checkForUpdates('0.6.10')).toEqual({
      version: '0.7.0',
      downloadUrl: 'https://example.com/jymps-0.7.0-mac-arm64.dmg',
      sha256: 'arm64-digest',
    })
  })

  it('macOS x64 picks the x64 dmg, not the arm64 one', async () => {
    manifestBody = multiPlatformManifest

    expect(await checker('darwin', 'x64').checkForUpdates('0.6.10')).toEqual({
      version: '0.7.0',
      downloadUrl: 'https://example.com/jymps-0.7.0-mac-x64.dmg',
      sha256: 'x64-digest',
    })
  })

  it('Windows prefers its downloads entry when present', async () => {
    manifestBody = JSON.stringify({
      version: '0.7.0',
      downloadUrl: 'https://example.com/legacy.exe',
      downloads: {
        'win32-x64': {
          downloadUrl: 'https://example.com/jymps_win_64x_0.7.0.exe',
          sha256: 'win-digest',
        },
      },
    })

    expect(await checker('win32', 'x64').checkForUpdates('0.6.10')).toEqual({
      version: '0.7.0',
      downloadUrl: 'https://example.com/jymps_win_64x_0.7.0.exe',
      sha256: 'win-digest',
    })
  })

  it('reports no update when the manifest has no package for the running platform/arch', async () => {
    manifestBody = JSON.stringify({
      version: '0.7.0',
      downloads: {
        'win32-x64': { downloadUrl: 'https://example.com/jymps_win_64x_0.7.0.exe' },
      },
    })

    expect(await checker('darwin', 'arm64').checkForUpdates('0.6.10')).toBeNull()
    expect(await checker('linux', 'x64').checkForUpdates('0.6.10')).toBeNull()
  })

  it('ignores malformed downloads entries and still serves valid ones', async () => {
    manifestBody = JSON.stringify({
      version: '0.7.0',
      downloads: {
        'darwin-arm64': { sha256: 'missing-url' },
        'darwin-x64': { downloadUrl: 'https://example.com/jymps-0.7.0-mac-x64.dmg' },
      },
    })

    expect(await checker('darwin', 'arm64').checkForUpdates('0.6.10')).toBeNull()
    expect(await checker('darwin', 'x64').checkForUpdates('0.6.10')).toEqual({
      version: '0.7.0',
      downloadUrl: 'https://example.com/jymps-0.7.0-mac-x64.dmg',
    })
  })
})

describe('compareVersions', () => {
  it('compares numerically, not lexically', () => {
    expect(compareVersions('0.10.0', '0.9.0')).toBeGreaterThan(0)
    expect(compareVersions('0.9.0', '0.10.0')).toBeLessThan(0)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
  })

  it('ignores a leading v and a prerelease suffix', () => {
    expect(compareVersions('v1.2.3', '1.2.3')).toBe(0)
    expect(compareVersions('1.2.3-dev.123', '1.2.3')).toBe(0)
  })

  it('treats a missing segment as zero', () => {
    expect(compareVersions('1.2', '1.2.0')).toBe(0)
    expect(compareVersions('1.2.1', '1.2')).toBeGreaterThan(0)
  })
})
