#!/usr/bin/env node

/**
 * 打包后给 exe 补图标。
 *
 * 为什么需要这一步：`electron-builder.yml` 里 `signAndEditExecutable: false`
 * 关掉了 rcedit —— 它依赖的 winCodeSign 工具包带 macOS 的 dylib 符号链接，
 * Windows 默认禁止创建符号链接（需要管理员或开发者模式），解压会整体失败，
 * 连安装包都出不来。
 *
 * 代价是 exe 保留 Electron 默认图标。这里在打包完成后，用 electron-builder
 * 缓存里已经解压好的 `rcedit-x64.exe` 单独补一次 —— 只改图标，不碰签名。
 *
 * 找不到 rcedit 时**不失败**：图标是锦上添花，不该让整个打包流程挂掉。
 * 但会打印明确警告，避免"以为改了其实没改"。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const packageRoot = path.resolve(import.meta.dirname, '..')
const iconPath = path.join(packageRoot, 'build', 'icon.ico')
const exePath = path.join(packageRoot, 'release', 'win-unpacked', 'JinYiDC DevTools.exe')

if (process.platform !== 'win32') {
  console.log('[patch-exe-icon] 非 Windows 平台，跳过')
  process.exit(0)
}
if (!fs.existsSync(exePath)) {
  console.log('[patch-exe-icon] 未找到 exe（可能只跑了 build 没跑 dist），跳过')
  process.exit(0)
}
if (!fs.existsSync(iconPath)) {
  console.warn('[patch-exe-icon] 未找到 build/icon.ico，跳过')
  process.exit(0)
}

/** 在 electron-builder 的 winCodeSign 缓存里找一个可用的 rcedit。 */
function findRcedit() {
  const cacheRoot = path.join(
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- 运行时读取，不是构建期依赖
    process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'),
    'electron-builder',
    'Cache',
    'winCodeSign',
  )
  if (!fs.existsSync(cacheRoot)) return null
  for (const entry of fs.readdirSync(cacheRoot)) {
    const candidate = path.join(cacheRoot, entry, 'rcedit-x64.exe')
    if (fs.existsSync(candidate)) return candidate
  }
  return null
}

const rcedit = findRcedit()
if (!rcedit) {
  console.warn(
    '[patch-exe-icon] 未找到 rcedit-x64.exe（electron-builder 缓存为空）。\n' +
      '  exe 会保留 Electron 默认图标。先跑一次 `pnpm dist` 让缓存就位，或手动安装 rcedit。',
  )
  process.exit(0)
}

try {
  execFileSync(rcedit, [exePath, '--set-icon', iconPath], { stdio: 'inherit' })
  console.log('[patch-exe-icon] 已写入图标:', iconPath)
} catch (err) {
  // 图标失败不该让打包失败 —— 安装包本身是好的。
  console.warn('[patch-exe-icon] 写入图标失败:', err instanceof Error ? err.message : err)
}
