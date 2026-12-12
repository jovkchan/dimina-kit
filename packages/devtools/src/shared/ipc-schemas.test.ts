/**
 * SimulatorSetDeviceInfoSchema against the @devicekit/devices-driven
 * NativeDeviceInfo contract: `notchType` is gone, `device` is an optional
 * lookup key into the devices table, `orientation`/`platform` are closed
 * enums.
 */
import { describe, it, expect } from 'vitest'
import { DEVICE_NAMES } from '@devicekit/devices'
import { ProjectCreateSubmitSchema, SimulatorSetDeviceInfoSchema } from './ipc-schemas'

function basePayload(overrides: Record<string, unknown> = {}) {
  return {
    device: DEVICE_NAMES.HUAWEI_Mate_60_Pro,
    brand: 'HUAWEI',
    model: 'Mate 60 Pro',
    system: 'HarmonyOS 4.0',
    platform: 'harmony',
    orientation: 'portrait',
    pixelRatio: 3,
    screenWidth: 393,
    screenHeight: 852,
    statusBarHeight: 36,
    safeAreaInsets: { top: 36, right: 0, bottom: 0, left: 0 },
    ...overrides,
  }
}

describe('SimulatorSetDeviceInfoSchema', () => {
  it('accepts a device/orientation/harmony payload with no notchType', () => {
    const result = SimulatorSetDeviceInfoSchema.safeParse([basePayload()])
    expect(result.success).toBe(true)
  })

  it('accepts a payload with `device` omitted (custom/legacy metrics)', () => {
    const payload = basePayload()
    delete (payload as { device?: string }).device
    const result = SimulatorSetDeviceInfoSchema.safeParse([payload])
    expect(result.success).toBe(true)
  })

  it('rejects an orientation outside portrait/landscape', () => {
    const result = SimulatorSetDeviceInfoSchema.safeParse([basePayload({ orientation: 'upside' })])
    expect(result.success).toBe(false)
  })

  it('rejects a platform outside ios/android/harmony', () => {
    const result = SimulatorSetDeviceInfoSchema.safeParse([basePayload({ platform: 'web' })])
    expect(result.success).toBe(false)
  })
})

/**
 * 新建项目提交的 payload 必须能通过校验。
 *
 * 真实故障：schema 要求 `path`，而对话框只收集 `parentDir`（父目录）——
 * 实际目录由主进程按 `<parentDir>/<appId>` 决定，客户端根本拼不出来。
 * 校验必然失败 → 提交被静默丢弃 → 对话框已隐藏 → 界面卡住、没有任何请求。
 */
describe('ProjectCreateSubmitSchema', () => {
  it('接受对话框实际发出的 { name, parentDir, templateId }', () => {
    const result = ProjectCreateSubmitSchema.safeParse([
      { name: '我的小程序', parentDir: 'D:\\projects', templateId: 'blank' },
    ])
    expect(result.success, '对话框发的就是这三个字段，必须通过').toBe(true)
  })

  it('缺少 parentDir 时拒绝（没有父目录就不知道建在哪）', () => {
    const result = ProjectCreateSubmitSchema.safeParse([
      { name: 'x', templateId: 'blank' },
    ])
    expect(result.success).toBe(false)
  })

  it('parentDir 必须是绝对路径', () => {
    const result = ProjectCreateSubmitSchema.safeParse([
      { name: 'x', parentDir: 'relative/dir', templateId: 'blank' },
    ])
    expect(result.success).toBe(false)
  })
})
