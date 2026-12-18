# mpsdebug — JYMPS 真机调试底座

独立 Android 调试宿主 APK，不接入生产 JYMPS 源码，只复用 `dimina` 的 debug AAR 提供小程序运行时（QuickJS + WebView）。

## 当前能力

- 模拟登录：默认保留 3 个 mock 账号；客户端点击真机调试时会把当前登录用户的工号、姓名、部门、角色和 token 通过 WS `mock_user` 同步到底座，`HostModule` 优先返回真实登录用户信息。
- 本机 loopback WebSocket 调试服务（默认 `127.0.0.1:39080`，仅本机通道）。
- PC 端通过 `adb forward` 连接并下发当前项目最新编译产物；每次点击真机调试都以最新产物为准，不做小程序版本校验。
- 底座内安装包时保留已有 Storage 数据，使用 `Dimina.uninstallMiniProgram(appId, false)` + 原子替换目录。
- Console 双路采集：
  - service（QuickJS）: `adb logcat` 的 `QuickJSEngine(cpp)` / `[JS]` 行
  - render（WebView）: `chromium` 的 `[INFO:CONSOLE(...)]` 行
- 客户端独立调试窗口提供 WXML / AppData / Storage / Console / 编译 面板：
  - WXML：底座在当前前台 Activity 的 WebView 中执行 Vue vnode 提取脚本
  - AppData：底座在 QuickJS service 中执行 `getCurrentPages()` 快照读取，支持 `setData`
  - Storage：通过 `wx.getStorageInfoSync` / `wx.setStorageSync` 等 API 读写
  - 编译：客户端读取当前项目编译日志缓冲
- 不做断点 / JDWP / scrcpy / 镜像与操控。

## 构建

前置：JDK 17、Android SDK（platform 35、build-tools、NDK 28.2）。

```powershell
# 构建 dimina debug AAR 并组装 mpsdebug APK
.\scripts\build-debug-apk.ps1

# 已有 sdk-debug/*.aar，只重编 APK
.\scripts\build-debug-apk.ps1 -SkipAar
```

产物：`app\build\outputs\apk\debug\app-debug.apk`

脚本构建完成后会自动同步客户端发布资源：

- `packages/devtools/resources/mpsdebug/mpsdebug.apk`
- `packages/devtools/resources/platform-tools/{adb.exe,AdbWinApi.dll,AdbWinUsbApi.dll,libwinpthread-1.dll,NOTICE.txt}`

Windows 客户端打包时 electron-builder 会把这两个目录释放到安装目录 `resources/mpsdebug/` 和 `resources/platform-tools/`，目标机器无需安装 Android SDK 即可直接点击真机调试完成设备检测、底座安装/更新、小程序上传和运行。

> `dimina` 是 submodule。构建只读 submodule 源码生成 debug AAR，不把 `mpsdebug` 加入 pnpm workspace，也不修改 `dimina/android` 的 Gradle 根路径配置。

## 启动与调试协议

启动 Activity（PC 端由 adb 下发端口与 token）：

```powershell
adb install -r app\build\outputs\apk\debug\app-debug.apk
adb shell am start -W -n com.jinyi.mpsdebug/.MainActivity --ei ws_port 39080 --es ws_token <token>
adb forward tcp:39081 tcp:39080
```

WebSocket 首条消息必须认证：

```json
{"type":"hello","token":"<token>"}
```

认证成功返回 `hello_ok`（设备信息、能力、mock 登录态）。之后支持：

- `state` → `state_result`
- `mock_user`（`user`: `id` / `name` / `userName` / `workCode` / `position` / `departmentName` / `avatar` / `token` / `baseUrl`）→ 设置客户端真实登录用户，返回 `mock_user_result`
- `package_install`（`appId` / `name` / `path` / `zipBase64` / `buildId`）→ 解压到 `filesDir/jsapp/<appId>` 并启动，返回 `package_install_result`
- `app_start` / `app_stop`
- `service_eval`（在 QuickJS service 上下文执行脚本）→ `eval_result`
- `render_eval`（在当前前台 Activity 的 pageFrame WebView 执行脚本）→ `eval_result`
- 底座主动推送 `log` 事件（host / 启动状态）

客户端主进程会自动完成：查找 ADB 设备 → 检查/安装/更新底座（versionCode `10`）→ 启动底座 → `adb forward` → WS 握手 → 打包 `userData/dimina-fe-output/<sha1(projectPath)>/<appId>` 最新产物并上传 → 启动 logcat 采集 → 在独立「真机调试」窗口输出 Console 并驱动 WXML / AppData / Storage / 编译 面板。

## 客户端资源路径

打包后客户端按以下候选查找资源（Windows 安装包已通过 `extraResources` 自动释放到安装目录 resources 下，换机器可直接使用）：

- `resources/platform-tools/adb.exe`（内置 platform-tools，支持 USB / WiFi 调试）
- `resources/mpsdebug/mpsdebug.apk`
- 开发态：仓库根目录 `mpsdebug/app/build/outputs/apk/debug/app-debug.apk`
- 兜底：`ANDROID_HOME` / `ANDROID_SDK_ROOT` / `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`

## 已知边界

- 断点（QuickJS debugger / DAP）尚未接入。
- V1 仅单设备、本机通道；扫码/局域网直连未实现。
- 调试日志只保留当前会话内存环形缓冲（最多 2000 条），不落盘。
