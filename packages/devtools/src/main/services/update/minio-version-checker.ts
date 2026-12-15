/**
 * Update checker backed by a static `version.json` on MinIO.
 *
 * The manifest is a plain file next to the installers, so publishing a release
 * is "upload the exe, then upload version.json" — no API, no auth, no server
 * code. Shape (see `scripts/write-version-manifest.mjs`, which generates it):
 *
 * ```json
 * {
 *   "version": "0.6.3",
 *   "downloadUrl": "https://.../jymps_win_64x_0.6.3.exe",
 *   "releaseNotes": "...",
 *   "mandatory": false,
 *   "sha256": "...",
 *   "publishedAt": "2026-12-14T08:00:00.000Z"
 * }
 * ```
 *
 * Only `version` and `downloadUrl` are required. A manifest that cannot be
 * fetched or parsed is treated as "no update" — an unreachable update server
 * must never block the app from starting.
 */

import fs from 'node:fs'
import path from 'node:path'
import https from 'node:https'
import http from 'node:http'
import crypto from 'node:crypto'
import { app } from 'electron'
import type { UpdateChecker, UpdateInfo } from '../../../shared/types.js'

export interface VersionManifest {
  version: string
  downloadUrl: string
  releaseNotes?: string
  mandatory?: boolean
  /** Lowercase hex SHA-256 of the installer; verified after download when present. */
  sha256?: string
  publishedAt?: string
}

export interface MinioVersionCheckerOptions {
  /** Absolute URL of the manifest, e.g. `https://host/miniofile/jympsupgrade/version.json`. */
  manifestUrl: string
  /** Request timeout in ms. Default: 10s. */
  timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 10_000

export function createMinioVersionChecker(opts: MinioVersionCheckerOptions): UpdateChecker {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS

  return {
    async checkForUpdates(currentVersion: string): Promise<UpdateInfo | null> {
      const manifest = await fetchManifest(opts.manifestUrl, timeoutMs)
      if (!manifest) return null
      if (compareVersions(manifest.version, currentVersion) <= 0) return null
      return {
        version: manifest.version,
        downloadUrl: manifest.downloadUrl,
        releaseNotes: manifest.releaseNotes,
        mandatory: manifest.mandatory,
        sha256: manifest.sha256,
      }
    },

    async downloadUpdate(info: UpdateInfo, onProgress?: (percent: number) => void): Promise<string> {
      const dir = path.join(app.getPath('temp'), 'jymps-update')
      fs.mkdirSync(dir, { recursive: true })
      const fileName = path.basename(new URL(info.downloadUrl).pathname) || 'jymps-update.exe'
      const filePath = path.join(dir, fileName)

      await downloadFile(info.downloadUrl, filePath, timeoutMs, onProgress)

      // Verify only when the manifest published a digest: an older manifest
      // without one must still be installable, but a MISMATCH is fatal — the
      // bytes on disk are not the bytes that were published.
      if (info.sha256) {
        const actual = await sha256Of(filePath)
        if (actual.toLowerCase() !== info.sha256.toLowerCase()) {
          await fs.promises.unlink(filePath).catch(() => {})
          throw new Error(
            `update package checksum mismatch: expected ${info.sha256}, got ${actual}`,
          )
        }
      }
      return filePath
    },
  }
}

// ── Manifest ──────────────────────────────────────────────────────────────

async function fetchManifest(url: string, timeoutMs: number): Promise<VersionManifest | null> {
  let body: string
  try {
    body = await httpGetText(url, timeoutMs)
  } catch (err) {
    console.warn('[update] version.json fetch failed:', err)
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch (err) {
    console.warn('[update] version.json is not valid JSON:', err)
    return null
  }
  if (!isRecord(parsed)) return null
  const version = typeof parsed.version === 'string' ? parsed.version.trim() : ''
  const downloadUrl = typeof parsed.downloadUrl === 'string' ? parsed.downloadUrl.trim() : ''
  if (!version || !downloadUrl) {
    console.warn('[update] version.json is missing version or downloadUrl')
    return null
  }
  return {
    version,
    downloadUrl,
    ...(typeof parsed.releaseNotes === 'string' ? { releaseNotes: parsed.releaseNotes } : {}),
    ...(typeof parsed.mandatory === 'boolean' ? { mandatory: parsed.mandatory } : {}),
    ...(typeof parsed.sha256 === 'string' ? { sha256: parsed.sha256 } : {}),
    ...(typeof parsed.publishedAt === 'string' ? { publishedAt: parsed.publishedAt } : {}),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// ── Version comparison ────────────────────────────────────────────────────

/**
 * Compare two dotted versions numerically, ignoring a leading `v` and any
 * prerelease suffix. Returns >0 when `a` is newer.
 *
 * Deliberately simple: the manifest and the app both use `x.y.z`, and a
 * prerelease build never self-updates (see main/index.ts), so full semver
 * precedence is not needed here.
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string): number[] =>
    v.replace(/^v/i, '').split('-')[0]!.split('.').map((p) => parseInt(p, 10) || 0)
  const pa = parse(a)
  const pb = parse(b)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

// ── HTTP ──────────────────────────────────────────────────────────────────

function httpGetText(url: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https:') ? https : http
    const req = client.get(url, { headers: { 'User-Agent': 'jymps-updater' } }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume()
        resolve(httpGetText(new URL(res.headers.location, url).toString(), timeoutMs))
        return
      }
      if (res.statusCode !== 200) {
        res.resume()
        reject(new Error(`HTTP ${res.statusCode} for ${url}`))
        return
      }
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { body += chunk })
      res.on('end', () => resolve(body))
      res.on('error', reject)
    })
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`timed out after ${timeoutMs}ms fetching ${url}`))
    })
    req.on('error', reject)
  })
}

function downloadFile(
  url: string,
  dest: string,
  timeoutMs: number,
  onProgress?: (percent: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => fs.promises.unlink(dest).catch(() => {})
    const attempt = (target: string, redirectsLeft: number) => {
      const client = target.startsWith('https:') ? https : http
      const req = client.get(target, { headers: { 'User-Agent': 'jymps-updater' } }, (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume()
          if (redirectsLeft <= 0) {
            reject(new Error('too many redirects while downloading update'))
            return
          }
          attempt(new URL(res.headers.location, target).toString(), redirectsLeft - 1)
          return
        }
        if (res.statusCode !== 200) {
          res.resume()
          reject(new Error(`HTTP ${res.statusCode} while downloading update`))
          return
        }

        const total = parseInt(res.headers['content-length'] || '0', 10)
        let received = 0
        const out = fs.createWriteStream(dest)

        res.on('data', (chunk: Buffer) => {
          received += chunk.length
          if (total > 0 && onProgress) onProgress((received / total) * 100)
        })
        // `.pipe()` does not forward source errors to the destination, so an
        // aborted connection would otherwise crash the process instead of
        // rejecting this promise.
        res.on('error', async (err) => { out.destroy(); await cleanup(); reject(err) })
        res.pipe(out)
        out.on('finish', async () => {
          out.close()
          if (total > 0 && received !== total) {
            await cleanup()
            reject(new Error(`downloaded ${received} bytes, expected ${total} — download was truncated`))
            return
          }
          resolve()
        })
        out.on('error', async (err) => { await cleanup(); reject(err) })
      })
      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`timed out after ${timeoutMs}ms downloading ${target}`))
      })
      req.on('error', async (err) => { await cleanup(); reject(err) })
    }
    attempt(url, 5)
  })
}

function sha256Of(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(file)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}
