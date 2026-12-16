import type {
  AppDataSnapshot,
  ElementInspection,
  StorageItem,
  StorageWriteResult,
  WxmlNode,
} from '@dimina-kit/inspect'
import type { DeviceDebugManager } from './session.js'
import {
  APP_DATA_SYNC_SCRIPT,
  STORAGE_CLEAR_SCRIPT,
  STORAGE_LIST_SCRIPT,
  WXML_CLEAR_INSPECT_SCRIPT,
  WXML_EXTRACT_SCRIPT,
  buildAppDataSetDataScript,
  buildStorageRemoveScript,
  buildStorageSetScript,
  buildWxmlInspectScript,
} from './inspect-scripts.js'

function parseResult(raw: string, label: string): unknown {
  if (!raw || raw === 'undefined' || raw === 'null') return null
  try {
    return JSON.parse(raw) as unknown
  } catch (error) {
    throw new Error(
      `${label} 返回了非法 JSON：${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
}

function assertOk(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object') {
    throw new Error(`${label} 返回空结果`)
  }
  const record = value as Record<string, unknown>
  if (record.ok === false) {
    throw new Error(String(record.error ?? `${label} 失败`))
  }
  return record
}

function toStorageWriteResult(value: unknown): StorageWriteResult {
  if (value && typeof value === 'object' && (value as Record<string, unknown>).ok === true) {
    return { ok: true }
  }
  const error = value && typeof value === 'object'
    ? String((value as Record<string, unknown>).error ?? '底座写入失败')
    : '底座写入失败'
  return { ok: false, error }
}

function storageKey(appId: string, key: string): string {
  const prefix = appId ? `${appId}_` : ''
  return prefix && key.startsWith(prefix) ? key.slice(prefix.length) : key
}

export async function handleDeviceDebugSource(
  manager: DeviceDebugManager,
  op: string,
  payload: unknown,
): Promise<unknown> {
  const data = payload && typeof payload === 'object'
    ? payload as Record<string, unknown>
    : {}

  switch (op) {
    case 'wxml:snapshot': {
      const parsed = parseResult(await manager.renderEval(WXML_EXTRACT_SCRIPT), 'WXML')
      if (parsed && typeof parsed === 'object' && '__mpsdebugError' in parsed) {
        throw new Error(String((parsed as Record<string, unknown>).__mpsdebugError))
      }
      if (parsed == null) return null
      if (Array.isArray(parsed)) {
        if (parsed.length === 0) return null
        if (parsed.length === 1) return parsed[0]
        return { tagName: '#fragment', attrs: {}, children: parsed } satisfies WxmlNode
      }
      return parsed as WxmlNode
    }

    case 'wxml:inspect': {
      const sid = typeof data.sid === 'string' ? data.sid : ''
      if (!sid) return null
      const parsed = parseResult(await manager.renderEval(buildWxmlInspectScript(sid)), 'WXML inspect') as Record<string, unknown> | null
      if (!parsed || parsed.ok !== true) return null
      return {
        sid,
        rect: parsed.rect as ElementInspection['rect'],
        style: parsed.style as ElementInspection['style'],
        computed: (parsed.computed ?? {}) as Record<string, string>,
        html: typeof parsed.html === 'string' ? parsed.html : '',
      } as ElementInspection
    }

    case 'wxml:clearInspect': {
      await manager.renderEval(WXML_CLEAR_INSPECT_SCRIPT)
      return null
    }

    case 'appdata:snapshot': {
      const parsed = assertOk(parseResult(await manager.serviceEval(APP_DATA_SYNC_SCRIPT), 'AppData'), 'AppData')
      const pages = Array.isArray(parsed.pages) ? parsed.pages as Array<Record<string, unknown>> : []
      const bridges: AppDataSnapshot['bridges'] = []
      const entries: AppDataSnapshot['entries'] = {}
      const seen = new Set<string>()
      for (const page of pages) {
        const bridgeId = String(page.bridgeId ?? '')
        const moduleId = String(page.moduleId ?? '')
        if (!bridgeId || !moduleId) continue
        if (!seen.has(bridgeId)) {
          seen.add(bridgeId)
          bridges.push({
            id: bridgeId,
            pagePath: typeof page.pagePath === 'string' && page.pagePath ? page.pagePath : null,
          })
        }
        entries[bridgeId] = {
          ...(entries[bridgeId] ?? {}),
          [moduleId]: page.data ?? {},
        }
      }
      return { bridges, entries } satisfies AppDataSnapshot
    }

    case 'appdata:setData': {
      const bridgeId = typeof data.bridgeId === 'string' ? data.bridgeId : ''
      const patch = data.patch && typeof data.patch === 'object'
        ? data.patch as Record<string, unknown>
        : {}
      if (!bridgeId) return false
      const parsed = parseResult(
        await manager.serviceEval(buildAppDataSetDataScript(bridgeId, patch)),
        'AppData setData',
      ) as Record<string, unknown> | null
      return parsed?.ok === true
    }

    case 'storage:snapshot': {
      const parsed = assertOk(parseResult(await manager.serviceEval(STORAGE_LIST_SCRIPT), 'Storage'), 'Storage')
      const keys = Array.isArray(parsed.keys) ? parsed.keys as Array<Record<string, unknown>> : []
      const appId = manager.getStatus().appId ?? ''
      const prefix = appId ? `${appId}_` : ''
      const items: StorageItem[] = []
      for (const entry of keys) {
        const key = typeof entry.key === 'string' ? entry.key : ''
        if (!key) continue
        items.push({
          key: `${prefix}${key}`,
          value: typeof entry.value === 'string' ? entry.value : String(entry.value ?? ''),
        })
      }
      return items
    }

    case 'storage:prefix':
      return manager.getStatus().appId ? `${manager.getStatus().appId}_` : ''

    case 'storage:set': {
      const key = storageKey(manager.getStatus().appId ?? '', String(data.key ?? ''))
      const value = String(data.value ?? '')
      const parsed = parseResult(await manager.serviceEval(buildStorageSetScript(key, value)), 'Storage set')
      return toStorageWriteResult(parsed)
    }

    case 'storage:remove': {
      const key = storageKey(manager.getStatus().appId ?? '', String(data.key ?? ''))
      const parsed = parseResult(await manager.serviceEval(buildStorageRemoveScript(key)), 'Storage remove')
      return toStorageWriteResult(parsed)
    }

    case 'storage:clear': {
      const parsed = parseResult(await manager.serviceEval(STORAGE_CLEAR_SCRIPT), 'Storage clear')
      return toStorageWriteResult(parsed)
    }

    default:
      throw new Error(`未知的真机调试数据通道：${op}`)
  }
}
