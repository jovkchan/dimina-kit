import { useState, useMemo } from 'react'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { FolderInput, Search } from 'lucide-react'
import { ProjectCard } from './project-card'
import { ProjectCreateCard } from './project-create-card'
import { PROJECT_TYPE_LABEL, type Project, type ProjectType } from '../types'

export function ProjectList({
  projects,
  category,
  onAdd,
  onCreate,
  onOpen,
  onEdit,
  onRemove,
  thumbnails,
  remoteApps,
  remoteError,
  createError,
  onBindRemote,
}: {
  projects: Project[]
  /** Currently selected sidebar category — drives the page title and create-card label. */
  category: ProjectType
  onAdd: () => void
  /**
   * Invoked when the always-present "新建小程序" card is clicked. The card is
   * rendered as the first item of the grid and is shown even when the
   * project list is empty.
   */
  onCreate?: () => void
  onOpen: (p: Project) => void
  /** Omitted by hosts that don't expose the edit dialog — the pencil is then hidden. */
  onEdit?: (p: Project) => void
  onRemove: (p: Project) => void
  thumbnails?: Record<string, string | null>
  /**
   * 服务端上「我负责的应用」里、本地还没有对应目录的那些。与本地项目用同一种卡片
   * 呈现（多一个「未绑定」角标），点击进入"选目录 + 绑定"：绑定后 appid 就写进
   * 该目录的 project.config.json，appid 仍是唯一事实来源，不另建映射表。
   */
  remoteApps?: { appId: string; name: string }[]
  /**
   * 远端列表拉取失败的原因。必须显示出来：地址配错（主服务 8085、mps 实际在
   * 8092）时以前只返回空数组，界面和"确实没有应用"完全一样，用户无从排查。
   */
  remoteError?: string | null
  /**
   * 新建项目提交失败的原因。提交是单向 send，主进程校验失败时渲染层收不到回应 ——
   * 不显示这一条，用户只看到"对话框消失、界面卡住、没有任何请求"。
   */
  createError?: string | null
  /** 点击「未绑定」的服务端应用：选目录并绑定（主进程写 appid + 登记）。 */
  onBindRemote?: (app: { appId: string; name: string }) => void
}) {
  const [search, setSearch] = useState('')
  const filtered = useMemo(() => {
    if (!search.trim()) return projects
    const q = search.trim().toLowerCase()
    return projects.filter(
      (p) =>
        (p.name || '').toLowerCase().includes(q) ||
        (p.path || '').toLowerCase().includes(q)
    )
  }, [projects, search])

  const handleCreate = onCreate ?? (() => {})
  const noMatch = projects.length > 0 && filtered.length === 0
  const localAppIds = new Set(projects.map((p) => p.appId).filter(Boolean) as string[])
  const notPulled = (remoteApps ?? []).filter((app) => !localAppIds.has(app.appId))

  return (
    <div className="flex flex-col h-screen bg-bg">
      <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-4">
        <div className="flex items-center justify-between w-full shrink-0">
          <h1 className="text-2xl font-medium leading-8 text-text">{PROJECT_TYPE_LABEL[category]}</h1>
          <Button
            variant="outline"
            onClick={onAdd}
            className="h-9 gap-2 px-2.5 text-[15px]"
          >
            <FolderInput className="size-4" />
            导入
          </Button>
        </div>
        <div className="flex items-center gap-2 h-8 px-3 rounded-[8px] bg-surface w-[300px] shrink-0">
          <Search className="size-4 text-text-secondary shrink-0" />
          <Input
            placeholder="搜索"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="flex-1 min-w-0 h-auto border-0 shadow-none bg-transparent px-0 py-0 text-[13px]"
          />
        </div>
        {createError && (
          <div
            role="alert"
            data-testid="create-project-error"
            className="shrink-0 rounded-[8px] border border-border bg-surface px-3 py-2 text-[12px] text-status-error"
          >
            新建项目失败：{createError}
          </div>
        )}
        {remoteError && (
          <div
            role="alert"
            data-testid="remote-list-error"
            className="shrink-0 rounded-[8px] border border-border bg-surface px-3 py-2 text-[12px] text-status-error"
          >
            线上应用列表拉取失败：{remoteError}
            <span className="ml-1 text-text-dim">
              （在「维护」里检查 mps 地址：本地调试通常是 http://127.0.0.1:8092）
            </span>
          </div>
        )}
        {noMatch ? (
          <div className="flex flex-col items-center justify-center h-72 text-text-dim gap-3">
            <span className="text-5xl opacity-40">🔍</span>
            <span className="text-sm">未找到匹配的项目</span>
          </div>
        ) : (
          <div
            className="grid gap-4 w-full"
            style={{
              // Column floor comes from the same reference width the cards
              // scale their own metrics against (--qd-card-w-ref, design.css).
              gridTemplateColumns:
                'repeat(auto-fill, minmax(calc(var(--qd-card-w-ref) * 1px), 1fr))',
            }}
          >
            {/*
              The create card is always the first item (even when projects
              is empty) so first-time users have an obvious next step.
              Search doesn't filter the create card — it's not a project.
            */}
            <ProjectCreateCard onClick={handleCreate} category={category} />
            {filtered.map((p) => (
              <ProjectCard
                key={p.path}
                project={p}
                onOpen={onOpen}
                onEdit={onEdit}
                onRemove={onRemove}
                thumbnail={thumbnails?.[p.path]}
              />
            ))}
            {/*
              服务端有、本机还没有目录的服务端应用，用同一张卡片同一种布局呈现，
              只多一个「未绑定」角标；点击进入"选目录 + 绑定"。
            */}
            {notPulled.map((app) => (
              <ProjectCard
                key={`remote-${app.appId}`}
                project={{ name: app.name || app.appId, path: app.appId, appId: app.appId }}
                onOpen={() => onBindRemote?.(app)}
                metaOverride="未绑定 · 点击选择源码目录"
                badge="未绑定"
                testId="remote-app-card"
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
