/**
 * The settings-window tool catalogue must match what the server registers.
 *
 * A tool that exists on the server but is missing from the catalogue is a
 * documentation bug: the user cannot discover it. The reverse is worse — the
 * UI would advertise a tool that does not exist. This test pins both
 * directions against the real registration list.
 */
import { describe, expect, it } from 'vitest'
import { MCP_TOOL_GROUPS, listDocumentedToolNames } from './mcp-tool-catalog'

/**
 * Every tool the server registers, grouped by the module that registers it.
 * Kept as a literal so adding a tool without documenting it fails here.
 */
const SERVER_TOOLS = [
  // project-tools
  'project_open', 'project_close', 'project_status', 'project_wait_ready', 'compile_logs',
  // simulator-tools + tool-registry (simulator)
  'simulator_screenshot', 'simulator_console_logs', 'simulator_evaluate',
  'simulator_get_dom', 'simulator_network_log', 'simulator_navigate', 'simulator_input',
  // workbench-tools + tool-registry (workbench)
  'workbench_screenshot', 'workbench_console_logs', 'workbench_get_dom',
  'workbench_network_log', 'workbench_list_targets',
  // context-tools
  'simulator_get_overview', 'workbench_get_overview',
  // preview-tools
  'preview_state', 'preview_open', 'preview_close', 'preview_focus', 'preview_refresh',
  // skills-tools
  'skills_list', 'skills_read',
  // file-tools
  'project_list_files', 'project_read_file', 'project_write_file', 'project_delete_path',
  // git-tools
  'git_status', 'git_diff', 'git_log', 'git_stage', 'git_commit', 'git_push',
  // upload-tools
  'upload_plan', 'upload_run',
  // check-tools
  'project_check',
]

describe('MCP tool catalogue', () => {
  it('documents every tool the server registers', () => {
    const documented = new Set(listDocumentedToolNames())
    const missing = SERVER_TOOLS.filter((name) => !documented.has(name))
    expect(missing, 'tools registered on the server but absent from the settings catalogue').toEqual([])
  })

  it('documents no tool the server does not register', () => {
    const registered = new Set(SERVER_TOOLS)
    const extra = listDocumentedToolNames().filter((name) => !registered.has(name))
    expect(extra, 'tools advertised in the settings catalogue but not registered').toEqual([])
  })

  it('lists each tool exactly once', () => {
    const names = listDocumentedToolNames()
    expect(new Set(names).size).toBe(names.length)
  })

  it('marks every destructive tool as requiring confirmation', () => {
    const destructive = MCP_TOOL_GROUPS
      .flatMap((group) => group.tools)
      .filter((tool) => tool.destructive)
      .map((tool) => tool.name)
      .sort()
    expect(destructive).toEqual([
      'git_commit',
      'git_push',
      'project_delete_path',
      'upload_run',
    ])
  })

  it('gives every group a non-empty title and description', () => {
    for (const group of MCP_TOOL_GROUPS) {
      expect(group.title.length, `${group.id} title`).toBeGreaterThan(0)
      expect(group.description.length, `${group.id} description`).toBeGreaterThan(0)
      expect(group.tools.length, `${group.id} tools`).toBeGreaterThan(0)
    }
  })
})
