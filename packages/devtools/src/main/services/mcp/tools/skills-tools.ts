/**
 * SKILLS tools: let the AI client discover and read the Markdown guidance
 * files that keep it aligned with the project's conventions.
 *
 * `skills_list` is the orientation call — it reports every visible skill with
 * its source layer, so the client can tell a project override from the
 * built-in default. `skills_read` returns the winning body.
 */

import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { listSkills, readSkill, type McpSkillsHost } from '../skills.js'

function text(payload: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }] }
}

function errorText(message: string) {
  return { content: [{ type: 'text' as const, text: `Error: ${message}` }], isError: true as const }
}

export function registerSkillsTools(server: McpServer, host: McpSkillsHost): void {
  server.tool(
    'skills_list',
    'REQUIRED FIRST STEP after connecting: call this, then read every entry marked `required: true` with skills_read before writing any code. `host-bridge` is mandatory — it documents the Android host bridge (login token, current user, server environment, native dialogs, QR, signature, data push). Implement bridge features ONLY as that document specifies: never invent events or fields, never deny a documented capability.',
    {},
    async () => {
      try {
        return text({ skills: await listSkills(host) })
      } catch (err) {
        return errorText(err instanceof Error ? err.message : String(err))
      }
    },
  )

  server.tool(
    'skills_read',
    'Read one skill by name (the path without the .md extension, e.g. "host-bridge" or "style/rules"). The most specific layer wins: project SKILLS overrides user skills, which override the built-in defaults. Read every skill marked required in skills_list FIRST — `host-bridge` is the authoritative contract for host bridge features and must not be contradicted or extended by guesswork.',
    {
      name: z.string().describe('Skill name: its path relative to the skills directory, without .md'),
    },
    async ({ name }) => {
      try {
        const skill = await readSkill(host, name)
        return text(skill)
      } catch (err) {
        return errorText(err instanceof Error ? err.message : String(err))
      }
    },
  )
}
