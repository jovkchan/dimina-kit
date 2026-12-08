/**
 * 版本控制面板（完整 Git GUI）。
 *
 * 布局对齐微信开发者工具「版本管理」：
 *  - 顶部：独立工具栏（刷新｜抓取 拉取｜下载｜分支 合并｜贮藏｜上传 发布｜关闭）；
 *  - 左栏：工作空间（工作区/贮藏/历史/设置）+ 本地分支 + 远程 + 标签 + 子模块；
 *  - 中栏：改动列表（勾选=暂存）+ 底部可折叠提交区；
 *  - 右栏：diff。
 *
 * 仓库地址由 MPS 服务端按 `{gitlabBase}/{group}/{appId}` 建好，这里只读展示，
 * 没有任何修改入口。所有 git 执行都在主进程（`main/services/git`）。
 */
import { useCallback, useEffect, useState } from 'react'
import { GitBranch as GitBranchIcon, Lock } from 'lucide-react'
import { Button } from '@/shared/components/ui/button'
import {
  applyGitStash,
  archiveGitRepo,
  commitGitChanges,
  createGitBranch,
  deleteGitBranch,
  dropGitStash,
  getGitDiff,
  getGitStatus,
  initGitRepo,
  listGitBranches,
  listGitLog,
  listGitRemotes,
  listGitStashes,
  listGitSubmodules,
  listGitTags,
  mergeGitBranch,
  readableIpcError,
  runGitOp,
  saveGitStash,
  stageGitFile,
  unstageGitFile,
  uploadGitRelease,
} from '@/shared/api'
import type {
  GitBranch,
  GitFileStatus,
  GitLogEntry,
  GitRemote,
  GitStashEntry,
  GitStatus,
  GitSubmodule,
  GitTag,
} from '../../../../../../shared/git'
import { GitDiffView } from './git-diff-view'
import { GitHistoryDetail } from './git-history-detail'
import { GitSettingsPanel } from './git-settings-panel'
import { GitSidebar, type GitSection } from './git-sidebar'
import { GitCommitBox } from './git-commit-box'
import { GitCreateBranchDialog, GitMergeDialog, GitPublishDialog, GitStashDialog } from './git-dialogs'

type Op = 'fetch' | 'pull' | 'push' | 'merge' | 'checkout'
type Dialog = 'stash' | 'branch' | 'merge' | 'publish' | null

/** 列表里显示的单字符状态：冲突/未跟踪优先，其次工作区，最后暂存区。 */
function statusChar(file: GitFileStatus): string {
  if (file.conflicted || file.untracked) return 'U'
  if (file.worktree !== '.') return file.worktree
  return file.index
}

function statusClass(file: GitFileStatus): string {
  if (file.conflicted) return 'text-status-error'
  if (file.untracked) return 'text-status-ready'
  const ch = statusChar(file)
  if (ch === 'D') return 'text-status-error'
  if (ch === 'A') return 'text-status-success'
  return 'text-status-warn'
}

/** 已暂存 = 暂存区有状态（未跟踪不算）。 */
function isStaged(file: GitFileStatus): boolean {
  return !file.untracked && file.index !== '.' && file.index !== '?'
}

function ActionButton({
  label,
  disabled,
  onClick,
  testId,
}: {
  label: string
  disabled?: boolean
  onClick: () => void
  testId: string
}) {
  return (
    <Button
      variant="toolbar"
      size="sm"
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      className="h-7 shrink-0 px-2 text-[12px]"
    >
      {label}
    </Button>
  )
}

