/**
 * Toolbar controls while the simulator lives in its OWN window.
 *
 * The dock then holds only the editor + the five debug panels, so the layout
 * presets must be relative to the EDITOR. The previous set (relative to the
 * simulator) re-inserted a simulator group into this window's tree — an empty
 * placeholder, because the simulator WCV is hosted by the other window.
 */
import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { LayoutNode, LayoutTree } from '@dimina-kit/electron-deck/layout'
import { closePanelForUser, serializeLayout } from '@dimina-kit/electron-deck/layout'
import { buildDockModel, buildDockRegistry, buildPresetDockTree } from '../layout/dock-layout'
import type { LayoutStoreApi } from '../controllers/use-layout-store'
import { LayoutDevtoolsPositionToggles, LayoutVisibilityToggles } from './layout-controls'

const KNOWN_7 = new Set(['simulator', 'editor', 'wxml', 'appdata', 'storage', 'console', 'compile'])

function panelIds(tree: LayoutTree): Set<string> {
  const ids = new Set<string>()
  const visit = (node: LayoutNode): void => {
    if (node.kind === 'tabs') {
      node.panels.forEach((id) => ids.add(id))
      return
    }
    node.children.forEach(visit)
  }
  visit(tree.root)
  return ids
}

function makeLayout(): LayoutStoreApi {
  return {
    state: {
      dockTree: null,
      simulatorAlignment: 'left',
      devtoolsPosition: 'inEditor',
      editorDevtoolsPosition: 'belowEditor',
    },
    setDockTree: () => {},
    setSimulatorAlignment: () => {},
    setDevtoolsPosition: () => {},
    setEditorDevtoolsPosition: () => {},
  }
}

function setup() {
  const model = buildDockModel(
    serializeLayout(buildPresetDockTree(375, 'left', 'inEditor')),
    375,
    KNOWN_7,
  )
  return { model, registry: buildDockRegistry(), layout: makeLayout() }
}

/**
 * The dock's real shape while detached: editor + debug only. Detaching closes
 * the simulator panel out of THIS window's tree at runtime (the WCV lives in the
 * other window), so the projection is reached by closing it — not by restoring a
 * simulator-less tree, which `buildDockModel` now heals back in on purpose.
 */
function setupEditorOnly() {
  const registry = buildDockRegistry()
  const model = buildDockModel(null, 375, KNOWN_7)
  model.apply((tree) => closePanelForUser(tree, 'simulator', registry))
  return { model, registry, layout: makeLayout() }
}

describe('toolbar presets with the simulator detached', () => {
  it('switches the position presets to the editor-relative set', () => {
    const { model, layout } = setup()
    const { getByTestId, queryByTestId } = render(
      <LayoutDevtoolsPositionToggles model={model} layout={layout} simPanelWidth={375} simDetached />,
    )

    expect(getByTestId('layout-toolbar-devtools-belowEditor')).toBeInTheDocument()
    expect(getByTestId('layout-toolbar-devtools-rightOfEditor')).toBeInTheDocument()
    expect(getByTestId('layout-toolbar-devtools-leftOfEditor')).toBeInTheDocument()
    // The simulator-relative set must not be reachable in this mode.
    expect(queryByTestId('layout-toolbar-devtools-inEditor')).toBeNull()
    expect(queryByTestId('layout-toolbar-devtools-belowSimulator')).toBeNull()
    expect(queryByTestId('layout-toolbar-devtools-rightOfSimulator')).toBeNull()
  })

  it.each([
    ['belowEditor', 'column', ['editor', 'wxml']],
    ['rightOfEditor', 'row', ['editor', 'wxml']],
    ['leftOfEditor', 'row', ['wxml', 'editor']],
  ] as const)('%s applies an editor+debug tree with NO simulator placeholder', (id, orientation, headOrder) => {
    const { model, layout } = setup()
    const { getByTestId } = render(
      <LayoutDevtoolsPositionToggles model={model} layout={layout} simPanelWidth={375} simDetached />,
    )

    fireEvent.click(getByTestId(`layout-toolbar-devtools-${id}`))

    const tree = model.get()
    expect(panelIds(tree).has('simulator'), 'no simulator may be re-inserted').toBe(false)
    expect(tree.root.kind).toBe('split')
    if (tree.root.kind === 'split') {
      expect(tree.root.orientation).toBe(orientation)
      const heads = tree.root.children.map((c) => {
        const ids: string[] = []
        const walk = (n: LayoutNode): void => {
          if (n.kind === 'tabs') { ids.push(...n.panels); return }
          n.children.forEach(walk)
        }
        walk(c)
        return ids[0]
      })
      expect(heads).toEqual(headOrder)
    }
  })

  it('keeps the simulator visibility toggle disabled (the simulator is in the other window)', () => {
    const { model, registry } = setupEditorOnly()
    const { getByTestId } = render(
      <LayoutVisibilityToggles model={model} registry={registry} simPanelWidth={375} simDetached />,
    )

    const toggle = getByTestId('layout-toolbar-toggle-simulator')
    expect(toggle).toBeDisabled()
    expect(toggle).toHaveAttribute('aria-label', '模拟器已在独立窗口中')
    expect(panelIds(model.get()).has('simulator')).toBe(false)

    fireEvent.click(toggle)
    expect(panelIds(model.get()).has('simulator'), 'a disabled click must not insert a placeholder').toBe(false)
  })

  it('keeps the simulator-relative presets when it is docked (unaffected mode)', () => {
    const { model, layout } = setup()
    const { getByTestId } = render(
      <LayoutDevtoolsPositionToggles model={model} layout={layout} simPanelWidth={375} />,
    )

    expect(getByTestId('layout-toolbar-devtools-inEditor')).toBeInTheDocument()
    expect(getByTestId('layout-toolbar-devtools-belowSimulator')).toBeInTheDocument()
    expect(getByTestId('layout-toolbar-devtools-rightOfSimulator')).toBeInTheDocument()
  })
})
