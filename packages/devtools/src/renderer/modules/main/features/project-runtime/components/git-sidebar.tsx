/**
 * 版本控制面板的左侧导航：工作区 / 贮藏 / 历史 / 设置，以及本地分支 / 远程 / 标签 /
 * 子模块。对应微信开发者工具「版本管理」的左栏。
 *
 * 纯展示 + 回调，不碰 git：数据由 `GitPanel` 统一取，避免每个区块各自发请求。
 */
import { GitBranch as GitBranchIcon, History, Layers, Settings, Tag, Trash2 } from 'lucide-react'
import type { GitBranch, GitRemote, GitStashEntry, GitSubmodule, GitTag } from '../../../../../../shared/git'

export type GitSection = 'workspace' | 'stash' | 'history' | 'settings'

const SECTIONS: { id: GitSection; label: string; icon: typeof History }[] = [
  { id: 'workspace', label: '工作区', icon: Layers },
  { id: 'stash', label: '贮藏', icon: Trash2 },
  { id: 'history', label: '历史', icon: History },
  { id: 'settings', label: '设置', icon: Settings },
]

export function GitSidebar({
  section,
  onSectionChange,
  branches,
  currentBranch,
  selectedBranch,
  onSelectBranch,
  remotes,
  tags,
  submodules,
  stashes,
  onApplyStash,
  onDropStash,
}: {
  section: GitSection
  onSectionChange: (next: GitSection) => void
  branches: GitBranch[]
  currentBranch: string | null
  selectedBranch: string | null
  onSelectBranch: (name: string) => void
  remotes: GitRemote[]
  tags: GitTag[]
  submodules: GitSubmodule[]
  stashes: GitStashEntry[]
  onApplyStash: (index: number) => void
  onDropStash: (index: number) => void
}) {
  return (
    <div className="flex w-52 shrink-0 flex-col gap-4 overflow-y-auto border-r border-border px-2 py-2">
      <section className="flex flex-col gap-0.5">
        <div className="px-1 pb-1 text-[11px] uppercase tracking-wide text-text-muted">工作空间</div>
        {SECTIONS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            data-testid={`git-section-${id}`}
            onClick={() => onSectionChange(id)}
            className={`flex items-center gap-1.5 rounded px-1 py-1 text-left ${
              section === id ? 'bg-surface-selected text-text' : 'text-text-secondary hover:bg-surface'
            }`}
          >
            <Icon className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{label}</span>
            {id === 'stash' && stashes.length > 0 && (
              <span className="ml-auto shrink-0 text-[10px] text-text-dim">{stashes.length}</span>
            )}
          </button>
        ))}
      </section>

      <section className="flex flex-col gap-1">
        <div className="px-1 text-[11px] uppercase tracking-wide text-text-muted">本地分支</div>
        {branches.length === 0 ? (
          <div className="px-1 text-text-dim">暂无</div>
        ) : (
          branches.map((b) => (
            <div
              key={b.name}
              data-testid="git-branch-row"
              onClick={() => onSelectBranch(b.name)}
              className={`flex cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 ${
                selectedBranch === b.name || b.current
                  ? 'bg-surface-selected text-text'
                  : 'text-text-secondary'
              }`}
            >
              <GitBranchIcon className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{b.name}</span>
              {b.name === currentBranch && (
                <span className="ml-auto shrink-0 text-[10px] text-text-dim">HEAD</span>
              )}
            </div>
          ))
        )}
      </section>

      {remotes.length > 0 && (
        <section className="flex flex-col gap-1">
          <div className="px-1 text-[11px] uppercase tracking-wide text-text-muted">远程</div>
          {remotes.map((r) => (
            <div key={r.name} className="flex flex-col px-1 text-text-secondary" title={r.url}>
              <span className="truncate">{r.name}</span>
              <span className="truncate text-[10px] text-text-dim">{r.url}</span>
            </div>
          ))}
        </section>
      )}

      {tags.length > 0 && (
        <section className="flex flex-col gap-1">
          <div className="px-1 text-[11px] uppercase tracking-wide text-text-muted">标签</div>
          {tags.slice(0, 20).map((t) => (
            <div key={t.name} className="flex items-center gap-1.5 px-1 text-text-secondary">
              <Tag className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{t.name}</span>
            </div>
          ))}
        </section>
      )}

      {submodules.length > 0 && (
        <section className="flex flex-col gap-1">
          <div className="px-1 text-[11px] uppercase tracking-wide text-text-muted">子模块</div>
          {submodules.map((s) => (
            <div
              key={s.path}
              data-testid="git-submodule-row"
              className="flex items-center gap-1.5 px-1 text-text-secondary"
            >
              <span className="truncate" title={s.path}>
                {s.path}
              </span>
              <span className="ml-auto shrink-0 text-text-dim">{s.state}</span>
            </div>
          ))}
        </section>
      )}

      {section === 'stash' && (
        <section className="flex flex-col gap-1" data-testid="git-stash-list">
          <div className="px-1 text-[11px] uppercase tracking-wide text-text-muted">贮藏记录</div>
          {stashes.length === 0 ? (
            <div className="px-1 text-text-dim">暂无贮藏</div>
          ) : (
            stashes.map((s) => (
              <div key={s.ref} className="flex flex-col gap-0.5 rounded px-1 py-0.5 hover:bg-surface">
                <span className="truncate text-text-secondary" title={s.message}>
                  {s.message || s.ref}
                </span>
                <div className="flex items-center gap-2 text-[10px] text-text-dim">
                  <button
                    type="button"
                    className="hover:text-text"
                    data-testid={`git-stash-apply-${s.index}`}
                    onClick={() => onApplyStash(s.index)}
                  >
                    应用
                  </button>
                  <button
                    type="button"
                    className="hover:text-status-error"
                    data-testid={`git-stash-drop-${s.index}`}
                    onClick={() => onDropStash(s.index)}
                  >
                    删除
                  </button>
                </div>
              </div>
            ))
          )}
        </section>
      )}
    </div>
  )
}
