import type {
  AppDataPanelSource,
  AppDataSnapshot,
  ElementInspection,
  StorageEvent,
  StorageItem,
  StoragePanelSource,
  StorageWriteResult,
  WxmlNode,
  WxmlPanelSource,
} from '@dimina-kit/inspect'
import { invokeDeviceDebugSource } from '@/shared/api/device-debug-api'

export interface DeviceElementInspection extends ElementInspection {
  computed?: Record<string, string>
  html?: string
}

const EMPTY_APP_DATA: AppDataSnapshot = { bridges: [], entries: {} }
const EMPTY_STORAGE: StorageItem[] = []
const POLL_INTERVAL_MS = 1200

interface PolledResource<T> {
  getSnapshot: () => Promise<T>
  subscribe: (handler: (value: T) => void) => () => void
  setActive: (on: boolean) => void
  refresh: () => Promise<void>
}

function createPolledResource<T>(op: string, fallback: T): PolledResource<T> {
  const subscribers = new Set<(value: T) => void>()
  let active = false
  let timer: ReturnType<typeof setInterval> | null = null
  let inFlight = false

  async function fetchValue(): Promise<T | null> {
    try {
      return await invokeDeviceDebugSource<T>(op)
    } catch {
      return null
    }
  }

  async function refresh(): Promise<void> {
    if (inFlight) return
    inFlight = true
    try {
      const value = await fetchValue()
      if (value !== null) {
        for (const subscriber of [...subscribers]) subscriber(value)
      }
    } finally {
      inFlight = false
    }
  }

  function stopTimer(): void {
    if (timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }

  return {
    getSnapshot: async () => (await fetchValue()) ?? fallback,
    subscribe: (handler) => {
      subscribers.add(handler)
      return () => {
        subscribers.delete(handler)
      }
    },
    setActive: (on) => {
      active = on
      if (on) {
        if (timer === null) {
          timer = setInterval(() => {
            if (active) void refresh()
          }, POLL_INTERVAL_MS)
        }
      } else {
        stopTimer()
      }
    },
    refresh,
  }
}

export function createDeviceDebugSources(): {
  wxml: WxmlPanelSource
  appdata: AppDataPanelSource
  storage: StoragePanelSource
} {
  const wxmlResource = createPolledResource<WxmlNode | null>('wxml:snapshot', null)
  const appDataResource = createPolledResource<AppDataSnapshot>('appdata:snapshot', EMPTY_APP_DATA)
  const storageResource = createPolledResource<StorageItem[]>('storage:snapshot', EMPTY_STORAGE)

  const wxml: WxmlPanelSource = {
    getSnapshot: wxmlResource.getSnapshot,
    subscribe: wxmlResource.subscribe,
    setActive: wxmlResource.setActive,
    inspect: async (sid) => {
      try {
        return await invokeDeviceDebugSource<DeviceElementInspection | null>('wxml:inspect', { sid })
      } catch {
        return null
      }
    },
    clearInspection: async () => {
      try {
        await invokeDeviceDebugSource('wxml:clearInspect')
      } catch {
        // 会话切换中的清理失败可忽略
      }
    },
  }

  const appdata: AppDataPanelSource = {
    getSnapshot: appDataResource.getSnapshot,
    subscribe: appDataResource.subscribe,
    setActive: appDataResource.setActive,
    setData: async (bridgeId, patch) => {
      try {
        return await invokeDeviceDebugSource<boolean>('appdata:setData', { bridgeId, patch })
      } catch {
        return false
      }
    },
  }

  const storage: StoragePanelSource = {
    getSnapshot: storageResource.getSnapshot,
    subscribe: (handler) => {
      let previous: Map<string, string> | null = null
      return storageResource.subscribe((items) => {
        const next = new Map(items.map((item) => [item.key, item.value]))
        if (previous === null) {
          previous = next
          for (const item of items) {
            handler({ type: 'added', key: item.key, newValue: item.value })
          }
          return
        }
        for (const item of items) {
          const before = previous.get(item.key)
          if (before === undefined) {
            handler({ type: 'added', key: item.key, newValue: item.value })
          } else if (before !== item.value) {
            handler({ type: 'updated', key: item.key, oldValue: before, newValue: item.value })
          }
        }
        for (const key of [...previous.keys()]) {
          if (!next.has(key)) handler({ type: 'removed', key } satisfies StorageEvent)
        }
        previous = next
      })
    },
    setActive: storageResource.setActive,
    setItem: async (key, value) => {
      try {
        const result = await invokeDeviceDebugSource<StorageWriteResult>('storage:set', { key, value })
        if (result.ok) void storageResource.refresh()
        return result
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
    removeItem: async (key) => {
      try {
        const result = await invokeDeviceDebugSource<StorageWriteResult>('storage:remove', { key })
        if (result.ok) void storageResource.refresh()
        return result
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
    clear: async () => {
      try {
        const result = await invokeDeviceDebugSource<StorageWriteResult>('storage:clear')
        if (result.ok) void storageResource.refresh()
        return result
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
    getPrefix: async () => {
      try {
        return await invokeDeviceDebugSource<string>('storage:prefix')
      } catch {
        return ''
      }
    },
  }

  return { wxml, appdata, storage }
}
