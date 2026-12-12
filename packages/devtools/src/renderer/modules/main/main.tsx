import { useState, useEffect } from 'react'
import { ProjectListScreen } from '@/modules/main/features/project-list/project-list-screen'
import {
  addProject,
  bindRemoteProject,
  chooseProjectDirectory,
  createProject,
  getBranding,
  getCreateProjectDefaults,
  getThumbnail,
  listProjects,
  listRemoteProjects,
  listTemplates,
  onProjectCreateSubmitted,
  onProjectCreateFailed,
  onWindowNavigateBack,
  onWindowOpenProject,
  openCreateProjectDialog,
  openEditProjectDialog,
  openProjectWindow,
  readableIpcError,
  removeProject,
  showProjectCreateDialog,
  updateProject,
} from '@/shared/api'
import { ProjectEditDialog } from '@/shared/components/project-edit-dialog'
import type { Project, ProjectPatch } from '@/shared/types'

export default function Main() {
  const [projectList, setProjectList] = useState<Project[]>([])
  const [remoteApps, setRemoteApps] = useState<{ appId: string; name: string }[]>([])
  /** 远端列表拉取失败的原因（地址配错 / 服务不可达）；成功时为 null。 */
  const [remoteError, setRemoteError] = useState<string | null>(null)
  /** 新建项目提交失败的原因（参数校验不过等）；成功提交后清空。 */
  const [createError, setCreateError] = useState<string | null>(null)
  const [thumbnails, setThumbnails] = useState<Record<string, string | null>>({})
  const [editingProject, setEditingProject] = useState<Project | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)

  async function loadProjects() {
    setProjectList(await listProjects())
    // 服务端应用只用于与本地项目对账；未登录/服务端不可达都不该影响本地列表，
    // 所以这里独立兜底 —— 但失败原因要显示出来，否则"地址配错"和"确实没有应用"
    // 在界面上完全一样。
    try {
      const remote = await listRemoteProjects()
      setRemoteApps(remote.apps)
      setRemoteError(remote.error ?? null)
    } catch (err) {
      setRemoteApps([])
      setRemoteError(err instanceof Error ? err.message : String(err))
    }
  }

  useEffect(() => {
    loadProjects()
    getBranding()
      .then((b) => {
        if (b?.appName) {
          document.title = b.appName
        }
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (projectList.length === 0) return
    Promise.all(
      projectList.map((p) =>
        getThumbnail(p.path).then((t) => [p.path, t] as const),
      ),
    ).then((entries) => setThumbnails(Object.fromEntries(entries)))
  }, [projectList])

  // Fired when the user asks to come back to the project list (菜单「打开项目」)
  // so the list reflects anything that changed while they were in a workbench
  // window (e.g. lastOpened).
  useEffect(() => {
    return onWindowNavigateBack(() => {
      listProjects().then(setProjectList)
    })
  }, [])

  // Main-pushed open (MCP project_open): same path as a user click — asking
  // main to spawn a workbench window is what compiles and attaches the
  // simulator.
  useEffect(() => {
    return onWindowOpenProject((p) => {
      openProjectWindow({ name: p.name, path: p.path })
    })
  }, [])

  // The overlay panel already hides itself (main-side) before relaying the
  // submission — see project-create.ts's Submit handler — so this only needs
  // to run the existing scaffold flow, not manage any open/closed state.
  useEffect(() => {
    return onProjectCreateSubmitted(handleCreateSubmit)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 提交失败必须可见：提交是单向 send，主进程校验失败时渲染层收不到回应，
  // 不显示原因的话用户只看到"对话框消失、界面卡住、没有任何请求"。
  useEffect(() => {
    return onProjectCreateFailed((message) => {
      setCreateError(message)
    })
  }, [])

  async function handleAdd() {
    const dirPath = await chooseProjectDirectory()
    if (!dirPath) return
    let project: Project
    try {
      project = await addProject(dirPath)
    } catch {
      // main 端已经通过 native dialog 提示了错误（无效的小程序目录等）
      return
    }
    await loadProjects()
    handleOpen(project)
  }

  async function handleCreate() {
    // First try the host-supplied dialog (downstream host/etc.). It can return:
    //   null              → user cancelled or no host hook → use built-in
    //   { ready: Project} → host already created the project, just refresh
    //   CreateProjectInput→ host collected inputs, we materialise the template
    let result: Awaited<ReturnType<typeof openCreateProjectDialog>>
    try {
      result = await openCreateProjectDialog()
    } catch {
      result = null
    }

    if (result && 'ready' in result) {
      // Host backend already created the project; just refresh and open.
      await loadProjects()
      handleOpen(result.ready)
      return
    }

    if (result) {
      // CreateProjectInput shape — run our scaffold flow. Errors here are
      // surfaced by the main process via a native dialog (mirroring the
      // Add flow), so the renderer only needs to bail out quietly.
      let project: Project
      try {
        project = await createProject(result)
      } catch {
        return
      }
      await loadProjects()
      handleOpen(project)
      return
    }

    // Built-in path: fetch the merged catalog and the suggested base dir
    // in parallel, then ask main to show the overlay-panel dialog.
    const [tplsResult, defaultsResult] = await Promise.allSettled([
      listTemplates(),
      getCreateProjectDefaults(),
    ])
    showProjectCreateDialog({
      templates: tplsResult.status === 'fulfilled' ? tplsResult.value : [],
      defaultBaseDir: defaultsResult.status === 'fulfilled' ? defaultsResult.value.baseDir : '',
    })
  }

  async function handleCreateSubmit(input: {
    name: string
    parentDir: string
    templateId: string
  }) {
    setCreateError(null)
    let project: Project
    try {
      // Errors surfaced via native dialog from the main process; bail quietly.
      project = await createProject(input)
    } catch (err) {
      // 主进程已经弹了原生对话框，这里再留一份文字记录，避免用户关掉对话框后
      // 完全不知道刚才发生了什么。
      setCreateError(err instanceof Error ? err.message : String(err))
      return
    }
    await loadProjects()
    handleOpen(project)
  }

  async function handleRemove(p: Project) {
    await removeProject(p.path)
    await loadProjects()
  }

  // First try the host-supplied dialog. `reply === null` means no hook is
  // configured, so fall back to the built-in dialog. A configured hook
  // always resolves `{ result }`, even when the user cancelled it
  // (`result: null`) — that case must NOT fall through to the built-in
  // dialog, unlike the create flow's collapsed-to-null wire shape.
  async function handleEdit(p: Project) {
    let reply: Awaited<ReturnType<typeof openEditProjectDialog>>
    try {
      reply = await openEditProjectDialog(p.path)
    } catch {
      reply = null
    }
    if (!reply) {
      setEditError(null)
      setSavingEdit(false)
      setEditingProject(p)
      return
    }
    const result = reply.result
    if (!result) return
    if ('updated' in result) {
      await loadProjects()
      return
    }
    try {
      await updateProject(p.path, result)
    } catch (err) {
      console.warn('[projects] failed to update project', err)
      return
    }
    await loadProjects()
  }

  async function handleEditSubmit(patch: ProjectPatch) {
    const target = editingProject
    if (!target || savingEdit) return
    // No field actually changed (dialog re-submitted the seeded values) —
    // nothing to send, just close.
    if (Object.keys(patch).length === 0) {
      setEditingProject(null)
      return
    }
    setSavingEdit(true)
    setEditError(null)
    let updated: Project
    try {
      updated = await updateProject(target.path, patch)
    } catch (err) {
      // Keep the dialog open with the user's input so a rejected edit (empty
      // name, record gone, provider doesn't support editing) can be
      // corrected instead of silently discarded.
      setEditError(err instanceof Error ? err.message : String(err))
      setSavingEdit(false)
      return
    }
    // Apply the provider's returned record to the list directly instead of
    // waiting on the next loadProjects(): a remote provider that is only
    // eventually consistent could still answer that reload with the
    // pre-edit record, which would look like the edit got reverted right
    // after it was saved.
    setProjectList((prev) => prev.map((p) => (p.path === target.path ? updated : p)))
    setSavingEdit(false)
    setEditingProject(null)
    // Reconciling with the backend is a separate concern from closing the
    // dialog — its failure must not resurrect a dialog the user already saw
    // close successfully.
    loadProjects().catch((err) => console.warn('[projects] failed to reload after edit', err))
  }

  function handleEditCancel() {
    setEditError(null)
    setSavingEdit(false)
    setEditingProject(null)
  }

  function handleOpen(p: Project) {
    openProjectWindow(p)
  }

  // 服务端有、本机没有目录的应用：选一个已有的源码目录把 appid 绑上去。
  // 不自动打开 —— 绑定只是让这个目录进列表，用户接下来自己决定打开哪个。
  async function handleBindRemote(app: { appId: string; name: string }) {
    const dirPath = await chooseProjectDirectory()
    if (!dirPath) return
    try {
      await bindRemoteProject({ appId: app.appId, dirPath })
    } catch (err) {
      // 目录里已有别的 appid 属于冲突，必须让用户看到原因而不是静默失败。
      window.alert(readableIpcError(err))
      return
    }
    await loadProjects()
  }

  return (
    <>
      <ProjectListScreen
        projects={projectList}
        onAdd={handleAdd}
        onCreate={handleCreate}
        onOpen={handleOpen}
        onEdit={handleEdit}
        onRemove={handleRemove}
        thumbnails={thumbnails}
        remoteApps={remoteApps}
        remoteError={remoteError}
        createError={createError}
        onBindRemote={handleBindRemote}
      />
      <ProjectEditDialog
        open={editingProject !== null}
        project={editingProject}
        error={editError}
        submitting={savingEdit}
        onSubmit={handleEditSubmit}
        onCancel={handleEditCancel}
      />
    </>
  )
}
