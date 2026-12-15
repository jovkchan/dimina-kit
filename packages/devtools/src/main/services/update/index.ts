export { UpdateManager, setActiveUpdateManager, getActiveUpdateManager } from './update-manager.js'
export type { UpdateManagerOptions } from './update-manager.js'
export { createGitHubReleaseChecker } from './github-release-checker.js'
export type {
  GitHubReleaseCheckerOptions,
  PickAssetContext,
  VersionScheme,
} from './github-release-checker.js'
export { createMinioVersionChecker, compareVersions } from './minio-version-checker.js'
export type { MinioVersionCheckerOptions, VersionManifest } from './minio-version-checker.js'
