import type { Plugin } from 'vite'
import { DEFAULT_APP_NAME } from './src/shared/brand'

/**
 * Replaces the `%APP_NAME%` token in entry HTML with {@link DEFAULT_APP_NAME}.
 *
 * The `<title>` is what the window shows before React mounts (and what a
 * crashed renderer leaves behind), so it cannot read the brand from the
 * renderer bundle. Substituting at build time keeps the HTML static while
 * still deriving the name from the one TS constant.
 */
export function brandHtmlPlugin(): Plugin {
  return {
    name: 'dimina-brand-html',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replaceAll('%APP_NAME%', DEFAULT_APP_NAME),
    },
  }
}
