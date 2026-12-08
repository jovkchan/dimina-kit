/**
 * 版本控制面板的底部提交区（可折叠）。
 *
 * 对应微信开发者工具：默认收起成一条「提交」栏，展开后是说明 + 详细描述 + 提交按钮。
 * 提交动作在这里，上传/发布在顶部工具栏 —— 两者职责不同，不混在一起。
 */
import { ChevronDown, ChevronUp } from 'lucide-react'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'

export function GitCommitBox({
  expanded,
  onToggle,
  title,
  onTitleChange,
  description,
  onDescriptionChange,
  stagedCount,
  canCommit,
  busy,
  onSubmit,
}: {
  expanded: boolean
  onToggle: () => void
  title: string
  onTitleChange: (next: string) => void
  description: string
  onDescriptionChange: (next: string) => void
  stagedCount: number
  canCommit: boolean
  busy: boolean
  onSubmit: () => void
}) {
  return (
    <div className="shrink-0 border-t border-border" data-testid="git-commit-box">
      <button
        type="button"
        onClick={onToggle}
        data-testid="git-commit-toggle"
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-[12px] text-text-secondary hover:bg-surface"
      >
        {expanded ? (
          <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronUp className="size-3.5 shrink-0" aria-hidden="true" />
        )}
        <span className="font-medium text-text">提交</span>
        <span className="text-text-dim">已暂存 {stagedCount}</span>
      </button>

      {expanded && (
        <div className="flex flex-col gap-2 px-2 pb-2">
          <Input
            aria-label="提交标题"
            placeholder="提交说明…"
            value={title}
            onChange={(e) => onTitleChange(e.target.value)}
            className="h-7 text-[12px]"
          />
          <textarea
            aria-label="提交描述"
            placeholder="详细描述（可选）…"
            value={description}
            onChange={(e) => onDescriptionChange(e.target.value)}
            className="h-16 resize-none border border-border bg-surface-input px-2 py-1 text-[12px] text-text outline-none focus:border-[var(--qd-primary)]"
          />
          <div className="flex items-center gap-2">
            <div className="flex-1" />
            <Button
              type="button"
              size="sm"
              onClick={onSubmit}
              disabled={!canCommit || busy}
              data-testid="git-panel-commit"
              className="h-7 text-[12px]"
            >
              提交
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
