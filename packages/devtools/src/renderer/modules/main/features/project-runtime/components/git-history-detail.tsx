/**
 * 历史详情：提交元信息 + 变更文件清单（可展开看单文件 diff）。
 *
 * 对齐微信开发者工具「历史」右侧：作者/作者日期/提交者/提交日期/标记/哈希，
 * 下面是提交说明与文件列表，点文件展开该文件的 diff。
 */
import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { getGitCommitDetail, getGitCommitFileDiff, readableIpcError } from '@/shared/api'
import type { GitCommitDetail } from '../../../../../../shared/git'
import { GitDiffView } from './git-diff-view'

function MetaRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2 text-[11px] leading-5">
      <span className="w-16 shrink-0 text-text-dim">{label}</span>
      <span className="min-w-0 flex-1 break-all text-text-secondary">{value || '—'}</span>
    </div>
  )
}

export function GitHistoryDetail({ dirPath, hash }: { dirPath: string; hash: string }) {
  const [detail, setDetail] = useState<GitCommitDetail | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [fileDiff, setFileDiff] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setDetail(null)
    setExpanded(null)
    setFileDiff('')
    getGitCommitDetail(dirPath, hash)
      .then((next) => {
        if (!cancelled) setDetail(next)
      })
      .catch((err) => {
        if (!cancelled) setError(readableIpcError(err))
      })
    return () => {
      cancelled = true
    }
  }, [dirPath, hash])

  async function toggleFile(filePath: string) {
    if (expanded === filePath) {
      setExpanded(null)
      setFileDiff('')
      return
    }
    setExpanded(filePath)
    try {
      setFileDiff(await getGitCommitFileDiff(dirPath, hash, filePath))
      setError(null)
    } catch (err) {
      setError(readableIpcError(err))
    }
  }

  if (error) {
    return <div className="px-3 py-2 text-[12px] text-status-error">{error}</div>
  }
  if (!detail) {
    return <div className="px-3 py-2 text-[12px] text-text-dim">加载中…</div>
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="git-history-detail">
      <div className="shrink-0 border-b border-border px-3 py-2">
        <MetaRow label="作者" value={`${detail.author} <${detail.authorEmail}>`} />
        <MetaRow label="作者日期" value={detail.authorDate} />
        <MetaRow label="提交者" value={detail.committer} />
        <MetaRow label="提交日期" value={detail.committerDate} />
        <MetaRow label="标记" value={detail.refs.join(' ')} />
        <MetaRow label="哈希" value={detail.hash} />
      </div>

      <div className="shrink-0 border-b border-border px-3 py-2">
        <div className="text-[13px] font-medium text-text">{detail.subject}</div>
        {detail.body && (
          <div className="mt-1 whitespace-pre-wrap text-[12px] leading-5 text-text-secondary">
            {detail.body}
          </div>
        )}
        <div className="mt-1 text-[11px] text-text-dim">
          {detail.files.length} 个文件 · +{detail.additions} −{detail.deletions}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {detail.files.map((file) => {
          const open = expanded === file.path
          return (
            <div key={file.path}>
              <button
                type="button"
                data-testid="git-history-file"
                onClick={() => void toggleFile(file.path)}
                className="flex w-full items-center gap-1.5 px-2 py-0.5 text-left hover:bg-surface"
              >
                {open ? (
                  <ChevronDown className="size-3 shrink-0 text-text-dim" aria-hidden="true" />
                ) : (
                  <ChevronRight className="size-3 shrink-0 text-text-dim" aria-hidden="true" />
                )}
                <span className="w-3 shrink-0 text-center font-mono text-status-warn">
                  {file.status}
                </span>
                <span className="truncate text-text-secondary">{file.path}</span>
                <span className="ml-auto shrink-0 text-[10px] text-text-dim">
                  +{file.additions} −{file.deletions}
                </span>
              </button>
              {open && (
                <div className="max-h-72 overflow-auto border-y border-border bg-bg">
                  <GitDiffView diff={fileDiff} />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
