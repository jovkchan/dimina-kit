import React from 'react'
import { ChevronDown, GitBranch, RotateCcw, Settings, Upload, Usb } from 'lucide-react'
import { Button } from '@/shared/components/ui/button'
import { StatusDot } from '@/shared/components/status-dot'
import { UserAvatar, useAuthUser } from '@/shared/components/user-avatar'
import { useOverlayTooltip } from '@/shared/lib/use-overlay-tooltip'
import { HEADER_H } from '@/shared/constants'
import { prepareTooltip, setGitPanelVisible, setSettingsVisible } from '@/shared/api'
import {
  getDeviceDebugStatus,
  onDeviceDebugEvent,
  toggleDeviceDebug,
} from '@/shared/api/device-debug-api'
import type { DeviceDebugStatus } from '@/shared/api/device-debug-api'
import type { LayoutModel, PanelRegistry } from '@dimina-kit/electron-deck/layout'
import {
  LayoutVisibilityToggles,
  LayoutAlignmentToggle,
  LayoutDevtoolsPositionToggles,
} from './layout-controls'
import type { LayoutStoreApi } from '../controllers/use-layout-store'

interface ProjectToolbarProps {
  compileDropdownRef: React.RefObject<HTMLDivElement | null>
  showCompilePanel: boolean
  onToggleCompilePanel: () => void
  /** Name of the selected compile mode, or 普通编译 when none is selected. */
  compileModeLabel: string
  /**
   * Gates the compile-mode button. Before main has opened this window's
   * project into a `CompileModeStore` (and this window has adopted a
   * snapshot/push from it), clicking through would surface a main-process
   * `no compile-mode store open` error instead of a usable menu. Required so
   * every caller states when the button becomes usable.
   */
  compileModesReady: boolean
  onRelaunch: () => void | Promise<void>
  compileStatus: { status: string; message: string }
  /** Dock model + registry powering the panel visibility + layout toggles. */
  dockModel: LayoutModel
  dockRegistry: PanelRegistry
  /** Layout store — drives the alignment / devtools-position preset toggles. */
  layout: LayoutStoreApi
  /** 当前设备宽度 — seeds a reopened simulator's fixed-px column. */
  simPanelWidth: number
  /** 版本控制浮层目标：当前项目（path / appId / name）。 */
  gitTarget: { dirPath: string; appId?: string; name?: string }
  /** 一键上传：暂存 → 提交（弹说明）→ 推送 → 发布。 */
  onQuickUpload?: () => void
  /** 模拟器已弹出到独立窗口：布局开关改为围绕编辑器，且模拟器相关开关停用。 */
  simDetached?: boolean
}

/**
 * Visual divider between toolbar action clusters. Mirrors the WeChat
 * DevTools header, where the compile-mode dropdown, primary actions, and
 * pane-visibility toggles sit in separate groups separated by thin rules.
 */
function ToolbarDivider() {
  return <div className="w-px h-4 bg-border mx-1" aria-hidden="true" />
}

/**
 * All button tooltips in this toolbar (here and in `layout-controls.tsx`) use
 * `useOverlayTooltip` (a dedicated tooltip overlay WebContentsView), not the
 * `ui/tooltip` Radix component and not the native `title` attribute — this
 * row sits directly above the Simulator/Editor native WebContentsViews, and
 * BOTH of those render inside the main window's own paint surface, which
 * every WCV mounted on top of it occludes (confirmed live: each was tried
 * and each silently broke every tooltip in this row). Do not re-migrate this
 * row to either.
 */
