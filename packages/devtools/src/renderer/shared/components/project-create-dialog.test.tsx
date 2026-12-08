/**
 * The built-in "新建小程序" dialog.
 *
 * Contract:
 *  - 两个输入：项目名 + 父目录。父目录初始值是 `defaultBaseDir`，只由用户
 *    输入或「浏览」改变 —— 它**不再**跟着项目名变化：最终目录是
 *    `<父目录>/<appId>`，appId 要到服务端建完应用才知道，对话框里猜不出来。
 *  - 项目名或父目录为空（含全空白）时「创建」不可用。
 *  - `onSubmit` 收到 { name, parentDir, templateId }。
 *  - 浏览返回 null（用户取消）时父目录保持不变。
 *
 * Bugs caught:
 *  - 名字变化时悄悄改写父目录（用户选的父目录被顶掉）。
 *  - 空目录仍允许提交 → 主进程报错才失败，白填一次表单。
 *  - 提交时把父目录当目录传出去（会丢掉 appId 目录命名规则）。
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ProjectCreateDialog } from './project-create-dialog'

const TEMPLATES = [
  { id: 'blank', name: 'Blank' },
  { id: 'taro-todo', name: 'Taro Todo' },
]

describe('ProjectCreateDialog', () => {
  it('renders both inputs (项目名 + 父目录) and the supplied templates', () => {
    render(
      <ProjectCreateDialog
        open
        templates={TEMPLATES}
        onSubmit={() => {}}
        onCancel={() => {}}
        onBrowse={() => Promise.resolve(null)}
      />,
    )
    expect(screen.getByLabelText(/项目名/)).toBeInTheDocument()
    expect(screen.getByLabelText(/父目录/)).toBeInTheDocument()
    expect(screen.getByText('Blank')).toBeInTheDocument()
    expect(screen.getByText('Taro Todo')).toBeInTheDocument()
  })

  it('seeds 父目录 with defaultBaseDir and keeps it when the name changes', () => {
    render(
      <ProjectCreateDialog
        open
        templates={TEMPLATES}
        defaultBaseDir="/Users/me/code"
        onSubmit={() => {}}
        onCancel={() => {}}
        onBrowse={() => Promise.resolve(null)}
      />,
    )
    const nameInput = screen.getByLabelText(/项目名/) as HTMLInputElement
    const parentInput = screen.getByLabelText(/父目录/) as HTMLInputElement
    expect(parentInput.value).toBe('/Users/me/code')

    fireEvent.change(nameInput, { target: { value: 'My Todo App' } })
    expect(parentInput.value, '项目名不该改写用户选的父目录').toBe('/Users/me/code')
  })

  it('shows the derived final path as <父目录>/<appId>', () => {
    render(
      <ProjectCreateDialog
        open
        templates={TEMPLATES}
        defaultBaseDir="/Users/me/code"
        onSubmit={() => {}}
        onCancel={() => {}}
        onBrowse={() => Promise.resolve(null)}
      />,
    )
    expect(screen.getByText(/\/Users\/me\/code\/<appId>/)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/父目录/), { target: { value: '' } })
    expect(
      screen.getByText(/<父目录>\/<appId>/),
      '父目录为空时提示里用占位形式，不显示残缺路径',
    ).toBeInTheDocument()
  })

  it('disables submit when name or 父目录 is empty', () => {
    render(
      <ProjectCreateDialog
        open
        templates={TEMPLATES}
        onSubmit={() => {}}
        onCancel={() => {}}
        onBrowse={() => Promise.resolve(null)}
      />,
    )
    const submit = screen.getByRole('button', { name: /创建|确定/ }) as HTMLButtonElement
    const nameInput = screen.getByLabelText(/项目名/) as HTMLInputElement
    const parentInput = screen.getByLabelText(/父目录/) as HTMLInputElement
    expect(submit.disabled, '两边都空').toBe(true)

    fireEvent.change(parentInput, { target: { value: '/abs/parent' } })
    expect(submit.disabled, '缺项目名').toBe(true)

    fireEvent.change(nameInput, { target: { value: '   ' } })
    expect(submit.disabled, '全空白项目名').toBe(true)

    fireEvent.change(nameInput, { target: { value: 'My App' } })
    expect(submit.disabled).toBe(false)

    fireEvent.change(parentInput, { target: { value: '' } })
    expect(submit.disabled, '缺父目录').toBe(true)
  })

  it('onSubmit receives { name, parentDir, templateId } with the selected template', () => {
    const onSubmit = vi.fn()
    render(
      <ProjectCreateDialog
        open
        templates={TEMPLATES}
        onSubmit={onSubmit}
        onCancel={() => {}}
        onBrowse={() => Promise.resolve(null)}
      />,
    )
    fireEvent.change(screen.getByLabelText(/项目名/), {
      target: { value: '  My App  ' },
    })
    fireEvent.change(screen.getByLabelText(/父目录/), {
      target: { value: '/abs/parent' },
    })
    fireEvent.click(screen.getByText('Taro Todo'))
    fireEvent.click(screen.getByRole('button', { name: /创建|确定/ }))

    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit).toHaveBeenCalledWith({
      name: 'My App',
      parentDir: '/abs/parent',
      templateId: 'taro-todo',
    })
  })

  it('clicking 浏览 fills 父目录 with the picked directory', async () => {
    const onBrowse = vi.fn(() => Promise.resolve('/picked/parent'))
    render(
      <ProjectCreateDialog
        open
        templates={TEMPLATES}
        defaultBaseDir="/Users/me/code"
        onSubmit={() => {}}
        onCancel={() => {}}
        onBrowse={onBrowse}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /浏览|选择/ }))
    await new Promise((r) => setTimeout(r, 0))
    expect(onBrowse).toHaveBeenCalledTimes(1)
    expect((screen.getByLabelText(/父目录/) as HTMLInputElement).value).toBe(
      '/picked/parent',
    )
  })

  it('clicking 浏览 then cancelling (onBrowse → null) keeps the typed 父目录', async () => {
    const onBrowse = vi.fn(() => Promise.resolve(null))
    render(
      <ProjectCreateDialog
        open
        templates={TEMPLATES}
        onSubmit={() => {}}
        onCancel={() => {}}
        onBrowse={onBrowse}
      />,
    )
    fireEvent.change(screen.getByLabelText(/父目录/), {
      target: { value: '/preexisting' },
    })
    fireEvent.click(screen.getByRole('button', { name: /浏览|选择/ }))
    await new Promise((r) => setTimeout(r, 0))
    expect((screen.getByLabelText(/父目录/) as HTMLInputElement).value).toBe(
      '/preexisting',
    )
  })

  it('selects the first supplied template by default', () => {
    render(
      <ProjectCreateDialog
        open
        templates={[
          { id: 'tablet-landscape', name: 'Tablet Landscape' },
          { id: 'blank', name: 'Blank' },
        ]}
        onSubmit={() => {}}
        onCancel={() => {}}
        onBrowse={() => Promise.resolve(null)}
      />,
    )

    expect(
      screen.getByRole('button', { name: /Tablet Landscape/ }),
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen.getByRole('button', { name: /Blank/ }),
    ).toHaveAttribute('aria-pressed', 'false')
  })
})
