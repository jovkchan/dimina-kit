import { useCallback, useEffect, useRef } from 'react'
import { createPlacementAnchor } from '@dimina-kit/view-anchor'
import type { Placement, PlacementAnchorHandle } from '@dimina-kit/view-anchor'

export interface NativePanelAnchor {
  /** Ref callback for the panel's anchor div. */
  anchorRef: (el: HTMLDivElement | null) => void
  /** Re-publish immediately (for state that rides in the publish closure). */
  refresh: () => void
  /** Re-measure across a pure-translate layout reorder (no resize event). */
  pulse: (durationMs?: number) => void
}

/**
 * Placement-anchor lifecycle for a dock panel that owns a native
 * WebContentsView painted over its DOM body (the simulator and the workbench
 * editor).
 *
 * The panel's desired placement lives in the SCREEN's shared publisher, keyed by
 * view id. That table has exactly one authority: a dock layout mutation can
 * replace a panel's subtree within ONE commit (hiding the debugger while the
 * simulator is hidden collapses the root split into the editor's group; a
 * `wrapRoot`/preset rebuild re-creates the simulator group). React then detaches
 * the old element's ref, attaches the successor's — whose anchor publishes
 * `{visible:true}` — and only afterwards runs this component's passive cleanup.
 * So nothing in the lifecycle may DELETE the shared entry: a stale
 * `publisher.remove(viewId)` there would drop the successor's live placement and
 * main would detach the WCV (a blank panel until some later geometry change
 * re-publishes). Ownership therefore transfers with the ELEMENT:
 *
 *  - ref → `null`: publish `{visible:false}` then dispose. This runs before any
 *    successor's visible publish, so it is the only safe "hide on unmount".
 *  - ref → another element: dispose and rebind without a hidden flash.
 *  - component unmount: dispose only. The screen's `publisher.dispose()` flushes
 *    the final empty snapshot when the whole screen goes away.
 */
export function useNativePanelAnchor(
  publish: (placement: Placement) => void,
  { followScroll = false }: { followScroll?: boolean } = {},
): NativePanelAnchor {
  const handleRef = useRef<PlacementAnchorHandle | null>(null)

  const create = useCallback(
    (el: HTMLDivElement): PlacementAnchorHandle =>
      createPlacementAnchor(el, {
        visible: true,
        guardDisplayNone: true,
        followScroll,
        followGeometry: true,
        publish,
      }),
    [followScroll, publish],
  )

  const anchorRef = useCallback(
    (el: HTMLDivElement | null) => {
      const existing = handleRef.current
      if (existing) {
        if (el) {
          // Swapping to another live element: dispose without a hidden publish —
          // the new anchor publishes its real rect immediately below.
          existing.dispose()
          handleRef.current = create(el)
        } else {
          // Element detached: collapse the native view before disposing. Ordered
          // before a remount's visible publish (React detaches old refs first),
          // so it can never hide a successor.
          existing.update({ visible: false, publish })
          existing.dispose()
          handleRef.current = null
        }
        return
      }
      if (el) handleRef.current = create(el)
    },
    [create, publish],
  )

  const refresh = useCallback(() => {
    handleRef.current?.update({ visible: true, publish })
  }, [publish])

  const pulse = useCallback((durationMs?: number) => {
    handleRef.current?.pulse(durationMs)
  }, [])

  useEffect(() => {
    return () => {
      handleRef.current?.dispose()
      handleRef.current = null
    }
  }, [])

  return { anchorRef, refresh, pulse }
}
