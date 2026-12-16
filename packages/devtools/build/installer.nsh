; Custom NSIS hooks for the jymps installer.
;
; Two jobs:
;   1. Remove the legacy install directory left behind by builds that used a
;      Chinese productName. electron-builder falls back to the sanitized
;      package name when productName is not ASCII, so those builds installed
;      to `%LOCALAPPDATA%\Programs\JinYiDC DevTools\@dimina-kitdevtools`.
;      Upgrading to the ASCII `jymps` layout leaves that tree orphaned — it is
;      never touched again, so it would sit on disk forever.
;   2. Restore the installer wizard for upgrades launched with `/S` by older
;      clients (before the UI-upgrade change): an upgrade must stay visible
;      and reach the finish page so runAfterFinish can relaunch the app.
;      Fresh silent installs (no prior InstallLocation) keep `/S` as given.

!macro preInit
  ${If} ${Silent}
    ${If} ${RunningX64}
      SetRegView 64
    ${EndIf}
    ReadRegStr $R8 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $R8 == ""
      ReadRegStr $R8 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${EndIf}
    ${If} $R8 != ""
      SetSilent normal
    ${EndIf}
  ${EndIf}
!macroend

!macro customInstall
  ; The legacy path is derived from the OLD productName, not from $INSTDIR,
  ; so it is a fixed location. Guard every step: a missing directory is the
  ; normal case for a fresh install and must not fail the installer.
  StrCpy $0 "$LOCALAPPDATA\Programs\JinYiDC DevTools\@dimina-kitdevtools"
  ${If} ${FileExists} "$0\*.*"
    ; Never delete the directory we are currently installing into — a user
    ; who deliberately kept the old path would lose the fresh install.
    ${If} $0 != $INSTDIR
      DetailPrint "移除旧版本目录: $0"
      RMDir /r "$0"
    ${EndIf}
  ${EndIf}

  ; The parent folder is only removed when it is now empty — a user may have
  ; other tools installed under `JinYiDC DevTools`.
  StrCpy $0 "$LOCALAPPDATA\Programs\JinYiDC DevTools"
  ${If} ${FileExists} "$0\*.*"
    RMDir "$0"
  ${EndIf}
!macroend
