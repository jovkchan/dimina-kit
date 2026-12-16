import { describe, expect, it } from 'vitest'
import { parseChromiumConsoleLine } from './logcat-parser.js'

describe('parseChromiumConsoleLine', () => {
  it('keeps the full JSON payload when the render console message contains raw quotes', () => {
    const line = '[INFO:CONSOLE(42)] "[system] [render] receive msg:  {"type":"firstRender","target":"render","body":{"bridgeId":"bridge_1"}}", source:  (42)'
    expect(parseChromiumConsoleLine(line)).toEqual({
      level: 'log',
      text: '[system] [render] receive msg:  {"type":"firstRender","target":"render","body":{"bridgeId":"bridge_1"}}',
    })
  })

  it('still strips the wrapper from a plain string render log', () => {
    const line = '[INFO:CONSOLE(11)] "[system] [render] init", source: https://example.test/pageFrame.js (11)'
    expect(parseChromiumConsoleLine(line)).toEqual({
      level: 'log',
      text: '[system] [render] init',
    })
  })

  it('maps Chromium warning/error levels', () => {
    expect(parseChromiumConsoleLine('[WARNING:CONSOLE(1)] "warn", source:  (1)')?.level).toBe('warn')
    expect(parseChromiumConsoleLine('[ERROR:CONSOLE(2)] "boom", source:  (2)')?.level).toBe('error')
    expect(parseChromiumConsoleLine('not a console line')).toBeNull()
  })
})
