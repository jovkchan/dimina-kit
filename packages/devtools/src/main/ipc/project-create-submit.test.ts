/**
 * `projectCreate:submit` 的端到端契约。
 *
 * 真实故障（用户报的"新建提交后窗口消失、点不了别的、也没有任何请求"）：
 *  - schema 要求 `path`，而对话框只收集 `parentDir`（实际目录由主进程按
 *    `<parentDir>/<appId>` 决定，客户端拼不出来）→ 校验必然失败；
 *  - 提交走的是 `ipcMain.on`（单向），`validate` 抛错只进主进程日志，渲染层
 *    永远收不到 → 对话框已隐藏、界面卡住、没有任何请求。
 *
 * 两条不变量：
 *  1. 对话框实际发出的 `{ name, parentDir, templateId }` 必须能通过校验并转成
 *     `projectCreateSubmitted`；
 *  2. 校验失败时必须推 `projectCreateFailed`，让用户看到原因。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'

const stubs = vi.hoisted(() => {
  type AnyFn = (...args: unknown[]) => unknown
  const listeners = new Map<string, AnyFn>()
  return {
    listeners,
    reset() {
      listeners.clear()
    },
  }
})

vi.mock('electron', () => {
  type AnyFn = (...args: unknown[]) => unknown
  const ipcMain = {
    on: vi.fn((channel: string, fn: AnyFn) => {
      stubs.listeners.set(channel, fn)
    }),
    removeListener: vi.fn((channel: string) => {
      stubs.listeners.delete(channel)
    }),
    handle: vi.fn(),
    removeHandler: vi.fn(),
  }
  return { ipcMain, default: { ipcMain } }
})

import { ProjectCreateChannel } from '../../shared/ipc-channels-overlays.js'
import { registerProjectCreateIpc } from './project-create.js'

function makeDeps() {
  return {
    views: {
      showProjectCreateDialog: vi.fn(),
      hideProjectCreateDialog: vi.fn(),
    },
    notify: {
      projectCreateSubmitted: vi.fn(),
      projectCreateFailed: vi.fn(),
    },
  }
}

/** 触发一个已注册的 `ipcMain.on` 监听器（模拟渲染层 send）。 */
function emit(channel: string, ...args: unknown[]): void {
  const fn = stubs.listeners.get(channel)
  if (!fn) throw new Error(`no listener for '${channel}'`)
  fn({ sender: { id: 1 } }, ...args)
}

beforeEach(() => {
  stubs.reset()
})

describe('projectCreate:submit', () => {
  it('对话框实际发出的 { name, parentDir, templateId } 能通过校验并转成 submitted', () => {
    const deps = makeDeps()
    registerProjectCreateIpc(deps as never)

    emit(ProjectCreateChannel.Submit, {
      name: '我的小程序',
      parentDir: 'D:\\projects',
      templateId: 'blank',
    })

    expect(
      deps.notify.projectCreateSubmitted,
      '这是对话框真实发出的形状，必须走到 submitted',
    ).toHaveBeenCalledWith({
      name: '我的小程序',
      parentDir: 'D:\\projects',
      templateId: 'blank',
    })
    expect(deps.notify.projectCreateFailed).not.toHaveBeenCalled()
    expect(deps.views.hideProjectCreateDialog).toHaveBeenCalled()
  })

  it('校验失败时推 projectCreateFailed（否则界面卡住且无任何提示）', () => {
    const deps = makeDeps()
    registerProjectCreateIpc(deps as never)

    // 缺 parentDir：没有父目录就不知道建在哪。
    emit(ProjectCreateChannel.Submit, { name: 'x', templateId: 'blank' })

    expect(deps.notify.projectCreateSubmitted).not.toHaveBeenCalled()
    expect(
      deps.notify.projectCreateFailed,
      '单向 send 收不到抛错，必须显式推失败原因',
    ).toHaveBeenCalledTimes(1)
    expect(deps.notify.projectCreateFailed.mock.calls[0]![0]).toMatch(/Invalid IPC arguments/)
    // 失败也要收起对话框，否则它会一直盖在窗口上。
    expect(deps.views.hideProjectCreateDialog).toHaveBeenCalled()
  })

  it('parentDir 是相对路径时同样推失败（不能建到进程 cwd 下）', () => {
    const deps = makeDeps()
    registerProjectCreateIpc(deps as never)

    emit(ProjectCreateChannel.Submit, {
      name: 'x',
      parentDir: 'relative/dir',
      templateId: 'blank',
    })

    expect(deps.notify.projectCreateSubmitted).not.toHaveBeenCalled()
    expect(deps.notify.projectCreateFailed).toHaveBeenCalledTimes(1)
  })
})
