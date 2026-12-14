/**
 * The MCP tool catalogue shown in the settings window.
 *
 * Kept as data rather than JSX so the list stays in one place and can be
 * asserted by tests: a tool that exists on the server but is missing here is a
 * documentation bug, and the reverse would advertise something that does not
 * exist.
 *
 * Grouped the same way the server registers them (see
 * `main/services/mcp/server.ts`).
 */

export interface McpToolDoc {
  name: string
  summary: string
  /** Writes history, files or the remote; requires `confirm: true`. */
  destructive?: boolean
}

export interface McpToolGroup {
  id: string
  title: string
  description: string
  tools: McpToolDoc[]
}

export const MCP_TOOL_GROUPS: McpToolGroup[] = [
  {
    id: 'project',
    title: '项目生命周期',
    description: '打开项目、查询编译状态、等待编译落定、增量读取编译日志。',
    tools: [
      { name: 'project_open', summary: '打开项目并等待编译落定（走与用户点击相同的渲染进程路径）' },
      { name: 'project_close', summary: '关闭当前项目会话，回到项目列表' },
      { name: 'project_status', summary: '查询编译阶段、generation、watcher 状态' },
      { name: 'project_wait_ready', summary: '等待编译落定；改完文件后需传入之前的 generation' },
      { name: 'compile_logs', summary: '游标式增量读取编译日志（stdout / stderr）' },
    ],
  },
  {
    id: 'simulator',
    title: '模拟器',
    description: '通过 CDP 观测与操控正在运行的小程序页面。',
    tools: [
      { name: 'simulator_get_overview', summary: '一次性定位快照：路由、页面栈、storage、近期错误' },
      { name: 'simulator_screenshot', summary: 'PNG 截图' },
      { name: 'simulator_console_logs', summary: '近期 console 输出，支持级别与时间过滤' },
      { name: 'simulator_network_log', summary: '网络请求记录，支持状态码过滤' },
      { name: 'simulator_get_dom', summary: 'DOM 树' },
      { name: 'simulator_evaluate', summary: '在模拟器页面执行 JS（沙箱内，无 Node 能力）' },
      { name: 'simulator_navigate', summary: '页面导航或重载' },
      { name: 'simulator_input', summary: '输入派发：点击、输入、滚动、按键' },
    ],
  },
  {
    id: 'workbench',
    title: '工作台',
    description: '开发工具主窗口的只读观测。',
    tools: [
      { name: 'workbench_get_overview', summary: '主窗口定位快照' },
      { name: 'workbench_screenshot', summary: '主窗口截图' },
      { name: 'workbench_console_logs', summary: '主窗口 console 输出' },
      { name: 'workbench_network_log', summary: '主窗口网络请求' },
      { name: 'workbench_get_dom', summary: '主窗口 DOM 树' },
      { name: 'workbench_list_targets', summary: '列出所有 CDP target' },
    ],
  },
  {
    id: 'preview',
    title: '预览窗口',
    description: '把模拟器弹出为独立窗口，并区分三种刷新语义。',
    tools: [
      { name: 'preview_state', summary: '是否已弹出、所属项目、当前路由' },
      { name: 'preview_open', summary: '弹出独立窗口（已存在则聚焦），保留页面栈与表单状态' },
      { name: 'preview_close', summary: '收回主窗口并关闭独立窗口' },
      { name: 'preview_focus', summary: '聚焦独立窗口；不存在时返回 focused=false' },
      { name: 'preview_refresh', summary: 'reload 重载 / rebuild 重编译并重载 / styles 原地热替换样式' },
    ],
  },
  {
    id: 'skills',
    title: 'SKILLS',
    description: '读取项目规范，避免 AI 偏离约定。',
    tools: [
      { name: 'skills_list', summary: '列出可见技能及来源层（project / user / builtin）' },
      { name: 'skills_read', summary: '按名称读取技能正文，最具体的层优先' },
    ],
  },
  {
    id: 'files',
    title: '项目文件',
    description: '限定在项目根目录内的文件读写。',
    tools: [
      { name: 'project_list_files', summary: '列出文件与目录，可递归' },
      { name: 'project_read_file', summary: '读取 UTF-8 文本文件' },
      { name: 'project_write_file', summary: '新建或覆盖文件，自动创建父目录' },
      { name: 'project_delete_path', summary: '删除文件或目录', destructive: true },
    ],
  },
  {
    id: 'git',
    title: 'Git',
    description: '查看工作区、暂存、提交与推送。',
    tools: [
      { name: 'git_status', summary: '分支、upstream、ahead/behind、逐文件状态' },
      { name: 'git_diff', summary: '单文件 unidiff，可读暂存区' },
      { name: 'git_log', summary: '最近提交' },
      { name: 'git_stage', summary: '暂存单个文件或全部改动' },
      { name: 'git_commit', summary: '提交暂存内容', destructive: true },
      { name: 'git_push', summary: '推送当前分支到 origin', destructive: true },
    ],
  },
  {
    id: 'upload',
    title: '上传 / 发布',
    description: '预览并执行一键上传。',
    tools: [
      { name: 'upload_plan', summary: '预览：appId、改动、是否需要推送、阻塞原因' },
      { name: 'upload_run', summary: '暂存 → 提交 → 推送 → 打 tag → 服务端编译', destructive: true },
    ],
  },
  {
    id: 'checks',
    title: '项目检查',
    description: '只读校验项目结构。',
    tools: [
      { name: 'project_check', summary: '校验 app.json、页面文件、组件引用与 appid' },
    ],
  },
]

/** Flat list of every documented tool name, for tests and counts. */
export function listDocumentedToolNames(): string[] {
  return MCP_TOOL_GROUPS.flatMap((group) => group.tools.map((tool) => tool.name))
}