export function ProjectToolbar({
  compileDropdownRef,
  showCompilePanel,
  onToggleCompilePanel,
  compileModeLabel,
  compileModesReady,
  onRelaunch,
  compileStatus,
  dockModel,
  dockRegistry,
  layout,
  simPanelWidth,
  gitTarget,
  onQuickUpload,
  simDetached = false,
}: ProjectToolbarProps) {
  React.useEffect(() => {
    prepareTooltip()
  }, [])

  const [deviceDebug, setDeviceDebug] = React.useState<DeviceDebugStatus | null>(null)
  const [deviceDebugBusy, setDeviceDebugBusy] = React.useState(false)
  const deviceDebugRunning = deviceDebug?.running === true

  React.useEffect(() => {
    let alive = true
    getDeviceDebugStatus()
      .then((status) => {
        if (alive) setDeviceDebug(status)
      })
      .catch(() => {})
    const off = onDeviceDebugEvent((event) => {
      if (event.type === 'status') setDeviceDebug(event.status)
    })
    return () => {
      alive = false
      off()
    }
  }, [])

  async function handleToggleDeviceDebug() {
    if (deviceDebugBusy || !gitTarget.appId) return
    setDeviceDebugBusy(true)
    try {
      const status = await toggleDeviceDebug({
        dirPath: gitTarget.dirPath,
        appId: gitTarget.appId,
        ...(gitTarget.name ? { name: gitTarget.name } : {}),
      })
      setDeviceDebug(status)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setDeviceDebug({ running: false, phase: 'error', message, error: message })
    } finally {
      setDeviceDebugBusy(false)
    }
  }

  const deviceDebugTooltipLabel = deviceDebugRunning
    ? `真机调试：${deviceDebug?.message || '运行中'}（点击停止）`
    : deviceDebug?.phase === 'error' && deviceDebug.error
      ? `真机调试（上次失败：${deviceDebug.error}）`
      : '真机调试'
  const deviceDebugTooltip = useOverlayTooltip(deviceDebugTooltipLabel)
  const relaunchTooltip = useOverlayTooltip('重新编译')
  const settingsTooltip = useOverlayTooltip('设置')
  const gitTooltip = useOverlayTooltip('版本控制')
  const quickUploadTooltip = useOverlayTooltip('上传并发布')
  const user = useAuthUser()
  return (
    <div className="flex flex-col shrink-0">
      <div
        className="flex items-center gap-1.5 px-2.5 bg-surface-2 border-b border-border shrink-0"
        style={{ height: HEADER_H }}
      >
        {/* Cluster 1: Compile-mode dropdown.
            The dropdown surface itself is a main-process popover
            (showPopover from @/shared/api). Clicking the button toggles it;
            the popover lists 普通编译 plus the project's named modes and
            owns their editing.

            No tooltip: the button already shows the selected mode's name,
            and a tooltip would only repeat it. Disabled until
            compileModesReady: before main has opened this project's
            CompileModeStore, the popover's Show would hit
            `no compile-mode store open` instead of a usable menu. */}
        <div ref={compileDropdownRef as React.Ref<HTMLDivElement>}>
          <Button
            variant="toolbar"
            onClick={onToggleCompilePanel}
            disabled={!compileModesReady}
            data-active={showCompilePanel ? 'true' : 'false'}
            // The button's accessible name is the selected mode's own name, so
            // it changes as the user switches modes; this gives it a stable
            // handle that doesn't depend on which mode is selected.
            data-testid="compile-mode-button"
            className="h-7 gap-0.5 pl-2 pr-1.5 text-[13px] text-text-secondary max-w-40"
          >
            <span className="truncate">{compileModeLabel}</span>
            <ChevronDown className="size-3.5 shrink-0" />
          </Button>
        </div>

        <ToolbarDivider />

        {/* Cluster 2: Primary compile actions. Keep just the icon-button
            cluster compact. */}
        <Button
          variant="toolbar"
          size="icon"
          className="size-7 rounded-[var(--qd-radius-md)]"
          onClick={() => {
            void onRelaunch()
          }}
          disabled={compileStatus.status === 'compiling'}
          aria-label="重新编译"
          {...relaunchTooltip}
        >
          <RotateCcw className="size-3.5" />
        </Button>

        <div className="flex items-center gap-1.5 px-1.5 shrink-0">
          <StatusDot status={compileStatus.status} />
          <span data-testid="compile-status-message" className="text-[12px] text-text-secondary max-w-28 truncate">
            {compileStatus.message}
          </span>
        </div>

        <div className="flex-1 min-w-2" />

        {/* 真机调试开关：打开独立调试窗口并启动 ADB/WS 调试会话，再次点击停止。 */}
        <Button
          variant="toolbar"
          size="sm"
          className="h-7 gap-1 px-2 text-[12px]"
          onClick={() => {
            void handleToggleDeviceDebug()
          }}
          disabled={deviceDebugBusy || (!deviceDebugRunning && !gitTarget.appId)}
          data-active={deviceDebugRunning ? 'true' : 'false'}
          aria-label="真机调试"
          data-testid="device-debug-toggle"
          {...deviceDebugTooltip}
        >
          <Usb className="size-3.5" />
          <span>{deviceDebugBusy ? '连接中' : deviceDebugRunning ? '停止调试' : '真机调试'}</span>
        </Button>

        <ToolbarDivider />

        {/* Panel visibility toggles (模拟器 / 编辑器 / 调试器). The dock
            (<DockView>) owns arrangement (drag a tab to re-dock; × to hide);
            these restore the one-click show/hide affordance — hiding closes the
            panel out of the tree, showing re-inserts it at its default position. */}
        <LayoutVisibilityToggles
          model={dockModel}
          registry={dockRegistry}
          simPanelWidth={simPanelWidth}
          simDetached={simDetached}
        />

        {/* Simulator left/right alignment only means something while the
            simulator is in THIS window's dock. While it is detached the preset
            axis switches to the editor, and a simulator-relative rebuild would
            re-insert an empty placeholder. */}
        {!simDetached && (
          <>
            <ToolbarDivider />
            <LayoutAlignmentToggle model={dockModel} layout={layout} simPanelWidth={simPanelWidth} />
          </>
        )}

        <ToolbarDivider />

        {/* Devtools/debug region position presets. Simulator-relative while it is
            docked; editor-relative while it is detached. */}
        <LayoutDevtoolsPositionToggles
          model={dockModel}
          layout={layout}
          simPanelWidth={simPanelWidth}
          simDetached={simDetached}
        />

        <ToolbarDivider />

        {/* 版本控制浮层：点开后从工具栏那行往下展开（不可拖动，关闭即消失）。 */}
        <Button
          variant="toolbar"
          size="icon"
          className="size-7 rounded-[var(--qd-radius-md)]"
          onClick={() => {
            void setGitPanelVisible(true, gitTarget)
          }}
          aria-label="版本控制"
          data-testid="layout-toolbar-toggle-git"
          {...gitTooltip}
        >
          <GitBranch className="size-3.5" />
        </Button>

        {/* 一键上传：暂存 → 提交（弹说明）→ 推送 → 发布（打 tag + 触发编译）。
            改完代码不用打开版本控制面板，一步交上去。 */}
        <Button
          variant="toolbar"
          size="icon"
          className="size-7 rounded-[var(--qd-radius-md)]"
          onClick={onQuickUpload}
          disabled={!onQuickUpload}
          aria-label="上传并发布"
          data-testid="layout-toolbar-quick-upload"
          {...quickUploadTooltip}
        >
          <Upload className="size-3.5" />
        </Button>

        <ToolbarDivider />

        {/* Settings entry point. Stateless open-only: the embedded
            project-settings overlay owns its own close path, so the button
            always sends `true` (a toggle could not observe the overlay's
            real state and would desync). */}
        <Button
          variant="toolbar"
          size="icon"
          className="size-7 rounded-[var(--qd-radius-md)]"
          onClick={() => {
            void setSettingsVisible(true)
          }}
          aria-label="设置"
          {...settingsTooltip}
        >
          <Settings className="size-3.5" />
        </Button>

        {/* 当前登录用户。与项目列表侧边栏底部是同一个账号（主进程单例），
            这里只做展示，不提供退出入口 —— 退出属于应用级操作，留在列表窗口。 */}
        {user && (
          <div
            className="ml-1 flex items-center"
            title={`${user.nickName || user.userName}`}
            aria-label={`当前用户 ${user.nickName || user.userName}`}
          >
            <UserAvatar user={user} size={24} />
          </div>
        )}
      </div>
    </div>
  )
}
