import { useCallback, useEffect } from 'react'
import type { Placement } from '@dimina-kit/view-anchor'
import { usePlacementPublisher } from '@/shared/placement-publisher-context'
import { VIEW_ID, VIEW_LAYER } from '../../../../../../shared/view-ids'
import { useDockLayoutEpoch } from '@dimina-kit/electron-deck/dock-react'
import { useNativePanelAnchor } from './use-native-panel-anchor'

// The editor is the embedded VS Code workbench: a main-process
// WebContentsView painted directly over this DOM dock body. This renderer panel
// draws NO chrome — the body is a single full-size anchor div over which the
// workbench WCV is overlaid (the workbench renders its own toolbar/tabs inside
// its WebContents, whose DOM lives in a separate process and never appears in
// the main window).
//
// This component is the SOLE workbench-WCV anchor owner. `useNativePanelAnchor`
// binds an imperative placement anchor to the body div and maps its placement
// into the screen's placement publisher (`workbench` view) → main's reconciler.
// The first non-zero bounds lazily attaches the workbench WCV (the lazy-load
// contract), so the anchor must publish a live rect as soon as the editor body
// is on screen.
//
// Under DOM-panel keepalive the body is NOT unmounted when its dock tab
// deactivates — its slot merely goes `display:none`. To collapse the WCV on
// deactivation the anchor uses `guardDisplayNone`: an IntersectionObserver
// re-fires on a `display:none` transition (invisible to ResizeObserver) and the
// resulting zero-area measure becomes a `{ visible:false }` publish. `followScroll`
// + `followGeometry` keep the WCV glued to the slot as ancestors scroll or the
// slot is moved without resizing.
export function EditorPanel() {
  const publisher = usePlacementPublisher()
  const publish = useCallback((p: Placement) => {
    publisher?.set({ viewId: VIEW_ID.workbench, placement: p, layer: VIEW_LAYER.base })
  }, [publisher])

  const { anchorRef, pulse } = useNativePanelAnchor(publish, { followScroll: true })

  // Follow a pure-translate layout reorder. A dock preset change reorders this
  // panel's slot without resizing it, so the anchor's ResizeObserver never fires
  // and the native WCV would freeze at its old position. `useDockLayoutEpoch`
  // bumps on every committed layout mutation; pulsing the anchor on that edge
  // opens the `followGeometry` RAF sentinel for a few frames AFTER React commits
  // the reorder, re-measuring the moved slot and re-publishing the rect (the
  // sentinel auto-closes once the geometry goes steady). Outside a `<DockView>`
  // the epoch is a constant 0 and this never re-fires.
  const layoutEpoch = useDockLayoutEpoch()
  useEffect(() => {
    pulse(300)
  }, [layoutEpoch, pulse])

  return <div ref={anchorRef} className="h-full w-full" data-area="editor" />
}
