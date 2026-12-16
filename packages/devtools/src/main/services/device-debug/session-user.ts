export interface DeviceDebugSessionUser {
  id: number
  name: string
  userName: string
  workCode: string
  position: string
  departmentId: number
  departmentNumber: string
  departmentName: string
  avatar: string
  token: string
  baseUrl: string
}

export interface DeviceDebugAuthSessionLike {
  token?: string
  baseUrl?: string
  user?: {
    userId?: number | string
    userName?: string
    nickName?: string
    employeeNo?: string
    avatar?: string
    deptName?: string
    roles?: string[]
  } | null
}

export function toDeviceDebugSessionUser(
  session: DeviceDebugAuthSessionLike | null | undefined,
): DeviceDebugSessionUser | null {
  if (!session?.user) return null
  const user = session.user
  const userName = (user.userName ?? '').trim()
  const name = (user.nickName ?? '').trim() || userName
  const workCode = (user.employeeNo ?? '').trim() || userName
  if (!name && !workCode) return null
  const roles = Array.isArray(user.roles)
    ? user.roles.map((role) => String(role).trim()).filter(Boolean)
    : []
  const id = Number(user.userId ?? 0)
  return {
    id: Number.isFinite(id) ? id : 0,
    name: name || workCode,
    userName: userName || name,
    workCode: workCode || name,
    position: roles.join(', '),
    departmentId: 0,
    departmentNumber: '',
    departmentName: (user.deptName ?? '').trim(),
    avatar: (user.avatar ?? '').trim(),
    token: (session.token ?? '').trim(),
    baseUrl: (session.baseUrl ?? '').trim(),
  }
}
