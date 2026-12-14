import React, { useState, useEffect, useRef } from 'react'
import { Switch } from '@/shared/components/ui/switch'
import { SettingsTabBar } from '@/shared/components/settings-tab-bar'
import { COPY_FEEDBACK_TIMEOUT_MS } from '@/shared/constants'
import {
  emitProjectSettingsChanged,
  getProjectOwner,
  onSettingsInit,
  notifyOverlayReady,
  setSettingsVisible,
} from '@/shared/api'
import type { ProjectInfo, ProjectOwnerResult } from '@/shared/api'

const TABS = [
  { id: 'local', label: '本地设置' },
  { id: 'project', label: '项目配置' },
] as const

type TabId = (typeof TABS)[number]['id']

const TYPE_LABELS: Record<ProjectInfo['type'], string> = {
  miniprogram: '小程序',
  minigame: '小游戏',
}

/** One read-only fact row. `copyable` adds a copy button for the value. */
function InfoRow({
  label,
  value,
  title,
  copyable,
  copied,
  onCopy,
}: {
  label: string
  value: string
  title?: string
  copyable?: boolean
  copied?: boolean
  onCopy?: () => void
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 border-b border-border">
      <span className="text-[12px] text-text-secondary shrink-0">{label}</span>
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="text-[12px] text-text truncate" title={title ?? value}>
          {value}
        </span>
        {copyable && (
          <button
            type="button"
            onClick={onCopy}
            aria-label={`复制${label}`}
            title={copied ? '已复制' : '复制'}
            className="shrink-0 px-1.5 py-0.5 rounded text-[10px] border border-border text-text-dim hover:text-text hover:border-text-dim transition-colors"
          >
            {copied ? '已复制' : '复制'}
          </button>
        )}
      </div>
    </div>
  )
}

/** Human-readable owner line, or why it is unknown. */
function describeOwner(owner: ProjectOwnerResult | null): string {
  if (!owner) return '查询中…'
  if (owner.owner) {
    const name = owner.owner.nickName?.trim() || owner.owner.userName
    return owner.owner.isCurrentUser ? `${name}（我）` : name
  }
  switch (owner.reason) {
    case 'no-appid':
      return '未配置 AppID'
    case 'not-logged-in':
      return '未登录，无法查询'
    case 'not-owner':
      return '不属于当前账号'
    case 'lookup-failed':
      return '查询失败'
    default:
      return '未知'
  }
}

export default function Settings() {
  const [activeTab, setActiveTab] = useState<TabId>('local')
  const [projectPath, setProjectPath] = useState('')
  const [projectInfo, setProjectInfo] = useState<ProjectInfo | null>(null)
  const [projectSettings, setProjectSettings] = useState({
    uploadWithSourceMap: false,
  })
  const [copiedField, setCopiedField] = useState<string | null>(null)
  const [owner, setOwner] = useState<ProjectOwnerResult | null>(null)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    const off = onSettingsInit((data) => {
      setProjectPath(data.projectPath)
      setProjectInfo(data.projectInfo ?? null)
      setProjectSettings({
        uploadWithSourceMap: !!data.projectSettings?.uploadWithSourceMap,
      })
      setOwner(null)
      // Resolved on demand: it needs a server round trip, and the answer is
      // only meaningful once the project's appId is known.
      if (data.projectInfo?.appId) {
        void getProjectOwner().then(setOwner).catch(() => setOwner(null))
      }
    })
    notifyOverlayReady()
    return off
  }, [])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  async function copyValue(field: string, value: string) {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      setCopiedField(field)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(
        () => setCopiedField(null),
        COPY_FEEDBACK_TIMEOUT_MS,
      )
    } catch {
      setCopiedField(null)
    }
  }

  function updateProjectSettings(patch: Partial<typeof projectSettings>) {
    const next = { ...projectSettings, ...patch }
    setProjectSettings(next)
    emitProjectSettingsChanged(next)
  }

  function renderCheckItem(
    label: string,
    checked: boolean,
    onChange: (checked: boolean) => void
  ) {
    return (
      <label className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-[var(--qd-radius-md)] border border-border bg-bg cursor-pointer">
        <span className="text-[12px] text-text">{label}</span>
        <Switch checked={checked} onCheckedChange={onChange} />
      </label>
    )
  }

  return (
    // The view spans the whole content area; this transparent backdrop catches a
    // click OUTSIDE the panel and closes the overlay. The opaque panel below
    // stops propagation so interacting with its controls never self-closes.
    <div
      data-testid="settings-backdrop"
      className="fixed inset-0"
      onClick={() => void setSettingsVisible(false)}
    >
    <div
      data-testid="settings-panel"
      className="fixed top-0 right-0 h-full w-[320px] flex flex-col bg-surface text-text border-l border-border shadow-[0_8px_24px_var(--color-overlay-heavy)]"
      onClick={(e) => e.stopPropagation()}
    >
      <SettingsTabBar tabs={TABS} activeTab={activeTab} onTabChange={setActiveTab} />

      <div className="flex-1 overflow-y-auto p-4">
        {activeTab === 'local' && (
          <div className="space-y-3">
            <div className="text-[12px] text-text-secondary">本地设置</div>
            {renderCheckItem(
              '上传时启用 Sourcemap',
              projectSettings.uploadWithSourceMap,
              (checked) => updateProjectSettings({ uploadWithSourceMap: checked })
            )}
          </div>
        )}
        {activeTab === 'project' && (
          <div className="space-y-4">
            {!projectPath ? (
              <div className="text-[12px] text-text-dim py-4">未打开项目</div>
            ) : (
              <>
                <div className="space-y-0">
                  <InfoRow
                    label="AppID"
                    value={projectInfo?.appId ?? '未配置'}
                    copyable={!!projectInfo?.appId}
                    copied={copiedField === 'appId'}
                    onCopy={() => void copyValue('appId', projectInfo?.appId ?? '')}
                  />
                  <InfoRow label="项目名称" value={projectInfo?.name ?? ''} />
                  <InfoRow
                    label="负责人"
                    value={describeOwner(owner)}
                    title={owner?.owner?.deptName || undefined}
                  />
                  <InfoRow
                    label="项目类型"
                    value={projectInfo ? TYPE_LABELS[projectInfo.type] : ''}
                  />
                  <InfoRow
                    label="页面数量"
                    value={projectInfo ? String(projectInfo.pageCount) : ''}
                  />
                  <InfoRow
                    label="启动页面"
                    value={projectInfo?.entryPagePath || '未配置'}
                    copyable={!!projectInfo?.entryPagePath}
                    copied={copiedField === 'entryPagePath'}
                    onCopy={() => void copyValue('entryPagePath', projectInfo?.entryPagePath ?? '')}
                  />
                  {projectInfo?.miniprogramRoot && (
                    <InfoRow label="小程序根目录" value={projectInfo.miniprogramRoot} />
                  )}
                  <InfoRow
                    label="本地目录"
                    value={projectPath}
                    copyable
                    copied={copiedField === 'path'}
                    onCopy={() => void copyValue('path', projectPath)}
                  />
                </div>

                {/* 启动页面 / scene are NOT edited here: the compile-mode dropdown
                    owns them, and a second editor of the same state would silently
                    write a configuration no mode in the list describes. */}
              </>
            )}
          </div>
        )}
      </div>
    </div>
    </div>
  )
}
