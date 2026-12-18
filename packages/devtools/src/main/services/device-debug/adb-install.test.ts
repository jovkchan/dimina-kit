import { beforeEach, describe, expect, it, vi } from 'vitest'

const execFileMock = vi.hoisted(() => vi.fn())

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  const patched = { ...actual, execFile: execFileMock }
  return { ...patched, default: patched }
})

import { disableWebViewMultiprocess, installBaseApk } from './adb.js'

let psCalls = 0

beforeEach(() => {
  execFileMock.mockReset()
  psCalls = 0
  execFileMock.mockImplementation(
    (
      _file: string,
      args: string[],
      _options: unknown,
      callback: (error: Error | null, stdout: string, stderr: string) => void,
    ) => {
      if (args.includes('dumpsys')) {
        callback(
          null,
          '    app=ProcessRecord{26ccb65 3491:com.android.webview:sandboxed_process0/u0a125i0}\n',
          '',
        )
        return
      }
      if (args.includes('ps')) {
        psCalls += 1
        callback(null, psCalls === 1 ? 'PID\n3491\n' : 'PID\n123\n', '')
        return
      }
      callback(null, args.includes('install') ? 'Success\n' : '', '')
    },
  )
})

describe('installBaseApk', () => {
  it('waits for the stopped base renderer to exit before replacing its APK', async () => {
    await installBaseApk('adb', 'serial-1', 'C:\\tmp\\mpsdebug.apk')

    expect(execFileMock.mock.calls.map((call) => call[1])).toEqual([
      ['-s', 'serial-1', 'shell', 'dumpsys', 'activity', 'services', 'com.jinyi.mpsdebug'],
      ['-s', 'serial-1', 'shell', 'am', 'force-stop', 'com.jinyi.mpsdebug'],
      ['-s', 'serial-1', 'shell', 'ps', '-A', '-o', 'PID'],
      ['-s', 'serial-1', 'shell', 'ps', '-A', '-o', 'PID'],
      ['-s', 'serial-1', 'install', '-r', 'C:\\tmp\\mpsdebug.apk'],
    ])
    expect(psCalls).toBe(2)
  })
})

describe('disableWebViewMultiprocess', () => {
  it('reports success when the device switches WebView to single-process mode', async () => {
    execFileMock.mockImplementationOnce(
      (
        _file: string,
        _args: string[],
        _options: unknown,
        callback: (error: Error | null, stdout: string, stderr: string) => void,
      ) => {
        callback(null, 'Success\n', '')
      },
    )

    expect(await disableWebViewMultiprocess('adb', 'serial-1')).toBe(true)
    expect(execFileMock.mock.calls[0]?.[1]).toEqual([
      '-s',
      'serial-1',
      'shell',
      'cmd',
      'webviewupdate',
      'disable-multiprocess',
    ])
  })

  it('continues when the device does not expose the webviewupdate command', async () => {
    execFileMock.mockImplementationOnce(
      (
        _file: string,
        _args: string[],
        _options: unknown,
        callback: (error: Error | null, stdout: string, stderr: string) => void,
      ) => {
        callback(new Error('cmd: not found'), '', 'cmd: not found')
      },
    )

    expect(await disableWebViewMultiprocess('adb', 'serial-1')).toBe(false)
  })
})
