/**
 * 版本控制面板的对话框：贮藏、创建分支、合并。
 *
 * 三个对话框都是"填一个字段 + 确定/取消"，与微信开发者工具一致。用原生 `<dialog>`
 * 的语义（role=dialog + 遮罩）而不是 Radix：面板本身已经在独立窗口里，不需要再叠
 * 一层 portal。
 */
import { useState } from 'react'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'

function Shell({
  title,
  description,
  children,
  onCancel,
  onConfirm,
  confirmLabel = '确定',
  confirmDisabled,
  testId,
}: {
  title: string
  description?: string
  children?: React.ReactNode
  onCancel: () => void
  onConfirm: () => void
  confirmLabel?: string
  confirmDisabled?: boolean
  testId: string
}) {
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-[var(--color-overlay)]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        className="flex w-[420px] max-w-[90%] flex-col gap-3 border border-border bg-bg p-4 shadow-[var(--qd-shadow-lg)]"
      >
        <div className="text-[14px] font-medium text-text">{title}</div>
        {description && (
          <div className="text-[12px] leading-5 text-text-secondary">{description}</div>
        )}
        {children}
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={onCancel} className="h-7 text-[12px]">
            取消
          </Button>
          <Button
            size="sm"
            onClick={onConfirm}
            disabled={confirmDisabled}
            data-testid={`${testId}-confirm`}
            className="h-7 text-[12px]"
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** 提交：填说明后确认。成功后询问是否同步上传。 */
export function GitCommitDialog({
  stagedCount,
  onCancel,
  onConfirm,
}: {
  stagedCount: number
  onCancel: () => void
  onConfirm: (message: string) => void
}) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const message = description.trim() ? `${title.trim()}\n\n${description.trim()}` : title.trim()
  return (
    <Shell
      title="提交"
      description={`将提交 ${stagedCount} 个已暂存的文件。`}
      onCancel={onCancel}
      onConfirm={() => onConfirm(message)}
      confirmDisabled={!title.trim()}
      testId="git-commit-dialog"
    >
      <label className="flex flex-col gap-1 text-[12px] text-text-secondary">
        提交说明
        <Input
          aria-label="提交说明"
          placeholder="本次改动做了什么…"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="h-8 text-[12px]"
        />
      </label>
      <label className="flex flex-col gap-1 text-[12px] text-text-secondary">
        详细描述（可选）
        <textarea
          aria-label="详细描述"
          placeholder="补充说明…"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="h-20 resize-none border border-border bg-surface-input px-2 py-1 text-[12px] text-text outline-none focus:border-[var(--qd-primary)]"
        />
      </label>
    </Shell>
  )
}

/** 提交成功后询问是否同步上传。 */
export function GitUploadPromptDialog({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <Shell
      title="提交成功"
      description="是否立即同步上传到服务端仓库？"
      onCancel={onCancel}
      onConfirm={onConfirm}
      confirmLabel="上传"
      testId="git-upload-prompt"
    />
  )
}

/** 发布：填版本号 + 版本名 + 变更说明，确认后打 tag、推送并触发服务端编译。 */
export function GitPublishDialog({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void
  onConfirm: (tag: string, versionName: string, changelog: string) => void
}) {
  const [tag, setTag] = useState('')
  const [versionName, setVersionName] = useState('')
  const [changelog, setChangelog] = useState('')
  return (
    <Shell
      title="发布"
      description="填写版本号后，会打 tag 并推送到服务端仓库，然后触发服务端编译。编译结果在版本列表里查看。"
      onCancel={onCancel}
      onConfirm={() => onConfirm(tag.trim(), versionName.trim(), changelog.trim())}
      confirmDisabled={!tag.trim()}
      testId="git-publish-dialog"
    >
      <label className="flex flex-col gap-1 text-[12px] text-text-secondary">
        版本号（git tag）
        <Input
          aria-label="版本号"
          placeholder="v1.0.0"
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          className="h-8 text-[12px]"
        />
      </label>
      <label className="flex flex-col gap-1 text-[12px] text-text-secondary">
        版本名（可选，显示在版本列表）
        <Input
          aria-label="版本名"
          placeholder="留空则用版本号"
          value={versionName}
          onChange={(e) => setVersionName(e.target.value)}
          className="h-8 text-[12px]"
        />
      </label>
      <label className="flex flex-col gap-1 text-[12px] text-text-secondary">
        变更说明（可选）
        <textarea
          aria-label="变更说明"
          placeholder="本次发布包含哪些改动…"
          value={changelog}
          onChange={(e) => setChangelog(e.target.value)}
          className="h-20 resize-none border border-border bg-surface-input px-2 py-1 text-[12px] text-text outline-none focus:border-[var(--qd-primary)]"
        />
      </label>
    </Shell>
  )
}

