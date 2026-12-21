/**
 * Generate `version.json` for the MinIO upgrade bucket.
 *
 * Run after `electron-builder` has produced the installer:
 *
 *   pnpm dist --win --x64 --publish never && node scripts/write-version-manifest.mjs
 *
 * The manifest is what the packaged app fetches to decide whether to upgrade
 * (see `src/main/services/update/minio-version-checker.ts`). It is a plain
 * static file, so publishing a release is:
 *
 *   1. upload `jymps_win_64x_<version>.exe` to the bucket
 *   2. upload the generated `version.json` to the same bucket
 *
 * Naming and URL are derived from the actual artifact on disk, not hardcoded,
 * so a version bump needs no edit here.
 *
 * Options (env):
 *   JYMPS_UPGRADE_BASE_URL  public base URL of the bucket
 *                           (default: https://dcms.jinyi-food.com/miniofile/jympsupgrade)
 *   JYMPS_RELEASE_NOTES     release notes text (default: empty)
 *   JYMPS_MANDATORY         "1" to mark the update mandatory
 *   JYMPS_MANIFEST_OUT      output path (default: release/version.json)
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const packageRoot = path.resolve(__dirname, '..')

const BASE_URL = (
  process.env.JYMPS_UPGRADE_BASE_URL ??
  'https://dcms.jinyi-food.com/miniofile/jympsupgrade'
).replace(/\/+$/, '')

const OUT_PATH = process.env.JYMPS_MANIFEST_OUT
  ? path.resolve(process.env.JYMPS_MANIFEST_OUT)
  : path.join(packageRoot, 'release', 'version.json')

/** Read the version electron-builder stamped into the app. */
function readVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'))
  if (typeof pkg.version !== 'string' || !pkg.version.trim()) {
    throw new Error('[version-manifest] package.json has no version')
  }
  return pkg.version.trim()
}

/**
 * Find the installer electron-builder produced.
 *
 * `nsis.artifactName` pins it to `jymps_win_64x_<version>.exe`, so the name is
 * derived rather than guessed — but the file is still verified to exist, since
 * a manifest pointing at a missing artifact is worse than a failed build.
 */
function findInstaller(version) {
  const releaseDir = path.join(packageRoot, 'release')
  const expected = path.join(releaseDir, `jymps_win_64x_${version}.exe`)
  if (fs.existsSync(expected)) return expected

  // Fall back to any installer for this version, so a naming change surfaces
  // as a clear message instead of a silent 404 for every installed client.
  if (!fs.existsSync(releaseDir)) {
    throw new Error(`[version-manifest] release directory not found: ${releaseDir}`)
  }
  const candidates = fs
    .readdirSync(releaseDir)
    .filter((name) => name.toLowerCase().endsWith('.exe'))
    .filter((name) => name.includes(version))
  if (candidates.length === 0) {
    throw new Error(
      `[version-manifest] expected ${path.basename(expected)} in ${releaseDir} — run \`pnpm dist\` first`,
    )
  }
  console.warn(
    `[version-manifest] ${path.basename(expected)} not found; using ${candidates[0]}. ` +
      'Check nsis.artifactName in electron-builder.yml.',
  )
  return path.join(releaseDir, candidates[0])
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function main() {
  const version = readVersion()
  const installer = findInstaller(version)
  const fileName = path.basename(installer)

  const manifest = {
    version,
    downloadUrl: `${BASE_URL}/${encodeURIComponent(fileName)}`,
    releaseNotes: process.env.JYMPS_RELEASE_NOTES ?? '',
    mandatory: process.env.JYMPS_MANDATORY === '1',
    sha256: sha256(installer),
    publishedAt: new Date().toISOString(),
  }

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true })
  fs.writeFileSync(OUT_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

  console.log(`[version-manifest] ${path.relative(packageRoot, OUT_PATH)}`)
  console.log(JSON.stringify(manifest, null, 2))
  console.log(
    `\n[version-manifest] next: upload ${fileName} and version.json to the jympsupgrade bucket`,
  )
}

main()
