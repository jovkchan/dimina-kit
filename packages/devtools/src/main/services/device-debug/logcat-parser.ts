export interface ParsedRenderConsoleLine {
  level: 'log' | 'warn' | 'error'
  text: string
}

/**
 * Parse Chromium's logcat console line:
 * `[INFO:CONSOLE(42)] "<message>", source: <url> (<line>)`.
 *
 * The message may contain raw JSON quotes (the device console hook serializes
 * objects before calling console.*), so trimming the `, source: ` suffix is
 * safer than JSON-parsing the first quote pair.
 */
export function parseChromiumConsoleLine(text: string): ParsedRenderConsoleLine | null {
  const match = text.match(/\[(\w+):CONSOLE\(\d+\)\]\s*([\s\S]*)$/)
  if (!match) return null
  let content = match[2] ?? ''
  const sourceIndex = content.lastIndexOf(', source: ')
  if (sourceIndex !== -1) content = content.slice(0, sourceIndex)
  if (content.startsWith('"')) content = content.slice(1)
  if (content.endsWith('"')) content = content.slice(0, -1)
  const rawLevel = match[1]
  return {
    level: rawLevel === 'ERROR' ? 'error' : rawLevel === 'WARNING' ? 'warn' : 'log',
    text: content,
  }
}
