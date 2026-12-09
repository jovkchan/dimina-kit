import ReactDOM from 'react-dom/client'
import '../../design.css'
import { GitPanel } from '../../modules/main/features/project-runtime/components/git-panel'
import { setGitPanelVisible } from '@/shared/api'

/**
 * 版本控制浮层的入口页。
 *
 * 窗口铺满父窗口内容区，页面里画两层：
 *  - 遮罩（半透明，点击即关闭）—— 盖住编辑器/模拟器这些原生 WCV；
 *  - 面板（高度 90%，从上方滑入，无圆角）。
 *
 * `dirPath` / `appId` 由主进程通过查询串下发；头部（版本控制 + 动作条 + 关闭）由
 * `GitPanel` 自己渲染成一行。
 */
const params = new URLSearchParams(window.location.search)
const dirPath = params.get('dirPath') ?? ''
const appId = params.get('appId') ?? undefined

function closePanel() {
  // 两条路：通知主进程关窗口（清理实例/信任集合），并直接关自己兜底 ——
  // 浮层是独立 BrowserWindow，页面自己关自己一定成功。
  void setGitPanelVisible(false)
  window.close()
}

function GitPanelShell() {
  return (
    <div className="relative h-full">
      {/* 遮罩：点击关闭。面板之外的区域都归它。 */}
      <button
        type="button"
        aria-label="关闭版本控制"
        data-testid="git-panel-backdrop"
        onClick={closePanel}
        className="absolute inset-0 cursor-default bg-[var(--color-overlay)]"
      />
      <div
        className="git-panel-sheet relative flex flex-col overflow-hidden border-b border-border bg-bg shadow-[var(--qd-shadow-lg)]"
        style={{ height: '100%' }}
      >
        <GitPanel dirPath={dirPath} appId={appId} heading="版本控制" onClose={closePanel} />
      </div>
    </div>
  )
}

// Esc 关闭：浮层没有系统标题栏，键盘是唯一的退出捷径。
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closePanel()
})

ReactDOM.createRoot(document.getElementById('root')!).render(<GitPanelShell />)
