import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    commandLine: { getSwitchValue: vi.fn(() => ''), hasSwitch: vi.fn(() => false), appendSwitch: vi.fn() },
    getPath: vi.fn(() => '/tmp/userdata'),
    setPath: vi.fn(),
    setName: vi.fn(),
    getLocale: vi.fn(() => 'zh-CN'),
  },
  protocol: { registerSchemesAsPrivileged: vi.fn() },
  default: {},
}))

describe('suppressEpipe', () => {
  it('ignores EPIPE on each stream once and keeps other stream errors audible', async () => {
    const { suppressEpipe } = await import('./bootstrap.js')
    const stream = new EventEmitter() as unknown as NodeJS.WriteStream
    suppressEpipe([stream])
    suppressEpipe([stream])
    expect(stream.listenerCount('error')).toBe(1)

    expect(() => stream.emit('error', Object.assign(new Error('broken pipe'), { code: 'EPIPE' }))).not.toThrow()
    expect(() => stream.emit('error', new Error('boom'))).toThrow('boom')
  })
})
