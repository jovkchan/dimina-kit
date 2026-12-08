/**
 * Built-in "新建小程序" dialog. Two independent inputs (项目名 + 父目录) plus a
 * template-card grid. Renders nothing when `open` is false so the parent
 * can mount it unconditionally.
 *
 * The dialog collects the **parent** directory, not the final one: the project
 * directory is named after the appId the server assigns when the app is created
 * (`<父目录>/<appId>`), so the exact path can't exist yet while the dialog is
 * open. The hint under the field spells that out instead of pretending to know
 * the name.
 *
 * 父目录 is seeded from `defaultBaseDir` (last-used parent, or platform
 * default) and is otherwise the user's own choice via 浏览.
 */
import * as React from 'react'
import { useEffect, useState } from 'react'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/shared/components/ui/dialog'

export interface ProjectTemplateInfo {
  id: string
  name: string
  description?: string
}

export interface ProjectCreateDialogProps {
  open: boolean
  templates: ProjectTemplateInfo[]
  /**
   * 父目录初始值（上次创建用的父目录，或平台默认位置）。为空时用户必须
   * 用「浏览」指一个真实位置。
   */
  defaultBaseDir?: string
  onSubmit: (input: {
    name: string
    parentDir: string
    templateId: string
  }) => void
  onCancel: () => void
  onBrowse: () => Promise<string | null>
}

export function ProjectCreateDialog(
  props: ProjectCreateDialogProps,
): React.ReactElement | null {
  const { open, templates, defaultBaseDir, onSubmit, onCancel, onBrowse } = props
  const [name, setName] = useState('')
  const [parentDir, setParentDir] = useState(defaultBaseDir ?? '')
  const [templateId, setTemplateId] = useState<string>(
    templates[0]?.id ?? 'blank',
  )

  // Re-seed the default template selection whenever the supplied catalog
  // changes (e.g. host injected a new list). If the current selection is
  // still in the list, keep it; otherwise fall back to the first.
  useEffect(() => {
    if (!templates.find((t) => t.id === templateId)) {
      setTemplateId(templates[0]?.id ?? 'blank')
    }
  }, [templates, templateId])

  // Reset to a clean slate every time the dialog opens so the previous
  // session's inputs don't bleed through.
  useEffect(() => {
    if (open) {
      setName('')
      setParentDir(defaultBaseDir ?? '')
    }
  }, [open, defaultBaseDir])

  const canSubmit = name.trim().length > 0 && parentDir.trim().length > 0

  async function handleBrowse() {
    const picked = await onBrowse()
    if (picked) setParentDir(picked)
  }

  function handleSubmit() {
    if (!canSubmit) return
    onSubmit({ name: name.trim(), parentDir: parentDir.trim(), templateId })
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onCancel() }}>
      <DialogContent className="w-[560px] max-w-[90vw]">
        <DialogHeader>
          <DialogTitle>新建小程序</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-[29px]">
          <label className="flex flex-col gap-2 text-[13px]">
            <span className="font-medium text-text">项目名</span>
            <Input
              aria-label="项目名"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="My App"
              className="h-8"
            />
          </label>

          <label className="flex flex-col gap-2 text-[13px]">
            <span className="font-medium text-text">父目录</span>
            <div className="flex gap-2">
              <Input
                aria-label="父目录"
                value={parentDir}
                onChange={(e) => setParentDir(e.target.value)}
                placeholder="选择项目所在的父目录"
                className="flex-1 h-8"
              />
              <Button
                type="button"
                variant="outline"
                onClick={handleBrowse}
                className="h-8 px-2.5 text-[13px]"
              >
                浏览
              </Button>
            </div>
            <span className="text-[12px] leading-4 text-text-secondary">
              项目目录由服务端应用 id 命名：
              {parentDir.trim()
                ? `${parentDir.trim().replace(/[\\/]+$/, '')}/<appId>`
                : '<父目录>/<appId>'}
            </span>
          </label>

          <div className="flex flex-col gap-2 text-[13px]">
            <span className="font-medium text-text">模板</span>
            <div
              className="grid gap-3"
              style={{
                gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))',
              }}
            >
              {templates.map((t) => {
                const active = t.id === templateId
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTemplateId(t.id)}
                    className={[
                      'text-left px-3 py-4 rounded-[var(--qd-radius-md)] border flex flex-col gap-2',
                      active
                        ? 'border-[var(--qd-primary)] bg-[var(--qd-primary-soft)]'
                        : 'border-border bg-surface hover:border-[var(--qd-primary)]',
                    ].join(' ')}
                    aria-pressed={active}
                  >
                    <div className="text-[13px] font-medium text-text">{t.name}</div>
                    {t.description ? (
                      <div className="text-[12px] leading-4 text-text-secondary">
                        {t.description}
                      </div>
                    ) : null}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            className="h-9 px-2.5 text-[15px]"
          >
            取消
          </Button>
          <Button
            type="button"
            variant="default"
            onClick={handleSubmit}
            disabled={!canSubmit}
            className="h-9 px-2.5 text-[15px]"
          >
            创建并打开
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
