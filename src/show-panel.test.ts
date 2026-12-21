import { join } from 'node:path'
import { assert, describe, test } from 'orca/testing'
import { makeWorld, manifest, type Scenario } from './testing/world'

const LOCAL = `local.${manifest.id}`
const FROM_GITHUB = `octocat.${manifest.id}`
const listed = (...keys: string[]) =>
  keys.map((pluginKey) => ({ pluginKey, status: 'idle', panels: [{ id: manifest.id }] }))
const workspace = (worktreeId: string, lastActivityAt: number, more = {}) => ({
  worktreeId,
  workspaceKind: 'git',
  hostId: 'local',
  isArchived: false,
  isActive: false,
  lastActivityAt,
  ...more
})

/** Runs a command and gives what it asked of Orca, after the list of plugins. */
async function command(
  scenario: Partial<Scenario>,
  pluginFolder?: string,
  id = 'open'
): Promise<string[]> {
  const world = makeWorld(scenario, { pluginFolder })
  const worker = await world.mount()
  try {
    await worker.command(id)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
  return world.calls().map((call) => call.slice(1, -1).join(' ')).slice(1)
}

describe('the command opens the copy of the plugin that runs it', () => {
  const installed = (key: string) => join('orca', 'plugins', key, '0a1b2c')
  const others = ['octocat.other', `octocat.not-${manifest.id}`]
  const cases: [name: string, keys: string[], folder: string, opened: string][] = [
    ['from a folder', [LOCAL], join('code', 'launcher'), LOCAL],
    ['from GitHub', [FROM_GITHUB], installed(FROM_GITHUB), FROM_GITHUB],
    ['both, from GitHub', [LOCAL, FROM_GITHUB], installed(FROM_GITHUB), FROM_GITHUB],
    ['both, from an installed folder', [FROM_GITHUB, LOCAL], installed(LOCAL), LOCAL],
    ['both, from a folder in development', [FROM_GITHUB, LOCAL], join('code', 'launcher'), LOCAL]
  ]
  for (const [name, keys, folder, opened] of cases) {
    test(name, async () => {
      const plugins = listed(...others, ...keys)
      assert.deepEqual(await command({ plugins }, folder), [`plugin open ${opened}`])
    })
  }
})

describe('from a full page such as Tasks, it goes to a workspace on this computer', () => {
  const open = { isActive: true }
  const cases: [name: string, lastOpen: ReturnType<typeof workspace>, opened: string][] = [
    ['the last open one, not the latest', workspace('open', 1, open), 'open'],
    ['the latest when none is marked', workspace('old', 1), 'new'],
    ['the latest when it is archived', workspace('gone', 9, { ...open, isArchived: true }), 'new'],
    ['the latest when it is elsewhere', workspace('far', 9, { ...open, hostId: 'ssh:box' }), 'new'],
    [
      'the latest when it is a folder workspace',
      workspace('folder:a', 9, { ...open, workspaceKind: 'folder-workspace' }),
      'new'
    ]
  ]
  for (const [name, lastOpen, opened] of cases) {
    test(name, async () => {
      const worktrees = [workspace('older', 2), workspace('new', 3), lastOpen]
      assert.deepEqual(await command({ fail: 'full-page', plugins: listed(LOCAL), worktrees }), [
        `plugin open ${LOCAL}`,
        'worktree ps',
        `worktree activate --worktree id:${opened}`,
        `plugin open ${LOCAL}`
      ])
    })
  }
})

test('"Create Project" opens the panel like "New Project"', async () => {
  const opened = await command({ plugins: listed(LOCAL) }, undefined, 'create-project')
  assert.deepEqual(opened, [`plugin open ${LOCAL}`])
})

test('without any workspace, the command fails', async () => {
  const scenario = { fail: 'no-workspace', plugins: listed(LOCAL) }
  await assert.rejects(command(scenario), /none is showing/)
})

test('a plugin Orca cannot show leaves the workspace as it is', async () => {
  const world = makeWorld({
    plugins: listed(LOCAL).map((plugin) => ({ ...plugin, status: 'disabled' })),
    worktrees: [workspace('new', 2)]
  })
  const worker = await world.mount()
  await assert.rejects(worker.command('open'), /is disabled/)
  await worker.deactivate()
  assert.deepEqual(world.callsTo('orca', 'worktree'), [])
})
