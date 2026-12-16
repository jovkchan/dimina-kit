param(
    [switch]$SkipAar
)

$ErrorActionPreference = 'Stop'

$mpsDebugRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$repoRoot = Resolve-Path (Join-Path $mpsDebugRoot '..')
$diminaAndroid = Join-Path $repoRoot 'dimina\android'
$sdkDebugDir = Join-Path $mpsDebugRoot 'sdk-debug'

function Resolve-AndroidSdk {
    if ($env:ANDROID_HOME) { return $env:ANDROID_HOME }
    if ($env:ANDROID_SDK_ROOT) { return $env:ANDROID_SDK_ROOT }
    $localProps = Join-Path $mpsDebugRoot 'local.properties'
    if (Test-Path $localProps) {
        $line = Get-Content $localProps -Encoding UTF8 | Where-Object { $_ -match '^sdk\.dir=' } | Select-Object -First 1
        if ($line) {
            return ($line -replace '^sdk\.dir=', '').Replace('\\', '\').Replace('\:', ':')
        }
    }
    if ($env:LOCALAPPDATA) {
        $candidate = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
        if (Test-Path $candidate) { return $candidate }
    }
    throw 'Android SDK not found. Set ANDROID_HOME or write sdk.dir in mpsdebug/local.properties.'
}

$sdkDir = Resolve-AndroidSdk
$env:ANDROID_HOME = $sdkDir
$env:ANDROID_SDK_ROOT = $sdkDir

if (-not $SkipAar) {
    Push-Location $diminaAndroid
    try {
        & .\gradlew.bat :engine_qjs:assembleDebug :dimina:assembleDebug --console=plain
        if ($LASTEXITCODE -ne 0) { throw "dimina debug AAR build failed (exit $LASTEXITCODE)" }
    }
    finally {
        Pop-Location
    }

    New-Item -ItemType Directory -Force -Path $sdkDebugDir | Out-Null
    Copy-Item (Join-Path $diminaAndroid 'engine_qjs\build\outputs\aar\engine_qjs-debug.aar') $sdkDebugDir -Force
    Copy-Item (Join-Path $diminaAndroid 'dimina\build\outputs\aar\dimina-debug.aar') $sdkDebugDir -Force
}

Push-Location $mpsDebugRoot
try {
    & .\gradlew.bat :app:assembleDebug --console=plain
    if ($LASTEXITCODE -ne 0) { throw "mpsdebug APK build failed (exit $LASTEXITCODE)" }
}
finally {
    Pop-Location
}

$apk = Join-Path $mpsDebugRoot 'app\build\outputs\apk\debug\app-debug.apk'
if (-not (Test-Path $apk)) { throw "APK not found: $apk" }
Write-Output "APK: $apk"

$clientResources = Join-Path $repoRoot 'packages\devtools\resources'
$apkResourceDir = Join-Path $clientResources 'mpsdebug'
New-Item -ItemType Directory -Force -Path $apkResourceDir | Out-Null
Copy-Item -LiteralPath $apk -Destination (Join-Path $apkResourceDir 'mpsdebug.apk') -Force
Write-Output "Bundled APK: $(Join-Path $apkResourceDir 'mpsdebug.apk')"

$sdkPlatformTools = Join-Path $sdkDir 'platform-tools'
if (Test-Path -LiteralPath $sdkPlatformTools) {
    $adbResourceDir = Join-Path $clientResources 'platform-tools'
    New-Item -ItemType Directory -Force -Path $adbResourceDir | Out-Null
    foreach ($name in @('adb.exe', 'AdbWinApi.dll', 'AdbWinUsbApi.dll', 'libwinpthread-1.dll', 'NOTICE.txt')) {
        $source = Join-Path $sdkPlatformTools $name
        if (Test-Path -LiteralPath $source) {
            Copy-Item -LiteralPath $source -Destination (Join-Path $adbResourceDir $name) -Force
        }
    }
    Write-Output "Bundled adb: $(Join-Path $adbResourceDir 'adb.exe')"
}
