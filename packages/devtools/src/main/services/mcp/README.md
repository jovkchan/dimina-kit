# DevTools MCP Server

devtools 内置的 [Model Context Protocol](https://modelcontextprotocol.io) 服务，把小程序的**编译、启动、日志、模拟器观测与操控**能力暴露给外部 AI 编码工具（Claude Code、Cursor 等），支撑「在别的项目里 vibe coding，让 AI 自己编译、自己看效果」的闭环。

## 启用与连接

MCP 默认**关闭**。在设置窗口打开 MCP 开关，或直接编辑 `<userData>/dimina-workbench-settings.json`：

```json
{ "mcp": { "enabled": true, "port": 7789 } }
```

开关与端口**保存后立即生效**：主进程的 MCP 运行时会在保存时启动、停止或重启服务，不需要重启应用。端口被占用时状态面板会显示原因，其余功能不受影响。

启用后服务监听 `127.0.0.1:<port>`（默认 7789），传输为 HTTP + SSE：

- `GET /sse` — SSE 事件流（MCP 客户端的连接入口）
- `POST /message?sessionId=<id>` — 客户端 → 服务端的 JSON-RPC 消息

客户端配置示例：

```bash
# Claude Code
claude mcp add --transport sse jymps http://127.0.0.1:7789/sse

# Codex
codex mcp add jymps --url http://127.0.0.1:7789/sse
```

```json
// 通用 JSON 配置（Cursor 等）
{ "mcpServers": { "jymps": { "url": "http://127.0.0.1:7789/sse" } } }
```

启动成功时主进程日志输出 `[MCP] SSE server listening on http://127.0.0.1:7789/sse`；端口被占用时打印警告并跳过启动（不影响 devtools 其余功能）。

## 工具清单

### 项目生命周期（编译闭环）

| 工具 | 参数 | 说明 |
| --- | --- | --- |
| `project_open` | `path`，`timeoutMs`（默认 180000） | 打开小程序项目：目录未注册则先注册，走与用户点击完全相同的渲染进程打开路径（编译 + 挂载模拟器），等编译落定后返回。编译失败返回 `isError`，提示用 `compile_logs` 查 stderr |
| `project_close` | — | 关闭当前会话，工作台回到项目列表 |
| `project_status` | — | 查询编译状态：`phase`（`idle` / `compiling` / `ready` / `error`）、`message`、`projectPath`、`watcherAlive`、`generation` |
| `project_wait_ready` | `afterGeneration?`，`timeoutMs`（默认 60000） | 等编译管线落定（`phase` 离开 `compiling`）。watcher 重编译**不会**经过 `compiling` 阶段，所以等待「改完文件后的重编译」必须先用 `project_status` 拿 `generation` 再传入 |
| `compile_logs` | `cursor`（默认 0），`limit`（默认 100），`stream?`（`stdout` / `stderr`） | 游标式增量拉取编译日志：把上次返回的 `nextCursor` 作为下次的 `cursor`，只收新行。缓冲区在每次全新 open 时重置；watcher 重编译续写同一时间线（`seq` 单调，旧游标跨 open 依然有效） |

### 模拟器（小程序运行页面）

| 工具 | 说明 |
| --- | --- |
| `simulator_get_overview` | 一次性定位快照：当前路由、页面栈深度、storage / appData keys、近期错误。会话开始时先调它，省掉多次探测 |
| `simulator_screenshot` | PNG 截图（预览当前渲染效果） |
| `simulator_console_logs` | 近期 console 输出（`limit` / `level` / `sinceTimestamp` 过滤） |
| `simulator_network_log` | 网络请求记录（`limit` / `minStatus` 过滤） |
| `simulator_get_dom` | DOM 树（`depth`，默认 3） |
| `simulator_evaluate` | 在模拟器页面里执行 JS（沙箱内的 render 页面，无 Node 能力） |
| `simulator_navigate` | 页面导航 / 重载 |
| `simulator_input` | 输入派发：`tap_coord` / `tap_selector` / `type` / `scroll` / `key` |

### 工作台（devtools 主窗口）

| 工具 | 说明 |
| --- | --- |
| `workbench_get_overview` / `workbench_screenshot` / `workbench_console_logs` / `workbench_network_log` / `workbench_get_dom` | 与 simulator 同形的只读观测（无 `workbench_evaluate`，见安全说明） |
| `workbench_list_targets` | 列出所有 CDP target |

### 预览窗口

| 工具 | 说明 |
| --- | --- |
| `preview_state` | 预览状态：是否已弹出独立窗口、所属项目、当前页面路由 |
| `preview_open` | 把模拟器弹出到独立窗口（已存在则聚焦）。只换父窗口、不重建 WebContents，页面栈 / 表单 / 滚动位置保留 |
| `preview_close` | 把模拟器收回主窗口并关闭独立窗口 |
| `preview_focus` | 聚焦独立窗口；不存在时返回 `focused: false`，不会隐式创建 |
| `preview_refresh` | `mode=reload` 重载页面（沿用当前构建产物）；`mode=rebuild` 执行一次真实重编译并重载页面；`mode=styles` 原地热替换样式，保留页面栈与表单状态 |

三种刷新模式必须区分：`reload` 不会重新编译，`rebuild` 会重编译并重载（返回 `reloaded` 表示重载是否成功），`styles` 只换样式。工具返回实际执行的模式，避免把旧产物当成新代码验证。

### SKILLS（AI 规范）

| 工具 | 说明 |
| --- | --- |
| `skills_list` | 列出可见技能：名称、一行描述、来源层（`project` / `user` / `builtin`） |
| `skills_read` | 按名称读取技能正文（名称是相对路径去掉 `.md`，如 `style/rules`） |

三层解析，同名时后者覆盖前者：

1. `builtin` — 随应用发布的底座规范与小程序风格规范（`packages/devtools/skills/`，只读）
2. `user` — `<userData>/skills`，开发者自己的可复用规范
3. `project` — 当前项目根目录的 `SKILLS/`，项目级覆盖

只读取 `.md`，跳过隐藏目录与 `node_modules`；路径经 `realpath` 校验，符号链接不能越出所在层目录。项目层按**当前项目根目录**解析，不依赖进程工作目录。

### 项目文件

| 工具 | 说明 |
| --- | --- |
| `project_list_files` | 列出项目内文件 / 目录；`recursive=true` 递归（跳过 `node_modules`、`.git`、构建产物） |
| `project_read_file` | 读取 UTF-8 文本文件 |
| `project_write_file` | 新建或覆盖 UTF-8 文本文件，自动创建父目录 |
| `project_delete_path` | 删除文件或目录，**必须** `confirm=true`；项目根目录不可删除 |

所有路径都是项目根目录相对路径，并复用编辑器文件 IPC 的沙箱（词法包含 → `realpath` → 打开后复检），`..`、绝对路径越界和指向项目外的符号链接都会被拒绝。

### Git

| 工具 | 说明 |
| --- | --- |
| `git_status` | 分支、upstream、ahead/behind、origin 地址、逐文件暂存区 / 工作区状态 |
| `git_diff` | 单文件 unidiff；`staged=true` 读暂存区，未跟踪文件按整文件新增渲染 |
| `git_log` | 最近提交（`limit` 默认 20，上限 200） |
| `git_stage` | 暂存单个文件，或省略 `path` 暂存全部改动 |
| `git_commit` | 提交暂存内容，**必须** `confirm=true`，返回短 hash |
| `git_push` | 推送当前分支到 origin，**必须** `confirm=true` |

Git 工具复用 `services/git` 的既有实现，与版本控制面板共享同一套 porcelain 解析和错误信息。写历史与推远端都需要显式确认，未确认时不会执行任何 git 命令。

### 上传 / 发布

| 工具 | 说明 |
| --- | --- |
| `upload_plan` | 预览上传：项目 appId、是否有未提交改动、是否需要推送、以及阻塞原因（非 git 仓库 / 缺 appid / 未登录）。不改变任何状态 |
| `upload_run` | 执行一键上传：暂存 → 提交 → 推送 → 打 tag → 服务端编译。**必须** `confirm=true` |

`upload_plan` 与 `upload_run` 分开，是因为上传链有不可逆步骤。只想确认“能不能传”的客户端不应触发提交或发布。`upload_run` 复用 `services/git/quick-upload.ts`，与上传对话框行为一致，包括“代码已上传但发布失败”的半成功提示。

### 项目检查

| 工具 | 说明 |
| --- | --- |
| `project_check` | 只读校验项目结构，返回带稳定 `code` 的 findings |

检查项：

- `app.json` 可解析且声明了页面（`missing-app-json` / `invalid-app-json` / `no-pages`）
- 每个页面有脚本（`.js` 或 `.ts`）与 `.wxml`（`page-missing-script` / `page-missing-template`）
- `entryPagePath` 属于已声明页面（`entry-page-not-declared`）
- `usingComponents` 能解析到组件（`component-missing` / `component-outside-project`）；裸包名跳过，因为本地无法验证
- `project.config.json` 有 `appid`（`missing-appid`，warning）

`ok` 只统计 error；缺 appid 是 warning，因为项目仍能编译，只是无法上传。检查不写文件、不编译、不执行任何命令。

## 典型工作流（vibe coding 闭环）

```
1. skills_list / skills_read { name: "style/rules" }  # 先读项目规范
2. project_open { path: "/abs/path/to/miniapp" }      # 编译 + 启动到模拟器
3. project_check                                       # 结构问题先暴露
4. simulator_screenshot / simulator_get_overview       # 看初始效果
5. project_read_file / project_write_file              # 改代码
6. project_status                                      # 记下 generation
7. project_wait_ready { afterGeneration: <上一步的值> } # 等重编译落定
8. compile_logs { cursor: <上次 nextCursor> }           # 有问题看增量日志
9. preview_open / preview_refresh { mode: "reload" }    # 独立窗口里验证
10. simulator_input / simulator_screenshot             # 交互验证新效果
11. git_status / git_diff / git_commit                 # 提交（需 confirm）
12. upload_plan → upload_run                           # 发布（需 confirm）
```

## 实现要点

- **单一真相源**：`workspace/session-status-store.ts`（编译状态 + `generation` 单调计数）与 `workspace/compile-log-buffer.ts`（`seq` 环形缓冲）是主进程权威；`workspace/status-tap.ts` 在 `ctx.notify` 这一个闸口上记账后再广播给渲染进程，MCP 读与 UI 显示派生自同一处。
- **打开路径归渲染进程**：`project_open` 不直接调 `workspace.openProject`（那只编译、不挂模拟器），而是经 `notify.windowOpenProject` 推送 `window:openProject`，让渲染进程走用户点击同款路径挂载 `ProjectRuntime`，再用 `waitForSettled({ afterGeneration })` 等结果——generation 守卫保证不会把上一个会话的 `ready` 当成本次结果。
- **注入方式**：`app.ts` 的 `setupMcp(...)` 组装 `McpServerHosts`（`project` / `preview` / `skills` / `files` / `git` / `upload` / `checks`）交给 `createMcpRuntime`；每个 host 都按调用时的**当前项目**解析，工具不会落到用户已经离开的项目。
- **运行时启停**：`services/mcp/runtime.ts` 负责启动 / 停止 / 换端口重启；设置保存路径调用 `applyMcpRuntimeSettings`，因此开关与端口即时生效。
- **窗口命令归主进程**：`preview_*` 只调用 `ViewManager.setSimulatorDetached` 等既有入口，MCP 进程不持有 `BrowserWindow`，窗口的创建、复用与销毁仍只有一个 owner。

## 安全说明

- 默认关闭；仅监听 `127.0.0.1`，不要通过端口转发暴露到不可信网络。
- `workbench_evaluate` 已移除（主窗口只暴露只读诊断）；`simulator_evaluate` 保留但只作用于沙箱化的 render 页面。
- 文件工具限制在当前项目根目录内；删除必须显式 `confirm=true`。
- Git 的提交与推送必须显式 `confirm=true`，未确认时不会执行任何 git 命令。
- 上传会提交、推送并触发服务端编译，必须显式 `confirm=true`；建议先调 `upload_plan`。
- 任何连上该端口的本地进程都能操控模拟器、打开/关闭项目、读写项目文件、提交、推送与发布，只在可信的本机客户端上启用。
