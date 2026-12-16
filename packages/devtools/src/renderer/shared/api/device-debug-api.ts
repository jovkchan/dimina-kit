import {
  DeviceDebugChannel,
} from '../../../shared/ipc-channels-device-debug'
import type {
  DeviceDebugEvent,
  DeviceDebugSnapshot,
  DeviceDebugStatus,
  DeviceDebugTarget,
} from '../../../shared/device-debug'
import { hasRendererIpc, invoke, invokeStrict, on } from './ipc-transport'

export type {
  DeviceDebugEvent,
  DeviceDebugLogEntry,
  DeviceDebugPhase,
  DeviceDebugSnapshot,
  DeviceDebugStatus,
  DeviceDebugTarget,
} from '../../../shared/device-debug'

function idleStatus(): DeviceDebugStatus {
  return { running: false, phase: 'idle', message: '未开始真机调试' }
}

export function getDeviceDebugStatus(): Promise<DeviceDebugStatus> {
  if (!hasRendererIpc()) return Promise.resolve(idleStatus())
  return invokeStrict<DeviceDebugStatus>(DeviceDebugChannel.Status)
}

export function toggleDeviceDebug(target: DeviceDebugTarget): Promise<DeviceDebugStatus> {
  if (!hasRendererIpc()) {
    return Promise.reject(new Error('preload bridge missing; check webPreferences.preload'))
  }
  return invokeStrict<DeviceDebugStatus>(DeviceDebugChannel.Toggle, target)
}

export function getDeviceDebugSnapshot(): Promise<DeviceDebugSnapshot> {
  if (!hasRendererIpc()) return Promise.resolve({ status: idleStatus(), logs: [] })
  return invokeStrict<DeviceDebugSnapshot>(DeviceDebugChannel.Snapshot)
}

export function reloadDeviceDebug(): Promise<DeviceDebugStatus> {
  if (!hasRendererIpc()) {
    return Promise.reject(new Error('preload bridge missing; check webPreferences.preload'))
  }
  return invokeStrict<DeviceDebugStatus>(DeviceDebugChannel.Reload)
}

export function onDeviceDebugEvent(handler: (event: DeviceDebugEvent) => void): () => void {
  if (!hasRendererIpc()) return () => {}
  return on<[DeviceDebugEvent]>(DeviceDebugChannel.Event, handler)
}

export function invokeDeviceDebugStatus(): Promise<DeviceDebugStatus | undefined> {
  return invoke<DeviceDebugStatus>(DeviceDebugChannel.Status)
}

export function invokeDeviceDebugSource<T>(op: string, payload?: unknown): Promise<T> {
  if (!hasRendererIpc()) {
    return Promise.reject(new Error('preload bridge missing; check webPreferences.preload'))
  }
  return invokeStrict<T>(DeviceDebugChannel.Source, op, payload)
}

export interface DeviceDebugDevtoolsBounds {
  visible: boolean
  x: number
  y: number
  width: number
  height: number
  reload?: boolean
}

export function setDeviceDebugDevtoolsView(bounds: DeviceDebugDevtoolsBounds): Promise<void> {
  if (!hasRendererIpc()) return Promise.resolve()
  return invokeStrict<void>(DeviceDebugChannel.DevtoolsView, bounds)
}
