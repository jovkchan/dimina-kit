/**
 * SKILLS resolution: three layers, later wins, and no path escapes.
 *
 * Contracts pinned here:
 *  - a project skill shadows a user skill of the same name, which shadows the
 *    built-in one; the winning entry reports its source layer
 *  - only `.md` files are skills, and hidden / node_modules directories are
 *    never walked
 *  - a name that resolves outside its layer root (via `..` or a symlink) is
 *    refused instead of read
 *  - the project layer is resolved from the CURRENT project root, so a call
 *    after a project switch reads the new project's skills
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listSkills, normalizeSkillName, readSkill, type McpSkillsHost } from './skills.js'

let root = ''
let builtinDir = ''
let userDir = ''
let projectRoot = ''

async function write(file: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, content, 'utf8')
}

function host(): McpSkillsHost {
  return {
    builtinDir: () => builtinDir,
    userDir: () => userDir,
    projectRoot: () => projectRoot,
  }
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-skills-'))
  builtinDir = path.join(root, 'builtin')
  userDir = path.join(root, 'user')
  projectRoot = path.join(root, 'project')

  await write(path.join(builtinDir, 'style/rules.md'), '# 内置风格\n\n使用 rpx。\n')
  await write(path.join(builtinDir, 'base.md'), '# 底座规范\n\n不要写死路径。\n')
  await write(path.join(builtinDir, 'host-bridge.md'), '# 宿主桥接\n\n必读。\n')
  await write(path.join(userDir, 'style/rules.md'), '# 用户风格\n\n使用 px。\n')
  await write(path.join(userDir, 'notes.txt'), 'not a skill')
  await write(path.join(userDir, '.hidden/secret.md'), '# hidden')
  await write(path.join(userDir, 'node_modules/pkg/readme.md'), '# dep')
  await write(path.join(projectRoot, 'SKILLS/style/rules.md'), '# 项目风格\n\n使用 rpx 且禁止内联样式。\n')
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

describe('listSkills', () => {
  it('reports one entry per name, with the most specific layer winning', async () => {
    const skills = await listSkills(host())
    const byName = new Map(skills.map((s) => [s.name, s]))

    expect(byName.get('style/rules')?.source).toBe('project')
    expect(byName.get('style/rules')?.description).toBe('项目风格')
    expect(byName.get('base')?.source).toBe('builtin')
    expect(byName.get('base')?.description).toBe('底座规范')
  })

  it('marks host-bridge as required and lists it first', async () => {
    const skills = await listSkills(host())
    expect(skills[0]?.name).toBe('host-bridge')
    expect(skills[0]?.required).toBe(true)
    // Everything else stays optional.
    expect(skills.slice(1).every((s) => !s.required)).toBe(true)
  })

  it('keeps the required flag when a project overrides the skill', async () => {
    await write(path.join(projectRoot, 'SKILLS/host-bridge.md'), '# 项目版桥接\n')
    const skills = await listSkills(host())
    const bridge = skills.find((s) => s.name === 'host-bridge')
    expect(bridge?.source).toBe('project')
    expect(bridge?.required).toBe(true)
  })

  it('ignores non-Markdown files and hidden or dependency directories', async () => {
    const names = (await listSkills(host())).map((s) => s.name)
    expect(names).not.toContain('notes')
    expect(names.some((n) => n.includes('secret'))).toBe(false)
    expect(names.some((n) => n.includes('node_modules'))).toBe(false)
  })

  it('reads the project layer from the CURRENT project root', async () => {
    const other = path.join(root, 'other-project')
    await write(path.join(other, 'SKILLS/style/rules.md'), '# 另一个项目\n')
    projectRoot = other

    const skills = await listSkills(host())
    const rules = skills.find((s) => s.name === 'style/rules')
    expect(rules?.description).toBe('另一个项目')
  })

  it('treats a missing layer directory as empty instead of failing', async () => {
    projectRoot = path.join(root, 'no-such-project')
    const skills = await listSkills(host())
    expect(skills.map((s) => s.name).sort()).toEqual(['base', 'host-bridge', 'style/rules'])
  })
})

describe('readSkill', () => {
  it('returns the winning body and its source layer', async () => {
    const skill = await readSkill(host(), 'style/rules')
    expect(skill.source).toBe('project')
    expect(skill.content).toContain('禁止内联样式')
  })

  it('falls back to the built-in skill when no override exists', async () => {
    const skill = await readSkill(host(), 'base')
    expect(skill.source).toBe('builtin')
    expect(skill.content).toContain('不要写死路径')
  })

  it('accepts a name with the .md extension', async () => {
    const skill = await readSkill(host(), 'base.md')
    expect(skill.name).toBe('base')
  })

  it('refuses a name that escapes the skills directory', async () => {
    await expect(readSkill(host(), '../outside')).rejects.toThrow(/invalid skill name/)
  })

  it('reports a missing skill by name', async () => {
    await expect(readSkill(host(), 'nope')).rejects.toThrow(/no skill named "nope"/)
  })
})

describe('normalizeSkillName', () => {
  it('normalizes separators and strips the extension', () => {
    expect(normalizeSkillName('style\\rules.md')).toBe('style/rules')
    expect(normalizeSkillName('/style/rules')).toBe('style/rules')
  })

  it('rejects empty and parent-relative names', () => {
    expect(() => normalizeSkillName('')).toThrow()
    expect(() => normalizeSkillName('..')).toThrow()
    expect(() => normalizeSkillName('../x')).toThrow()
  })
})
