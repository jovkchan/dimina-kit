import { DEFAULT_DEVICE, findDevice, type DeviceProfile } from '@devicekit/devices'

/**
 * 模拟器的默认机型。
 *
 * 设备表自带的 `DEFAULT_DEVICE` 是 iPhone X（手机竖排）；kit 的项目窗口是调试优先、
 * 默认横屏，所以默认用一个平板（Nexus 7），打开就能看到整页布局。设备表里查不到
 * 时退回表默认值，保证任何情况下都有一个可用机型。
 *
 * 这是"没有指定机型"时的唯一默认来源：初始机型、机型未知时的回落、独立窗口的
 * 工具栏都读它，避免几处各自 fallback 到 iPhone X。
 */
export const DEFAULT_SIMULATOR_DEVICE: DeviceProfile = findDevice('Nexus 7') ?? DEFAULT_DEVICE
