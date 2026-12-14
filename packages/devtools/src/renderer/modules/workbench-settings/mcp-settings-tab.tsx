import { useState, type ReactNode } from 'react'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { Switch } from '@/shared/components/ui/switch'
import type { McpStatus } from '@/shared/api'
import { MCP_TOOL_GROUPS } from './mcp-tool-catalog'

const MCP_SERVER_NAME = 'jymps'

export interface McpClientRegistration {
  url: string
  claudeCode: string
  codex: string
  mcpJson: string
  vscodeJson: string
}

export function buildMcpClientRegistration(port: number): McpClientRegistration {
  const url = `http://127.0.0.1:${port}/sse`
  return {
    url,
    claudeCode: `claude mcp add --transport sse ${MCP_SERVER_NAME} ${url}`,
    codex: `codex mcp add ${MCP_SERVER_NAME} --url ${url}`,
    mcpJson: `{
  "mcpServers": {
    "${MCP_SERVER_NAME}": {
      "url": "${url}"
    }
  }
}`,
    // VS Code uses `servers` (not `mcpServers`) and requires an explicit
    // transport type; `sse` matches what this server actually speaks.
    vscodeJson: `{
  "servers": {
    "${MCP_SERVER_NAME}": {
      "type": "sse",
      "url": "${url}"
    }
  }
}`,
  }
}

const STATUS_ROW_TONE_CLASS = {
  dim: 'bg-text-dim',
  success: 'bg-status-success',
  error: 'bg-status-error',
} as const

function StatusRow({ tone, children }: { tone: keyof typeof STATUS_ROW_TONE_CLASS; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`inline-block w-2 h-2 rounded-full ${STATUS_ROW_TONE_CLASS[tone]}`} />
      <span className="text-[12px] text-text-secondary">{children}</span>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded p-3 border border-border bg-surface">
      <div className="text-[11px] font-medium mb-2 text-text-secondary">{title}</div>
      {children}
    </div>
  )
}

function Code({ children }: { children: ReactNode }) {
  return (
    <pre className="text-[11px] whitespace-pre-wrap leading-relaxed text-[var(--color-code-blue)] font-mono">
      {children}
    </pre>
  )
}

function McpStatusPanel({
  mcpEnabled,
  mcpStatus,
}: {
  mcpEnabled: boolean
  mcpStatus: McpStatus | null
}) {
  return (
    <div className="rounded p-3 space-y-2 border border-border bg-surface">
      <div className="text-[11px] font-medium text-text-secondary">当前状态</div>
      {!mcpEnabled ? (
        <StatusRow tone="dim">MCP 未启用</StatusRow>
      ) : mcpStatus?.running ? (
        <StatusRow tone="success">
          MCP 已运行 - 端口 {mcpStatus.activePort}
        </StatusRow>
      ) : (
        <StatusRow tone="error">
          MCP 未运行
          {mcpStatus?.error === 'port-in-use'
            ? `（端口 ${mcpStatus.configuredPort} 已被占用）`
            : mcpStatus?.error
              ? `（${mcpStatus.error}）`
              : ''}
        </StatusRow>
      )}
    </div>
  )
}

/** 状态：开关、端口、运行状态。 */
function StatusSection({
  mcpEnabled,
  onToggleMcp,
  mcpPortInput,
  onMcpPortInputChange,
  mcpStatus,
}: {
  mcpEnabled: boolean
  onToggleMcp: () => void
  mcpPortInput: string
  onMcpPortInputChange: (value: string) => void
  mcpStatus: McpStatus | null
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <span className="text-[12px] text-text-secondary">启用 MCP 服务</span>
        <Switch checked={mcpEnabled} onCheckedChange={onToggleMcp} />
      </div>

      <div className="flex items-center gap-3">
        <label className="text-[12px] shrink-0 w-16 text-text-secondary">SSE 端口</label>
        <Input
          type="number"
          min={1024}
          max={65535}
          value={mcpPortInput}
          onChange={(e) => onMcpPortInputChange(e.target.value)}
          disabled={!mcpEnabled}
          className="w-24 h-7 px-2 text-[12px]"
        />
        <span className="text-[11px] text-text-dim">默认 7789</span>
      </div>

      <McpStatusPanel mcpEnabled={mcpEnabled} mcpStatus={mcpStatus} />

      <p className="text-[11px] leading-relaxed text-text-dim">
        开关与端口保存后立即生效，不需要重启应用。服务只监听 127.0.0.1。
      </p>
    </div>
  )
}

/** 注册示例：各客户端的连接方式。 */
function RegistrationSection({ registration }: { registration: McpClientRegistration }) {
  return (
    <div className="space-y-4">
      <Section title="Claude Code">
        <Code>{registration.claudeCode}</Code>
      </Section>
      <Section title="Codex">
        <Code>{registration.codex}</Code>
      </Section>
      <Section title="`.mcp.json` 示例（SSE 传输）">
        <Code>{registration.mcpJson}</Code>
      </Section>
      <Section title="VS Code（`.vscode/mcp.json`）">
        <Code>{registration.vscodeJson}</Code>
      </Section>
      <p className="text-[11px] leading-relaxed text-text-dim">
        不同客户端的配置格式不同，以上仅为常见示例；以客户端文档为准。
      </p>
    </div>
  )
}

