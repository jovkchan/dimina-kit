/**
 * Ownership of the shared placement entry across a dock-driven remount.
 *
 * Real repro: hide the simulator, then the debugger. The dock tree loses its
 * split (the root collapses into the editor's own group), so `DockView` mounts a
 * new `GroupView` where a `SplitView` used to be and React replaces the
 * EditorPanel subtree within ONE commit. The commit order is: detach the old
 * element's ref → attach the successor's (its anchor publishes `{visible:true}`)
 * → run the old instance's passive effect cleanup. That cleanup used to call
 * `publisher.remove('workbench')`, deleting the successor's LIVE entry, so main
 * detached the workbench WebContentsView and the editor stayed blank until an
 * unrelated geometry change re-published it.
 *
 * The invariant pinned here: a panel instance may publish its own placement
 * (visible / hidden) but must never DELETE the screen-level entry; releasing the
 * table is the screen publisher's `dispose()`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import type { Placement } from '@dimina-kit/view-anchor'
import type { PlacementPublisher } from '@dimina-kit/electron-deck/client'
import { PlacementPublisherContext } from '@/shared/placement-publisher-context'
import { VIEW_ID } from '../../../../../../shared/view-ids'

interface AnchorOpts {
  visible: boolean
  publish: (placement: Placement) => void
}

const anchorCalls = vi.hoisted(
  () => [] as Array<{ el: HTMLElement; opts: AnchorOpts; handle: { update: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn>; pulse: ReturnType<typeof vi.fn> } }>,
)

vi.mock('@dimina-kit/view-anchor', () => ({
  createPlacementAnchor: (el: HTMLElement, opts: AnchorOpts) => {
    const handle = {
      // A real anchor re-publishes synchronously on `update`; only the
      // hidden level is observable here (jsdom has no layout to measure).
      update: vi.fn((next: AnchorOpts) => {
        if (!next.visible) next.publish({ visible: false })
      }),
      dispose: vi.fn(),
      pulse: vi.fn(),
    }
    anchorCalls.push({ el, opts, handle })
    // The real anchor publishes its first measurement synchronously on create.
    opts.publish({ visible: true, bounds: { x: 0, y: 0, width: 100, height: 100 } })
    return handle
  },
}))

import { EditorPanel } from './editor-panel'

type Event = { type: 'set'; viewId: string; visible: boolean } | { type: 'remove'; viewId: string }

const events: Event[] = []
const publisherMock = {
  set: vi.fn((view: { viewId: string; placement: Placement }) => {
    events.push({ type: 'set', viewId: view.viewId, visible: view.placement.visible })
  }),
  remove: vi.fn((viewId: string) => {
    events.push({ type: 'remove', viewId })
  }),
  dispose: vi.fn(),
}
const publisher = publisherMock as unknown as PlacementPublisher<{ zoom?: number }>

/**
 * Same position in the tree, different element TYPE — React unmounts the old
 * subtree and mounts a new one in a single commit, exactly like the dock does
 * when the editor's parent changes from a split to a bare group.
 */
function Host({ variant }: { variant: 1 | 2 }) {
  return variant === 1 ? <div><EditorPanel /></div> : <section><EditorPanel /></section>
}

function renderHost(variant: 1 | 2) {
  return (
    <PlacementPublisherContext.Provider value={publisher}>
      <Host variant={variant} />
    </PlacementPublisherContext.Provider>
  )
}

beforeEach(() => {
  cleanup()
  anchorCalls.length = 0
  events.length = 0
  publisherMock.set.mockClear()
  publisherMock.remove.mockClear()
})

describe('EditorPanel placement ownership', () => {
  it('keeps the successor placement when the dock replaces the editor subtree in one commit', () => {
    const { rerender } = render(renderHost(1))
    expect(anchorCalls).toHaveLength(1)
    events.length = 0

    rerender(renderHost(2))

    // The successor mounted and published its rect during the commit.
    expect(anchorCalls).toHaveLength(2)
    expect(events.at(-1)).toEqual({ type: 'set', viewId: VIEW_ID.workbench, visible: true })
    // The OUTGOING instance's passive cleanup ran after that publish — it must
    // not delete the live entry.
    expect(events.filter((e) => e.type === 'remove')).toEqual([])

    const oldHandle = anchorCalls[0]!.handle
    // The outgoing instance still cleans up its OWN anchor.
    expect(oldHandle.dispose).toHaveBeenCalled()
  })

  it('publishes the hidden level on a real unmount and leaves the entry to the screen publisher', () => {
    const { unmount } = render(renderHost(1))
    events.length = 0

    unmount()

    // Detaching the element publishes hidden → main detaches the WCV.
    expect(events).toEqual([{ type: 'set', viewId: VIEW_ID.workbench, visible: false }])
    expect(publisherMock.remove).not.toHaveBeenCalled()
  })
})
