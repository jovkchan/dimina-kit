import { app } from 'electron'
import { launch } from './app/launch.js'
import { suppressEpipe } from './app/bootstrap.js'
import { createMinioVersionChecker } from './services/update/index.js'
import { loadWorkbenchSettings, resolveServerEndpoints } from './services/settings/index.js'

suppressEpipe()

// Only a packaged RELEASE-channel build self-updates:
// - `pnpm dev` runs stay quiet (no network calls, no update dialog) — same
//   app.isPackaged gate used elsewhere for dev-only behavior.
// - A packaged DEV-channel build (release.yml's `channel: dev`) must NOT get
//   this either: it is distributed only as a short-lived Actions artifact, and
//   the published manifest always describes the RELEASE channel — a dev build
//   would be prompted to "update" to an unrelated stable build and silently
//   swap out the branch/PR build the person downloaded to test. dev-channel
//   versions always carry a `-dev.<timestamp>` suffix; release versions never
//   do — use that as the channel signal.
// - Hosts that embed devtools via `launch(config)` supply their own
//   `updateChecker` (or none) and are unaffected — this default only applies
//   to this entry point.
//
// The manifest is a static file on MinIO next to the installers, so publishing
// a release is "upload the platform installers, then upload version.json" — no
// API and no server code. The checker picks the package for the running
// platform/arch from `downloads` in the manifest (see minio-version-checker.ts);
// `scripts/write-version-manifest.mjs` generates the manifest from build output.
const UPDATE_MANIFEST_URL =
  process.env.JYMPS_UPDATE_MANIFEST_URL ??
  'https://dcms.jinyi-food.com/miniofile/jympsupgrade/version.json'

const updateChecker = app.isPackaged && !app.getVersion().includes('-dev.')
  ? createMinioVersionChecker({ manifestUrl: UPDATE_MANIFEST_URL })
  : undefined

// Fire-and-forget boot: launch() returns the electron-deck whenReady gate
// promise. A bare call would let a boot failure escape as an unhandledRejection
// (no diagnostics, can be swallowed). Surface it via a structured failure exit:
// log the cause and exit non-zero (per workbench-model.md fire-and-forget rule).
// 服务端地址：设置里选中的环境优先，其次 env，最后本地默认。
// 一次解析出主服务（登录）与 mps（新建应用/版本）两个基址 —— UAT / 正式是同一个
// 网关，mps 走 `{主服务}/mps`；本地调试才需要单独指定。
const endpoints = resolveServerEndpoints(loadWorkbenchSettings())
const authBaseUrl = process.env.DIMINA_AUTH_BASE_URL ?? endpoints?.authBaseUrl ?? 'http://localhost:8085'
const mpsBaseUrl = process.env.DIMINA_MPS_BASE_URL ?? endpoints?.mpsBaseUrl ?? `${authBaseUrl}/mps`

launch({
  updateChecker,
  authBaseUrl,
  mpsBaseUrl,
}).catch((err: unknown) => {
  console.error('[devtools] fatal: launch() failed during boot', err)
  app.exit(1)
})
