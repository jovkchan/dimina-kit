/**
 * 项目列表与服务端应用的对账：服务端上有、本地没有目录的应用，要和本地项目一样
 * 以卡片形式出现在同一个网格里（只多一个「未绑定」角标），点击进入选目录绑定；
 * 已经在本机（appId 对得上）的不能再重复出现一张卡片。
 */
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { ProjectList } from './project-list'

const noop = () => {}

function renderList(props: Partial<Parameters<typeof ProjectList>[0]> = {}) {
  return render(
    <ProjectList
      projects={[]}
      category="miniprogram"
      onAdd={noop}
      onOpen={noop}
      onRemove={noop}
      {...props}
    />,
  )
}

describe('ProjectList — 服务端应用对账', () => {
  it('本地没有目录的服务端应用渲染成卡片，带「未绑定」角标和 appId', () => {
    renderList({
      projects: [{ name: '本地应用', path: '/p/local', appId: 'jymp-local' }],
      remoteApps: [
        { appId: 'jymp-local', name: '本地应用' },
        { appId: 'jymp-remote', name: '服务端应用' },
      ],
    })

    const cards = screen.getAllByTestId('remote-app-card')
    expect(cards, '只列未绑定的那一个').toHaveLength(1)
    expect(cards[0]!.textContent).toContain('服务端应用')
    expect(cards[0]!.textContent).toContain('jymp-remote')
    expect(cards[0]!.textContent).toContain('未绑定')
    // 还没有本地记录，编辑/移除都无处可落，按钮不能出现（哪怕是隐藏的）。
    expect(within(cards[0]!).queryAllByRole('button'), '未绑定的卡片没有可操作按钮').toHaveLength(0)
  })

  it('点击未绑定的卡片只触发绑定，不会当成打开本地项目', () => {
    const onBindRemote = vi.fn()
    const onOpen = vi.fn()
    renderList({
      remoteApps: [{ appId: 'jymp-remote', name: '服务端应用' }],
      onBindRemote,
      onOpen,
    })

    fireEvent.click(screen.getByTestId('remote-app-card'))

    expect(onBindRemote).toHaveBeenCalledWith({ appId: 'jymp-remote', name: '服务端应用' })
    expect(onOpen, '服务端应用没有本地目录，不能走打开流程').not.toHaveBeenCalled()
  })

  it('服务端应用已绑定到本机时不重复出现', () => {
    renderList({
      projects: [{ name: 'A', path: '/p/a', appId: 'jymp-a' }],
      remoteApps: [{ appId: 'jymp-a', name: 'A' }],
    })

    expect(screen.queryAllByTestId('remote-app-card')).toHaveLength(0)
  })

  it('没有服务端应用（未登录/不可达）时列表照常渲染', () => {
    renderList({ projects: [{ name: 'A', path: '/p/a' }] })

    expect(screen.queryAllByTestId('remote-app-card')).toHaveLength(0)
  })
})

/**
 * 拉取失败必须可见。
 *
 * 真实故障：主服务填 8085、mps 实际在 8092，`mpsBaseUrl` 留空就回落到
 * `{baseUrl}/mps` → 404。以前主进程只 `console.warn` 然后返回 `[]`，界面和
 * "确实没有线上应用"完全一样 —— 用户登录正常、头像正常，却一个应用都看不到，
 * 无从判断是地址配错还是真的没数据。
 */
describe('ProjectList — 远端拉取失败可见', () => {
  it('有 remoteError 时显示失败原因和排查提示', () => {
    renderList({
      projects: [{ name: 'A', path: '/p/a' }],
      remoteError: '服务端返回 HTTP 404',
    })

    const alert = screen.getByTestId('remote-list-error')
    expect(alert.textContent).toContain('服务端返回 HTTP 404')
    expect(alert.textContent, '要提示用户去查 mps 地址').toContain('8092')
  })

  it('没有 remoteError 时不显示任何告警（成功就是安静）', () => {
    renderList({ projects: [{ name: 'A', path: '/p/a' }], remoteError: null })
    expect(screen.queryByTestId('remote-list-error')).toBeNull()
  })

  it('失败时本地项目列表照常渲染（远端只是锦上添花）', () => {
    renderList({
      projects: [{ name: '本地应用', path: '/p/local' }],
      remoteError: '无法连接服务端',
    })

    expect(screen.getByText('本地应用')).toBeInTheDocument()
    expect(screen.getByTestId('remote-list-error')).toBeInTheDocument()
  })
})
