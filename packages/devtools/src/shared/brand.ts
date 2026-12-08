/**
 * The application's display name — the single owner for every user-visible
 * occurrence: window title, app menu, packaged `productName`, and the
 * pre-hydration HTML `<title>` (injected at build time by the brand HTML
 * plugin in `vite.config.ts` / `vite.config.simulator.ts`).
 *
 * `app.setName()` derives Electron's `userData` directory from this value, so
 * changing it also moves the on-disk project list, settings and compile
 * output. Keep that in mind before renaming: existing installs will look
 * empty until their data is migrated.
 */
export const DEFAULT_APP_NAME = 'JinYiDC DevTools'
