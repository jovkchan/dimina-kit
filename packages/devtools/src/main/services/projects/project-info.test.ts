/**
 * `getProjectInfo` feeds the 项目配置 tab.
 *
 * Contracts pinned here:
 *  - the appid comes from the project's own config, and a blank one is null
 *    (the UI shows 未配置 rather than an empty row)
 *  - the display name prefers `projectname` (URL-decoded) over the directory
 *  - page count and entry page come from `app.json`
 *  - a mini-game reports its synthetic single page
 *  - `miniprogramRoot` is surfaced only when the project declares one
 *  - an empty path yields an empty record instead of throwing
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '/tmp/dimina-test-userdata') },
  default: {},
}))

import { getProjectInfo } from './project-repository.js'

let root = ''
let projectRoot = ''

function write(rel: string, content: string): void {
  const file = path.join(projectRoot, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content, 'utf8')
}

function writeJson(rel: string, value: unknown): void {
  write(rel, JSON.stringify(value, null, 2))
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'project-info-'))
  projectRoot = path.join(root, 'my-app')
  fs.mkdirSync(projectRoot, { recursive: true })
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

describe('getProjectInfo', () => {
  it('reports appid, name, type, pages and entry page', () => {
    writeJson('project.config.json', { appid: 'wx123', projectname: 'demo-app' })
    writeJson('app.json', { pages: ['pages/index/index', 'pages/other/other'] })

    expect(getProjectInfo(projectRoot)).toEqual({
      path: projectRoot,
      name: 'demo-app',
      appId: 'wx123',
      type: 'miniprogram',
      pageCount: 2,
      entryPagePath: 'pages/index/index',
      miniprogramRoot: null,
    })
  })

  it('decodes a URL-encoded projectname', () => {
    writeJson('project.config.json', { appid: 'wx123', projectname: '%E6%BD%AE%E7%8E%A9%E6%97%8F' })
    writeJson('app.json', { pages: ['pages/index/index'] })
    expect(getProjectInfo(projectRoot).name).toBe('潮玩族')
  })

  it('falls back to the directory name when projectname is absent', () => {
    writeJson('project.config.json', { appid: 'wx123' })
    writeJson('app.json', { pages: ['pages/index/index'] })
    expect(getProjectInfo(projectRoot).name).toBe('my-app')
  })

  it('reports a blank appid as null so the UI can say 未配置', () => {
    writeJson('project.config.json', { appid: '   ' })
    writeJson('app.json', { pages: ['pages/index/index'] })
    expect(getProjectInfo(projectRoot).appId).toBeNull()
  })

  it('reports a missing appid as null', () => {
    writeJson('project.config.json', {})
    writeJson('app.json', { pages: ['pages/index/index'] })
    expect(getProjectInfo(projectRoot).appId).toBeNull()
  })

  it('surfaces miniprogramRoot when the project declares one', () => {
    writeJson('project.config.json', { appid: 'wx123', miniprogramRoot: 'miniprogram/' })
    writeJson('app.json', { pages: ['pages/index/index'] })
    expect(getProjectInfo(projectRoot).miniprogramRoot).toBe('miniprogram/')
  })

  it('reports a mini-game as a single synthetic page', () => {
    writeJson('project.config.json', { appid: 'wxgame', compileType: 'game' })
    writeJson('game.json', {})
    write('game.js', '')
    const info = getProjectInfo(projectRoot)
    expect(info.type).toBe('minigame')
    expect(info.pageCount).toBe(1)
    expect(info.entryPagePath).toBe('game')
  })

  it('reports zero pages when app.json is unreadable', () => {
    writeJson('project.config.json', { appid: 'wx123' })
    write('app.json', '{ not json')
    const info = getProjectInfo(projectRoot)
    expect(info.pageCount).toBe(0)
    expect(info.entryPagePath).toBe('')
  })

  it('returns an empty record for an empty path instead of throwing', () => {
    expect(getProjectInfo('')).toEqual({
      path: '',
      name: '',
      appId: null,
      type: 'miniprogram',
      pageCount: 0,
      entryPagePath: '',
      miniprogramRoot: null,
    })
  })
})