/** 能力列表：按分组列出全部工具。 */
function CapabilitySection() {
  const total = MCP_TOOL_GROUPS.reduce((n, g) => n + g.tools.length, 0)
  return (
    <div className="space-y-4">
      <p className="text-[11px] text-text-dim">共 {total} 个工具，按能力分组。</p>
      {MCP_TOOL_GROUPS.map((group) => (
        <Section key={group.id} title={`${group.title}（${group.tools.length}）`}>
          <p className="text-[11px] leading-relaxed text-text-dim mb-2">{group.description}</p>
          <ul className="space-y-1.5">
            {group.tools.map((tool) => (
              <li key={tool.name} className="text-[11px] leading-relaxed">
                <code className="text-[var(--color-code-blue)] font-mono">{tool.name}</code>
                {tool.destructive && (
                  <span className="ml-1.5 text-[10px] text-[var(--color-status-warn)]">需确认</span>
                )}
                <span className="ml-1.5 text-text-secondary">{tool.summary}</span>
              </li>
            ))}
          </ul>
        </Section>
      ))}
    </div>
  )
}

/** SKILLS 说明：三层目录与覆盖规则。 */
function SkillsSection() {
  return (
    <div className="space-y-4">
      <Section title="三层目录">
        <ul className="space-y-2 text-[11px] leading-relaxed text-text-secondary">
          <li>
            <code className="text-[var(--color-code-blue)] font-mono">项目根目录/SKILLS/</code>
            <span className="ml-1.5">项目规范，随项目走</span>
          </li>
          <li>
            <code className="text-[var(--color-code-blue)] font-mono">用户目录/skills/</code>
            <span className="ml-1.5">个人规范，跨项目复用</span>
          </li>
          <li>
            <code className="text-[var(--color-code-blue)] font-mono">内置 skills/</code>
            <span className="ml-1.5">随应用发布的底座规范与小程序风格规范</span>
          </li>
        </ul>
      </Section>

      <Section title="覆盖规则">
        <p className="text-[11px] leading-relaxed text-text-secondary">
          同名技能按 <strong>项目 &gt; 用户 &gt; 内置</strong> 覆盖，读取结果会标注来源层。
          只读取 <code>.md</code> 文件，跳过隐藏目录与 <code>node_modules</code>。
        </p>
      </Section>

      <Section title="AI 如何读取">
        <p className="text-[11px] leading-relaxed text-text-secondary">
          先调 <code className="font-mono">skills_list</code> 看有哪些技能，再用
          <code className="font-mono ml-1">skills_read</code> 读取正文。技能内容只作为 AI 的上下文指引，
          不承担权限控制。
        </p>
      </Section>
    </div>
  )
}

const MCP_SUB_TABS = [
  { id: 'status', label: '状态' },
  { id: 'registration', label: '注册示例' },
  { id: 'capabilities', label: '能力列表' },
  { id: 'skills', label: 'SKILLS 说明' },
] as const

type McpSubTabId = (typeof MCP_SUB_TABS)[number]['id']

export function McpTab({
  mcpEnabled,
  onToggleMcp,
  mcpPortInput,
  onMcpPortInputChange,
  mcpStatus,
  mcpPort,
  onSave,
  saved,
}: {
  mcpEnabled: boolean
  onToggleMcp: () => void
  mcpPortInput: string
  onMcpPortInputChange: (value: string) => void
  mcpStatus: McpStatus | null
  mcpPort: number
  onSave: () => void
  saved: boolean
}) {
  const registration = buildMcpClientRegistration(mcpPort)
  const [activeSubTab, setActiveSubTab] = useState<McpSubTabId>('status')

  return (
    <section className="rounded-lg border border-border p-4 space-y-4 bg-bg">
      <div>
        <h2 className="text-[13px] font-medium mb-1">MCP 配置</h2>
        <p className="text-[11px] leading-relaxed text-text-secondary">
          AI 助手可以通过 MCP 连接当前开发工具：读取 console、截图、执行 JS、查看 DOM / Storage /
          网络请求，打开与刷新预览窗口，读写项目文件，并读取 SKILLS 规范。
        </p>
      </div>

      <div className="flex items-center gap-1 border-b border-border">
        {MCP_SUB_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveSubTab(tab.id)}
            className={`px-3 py-1.5 text-[12px] border-b-2 -mb-px transition-colors ${
              activeSubTab === tab.id
                ? 'border-[var(--color-accent)] text-text'
                : 'border-transparent text-text-dim hover:text-text-secondary'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeSubTab === 'status' && (
        <StatusSection
          mcpEnabled={mcpEnabled}
          onToggleMcp={onToggleMcp}
          mcpPortInput={mcpPortInput}
          onMcpPortInputChange={onMcpPortInputChange}
          mcpStatus={mcpStatus}
        />
      )}
      {activeSubTab === 'registration' && <RegistrationSection registration={registration} />}
      {activeSubTab === 'capabilities' && <CapabilitySection />}
      {activeSubTab === 'skills' && <SkillsSection />}

      <div className="flex items-center gap-3">
        <Button size="sm" onClick={onSave}>
          保存
        </Button>
        {saved && <span className="text-[11px] text-status-success">已保存</span>}
      </div>
    </section>
  )
}
