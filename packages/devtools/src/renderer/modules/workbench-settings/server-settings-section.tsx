import React from 'react'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import type { ServerProfileValue, ServerSettingsValue } from '@/shared/api'

/**
 * 「服务端」设置卡片：可维护的环境列表 + 当前选中项。
 *
 * 一个环境 = 主服务基址（登录 `/login`）+ mps 基址。UAT / 正式是同一个网关，
 * mps 走 `{主服务}/mps`（与前端 `/japi/mps/...` 一致），所以 mps 留空即可；只有
 * 本地调试因为 8085 / 8092 分端口才需要单独填。
 *
 * 改动立即落盘，但登录基址是启动时读取的，所以卡片上常驻「重启后生效」提示。
 */
export interface ServerSettingsSectionProps {
  value: ServerSettingsValue
  onChange: (next: ServerSettingsValue) => void
}

function withProfile(
  value: ServerSettingsValue,
  id: string,
  patch: Partial<ServerProfileValue>,
): ServerSettingsValue {
  return {
    ...value,
    profiles: value.profiles.map((p) => (p.id === id ? { ...p, ...patch } : p)),
  }
}

export function ServerSettingsSection({ value, onChange }: ServerSettingsSectionProps) {
  const selected =
    value.profiles.find((p) => p.id === value.selectedId) ?? value.profiles[0] ?? null

  function addProfile() {
    const id = `env-${Date.now().toString(36)}`
    const next: ServerSettingsValue = {
      profiles: [...value.profiles, { id, label: '新环境', baseUrl: '' }],
      selectedId: id,
    }
    onChange(next)
  }

  function removeProfile(id: string) {
    const profiles = value.profiles.filter((p) => p.id !== id)
    onChange({
      profiles,
      selectedId: value.selectedId === id ? (profiles[0]?.id ?? null) : value.selectedId,
    })
  }

  return (
    <section className="rounded-lg border border-border p-4 space-y-4 bg-bg">
      <div>
        <h2 className="text-[13px] font-medium mb-1">服务端</h2>
        <p className="text-[11px] leading-relaxed text-text-secondary">
          新建小程序会在选中的环境里创建应用（谁登录谁负责），登录也走这里。mps 地址留空时自动使用
          「主服务地址 + /mps」；本地调试因端口不同需单独填。改动重启后生效。
        </p>
      </div>

      <div className="flex items-center justify-between gap-3">
        <span className="text-[12px] text-text-secondary shrink-0">当前环境</span>
        <select
          aria-label="服务端环境"
          className="flex-1 h-7 px-2 text-[12px] rounded border border-border bg-bg text-text"
          value={selected?.id ?? ''}
          onChange={(e) => onChange({ ...value, selectedId: e.target.value })}
        >
          {value.profiles.length === 0 && <option value="">（未配置）</option>}
          {value.profiles.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
        <Button size="xs" variant="outline" onClick={addProfile}>新增</Button>
      </div>

      {selected && (
        <div className="space-y-2">
          <div className="flex items-center gap-3">
            <label className="text-[12px] shrink-0 w-16 text-text-secondary">名称</label>
            <Input
              aria-label="环境名称"
              value={selected.label}
              onChange={(e) => onChange(withProfile(value, selected.id, { label: e.target.value }))}
              className="h-7 px-2 text-[12px]"
            />
            <Button size="xs" variant="ghost" onClick={() => removeProfile(selected.id)}>删除</Button>
          </div>
          <div className="flex items-center gap-3">
            <label className="text-[12px] shrink-0 w-16 text-text-secondary">主服务</label>
            <Input
              aria-label="主服务地址"
              placeholder="https://<域名>/japi"
              value={selected.baseUrl}
              onChange={(e) => onChange(withProfile(value, selected.id, { baseUrl: e.target.value }))}
              className="h-7 px-2 text-[12px] font-mono"
            />
          </div>
          <div className="flex items-center gap-3">
            <label className="text-[12px] shrink-0 w-16 text-text-secondary">mps</label>
            <Input
              aria-label="mps 服务地址"
              placeholder="留空 = 主服务 + /mps"
              value={selected.mpsBaseUrl ?? ''}
              onChange={(e) => onChange(withProfile(value, selected.id, { mpsBaseUrl: e.target.value }))}
              className="h-7 px-2 text-[12px] font-mono"
            />
          </div>
        </div>
      )}
    </section>
  )
}
