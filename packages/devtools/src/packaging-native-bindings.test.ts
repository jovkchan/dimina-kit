/**
 * The packaged desktop client compiles mini programs in the main process, so
 * the module collector must include the platform native binaries of both
 * esbuild and oxc-parser. They are optional dependencies of those packages,
 * which pnpm's layout does not expose as direct children of the devtools
 * package; declaring them here keeps electron-builder from dropping them and
 * leaving compilation failing with "Cannot find native binding".
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

describe('packaging — native compiler bindings are host dependencies', () => {
  it('declares every released platform esbuild and oxc-parser binding', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf-8'))
    const optionalDependencies = pkg.optionalDependencies ?? {}

    expect(optionalDependencies).toMatchObject({
      '@esbuild/darwin-arm64': expect.any(String),
      '@esbuild/darwin-x64': expect.any(String),
      '@esbuild/linux-x64': expect.any(String),
      '@esbuild/win32-x64': expect.any(String),
      '@oxc-parser/binding-darwin-arm64': expect.any(String),
      '@oxc-parser/binding-darwin-x64': expect.any(String),
      '@oxc-parser/binding-linux-x64-gnu': expect.any(String),
      '@oxc-parser/binding-win32-x64-msvc': expect.any(String),
    })
  })

  it('unpacks both native scopes from app.asar', () => {
    const yaml = fs.readFileSync(path.join(packageRoot, 'electron-builder.yml'), 'utf-8')
    const block = yaml.match(/^asarUnpack:\s*\n((?:[ \t]+.*\n?)+)/m)?.[1] ?? ''

    expect(block).toContain('**/node_modules/@esbuild/**')
    expect(block).toContain('**/node_modules/@oxc-parser/**')
  })
})
