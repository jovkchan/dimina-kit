/**
 * The app's own version.
 *
 * `app.getVersion()` is NOT reliable here: in a dev run (`electron dist/main/…`)
 * Electron reports its own version (e.g. `43.2.0`) because there is no packaged
 * app metadata to read. The About dialog and the update check both need the
 * version this package actually declares, so read it from the package's own
 * `package.json` — the same file `devtoolsPackageRoot` resolves for the MCP
 * server, which works for tsc output, the esbuild bundle and asar alike.
 */

import fs from 'node:fs'
import path from 'node:path'
import { devtoolsPackageRoot } from './paths.js'

let cached: string | null = null

export function getAppVersion(): string {
  if (cached !== null) return cached
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(devtoolsPackageRoot, 'package.json'), 'utf8'),
    ) as { version?: unknown }
    cached = typeof pkg.version === 'string' ? pkg.version : ''
  } catch {
    cached = ''
  }
  return cached
}
