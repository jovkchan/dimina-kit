import { useEffect, useState } from 'react'
import ReactDOM from 'react-dom/client'
import '../../design.css'
import { SimulatorPanel } from '@/modules/main/features/project-runtime/components/simulator-panel'
import { PlacementPublisherContext } from '@/shared/placement-publisher-context'
import type { PlacementPublisher } from '@dimina-kit/electron-deck/client'
import type { Placement } from '@dimina-kit/view-anchor'
import { findDevice } from '@devicekit/devices'
import { DEFAULT_SIMULATOR_DEVICE } from '@/shared/lib/default-simulator-device'
import type { ZoomSetting } from '@/shared/constants'
import {
  getSimulatorCurrentPage,
  getSimulatorToolbarState,
  onSimulatorCurrentPage,
  onSimulatorToolbarState,
  openInternalDevtools,
  setSimulatorDetached,
  setSimulatorDetachedBounds,
  setSimulatorOrientation,
  setSimulatorZoom,
  showDevicePicker,
  type SimulatorToolbarState,
} from '@/shared/api'

/**
 * 模拟器独立窗口的完整面板。
 *
 * 复用主窗口那份 `SimulatorPanel`（工具栏 + 设备区 + 底部路径栏），所以弹出后
 * 看到的是**完整**的模拟器界面，而不是一个光秃秃的设备。
 *
 * 设备区本身是空的占位 —— 真正的模拟器是主进程的 WebContentsView，由
 * `native-simulator-view.ts` 搬进这个窗口并铺在占位区上。这里只负责把占位区
 * 的矩形量出来、通过 placement 通道告诉主进程。
 *
 * 状态（设备 / 方向 / 缩放）由主进程推送，与主窗口工具栏共用一份。
 */
export default function SimulatorWindowApp() {
  const [state, setState] = useState<SimulatorToolbarState | null>(null)
  const [currentPage, setCurrentPage] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let alive = true
    getSimulatorToolbarState().then((s) => { if (alive) setState(s) }).catch(() => {})
    const off = onSimulatorToolbarState((s) => setState(s))
    return () => { alive = false; off() }
  }, [])

  // 底部路径栏要显示当前页面 —— 主进程在页面栈变化时推送。
  // 刚打开时先主动读一次：本窗口没有启动 URL 可以播种，只等推送会让路径栏
  // 空着，直到用户操作触发下一次导航。
  useEffect(() => {
    let alive = true
    getSimulatorCurrentPage().then((route) => { if (alive && route) setCurrentPage(route) }).catch(() => {})
    const off = onSimulatorCurrentPage(setCurrentPage)
    return () => { alive = false; off() }
  }, [])

  // 这个窗口里的 placement 发布器：把设备区矩形发给主进程，主进程据此
  // 摆放模拟器 WCV。独立窗口的坐标系就是它自己的内容区，所以直接透传。
  const publisher = {
    set(entry: { viewId: string; placement: Placement; layer: number; extra?: { zoom?: number } }) {
      if (!entry.placement.visible) return
      const b = entry.placement.bounds
      // Carry the zoom the panel derived from THIS window's device region (the
      // main-window reconcile path that normally applies it is skipped while
      // the simulator is detached).
      void setSimulatorDetachedBounds({ x: b.x, y: b.y, width: b.width, height: b.height, zoom: entry.extra?.zoom })
    },
    remove() {},
    dispose() {},
  } as unknown as PlacementPublisher<{ zoom?: number }>

  if (!state) {
    return <div className="h-full bg-sim-bg" />
  }

  const device = findDevice(state.deviceName) ?? DEFAULT_SIMULATOR_DEVICE

  return (
    <PlacementPublisherContext.Provider value={publisher}>
      <SimulatorPanel
        device={device}
        orientation={state.orientation}
        zoom={state.zoom as ZoomSetting}
        onOpenDevicePicker={() => showDevicePicker({ deviceName: state.deviceName })}
        onOrientationChange={(o) => { void setSimulatorOrientation(o) }}
        onZoomChange={(e) => {
          const v = e.target.value
          void setSimulatorZoom((v === 'auto' ? 'auto' : Number(v)) as ZoomSetting)
        }}
        detached
        onToggleDetached={() => { void setSimulatorDetached(false) }}
        onOpenInternalDevtools={() => { void openInternalDevtools() }}
        compileStatus={{ status: 'ready', message: '' }}
        currentPage={currentPage}
        copied={copied}
        onCopyPagePath={() => {
          if (!currentPage) return
          void navigator.clipboard.writeText(currentPage)
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1200)
        }}
      />
    </PlacementPublisherContext.Provider>
  )
}

ReactDOM.createRoot(document.getElementById('root')!).render(<SimulatorWindowApp />)
