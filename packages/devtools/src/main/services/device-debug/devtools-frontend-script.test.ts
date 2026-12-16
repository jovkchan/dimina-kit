import { afterEach, describe, expect, it, vi } from 'vitest'
import { CONFIGURE_EMBEDDED_DEVTOOLS_SCRIPT } from './devtools-frontend-script.js'

function screencastButton(className: string, onClick: () => void) {
  return {
    tagName: 'BUTTON',
    className,
    getAttribute: (name: string) => (name === 'title' ? 'Toggle screencast' : ''),
    click: onClick,
  }
}

function installDevtoolsStubs(className: string) {
  const shownPanels: string[] = []
  let clicks = 0
  const button = screencastButton(className, () => {
    clicks += 1
  })
  const host = {
    tagName: 'DIV',
    className: '',
    getAttribute: () => '',
    shadowRoot: { querySelectorAll: () => [button] },
  }
  vi.stubGlobal('document', { querySelectorAll: () => [host] })
  vi.stubGlobal('window', {
    EUI: {
      InspectorView: {
        InspectorView: {
          instance: () => ({ showPanel: (panel: string) => shownPanels.push(panel) }),
        },
      },
    },
  })
  return {
    shownPanels,
    clicks: () => clicks,
  }
}

describe('CONFIGURE_EMBEDDED_DEVTOOLS_SCRIPT', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('selects Elements and turns an enabled screencast off through shadow roots', () => {
    const stub = installDevtoolsStubs('icon only-icon primary-toggle toggled')

    new Function(CONFIGURE_EMBEDDED_DEVTOOLS_SCRIPT)()

    expect(stub.shownPanels).toEqual(['elements'])
    expect(stub.clicks()).toBe(1)
  })

  it('leaves an already disabled screencast untouched', () => {
    const stub = installDevtoolsStubs('icon only-icon primary-toggle')

    new Function(CONFIGURE_EMBEDDED_DEVTOOLS_SCRIPT)()

    expect(stub.shownPanels).toEqual(['elements'])
    expect(stub.clicks()).toBe(0)
  })
})
