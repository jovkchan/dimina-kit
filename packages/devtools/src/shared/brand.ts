/**
 * The application's display name — the single owner for every user-visible
 * occurrence: window title, app menu, packaged `productName`, and the
 * pre-hydration HTML `<title>` (injected at build time by the brand HTML
 * plugin in `vite.config.ts` / `vite.config.simulator.ts`).
 *
 * `app.setName()` derives Electron's `userData` directory from this value, so
 * a rename would otherwise move the on-disk project list, settings and compile
 * output. `runDevtoolsBootstrap` pins `userData` to the path Electron derived
 * from the package name before calling `setName`, so this constant is free to
 * change without stranding existing installs' data.
 */
export const DEFAULT_APP_NAME = '金翼小程序开发工具'
