/**
 * Upload surface: the one-click upload chain (stage → commit → push → publish)
 * exposed to MCP clients.
 *
 * The chain itself lives in `services/git/quick-upload.ts` and is shared with
 * the upload dialog, so both paths behave identically — including the
 * "code pushed but publish failed" half-success message.
 *
 * Two things MCP needs that the dialog gets from its own context:
 *   - the appId, read from the project's own `project.config.json` (the
 *     authoritative source, not a cached record field)
 *   - the login session, because publishing calls the server with the user's
 *     token and records them as the commit author
 *
 * Both are resolved per call: the user can switch projects or re-login while a
 * client is connected.
 */

import { listProjects } from '../projects/project-repository.js'
import { gitStatus } from '../git/index.js'
import { quickUpload, type QuickUploadResult } from '../git/quick-upload.js'
import { createMpsAppCreator } from '../mps/index.js'

export interface McpUploadSession {
  token: string
  baseUrl: string
  user: { userName: string; nickName?: string; employeeNo?: string }
}

export interface McpUploadHost {
  /** Root of the project the user is working in; '' when none is open. */
  projectRoot(): string
  /** Login session, or null when the app runs without a login gate. */
  session(): McpUploadSession | null
  /** mps base URL (`{server}/mps` or the local 8092). */
  mpsBaseUrl(): string
}

export interface UploadPlan {
  appId: string | null
  hasChanges: boolean
  /** Commits the local branch is ahead of its upstream. */
  ahead: number
  upstream: string | null
  /** True when the chain would push (no upstream, or local is ahead). */
  needsPush: boolean
  /** Why an upload cannot run right now; null when it can. */
  blockedBy: string | null
}

function requireRoot(host: McpUploadHost): string {
  const root = host.projectRoot()
  if (!root) throw new Error('no project is open — open a project before uploading')
  return root
}

/** The project's appId, read from its own config through the project repository. */
export function resolveProjectAppId(projectRoot: string): string | null {
  const project = listProjects().find((p) => p.path === projectRoot)
  return project?.appId ?? null
}

/**
 * What an upload would do, without doing it.
 *
 * Deliberately reports the blockers instead of throwing: a client asking
 * "can I upload?" should get an answer it can act on (log in, set an appId,
 * make a change) rather than an error it has to parse.
 */
export async function planUpload(host: McpUploadHost): Promise<UploadPlan> {
  const root = requireRoot(host)
  const appId = resolveProjectAppId(root)
  const status = await gitStatus(root)
  const session = host.session()

  let blockedBy: string | null = null
  if (!status.isRepo) blockedBy = 'the project is not a git repository'
  else if (!appId) blockedBy = 'project.config.json has no appid'
  else if (!session) blockedBy = 'not logged in — publishing needs a session'

  return {
    appId,
    hasChanges: status.files.length > 0,
    ahead: status.ahead,
    upstream: status.upstream,
    needsPush: !status.upstream || status.ahead > 0,
    blockedBy,
  }
}

export interface UploadRequest {
  message: string
  tag: string
  versionName?: string
  changelog?: string
}

export async function runUpload(
  host: McpUploadHost,
  request: UploadRequest,
): Promise<QuickUploadResult> {
  const root = requireRoot(host)
  const appId = resolveProjectAppId(root)
  if (!appId) throw new Error('project.config.json has no appid — cannot publish')
  const session = host.session()
  if (!session) throw new Error('not logged in — publishing needs a session')

  const user = session.user
  return quickUpload({
    dirPath: root,
    appId,
    message: request.message,
    tag: request.tag,
    versionName: request.versionName,
    changelog: request.changelog,
    author: {
      name: user.nickName?.trim() || user.userName,
      email: `${(user.employeeNo || user.userName).replace(/\s+/g, '')}@dimina.local`,
    },
    server: createMpsAppCreator({
      baseUrl: host.mpsBaseUrl() || `${session.baseUrl}/mps`,
      token: session.token,
    }),
  })
}
