import { Menu, dialog, type MenuItemConstructorOptions } from 'electron'
import type { MenuContext } from '../../shared/types.js'

/**
 * The About dialog.
 *
 * Electron's built-in `role: 'about'` shows the Electron version, which is
 * meaningless to a user of this app — it answers "what am I running" with the
 * framework's number. This shows the app's own version and offers the one
 * action that belongs here: check for updates.
 */
async function showAbout(ctx: MenuContext): Promise<void> {
  const canCheck = typeof ctx.checkForUpdates === 'function'
  const buttons = canCheck ? ['检查更新', '确定'] : ['确定']
  const { response } = await dialog.showMessageBox({
    type: 'info',
    title: `关于 ${ctx.appName}`,
    message: ctx.appName,
    detail: `版本 ${ctx.appVersion}`,
    buttons,
    defaultId: buttons.length - 1,
    cancelId: buttons.length - 1,
    noLink: true,
  })
  if (!canCheck || response !== 0) return

  const outcome = await ctx.checkForUpdates!()
  // `installed` means the installer is taking over and this process is about
  // to quit — a dialog here would flash and disappear.
  if (outcome.status === 'installed') return

  await dialog.showMessageBox({
    type: outcome.status === 'failed' ? 'error' : 'info',
    title: '检查更新',
    message:
      outcome.status === 'up-to-date'
        ? '已是最新版本'
        : outcome.status === 'unavailable'
          ? '当前运行方式不支持自动更新'
          : `更新失败：${outcome.error ?? '未知错误'}`,
    buttons: ['确定'],
    noLink: true,
  })
}

/**
 * The application menu.
 *
 * Deliberately minimal: this is a single-purpose dev tool, and every extra
 * item is a place for the user to get lost. Only three actions are genuinely
 * useful from the menu bar — open the settings window, see which version is
 * running, and go back to the project list. Everything else (reload, zoom,
 * devtools) is either a developer-only concern or already available in the
 * window itself.
 */
export function installAppMenu(ctx: MenuContext): void {
  const template: MenuItemConstructorOptions[] = [
    {
      label: ctx.appName,
      submenu: [
        {
          label: '开发工具设置',
          click: () => {
            void ctx.openSettings().catch(() => {})
          },
        },
        { type: 'separator' },
        { role: 'quit', label: '退出' },
      ],
    },
    {
      label: '项目',
      submenu: [
        {
          // Brings the project list forward so the user can pick a project —
          // it does not open one directly, so the label says what it does.
          label: '打开项目',
          click: () => {
            ctx.notify.windowNavigateBack()
          },
        },
      ],
    },
    {
      // A top-level item rather than a submenu: "关于" is a single action, and
      // burying it under the app-name menu made it look like a settings entry.
      label: '关于',
      click: () => {
        void showAbout(ctx).catch(() => {})
      },
    },
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
