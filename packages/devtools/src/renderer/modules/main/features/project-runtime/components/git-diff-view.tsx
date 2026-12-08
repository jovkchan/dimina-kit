/**
 * 统一 diff 的只读渲染：按行着色。
 *
 * 只做展示 —— 语义解读（哪个文件、暂存与否）由 `GitPanel` 决定，这里不碰 git。
 * 行的着色按 diff 前缀判断：`+++`/`---` 是文件头,`@@` 是 hunk,`+`/`-` 是增删。
 */
import type { ReactElement } from 'react'

function lineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---')) return 'text-text-secondary'
  if (line.startsWith('@@')) return 'text-status-warn'
  if (line.startsWith('+')) return 'text-status-success'
  if (line.startsWith('-')) return 'text-status-error'
  return 'text-text-secondary'
}

export function GitDiffView({ diff }: { diff: string }): ReactElement {
  const lines = diff.split('\n')
  // 末尾换行切出的空串不占一行，避免 diff 底部多一条空白。
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  if (lines.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-[12px] text-text-dim">
        没有可显示的差异
      </div>
    )
  }
  return (
    <div className="h-full overflow-auto py-2 font-mono text-[12px] leading-5">
      {lines.map((line, index) => (
        <div key={index} className={`whitespace-pre px-3 ${lineClass(line)}`}>
          {line === '' ? ' ' : line}
        </div>
      ))}
    </div>
  )
}