/** 贮藏变更：说明默认是时间戳，与微信端一致。 */
export function GitStashDialog({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void
  onConfirm: (message: string) => void
}) {
  const [message, setMessage] = useState(() => `保存于 ${new Date().toLocaleString()}`)
  return (
    <Shell
      title="贮藏变更"
      description="将当前工作目录的所有变更贮藏，从而使其回复到 HEAD 的状态。未被加入暂存区索引的（Untracked）文件会在贮藏时自动被暂存（Added）。"
      onCancel={onCancel}
      onConfirm={() => onConfirm(message)}
      testId="git-stash-dialog"
    >
      <Input
        aria-label="贮藏说明"
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        className="h-8 text-[12px]"
      />
    </Shell>
  )
}

/** 创建分支：基于某个分支创建并切过去。 */
export function GitCreateBranchDialog({
  branches,
  currentBranch,
  onCancel,
  onConfirm,
}: {
  branches: string[]
  currentBranch: string | null
  onCancel: () => void
  onConfirm: (name: string, from: string) => void
}) {
  const [from, setFrom] = useState(currentBranch ?? branches[0] ?? '')
  const [name, setName] = useState('')
  return (
    <Shell
      title="创建分支"
      description="基于以下分支创建："
      onCancel={onCancel}
      onConfirm={() => onConfirm(name, from)}
      confirmDisabled={!name.trim() || !from}
      testId="git-create-branch-dialog"
    >
      <select
        aria-label="基于分支"
        value={from}
        onChange={(e) => setFrom(e.target.value)}
        className="h-8 border border-border bg-surface-input px-2 text-[12px] text-text"
      >
        {branches.map((b) => (
          <option key={b} value={b}>
            {b}
          </option>
        ))}
      </select>
      <Input
        aria-label="新分支名称"
        placeholder="分支名称…"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="h-8 text-[12px]"
      />
    </Shell>
  )
}

/** 合并：把某个分支合并进 HEAD，可选是否强制生成合并提交。 */
export function GitMergeDialog({
  branches,
  currentBranch,
  onCancel,
  onConfirm,
}: {
  branches: string[]
  currentBranch: string | null
  onCancel: () => void
  onConfirm: (branch: string, noFf: boolean) => void
}) {
  const candidates = branches.filter((b) => b !== currentBranch)
  const [branch, setBranch] = useState(candidates[0] ?? '')
  const [noFf, setNoFf] = useState(true)
  return (
    <Shell
      title="合并"
      description="将以下分支合并入 HEAD。如果工作区有变更，将会自动贮藏，并在合并成功后应用。"
      onCancel={onCancel}
      onConfirm={() => onConfirm(branch, noFf)}
      confirmDisabled={!branch}
      testId="git-merge-dialog"
    >
      <label className="flex flex-col gap-1 text-[12px] text-text-secondary">
        要合并的分支：
        <select
          aria-label="要合并的分支"
          value={branch}
          onChange={(e) => setBranch(e.target.value)}
          className="h-8 border border-border bg-surface-input px-2 text-[12px] text-text"
        >
          {candidates.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[12px] text-text-secondary">
        合并选项
        <select
          aria-label="合并选项"
          value={noFf ? 'no-ff' : 'ff'}
          onChange={(e) => setNoFf(e.target.value === 'no-ff')}
          className="h-8 border border-border bg-surface-input px-2 text-[12px] text-text"
        >
          <option value="no-ff">非 Fast-Forward (--no-ff)</option>
          <option value="ff">允许 Fast-Forward</option>
        </select>
      </label>
    </Shell>
  )
}
