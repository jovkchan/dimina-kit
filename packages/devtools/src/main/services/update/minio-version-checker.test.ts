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

function checker() {
  return createMinioVersionChecker({ manifestUrl: `${baseUrl}/version.json`, timeoutMs: 2000 })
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
