/**
 * Generate `version.json` for the MinIO upgrade bucket.
 *
 * Run after the platform packages are present in the release directory (built
 * locally with `electron-builder`, or downloaded from the `Build Clients`
 * workflow's artifacts):
 *
 *   node scripts/write-version-manifest.mjs
 *
 * Recognised packages for the version in `package.json`:
 *   - Windows x64: `jymps_win_64x_<version>.exe`
 *   - macOS arm64: `jymps-<version>-mac-arm64.dmg`
 *   - macOS x64:   `jymps-<version>-mac-x64.dmg`
 *
 * The manifest is what the packaged app fetches to decide whether to upgrade
 * (see `src/main/services/update/minio-version-checker.ts`). Each client picks
 * its own entry from `downloads` by `${platform}-${arch}`; the top-level
 * `downloadUrl`/`sha256` mirror the Windows entry so already-installed Windows
 * builds that predate `downloads` can still upgrade. Publishing a release:
 *
 *   1. upload every package listed under `downloads` to the bucket
 *   2. upload the generated `version.json` to the same bucket
 *
 * Filenames, URLs and digests are derived from the files on disk, not
 * hardcoded, so a version bump needs no edit here.
 *
 * Options (env):
 *   JYMPS_UPGRADE_BASE_URL  public base URL of the bucket
 *                           (default: https://dcms.jinyi-food.com/miniofile/jympsupgrade)
 *   JYMPS_RELEASE_DIR       directory containing the packages
 *                           (default: packages/devtools/release)
 *   JYMPS_RELEASE_NOTES     release notes text (default: empty)
 *   JYMPS_MANDATORY         "1" to mark the update mandatory
 *   JYMPS_MANIFEST_OUT      output path (default: <release dir>/version.json)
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

const RELEASE_DIR = process.env.JYMPS_RELEASE_DIR
  ? path.resolve(process.env.JYMPS_RELEASE_DIR)
  : path.join(packageRoot, 'release')

const OUT_PATH = process.env.JYMPS_MANIFEST_OUT
  ? path.resolve(process.env.JYMPS_MANIFEST_OUT)
  : path.join(RELEASE_DIR, 'version.json')

/** Read the version electron-builder stamped into the app. */
function readVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'))
  if (typeof pkg.version !== 'string' || !pkg.version.trim()) {
    throw new Error('[version-manifest] package.json has no version')
  }
  return pkg.version.trim()
}

/**
 * Map every platform package for `version` to its `${platform}-${arch}` key.
 *
 * Missing files for some platforms are fine (a Windows-only release still
 * produces a Windows-only manifest); finding none is an error, because a
 * manifest pointing at no artifacts can never upgrade anything.
 */
function findPackages(version) {
  if (!fs.existsSync(RELEASE_DIR)) {
    throw new Error(`[version-manifest] release directory not found: ${RELEASE_DIR}`)
  }
  const names = fs.readdirSync(RELEASE_DIR)
  const versioned = names.filter((name) => name.includes(version))
  const packages = {}

  const expectedExe = `jymps_win_64x_${version}.exe`
  const candidates = versioned
    .filter((name) => name.toLowerCase().endsWith('.exe'))
    .sort()
  if (names.includes(expectedExe)) {
    packages['win32-x64'] = expectedExe
  } else if (candidates.length > 0) {
    // Fall back to any installer for this version, so a naming change surfaces
    // as a clear message instead of a silent 404 for every installed client.
    console.warn(
      `[version-manifest] ${expectedExe} not found; using ${candidates[0]}. ` +
        'Check nsis.artifactName in electron-builder.yml.',
    )
    packages['win32-x64'] = candidates[0]
  }

  const dmgs = versioned
    .filter((name) => name.toLowerCase().endsWith('.dmg'))
    .sort()
  const arm64 = dmgs.find((name) => /(?:arm64|aarch64)/i.test(name))
  const x64 = dmgs.find((name) => /(?:x64|x86_64|amd64)/i.test(name))
  if (arm64) packages['darwin-arm64'] = arm64
  if (x64) packages['darwin-x64'] = x64

  if (Object.keys(packages).length === 0) {
    throw new Error(
      `[version-manifest] no packages for ${version} in ${RELEASE_DIR} — expected ` +
        `${expectedExe} or jymps-${version}-mac-<arch>.dmg`,
    )
  }
  return packages
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function main() {
  const version = readVersion()
  const packages = findPackages(version)

  const downloads = {}
  for (const [key, fileName] of Object.entries(packages)) {
    const filePath = path.join(RELEASE_DIR, fileName)
    downloads[key] = {
      downloadUrl: `${BASE_URL}/${encodeURIComponent(fileName)}`,
      sha256: sha256(filePath),
    }
  }

  const windows = downloads['win32-x64']
  const manifest = {
    version,
    // Legacy top-level fields: only Windows clients that predate `downloads`
    // read them, so they mirror the Windows package and nothing else.
    ...(windows ? { downloadUrl: windows.downloadUrl, sha256: windows.sha256 } : {}),
    downloads,
    releaseNotes: process.env.JYMPS_RELEASE_NOTES ?? '',
    mandatory: process.env.JYMPS_MANDATORY === '1',
    publishedAt: new Date().toISOString(),
  }

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true })
  fs.writeFileSync(OUT_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

  console.log(`[version-manifest] ${path.relative(packageRoot, OUT_PATH)}`)
  console.log(JSON.stringify(manifest, null, 2))
  const uploads = [...Object.values(packages), path.basename(OUT_PATH)]
  console.log(
    `\n[version-manifest] next: upload ${uploads.join(', ')} to the jympsupgrade bucket`,
  )
}

main()