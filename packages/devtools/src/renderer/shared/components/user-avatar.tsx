import { useEffect, useState } from 'react'
import { getAuthSession, onAuthSessionChanged, type AuthSession } from '@/shared/api'

/** 头像只需要这几个字段，避免把整个 session（含 token）传进组件。 */
export interface AvatarUser {
  userName: string
  nickName: string
  avatar: string
}

/**
 * 头像回退：没有图片时用昵称（或账号）首字母。
 *
 * 中文取第一个字，英文取首字母大写 —— 与常见 IM 的头像规则一致。
 */
export function initialOf(user: AvatarUser): string {
  const name = (user.nickName || user.userName || '').trim()
  if (!name) return '?'
  const first = Array.from(name)[0] ?? '?'
  return /[a-z]/i.test(first) ? first.toUpperCase() : first
}

/**
 * 订阅当前登录用户。
 *
 * 登录态由主进程单例持有，这里只是读一份快照并跟随变化 —— 两个窗口（项目列表 /
 * 工作台）因此永远显示同一个用户。
 */
export function useAuthUser(): AvatarUser | null {
  const [user, setUser] = useState<AvatarUser | null>(null)

  useEffect(() => {
    let alive = true
    const apply = (session: AuthSession | null): void => {
      if (!alive) return
      setUser(session ? {
        userName: session.user.userName,
        nickName: session.user.nickName,
        avatar: session.user.avatar,
      } : null)
    }
    getAuthSession().then(apply).catch(() => {})
    const off = onAuthSessionChanged(apply)
    return () => {
      alive = false
      off()
    }
  }, [])

  return user
}

interface UserAvatarProps {
  user: AvatarUser
  /** 像素尺寸，默认 28（工具栏高度 40 下留出上下边距）。 */
  size?: number
  className?: string
}

/** 圆形头像：有图片用图片，否则用首字母色块。 */
export function UserAvatar({ user, size = 28, className = '' }: UserAvatarProps) {
  const style = { width: size, height: size }
  if (user.avatar) {
    return (
      <img
        src={user.avatar}
        alt=""
        style={style}
        className={`rounded-full object-cover ${className}`}
      />
    )
  }
  return (
    <span
      style={{ ...style, fontSize: Math.round(size * 0.45) }}
      className={`flex items-center justify-center rounded-full bg-accent font-medium text-text-white ${className}`}
    >
      {initialOf(user)}
    </span>
  )
}
