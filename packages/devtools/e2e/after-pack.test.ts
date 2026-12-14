import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit'
import afterPack from '../scripts/after-pack.mjs'

/**
 * The packaged Windows exe must carry the brand icon and brand version strings.
 *
 * `win.signAndEditExecutable` is false (the winCodeSign toolset cannot be
 * extracted without symlink rights), so electron-builder leaves Electron's own
 * icon and "Electron" strings in place. `scripts/after-pack.mjs` is the only
 * thing that writes them, and it must run inside electron-builder's `afterPack`
 * — the NSIS installer is built from `win-unpacked` afterwards, so patching the
 * exe once the process exits leaves every installed copy with the default icon.
 */

const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256]
const BRAND = '金翼小程序开发工具'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

/** A stand-in for the exe electron-builder produces: Electron's icon + strings. */
function writeElectronLikeExe(exePath: string): void {
  const exe = NtExecutable.createEmpty(false, false)
  const resources = NtExecutableResource.from(exe)
  const electronIcons = Data.IconFile.from(fs.readFileSync(iconFixturePath())).icons
    .filter((item) => [16, 32, 48].includes(item.width ?? 256))
    .map((item) => item.data)
  Resource.IconGroupEntry.replaceIconsForResource(resources.entries, 1, 1033, electronIcons)
  Resource.VersionInfo.create(1033, {}, [{
    lang: 1033,
    codepage: 1200,
    values: {
      FileDescription: 'Electron',
      InternalName: 'electron.exe',
      OriginalFilename: 'electron.exe',
      ProductName: 'Electron',
    },
  }]).outputToResourceEntries(resources.entries)
  resources.outputResource(exe)
  fs.writeFileSync(exePath, Buffer.from(exe.generate()))
}

function iconFixturePath(): string {
  return path.resolve(import.meta.dirname, '..', 'build', 'icon.ico')
}

function makePackContext(): { appOutDir: string; context: Parameters<typeof afterPack>[0] } {
  const appOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dimina-after-pack-'))
  tempDirs.push(appOutDir)
  writeElectronLikeExe(path.join(appOutDir, `${BRAND}.exe`))
  return {
    appOutDir,
    context: {
      electronPlatformName: 'win32',
      appOutDir,
      packager: {
        appInfo: {
          productName: BRAND,
          productFilename: BRAND,
          companyName: 'EchoTechFE',
          copyright: 'Copyright © 2026 EchoTechFE',
          version: '0.6.1',
        },
        info: { buildResourcesDir: path.resolve(import.meta.dirname, '..', 'build') },
      },
    } as unknown as Parameters<typeof afterPack>[0],
  }
}

function readExe(exePath: string) {
  const exe = NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true })
  const resources = NtExecutableResource.from(exe)
  const groups = Resource.IconGroupEntry.fromEntries(resources.entries)
  const versionInfo = Resource.VersionInfo.fromEntries(resources.entries)[0]!
  return {
    iconSizes: groups.flatMap((group) => group.icons.map((icon) => icon.width || 256)),
    strings: versionInfo.getStringValues({ lang: 1033, codepage: 1200 }),
  }
}

describe('afterPack: packaged exe carries the brand icon and version strings', () => {
  it('replaces Electron icon frames with every frame of build/icon.ico', async () => {
    const { appOutDir, context } = makePackContext()
    const exePath = path.join(appOutDir, `${BRAND}.exe`)
    expect(readExe(exePath).iconSizes).toEqual([16, 32, 48])

    await afterPack(context)

    expect(readExe(exePath).iconSizes).toEqual(ICON_SIZES)
  })

  it('rewrites the Electron version strings to the brand and package version', async () => {
    const { appOutDir, context } = makePackContext()
    const exePath = path.join(appOutDir, `${BRAND}.exe`)

    await afterPack(context)

    expect(readExe(exePath).strings).toMatchObject({
      CompanyName: 'EchoTechFE',
      FileDescription: BRAND,
      FileVersion: '0.6.1.0',
      InternalName: BRAND,
      LegalCopyright: 'Copyright © 2026 EchoTechFE',
      OriginalFilename: `${BRAND}.exe`,
      ProductName: BRAND,
      ProductVersion: '0.6.1.0',
    })
  })

  it('leaves non-Windows builds untouched', async () => {
    const { appOutDir, context } = makePackContext()
    const exePath = path.join(appOutDir, `${BRAND}.exe`)
    const before = fs.readFileSync(exePath)

    await afterPack({ ...context, electronPlatformName: 'darwin' })

    expect(fs.readFileSync(exePath).equals(before)).toBe(true)
  })
})
