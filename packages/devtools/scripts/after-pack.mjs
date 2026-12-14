/**
 * electron-builder `afterPack` hook: write the brand icon and version strings
 * into the packaged Windows executable.
 *
 * Why not electron-builder's own rcedit step: `win.signAndEditExecutable` is
 * false (see electron-builder.yml) because the winCodeSign toolset it downloads
 * carries macOS dylib symlinks, and Windows refuses to create symlinks without
 * admin rights or developer mode — the extraction fails and no installer is
 * produced at all. The cost is that the exe keeps Electron's default icon and
 * its "Electron" version strings.
 *
 * Why `afterPack` and not a script chained after `electron-builder`: the NSIS
 * installer embeds `win-unpacked` and is built AFTER `afterPack` but BEFORE the
 * `electron-builder` process exits. Patching the exe afterwards leaves the
 * installer — and therefore every installed copy — with the default icon.
 *
 * resedit is pure JS, so this needs no downloaded tool and no symlinks.
 */
import fs from 'node:fs'
import path from 'node:path'
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit'

/** Icon group id/language Electron's own exe uses; reused when the exe has none. */
const FALLBACK_ICON_GROUP_ID = 1
const FALLBACK_LANG = 1033
const FALLBACK_CODEPAGE = 1200

export default async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return

  const { appInfo, info } = context.packager
  const exePath = path.join(context.appOutDir, `${appInfo.productFilename}.exe`)
  const iconPath = path.join(info.buildResourcesDir, 'icon.ico')

  // Both are packaging inputs, not optional extras: a shipped app with
  // Electron's icon and "Electron" in its properties is the defect this hook
  // exists to prevent, so a missing input fails the build instead of warning.
  if (!fs.existsSync(exePath)) {
    throw new Error(`[after-pack] packaged executable not found: ${exePath}`)
  }
  if (!fs.existsSync(iconPath)) {
    throw new Error(`[after-pack] icon not found: ${iconPath}`)
  }

  const exe = NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true })
  const resources = NtExecutableResource.from(exe)

  writeIcon(resources, iconPath)
  writeVersionInfo(resources, appInfo)

  resources.outputResource(exe)
  fs.writeFileSync(exePath, Buffer.from(exe.generate()))
  console.log(`[after-pack] wrote icon + version info into ${path.basename(exePath)}`)
}

function writeIcon(resources, iconPath) {
  const iconFile = Data.IconFile.from(fs.readFileSync(iconPath))
  const icons = iconFile.icons.map((item) => item.data)
  const groups = Resource.IconGroupEntry.fromEntries(resources.entries)

  if (groups.length === 0) {
    Resource.IconGroupEntry.replaceIconsForResource(
      resources.entries,
      FALLBACK_ICON_GROUP_ID,
      FALLBACK_LANG,
      icons,
    )
    return
  }
  // Replace every existing group so no stale Electron frame survives at a size
  // the shell happens to pick (taskbar, Alt-Tab, file properties).
  for (const group of groups) {
    Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, icons)
  }
}

function writeVersionInfo(resources, appInfo) {
  const versionInfos = Resource.VersionInfo.fromEntries(resources.entries)
  const versionInfo = versionInfos[0] ?? Resource.VersionInfo.create(FALLBACK_LANG, {}, [])
  const languages = versionInfo.getAllLanguagesForStringValues()
  const language = languages[0] ?? { lang: FALLBACK_LANG, codepage: FALLBACK_CODEPAGE }

  versionInfo.setStringValues(language, {
    CompanyName: appInfo.companyName ?? appInfo.productName,
    FileDescription: appInfo.productName,
    InternalName: appInfo.productFilename,
    LegalCopyright: appInfo.copyright,
    OriginalFilename: `${appInfo.productFilename}.exe`,
    ProductName: appInfo.productName,
  })
  versionInfo.setFileVersion(appInfo.version)
  versionInfo.setProductVersion(appInfo.version)
  versionInfo.outputToResourceEntries(resources.entries)
}
