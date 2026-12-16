import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveAdbPath, resolveBaseApkPath } from './adb.js'

const originalResourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
let tempRoot: string | null = null

afterEach(() => {
  if (tempRoot) {
    fs.rmSync(tempRoot, { recursive: true, force: true })
    tempRoot = null
  }
  if (originalResourcesPath) {
    Object.defineProperty(process, 'resourcesPath', originalResourcesPath)
  } else {
    Reflect.deleteProperty(process, 'resourcesPath')
  }
})

describe('bundled device debug resources', () => {
  it('resolves the packaged adb and debug base APK from process.resourcesPath', () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dimina-bundled-resources-'))
    const resourcesPath = path.join(tempRoot, 'resources')
    const adbName = process.platform === 'win32' ? 'adb.exe' : 'adb'
    const adbPath = path.join(resourcesPath, 'platform-tools', adbName)
    const apkPath = path.join(resourcesPath, 'mpsdebug', 'mpsdebug.apk')
    fs.mkdirSync(path.dirname(adbPath), { recursive: true })
    fs.mkdirSync(path.dirname(apkPath), { recursive: true })
    fs.writeFileSync(adbPath, '')
    fs.writeFileSync(apkPath, '')
    Object.defineProperty(process, 'resourcesPath', { value: resourcesPath, configurable: true })

    expect(resolveAdbPath()).toBe(adbPath)
    expect(resolveBaseApkPath()).toBe(apkPath)
  })
})
