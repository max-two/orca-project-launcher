import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, describe, hostError, mockHost, test } from 'orca/testing'
import type { RunProblem } from './protocol'
import { canLockFolders, makeWorld, repo, request } from './testing/world'

describe('a failed check creates nothing', () => {
  const failsWith = async (
    kind: RunProblem['kind'],
    world: ReturnType<typeof makeWorld>,
    input = request()
  ) => {
    const run = await world.create(input)
    assert.equal(run.status === 'failed' && run.problem.kind, kind, JSON.stringify(run))
    assert.deepEqual(world.callsTo('gh', 'repo'), [])
    assert.deepEqual(world.callsTo('orca', 'repo'), [])
    assert.deepEqual(world.callsTo('orca', 'agent', 'launch'), [])
  }

  for (const name of ['', '-x', '.x', 'a/b', 'a b', 'x.git', '$(id)', '..', 'a\nb']) {
    test(`the name ${JSON.stringify(name)}`, () =>
      failsWith('invalid-name', makeWorld(), request({ name })))
  }
  test('an idea too long for a command', () =>
    failsWith('idea-too-long', makeWorld(), request({ idea: 'x'.repeat(15_000) })))
  test('a relative folder', () =>
    failsWith('invalid-folder', makeWorld({}, { settings: { folder: 'code' } })))
  test('a folder that cannot be made', async () => {
    const world = makeWorld()
    writeFileSync(join(world.home, 'orca'), 'a file, not a folder')
    await failsWith('invalid-folder', world)
  })
  if (canLockFolders) {
    test('a folder that cannot be written to', async () => {
      const world = makeWorld()
      mkdirSync(world.projects, { recursive: true })
      chmodSync(world.projects, 0o555)
      await failsWith('invalid-folder', world)
    })
  }
  test('the folder exists', async () => {
    const world = makeWorld()
    mkdirSync(join(world.projects, 'wine-log'), { recursive: true })
    await failsWith('folder-exists', world)
  })
  test('the folder is a broken link', async () => {
    const world = makeWorld()
    mkdirSync(world.projects, { recursive: true })
    symlinkSync(join(world.home, 'gone'), join(world.projects, 'wine-log'), 'junction')
    await failsWith('folder-exists', world)
  })
  for (const [fail, reason] of [
    ['long-output', /HTTP 502\.$/],
    ['orca-long-output', /the reason\.$/]
  ] as const) {
    test(`${fail}: the message is short enough for Orca to draw`, async () => {
      const run = await makeWorld({ fail }).create()
      assert.ok(run.status === 'failed')
      assert.match(run.problem.message, reason)
      assert.ok(run.problem.message.length < 16_384)
    })
  }
  test('gh is missing', () => failsWith('gh-missing', makeWorld({}, { programs: ['orca'] })))
  test('git is there but does not run', () =>
    failsWith('git-missing', makeWorld({}, { brokenGit: true })))
  test('gh is signed out', () => failsWith('gh-signed-out', makeWorld({ fail: 'signed-out' })))
  test('the owner is someone else', () =>
    failsWith('owner-unavailable', makeWorld(), request({ owner: 'hubot' })))
  test('the template is gone', () =>
    failsWith('template-unavailable', makeWorld(), request({ template: 'octocat/gone' })))
  test('the repo exists', () =>
    failsWith('repo-exists', makeWorld({ others: [repo('octocat/wine-log')] })))
  // Only a 404 means the name is free.
  test('GitHub cannot say whether the repo exists', () =>
    failsWith('github-failed', makeWorld({ unreadable: ['octocat/wine-log'] })))
  test('Orca does not answer', () =>
    failsWith('orca-unreachable', makeWorld({ fail: 'orca-down' })))
  test('the chosen agent is not installed', () =>
    failsWith('agent-unavailable', makeWorld({}, { settings: { agent: 'codex' } })))
  test('the run cannot be saved', async () => {
    const world = makeWorld()
    const refuse = () => {
      throw hostError('action_failed', 'disk full')
    }
    const host = mockHost({
      capabilities: ['settings:own', 'storage:own'],
      results: { 'storage.set': refuse }
    })
    const worker = await world.mountOn(host)
    await worker.request('run.start', request())
    const run = await world.finished(worker)
    assert.equal(run.status === 'failed' && run.problem.kind, 'not-saved', JSON.stringify(run))
    assert.deepEqual(world.callsTo('gh', 'repo'), [])
    await worker.deactivate()
  })
  test('there is no agent', () => failsWith('agent-unavailable', makeWorld({ agents: [] })))
})
