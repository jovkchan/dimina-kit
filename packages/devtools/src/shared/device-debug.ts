export type DeviceDebugPhase =
  | 'idle'
  | 'starting'
  | 'device'
  | 'base'
  | 'launch'
  | 'connect'
  | 'package'
  | 'running'
  | 'error'

export interface DeviceDebugTarget {
  dirPath: string
  appId: string
  name?: string
}

export interface DeviceDebugStatus {
  running: boolean
  phase: DeviceDebugPhase
  message: string
  dirPath?: string
  appId?: string
  name?: string
  device?: string
  deviceModel?: string
  localPort?: number
  error?: string
}

export interface DeviceDebugLogEntry {
  seq: number
  ts: number
  source: 'host' | 'service' | 'render'
  level: 'log' | 'info' | 'warn' | 'error'
  text: string
}

export type DeviceDebugEvent =
  | { type: 'status'; status: DeviceDebugStatus }
  | { type: 'log'; entry: DeviceDebugLogEntry }
  | { type: 'clear' }

export interface DeviceDebugSnapshot {
  status: DeviceDebugStatus
  logs: DeviceDebugLogEntry[]
}