export function GitPanel({
  dirPath,
  appId,
  heading,
  onClose,
}: {
  dirPath: string
  appId?: string
  heading?: string
  onClose?: () => void
}) {
  const [status, setStatus] = useState<GitStatus | null>(null)
  const [branches, setBranches] = useState<GitBranch[]>([])
  const [submodules, setSubmodules] = useState<GitSubmodule[]>([])
  const [log, setLog] = useState<GitLogEntry[]>([])
  const [stashes, setStashes] = useState<GitStashEntry[]>([])
  const [tags, setTags] = useState<GitTag[]>([])
  const [remotes, setRemotes] = useState<GitRemote[]>([])
  const [section, setSection] = useState<GitSection>('workspace')
  const [selectedCommit, setSelectedCommit] = useState<string | null>(null)
  const [selected, setSelected] = useState<{ path: string; staged: boolean } | null>(null)
  const [selectedBranch, setSelectedBranch] = useState<string | null>(null)
  const [diff, setDiff] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [commitExpanded, setCommitExpanded] = useState(false)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /**
   * 刷新状态。`light` 只取工作区状态（勾选/暂存后走这条）—— 分支、标签、远程、
   * 贮藏、历史都不会因为一次暂存而变，没必要每次都跑 7 个 git 进程。
   */
  const refresh = useCallback(async (light = false) => {
    try {
      if (light) {
        setStatus(await getGitStatus(dirPath))
        setError(null)
        return
      }
      const [nextStatus, nextBranches, nextSubmodules, nextLog, nextStashes, nextTags, nextRemotes] =
        await Promise.all([
          getGitStatus(dirPath),
          listGitBranches(dirPath),
          listGitSubmodules(dirPath),
          listGitLog(dirPath, 30),
          listGitStashes(dirPath),
          listGitTags(dirPath),
          listGitRemotes(dirPath),
        ])
      setStatus(nextStatus)
      setBranches(nextBranches)
      setSubmodules(nextSubmodules)
      setLog(nextLog)
      setStashes(nextStashes)
      setTags(nextTags)
      setRemotes(nextRemotes)
      setError(null)
    } catch (err) {
      setError(readableIpcError(err))
    }
  }, [dirPath])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const loadDiff = useCallback(
    async (file: { path: string; staged: boolean }) => {
      setSelected(file)
      try {
        setDiff(await getGitDiff(dirPath, file.path, file.staged))
        setError(null)
      } catch (err) {
        setError(readableIpcError(err))
      }
    },
    [dirPath],
  )

  /** 点文件行：先高亮，再异步取 diff（不阻塞点击反馈）。 */
  function selectFile(file: { path: string; staged: boolean }) {
    if (selected?.path === file.path && selected.staged === file.staged) return
    void loadDiff(file)
  }

  /** 统一包一层 busy + 错误处理 + 刷新，避免每个动作重复样板。 */
  async function run(action: () => Promise<unknown>, success?: string, light = false) {
    setBusy(true)
    try {
      await action()
      await refresh(light)
      setNotice(success ?? null)
      setError(null)
    } catch (err) {
      setError(readableIpcError(err))
    } finally {
      setBusy(false)
    }
  }

  async function runOp(op: Op) {
    if (busy) return
    await run(async () => {
      const out = await runGitOp(dirPath, op, selectedBranch ?? undefined)
      if (out) setNotice(out.split('\n')[0]!.slice(0, 80))
    })
  }

  async function handleDownload() {
    if (!status?.isRepo) return
    await run(() => archiveGitRepo(dirPath, status.branch ?? 'HEAD'))
  }

  /** 初始化仓库：新建项目的本地目录通常还没有 `.git`。 */
  async function handleInit() {
    if (busy) return
    await run(async () => {
      const result = await initGitRepo(dirPath, appId)
      if (result.warning) {
        // 初始化成功但没连上远端：把原因显示出来，而不是假装成功。
        setError(result.warning)
        setNotice('已初始化本地仓库（未连接远端）')
        return
      }
      setNotice(
        result.remoteUrl ? `已初始化仓库，origin = ${result.remoteUrl}` : '已初始化仓库',
      )
    })
  }

  /** 上传 = 提交并推送（不打 tag）。 */
  async function handleUpload() {
    if (!appId || busy) return
    await run(async () => {
      const result = await uploadGitRelease(dirPath, appId, undefined, title.trim() || undefined)
      setNotice(result.pushed ? '已推送到 origin' : `已上传（${result.commit}）`)
    })
  }

  /** 发布 = 上传 + 打 tag + 触发服务端编译。版本号由对话框收集。 */
  async function handlePublish(tag: string, changelog: string) {
    if (!appId || busy) return
    await run(async () => {
      const result = await uploadGitRelease(dirPath, appId, tag, changelog || undefined)
      setNotice(
        result.pushed ? `已发布 ${result.tag} 并推送` : `已发布 ${result.tag}（${result.commit}）`,
      )
    })
  }

  const files = status?.files ?? []
  const stagedCount = files.filter(isStaged).length
  const repoReady = !!status?.isRepo
  const message = description.trim() ? `${title.trim()}\n\n${description.trim()}` : title.trim()
  const canCommit = stagedCount > 0 && title.trim().length > 0 && !busy

  async function handleCommit() {
    if (!canCommit) return
    await run(async () => {
      await commitGitChanges(dirPath, message)
      setTitle('')
      setDescription('')
      setSelected(null)
      setDiff('')
    }, '已提交')
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-bg text-[12px] text-text">
      {/* 独立工具栏：横跨整个面板、贴在最顶端。 */}
      <div
        className="flex shrink-0 flex-nowrap items-center gap-2 border-b border-border bg-surface-2 px-2 py-1.5"
        data-testid="git-header"
      >
        {heading && <span className="shrink-0 font-medium text-text">{heading}</span>}
        <div className="flex shrink-0 items-center gap-1" data-testid="git-action-bar">
          <ActionButton label="刷新" disabled={busy} onClick={() => void refresh()} testId="git-panel-refresh" />
          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          <ActionButton label="抓取" disabled={busy || !repoReady} onClick={() => void runOp('fetch')} testId="git-panel-fetch" />
          <ActionButton label="拉取" disabled={busy || !repoReady} onClick={() => void runOp('pull')} testId="git-panel-pull" />
          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          <ActionButton label="下载" disabled={busy || !repoReady} onClick={() => void handleDownload()} testId="git-panel-download" />
          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          <ActionButton
            label="分支"
            disabled={busy || !repoReady}
            onClick={() => setDialog('branch')}
            testId="git-panel-checkout"
          />
          <ActionButton
            label="合并"
            disabled={busy || !repoReady}
            onClick={() => setDialog('merge')}
            testId="git-panel-merge"
          />
          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          <ActionButton
            label="贮藏"
            disabled={busy || !repoReady}
            onClick={() => setDialog('stash')}
            testId="git-panel-stash"
          />
          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          <ActionButton
            label="上传"
            disabled={busy || !appId || !repoReady}
            onClick={() => void handleUpload()}
            testId="git-panel-upload"
          />
          <ActionButton
            label="发布"
            disabled={busy || !appId || !repoReady}
            onClick={() => setDialog('publish')}
            testId="git-panel-publish"
          />
        </div>
        <div className="min-w-0 flex-1" />
        {onClose && (
          <Button
            variant="toolbar"
            size="sm"
            className="h-7 shrink-0 px-2 text-[12px]"
            onClick={onClose}
            data-testid="git-panel-close"
          >
            关闭
          </Button>
        )}
      </div>

      <div className="flex min-h-0 flex-1">
        <GitSidebar
          section={section}
          onSectionChange={setSection}
          branches={branches}
          currentBranch={status?.branch ?? null}
          selectedBranch={selectedBranch}
          onSelectBranch={setSelectedBranch}
          remotes={remotes}
          tags={tags}
          submodules={submodules}
          stashes={stashes}
          onApplyStash={(index) => void run(() => applyGitStash(dirPath, index), '已应用贮藏')}
          onDropStash={(index) => void run(() => dropGitStash(dirPath, index), '已删除贮藏')}
        />

        {/* 中栏：改动列表 + 提交区 */}
        <div className="flex w-96 shrink-0 flex-col border-r border-border">
          <div className="flex items-center gap-2 border-b border-border px-2 py-1 text-[11px] text-text-dim">
            <GitBranchIcon className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate" data-testid="git-branch-name">
              {status?.isRepo ? (status.branch ?? '分离 HEAD') : '未初始化'}
            </span>
            {status && status.ahead > 0 && <span>↑{status.ahead}</span>}
            {status && status.behind > 0 && <span>↓{status.behind}</span>}
          </div>

          {status && !status.isRepo ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center text-text-dim">
              <span>当前项目目录还不是 git 仓库</span>
              <span className="text-[11px] leading-5">
                新建的项目本地目录还没有初始化。初始化后会创建 main 分支
                {appId ? '，并挂上服务端仓库作为 origin。' : '。'}
              </span>
              <Button
                size="sm"
                onClick={() => void handleInit()}
                disabled={busy}
                data-testid="git-panel-init"
                className="h-7 text-[12px]"
              >
                初始化仓库
              </Button>
            </div>
          ) : section === 'history' ? (
            <div className="flex-1 overflow-y-auto py-1" data-testid="git-history-list">
              {log.length === 0 ? (
                <div className="px-3 py-4 text-text-dim">暂无提交</div>
              ) : (
                log.map((entry) => (
                  <button
                    key={entry.hash}
                    type="button"
                    data-testid="git-history-row"
                    onClick={() => setSelectedCommit(entry.hash)}
                    className={`flex w-full flex-col px-2 py-1 text-left hover:bg-surface ${
                      selectedCommit === entry.hash ? 'bg-surface-selected' : ''
                    }`}
                    title={`${entry.author} ${entry.date}`}
                  >
                    <span className="truncate text-text-secondary">{entry.subject}</span>
                    <span className="font-mono text-[10px] text-text-dim">
                      {entry.hash} · {entry.author}
                    </span>
                  </button>
                ))
              )}
            </div>
          ) : section === 'settings' ? (
            <div className="min-h-0 flex-1">
              <GitSettingsPanel dirPath={dirPath} />
            </div>
          ) : (
            <>
              {/* 表头：全选 + 列名。全选 = 暂存全部改动（含未跟踪）。 */}
              <div
                className="flex shrink-0 items-center gap-2 border-b border-border bg-surface-2 px-2 py-1 text-[11px] text-text-dim"
                data-testid="git-file-header"
              >
                <input
                  type="checkbox"
                  aria-label="全选"
                  data-testid="git-file-select-all"
                  checked={files.length > 0 && stagedCount === files.length}
                  ref={(el) => {
                    if (el) el.indeterminate = stagedCount > 0 && stagedCount < files.length
                  }}
                  disabled={busy || files.length === 0}
                  className="size-3 accent-[var(--qd-primary)]"
                  onChange={(e) => {
                    const stageAll = e.target.checked
                    void run(
                      () => (stageAll ? stageGitFile(dirPath) : unstageGitFile(dirPath)),
                      undefined,
                      true,
                    )
                  }}
                />
                <span className="w-3 shrink-0 text-center">状态</span>
                <span className="min-w-0 flex-1">文件路径</span>
                <span className="shrink-0">
                  {stagedCount}/{files.length}
                </span>
              </div>
              <div className="flex-1 overflow-y-auto py-1" data-testid="git-file-list">
                {files.length === 0 ? (
                  <div className="px-3 py-4 text-text-dim">工作区没有改动</div>
                ) : (
                  files.map((file) => {
                  const staged = isStaged(file)
                  const active = selected?.path === file.path
                  return (
                    <div
                      key={file.path}
                      data-testid="git-file-row"
                      className={`flex cursor-pointer items-center gap-2 px-2 py-0.5 ${
                        active ? 'bg-surface-selected' : 'hover:bg-surface'
                      }`}
                      onClick={() => selectFile({ path: file.path, staged })}
                    >
                      <input
                        type="checkbox"
                        checked={staged}
                        data-testid="git-file-stage"
                        aria-label={`${staged ? '取消暂存' : '暂存'} ${file.path}`}
                        className="size-3 accent-[var(--qd-primary)]"
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          const next = e.target.checked
                          // 勾选只影响暂存区：走 light 刷新，且不阻塞在 diff 上 ——
                          // 之前是 `run(...).then(loadDiff)`，串行等两次 git 才更新 UI。
                          void run(
                            () =>
                              next
                                ? stageGitFile(dirPath, file.path)
                                : unstageGitFile(dirPath, file.path),
                            undefined,
                            true,
                          )
                          void loadDiff({ path: file.path, staged: next })
                        }}
                      />
                      <span className={`w-3 shrink-0 text-center font-mono ${statusClass(file)}`}>
                        {statusChar(file)}
                      </span>
                      <span
                        className="truncate text-text-secondary"
                        title={file.origPath ? `${file.origPath} → ${file.path}` : file.path}
                      >
                        {file.origPath ? `${file.origPath} → ${file.path}` : file.path}
                      </span>
                    </div>
                  )
                })
              )}
              </div>
            </>
          )}

          {repoReady && (
            <GitCommitBox
              expanded={commitExpanded}
              onToggle={() => setCommitExpanded((v) => !v)}
              title={title}
              onTitleChange={setTitle}
              description={description}
              onDescriptionChange={setDescription}
              stagedCount={stagedCount}
              canCommit={canCommit}
              busy={busy}
              onSubmit={() => void handleCommit()}
            />
          )}

          {/* 远程地址：只读。仓库由服务端创建，客户端不可修改。 */}
          <div className="flex items-center gap-1 border-t border-border px-2 py-1 text-[11px] text-text-dim">
            <Lock className="size-3 shrink-0" aria-hidden="true" />
            <span className="shrink-0">远程</span>
            <span className="truncate" data-testid="git-remote-url" title={status?.remoteUrl ?? ''}>
              {status?.remoteUrl ?? '未设置（由服务端维护）'}
            </span>
          </div>
        </div>

        {/* 右栏：历史详情 / diff */}
        <div className="min-w-0 flex-1">
          {error && <div className="border-b border-border px-3 py-1.5 text-status-error">{error}</div>}
          {notice && !error && (
            <div
              className="border-b border-border px-3 py-1.5 text-status-success"
              data-testid="git-upload-notice"
            >
              {notice}
            </div>
          )}
          {section === 'history' && selectedCommit ? (
            <GitHistoryDetail dirPath={dirPath} hash={selectedCommit} />
          ) : selected ? (
            <GitDiffView diff={diff} />
          ) : (
            <div className="flex h-full items-center justify-center text-[12px] text-text-dim">
              {section === 'history' ? '选择一次提交查看详情' : '未选择文件'}
            </div>
          )}
        </div>
      </div>

      {dialog === 'publish' && (
        <GitPublishDialog
          onCancel={() => setDialog(null)}
          onConfirm={(tag, changelog) => {
            setDialog(null)
            void handlePublish(tag, changelog)
          }}
        />
      )}
      {dialog === 'stash' && (
        <GitStashDialog
          onCancel={() => setDialog(null)}
          onConfirm={(msg) => {
            setDialog(null)
            void run(() => saveGitStash(dirPath, msg), '已贮藏')
          }}
        />
      )}
      {dialog === 'branch' && (
        <GitCreateBranchDialog
          branches={branches.map((b) => b.name)}
          currentBranch={status?.branch ?? null}
          onCancel={() => setDialog(null)}
          onConfirm={(name, from) => {
            setDialog(null)
            void run(() => createGitBranch(dirPath, name, from), `已创建分支 ${name}`)
          }}
        />
      )}
      {dialog === 'merge' && (
        <GitMergeDialog
          branches={branches.map((b) => b.name)}
          currentBranch={status?.branch ?? null}
          onCancel={() => setDialog(null)}
          onConfirm={(branch, noFf) => {
            setDialog(null)
            void run(() => mergeGitBranch(dirPath, branch, noFf), `已合并 ${branch}`)
          }}
        />
      )}
    </div>
  )
}

/** 删除分支的入口留给后续（需要二次确认 UI），这里导出避免未使用告警。 */
export { deleteGitBranch }
