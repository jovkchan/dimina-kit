/**
 * 版本控制面板的行为契约。
 *
 * 这一层只消费主进程的结果，所以测试重点是「面板把状态映射成什么」以及「哪些
 * 操作真的发出去了」：
 *  - 改动列表按状态字符渲染，勾选框 = 暂存状态，切换会调 stage/unstage；
 *  - 提交按钮只有在「已暂存 + 有标题」时才可用，提交信息 = 标题 + 空行 + 描述；
 *  - 不是 git 仓库时显示引导文案而不是报错；
 *  - **远程地址只读**：面板显示 origin，但没有任何可编辑入口 —— 仓库由 MPS
 *    服务端维护，客户端不能改地址。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { GitStatus } from '../../../../../../shared/git'

const api = vi.hoisted(() => ({
  getGitStatus: vi.fn(),
  getGitDiff: vi.fn(),
  stageGitFile: vi.fn(),
  unstageGitFile: vi.fn(),
  commitGitChanges: vi.fn(),
  listGitBranches: vi.fn(),
  listGitSubmodules: vi.fn(),
  listGitLog: vi.fn(),
  listGitStashes: vi.fn(),
  listGitTags: vi.fn(),
  listGitRemotes: vi.fn(),
  getGitCommitDetail: vi.fn(),
  getGitCommitFileDiff: vi.fn(),
  getGitConfig: vi.fn(),
  initGitRepo: vi.fn(),
  getGitCommandLog: vi.fn(),
  clearGitCommandLog: vi.fn(),
  saveGitConfig: vi.fn(),
  saveGitStash: vi.fn(),
  applyGitStash: vi.fn(),
  dropGitStash: vi.fn(),
  createGitBranch: vi.fn(),
  deleteGitBranch: vi.fn(),
  mergeGitBranch: vi.fn(),
  runGitOp: vi.fn(),
  archiveGitRepo: vi.fn(),
  uploadGitRelease: vi.fn(),
  readableIpcError: (err: unknown) => (err instanceof Error ? err.message : String(err)),
}))

vi.mock('@/shared/api', () => api)

import { GitPanel } from './git-panel'

const REPO = 'D:/code/jymps/jymp0da9199b8c6fcefb'

function statusOf(overrides: Partial<GitStatus> = {}): GitStatus {
  return {
    isRepo: true,
    branch: 'main',
    upstream: 'origin/main',
    ahead: 1,
    behind: 0,
    remoteUrl: 'https://gitlab.local/wms/miniprogram/jymp0da9199b8c6fcefb.git',
    files: [],
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  api.getGitStatus.mockResolvedValue(statusOf())
  api.getGitDiff.mockResolvedValue('@@ -1 +1 @@\n-a\n+b\n')
  api.listGitBranches.mockResolvedValue([{ name: 'main', current: true }])
  api.listGitSubmodules.mockResolvedValue([])
  api.listGitLog.mockResolvedValue([{ hash: 'abc1234', subject: 'init', author: 'me', date: '' }])
  api.listGitStashes.mockResolvedValue([])
  api.listGitTags.mockResolvedValue([])
  api.listGitRemotes.mockResolvedValue([])
  api.getGitCommitDetail.mockResolvedValue({
    hash: 'abc1234',
    shortHash: 'abc1234',
    subject: 'init',
    body: '',
    author: 'me',
    authorEmail: 'me@x',
    authorDate: '',
    committer: 'me',
    committerDate: '',
    refs: ['HEAD'],
    files: [],
    additions: 0,
    deletions: 0,
  })
  api.getGitCommitFileDiff.mockResolvedValue('')
  api.getGitConfig.mockResolvedValue({ userName: 'me', userEmail: 'me@x', ignore: '' })
  api.initGitRepo.mockResolvedValue({ remoteUrl: null })
  api.getGitCommandLog.mockResolvedValue([])
  api.clearGitCommandLog.mockResolvedValue(undefined)
  api.saveGitConfig.mockResolvedValue(undefined)
  api.saveGitStash.mockResolvedValue(undefined)
  api.applyGitStash.mockResolvedValue(undefined)
  api.dropGitStash.mockResolvedValue(undefined)
  api.createGitBranch.mockResolvedValue(undefined)
  api.deleteGitBranch.mockResolvedValue(undefined)
  api.mergeGitBranch.mockResolvedValue('')
  api.runGitOp.mockResolvedValue('')
  api.archiveGitRepo.mockResolvedValue('C:/downloads/repo-main.zip')
  api.uploadGitRelease.mockResolvedValue({ commit: 'abc1234', tag: 'v1.0.0' })
  api.stageGitFile.mockResolvedValue(undefined)
  api.unstageGitFile.mockResolvedValue(undefined)
  api.commitGitChanges.mockResolvedValue({ commit: 'abc1234' })
})

describe('GitPanel', () => {
  it('渲染改动列表、分支与提交记录', async () => {
    api.getGitStatus.mockResolvedValue(
      statusOf({
        files: [
          { path: 'pages/index/index.wxml', index: '.', worktree: 'M' },
          { path: 'app.json', index: 'M', worktree: '.' },
          { path: 'new.js', index: '?', worktree: '?', untracked: true },
        ],
      }),
    )

    render(<GitPanel dirPath={REPO} />)

    const rows = await screen.findAllByTestId('git-file-row')
    expect(rows).toHaveLength(3)
    expect(rows[0]!.textContent).toContain('pages/index/index.wxml')
    expect(rows[0]!.textContent).toContain('M')
    expect(rows[2]!.textContent).toContain('U')
    expect(screen.getByTestId('git-branch-name')).toHaveTextContent('main')
    // 提交记录在「历史」分区里（左栏导航切换），默认工作区不显示。
    fireEvent.click(screen.getByTestId('git-section-history'))
    expect(await screen.findByText('init')).toBeInTheDocument()
  })

  it('勾选 = 暂存，取消勾选 = 取消暂存，并刷新状态', async () => {
    // 用一个"真实"的仓库状态模拟主进程：stage/unstage 改变它，状态查询读它 ——
    // 否则刷新读到的还是旧值，测不出勾选框是否跟随状态。
    let staged = false
    api.getGitStatus.mockImplementation(async () =>
      statusOf({
        files: [
          { path: 'app.json', index: staged ? 'M' : '.', worktree: staged ? '.' : 'M' },
        ],
      }),
    )
    api.stageGitFile.mockImplementation(async () => {
      staged = true
    })
    api.unstageGitFile.mockImplementation(async () => {
      staged = false
    })

    render(<GitPanel dirPath={REPO} />)

    const checkbox = await screen.findByTestId('git-file-stage')
    expect((checkbox as HTMLInputElement).checked).toBe(false)

    fireEvent.click(checkbox)

    await waitFor(() => expect(api.stageGitFile).toHaveBeenCalledWith(REPO, 'app.json'))
    expect(api.unstageGitFile).not.toHaveBeenCalled()

    // 暂存后状态翻转为已暂存（勾上），再次点击走取消暂存分支。
    await waitFor(() =>
      expect(
        (screen.getByTestId('git-file-stage') as HTMLInputElement).checked,
        '暂存后勾选框应勾上',
      ).toBe(true),
    )
    fireEvent.click(screen.getByTestId('git-file-stage'))
    await waitFor(() => expect(api.unstageGitFile).toHaveBeenCalledWith(REPO, 'app.json'))
    await waitFor(() =>
      expect(
        (screen.getByTestId('git-file-stage') as HTMLInputElement).checked,
        '取消暂存后勾选框应取消',
      ).toBe(false),
    )
  })

  it('点击文件行加载该文件的 diff', async () => {
    api.getGitStatus.mockResolvedValue(
      statusOf({ files: [{ path: 'app.json', index: '.', worktree: 'M' }] }),
    )
    render(<GitPanel dirPath={REPO} />)

    fireEvent.click(await screen.findByTestId('git-file-row'))

    await waitFor(() => expect(api.getGitDiff).toHaveBeenCalledWith(REPO, 'app.json', false))
    expect(await screen.findByText('+b')).toBeInTheDocument()
  })

  it('提交在工具栏：点开是对话框，确认后提交并询问是否上传', async () => {
    api.getGitStatus.mockResolvedValue(
      statusOf({ files: [{ path: 'app.json', index: 'M', worktree: 'M' }] }),
    )
    render(<GitPanel dirPath={REPO} appId="jymp0da9199b8c6fcefb" />)

    await screen.findByTestId('git-file-row')
    // 工具栏上的「提交」按钮（有暂存改动才可用）。
    const commit = (await screen.findByTestId('git-panel-commit')) as HTMLButtonElement
    expect(commit.disabled).toBe(false)

    fireEvent.click(commit)
    expect(await screen.findByTestId('git-commit-dialog')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('提交说明'), { target: { value: '修复首页' } })
    fireEvent.click(screen.getByTestId('git-commit-dialog-confirm'))

    await waitFor(() => expect(api.commitGitChanges).toHaveBeenCalledWith(REPO, '修复首页'))
    // 提交成功后询问是否同步上传。
    expect(await screen.findByTestId('git-upload-prompt')).toBeInTheDocument()
  })

  it('没有暂存改动时工具栏的「提交」不可用', async () => {
    api.getGitStatus.mockResolvedValue(
      statusOf({ files: [{ path: 'new.js', index: '?', worktree: '?', untracked: true }] }),
    )
    render(<GitPanel dirPath={REPO} appId="jymp0da9199b8c6fcefb" />)

    await screen.findByTestId('git-file-row')
    expect((screen.getByTestId('git-panel-commit') as HTMLButtonElement).disabled).toBe(true)
  })

  it('不是 git 仓库时显示引导文案，不渲染文件列表', async () => {
    api.getGitStatus.mockResolvedValue(statusOf({ isRepo: false, branch: null, remoteUrl: null, files: [] }))

    render(<GitPanel dirPath={REPO} />)

    expect(await screen.findByText(/还不是 git 仓库/)).toBeInTheDocument()
    expect(screen.queryByTestId('git-file-list')).toBeNull()
  })

  it('下载按钮把当前分支的 git 内容打包（不是导工作区）', async () => {
    render(<GitPanel dirPath={REPO} />)

    await screen.findByTestId('git-branch-name')
    fireEvent.click(screen.getByTestId('git-panel-download'))

    await waitFor(() => expect(api.archiveGitRepo).toHaveBeenCalledWith(REPO, 'main'))
  })

  it('不是仓库时动作条仍然出现，但仓库相关操作全部禁用（只留刷新）', async () => {
    api.getGitStatus.mockResolvedValue(
      statusOf({ isRepo: false, branch: null, remoteUrl: null, files: [] }),
    )

    render(<GitPanel dirPath={REPO} appId="jymp0da9199b8c6fcefb" />)

    expect(await screen.findByText(/还不是 git 仓库/)).toBeInTheDocument()
    expect(screen.getByTestId('git-action-bar'), '按钮位置固定，非仓库也要在').toBeInTheDocument()
    for (const id of ['git-panel-fetch', 'git-panel-pull', 'git-panel-download', 'git-panel-upload', 'git-panel-publish']) {
      expect((screen.getByTestId(id) as HTMLButtonElement).disabled, `${id} 应禁用`).toBe(true)
    }
  })

  it('上传只提交推送（不带 tag），发布走对话框收集版本号', async () => {
    render(<GitPanel dirPath={REPO} appId="jymp0da9199b8c6fcefb" />)

    const upload = (await screen.findByTestId('git-panel-upload')) as HTMLButtonElement
    expect(upload.disabled, '上传不需要版本号').toBe(false)

    fireEvent.click(upload)
    await waitFor(() =>
      expect(api.uploadGitRelease).toHaveBeenCalledWith(
        REPO,
        'jymp0da9199b8c6fcefb',
        undefined,
        undefined,
      ),
    )

    // 发布：点按钮先弹对话框，填版本号后才调用。
    api.uploadGitRelease.mockClear()
    fireEvent.click(screen.getByTestId('git-panel-publish'))
    expect(await screen.findByTestId('git-publish-dialog')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('版本号'), { target: { value: 'v1.2.3' } })
    fireEvent.change(screen.getByLabelText('版本名'), { target: { value: '春节版' } })
    fireEvent.change(screen.getByLabelText('变更说明'), { target: { value: '修复首页' } })
    fireEvent.click(screen.getByTestId('git-publish-dialog-confirm'))

    await waitFor(() =>
      expect(api.uploadGitRelease).toHaveBeenCalledWith(
        REPO,
        'jymp0da9199b8c6fcefb',
        'v1.2.3',
        '修复首页',
        '春节版',
      ),
    )
  })

  it('没有 appId 时上传/发布按钮不可用（不知道推到哪个应用）', async () => {
    render(<GitPanel dirPath={REPO} />)

    expect((await screen.findByTestId('git-panel-upload') as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId('git-panel-publish') as HTMLButtonElement).disabled).toBe(true)
  })

  it('历史可点击：选中提交后右侧显示详情', async () => {
    render(<GitPanel dirPath={REPO} />)

    fireEvent.click(await screen.findByTestId('git-section-history'))
    fireEvent.click(await screen.findByTestId('git-history-row'))

    expect(await screen.findByTestId('git-history-detail')).toBeInTheDocument()
    expect(api.getGitCommitDetail).toHaveBeenCalledWith(REPO, 'abc1234')
  })

  it('设置分区可打开并保存仓库级配置', async () => {
    render(<GitPanel dirPath={REPO} />)

    fireEvent.click(await screen.findByTestId('git-section-settings'))

    expect(await screen.findByTestId('git-settings-panel')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('用户名'), { target: { value: '新名字' } })
    fireEvent.click(screen.getByTestId('git-settings-save'))

    await waitFor(() =>
      expect(api.saveGitConfig).toHaveBeenCalledWith(
        REPO,
        expect.objectContaining({ userName: '新名字' }),
      ),
    )
  })

  it('未初始化时提供「初始化仓库」按钮，点击后调用 initGitRepo', async () => {
    api.getGitStatus.mockResolvedValue(
      statusOf({ isRepo: false, branch: null, remoteUrl: null, files: [] }),
    )
    render(<GitPanel dirPath={REPO} appId="jymp2e6cd25d25f55ef4" />)

    const init = (await screen.findByTestId('git-panel-init')) as HTMLButtonElement
    expect(init.disabled).toBe(false)
    fireEvent.click(init)

    await waitFor(() =>
      expect(api.initGitRepo).toHaveBeenCalledWith(REPO, 'jymp2e6cd25d25f55ef4'),
    )
  })

  it('有未提交改动时「上传」「发布」置灰（上传只推送，不替你提交）', async () => {
    api.getGitStatus.mockResolvedValue(
      statusOf({ files: [{ path: 'app.json', index: 'M', worktree: 'M' }], ahead: 1 }),
    )
    render(<GitPanel dirPath={REPO} appId="jymp0da9199b8c6fcefb" />)

    await screen.findByTestId('git-file-row')
    expect((screen.getByTestId('git-panel-upload') as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId('git-panel-publish') as HTMLButtonElement).disabled).toBe(true)
  })

  it('工作区干净且有未推送提交时「上传」可用', async () => {
    api.getGitStatus.mockResolvedValue(statusOf({ files: [], ahead: 2 }))
    render(<GitPanel dirPath={REPO} appId="jymp0da9199b8c6fcefb" />)

    await screen.findByTestId('git-branch-name')
    expect((screen.getByTestId('git-panel-upload') as HTMLButtonElement).disabled).toBe(false)
  })

  it('有 upstream 且没有待推送提交时「上传」置灰（空操作）', async () => {
    api.getGitStatus.mockResolvedValue(
      statusOf({ files: [], ahead: 0, upstream: 'origin/main' }),
    )
    render(<GitPanel dirPath={REPO} appId="jymp0da9199b8c6fcefb" />)

    await screen.findByTestId('git-branch-name')
    expect((screen.getByTestId('git-panel-upload') as HTMLButtonElement).disabled).toBe(true)
  })

  it('刚上传完（无待推送提交）「发布」仍可用：发布是打 tag 触发编译，不依赖未推送提交', async () => {
    api.getGitStatus.mockResolvedValue(
      statusOf({ files: [], ahead: 0, upstream: 'origin/main' }),
    )
    render(<GitPanel dirPath={REPO} appId="jymp0da9199b8c6fcefb" />)

    await screen.findByTestId('git-branch-name')
    expect((screen.getByTestId('git-panel-publish') as HTMLButtonElement).disabled).toBe(false)
  })

  it('没有 upstream（首次上传）时「上传」可用', async () => {
    api.getGitStatus.mockResolvedValue(statusOf({ files: [], ahead: 0, upstream: null }))
    render(<GitPanel dirPath={REPO} appId="jymp0da9199b8c6fcefb" />)

    await screen.findByTestId('git-branch-name')
    expect((screen.getByTestId('git-panel-upload') as HTMLButtonElement).disabled).toBe(false)
  })

  it('「日志」按钮切换底部日志分区（可拖拽高度）', async () => {
    render(<GitPanel dirPath={REPO} appId="jymp0da9199b8c6fcefb" />)

    await screen.findByTestId('git-branch-name')
    expect(screen.queryByTestId('git-log-region')).toBeNull()

    fireEvent.click(screen.getByTestId('git-panel-log-toggle'))
    expect(await screen.findByTestId('git-log-region')).toBeInTheDocument()
    // 日志分区在下方，带可拖拽的分隔条。
    expect(screen.getByTestId('git-log-resizer')).toBeInTheDocument()
    expect(screen.getByTestId('git-log-panel')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('git-panel-log-toggle'))
    await waitFor(() => expect(screen.queryByTestId('git-log-region')).toBeNull())
  })

  it('远程地址只读展示：显示 origin，但没有任何修改入口', async () => {    render(<GitPanel dirPath={REPO} />)

    const remote = await screen.findByTestId('git-remote-url')
    expect(remote).toHaveTextContent(/gitlab\.local/)
    // 只读：既不是输入框，也没有"设置/修改远程"这类控件。
    expect(remote.tagName).not.toBe('INPUT')
    expect(screen.queryByLabelText(/远程/)).toBeNull()
    expect(screen.queryByRole('textbox', { name: /远程/ })).toBeNull()
    const remoteSection = remote.closest('div')!
    expect(within(remoteSection).queryAllByRole('button')).toHaveLength(0)
  })
})
