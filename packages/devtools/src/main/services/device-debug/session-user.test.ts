import { describe, expect, it } from 'vitest'
import { toDeviceDebugSessionUser } from './session-user.js'

describe('toDeviceDebugSessionUser', () => {
  it('maps the logged-in client session to the debug base user payload', () => {
    const user = toDeviceDebugSessionUser({
      token: 'real-token',
      baseUrl: 'https://jcgo.example.com',
      user: {
        userId: 42,
        userName: 'zhangsan',
        nickName: '张三',
        employeeNo: 'OA_100',
        avatar: 'https://img.example.com/a.png',
        deptName: '信息部',
        roles: ['admin', 'developer'],
      },
    })

    expect(user).toEqual({
      id: 42,
      name: '张三',
      userName: 'zhangsan',
      workCode: 'OA_100',
      position: 'admin, developer',
      departmentId: 0,
      departmentNumber: '',
      departmentName: '信息部',
      avatar: 'https://img.example.com/a.png',
      token: 'real-token',
      baseUrl: 'https://jcgo.example.com',
    })
  })

  it('falls back to the login account when nickname and employee number are missing', () => {
    const user = toDeviceDebugSessionUser({
      token: 't',
      baseUrl: '',
      user: { userId: '7', userName: 'lisi' },
    })

    expect(user).toMatchObject({
      id: 7,
      name: 'lisi',
      userName: 'lisi',
      workCode: 'lisi',
    })
  })

  it('returns null when the client has no logged-in session', () => {
    expect(toDeviceDebugSessionUser(null)).toBeNull()
    expect(toDeviceDebugSessionUser({ token: 't', baseUrl: '', user: null })).toBeNull()
    expect(toDeviceDebugSessionUser({ token: 't', baseUrl: '', user: {} })).toBeNull()
  })
})
