// A worker that Orca stopped or lost, and the next one, which finds what it saved.
import { existsSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { assert, describe, test } from 'orca/testing'
import type { JsonValue } from 'orca/worker'
import type { UnfinishedStep } from './protocol'
import { makeWorld, request, type Scenario } from './testing/world'

type World = ReturnType<typeof makeWorld>

/** Starts a run that hangs at `stop`, and gives what was saved at that moment. */
async function interrupt(stop: string, more: Partial<Scenario> = {}) {
  const world = makeWorld({ fail: stop, ...more })
  const first = await world.mount()
  const started = await first.request('run.start', request({ idea: 'a wine log' }))
  while (!existsSync(join(world.home, 'hanging'))) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  const storage = structuredClone(first.host.data().storage) as Record<string, JsonValue>
  return { world, first, storage, started }
}

const creating = (world: World) => [
  ...world.callsTo('gh', 'repo'),
  ...world.callsTo('orca', 'repo', 'add'),
  ...world.callsTo('orca', 'agent', 'launch')
]

describe('a run cut off by a restart is reported, never continued', () => {
  const cases: [stop: string, step: UnfinishedStep, exists: RegExp, finishing: string[]][] = [
    ['stop:repo', 'clone', /no local folder$/, ['gh repo', 'orca repo', 'orca agent']],
    [
      'stop:partial-clone',
      'template-files',
      /without all its files$/,
      ['gh repo', 'orca repo', 'orca agent']
    ],
    ['stop:cloned', 'add-project', /with the template's files$/, ['orca repo', 'orca agent']],
    ['stop:add', 'add-project', /with the template's files$/, ['orca repo', 'orca agent']],
    ['stop:agent', 'open-agent', /added to Orca\. .*look in Orca first/, ['orca agent']]
  ]
  for (const [stop, step, exists, finishing] of cases) {
    test(stop, async () => {
      const { world, first, storage, started } = await interrupt(stop)
      const before = creating(world)
      if (stop === 'stop:agent') {
        // The agent's own change, not a broken clone.
        rmSync(join(world.folder, 'README.md'))
      }
      world.change({ fail: '' })
      const second = await world.mount(storage)
      assert.equal((await second.request('run.get')).status, 'checking')
      const run = await world.finished(second)
      assert.ok(run.status === 'unfinished', JSON.stringify(run))
      assert.equal(run.step, step)
      assert.equal(run.startedAt, started.status === 'running' && started.startedAt)
      assert.match(run.message, /^Orca stopped before/)
      const mayGoOn = stop === 'stop:repo' || stop === 'stop:partial-clone'
      assert.equal(/may still be finishing/.test(run.message), mayGoOn)
      assert.match(run.exists, /^https:\/\/github\.com\/octocat\/wine-log/)
      assert.match(run.exists, exists)
      assert.deepEqual(creating(world), before)

      await first.deactivate()
      if (stop === 'stop:partial-clone') {
        renameSync(world.folder, `${world.folder}-old`)
      }
      const pasted = world.paste(run.commands)
      assert.deepEqual(
        pasted.map((call) => call.slice(0, 2).join(' ')),
        finishing
      )
      assert.ok(pasted.at(-1)?.some((word) => word.endsWith('in my words: a wine log')))
      await second.deactivate()
    })
  }
  test('before the repo was created', async () => {
    const { world, first, storage } = await interrupt('stop:before-repo')
    const second = await world.mount(storage)
    const run = await world.finished(second)
    assert.ok(run.status === 'failed' && run.problem.kind === 'interrupted', JSON.stringify(run))
    assert.match(run.problem.message, /doesn't show octocat\/wine-log.*https:\/\/github\.com\/octocat\/wine-log/)
    assert.ok(!run.problem.message.includes('nothing was created'))
    await Promise.all([first.deactivate(), second.deactivate()])
  })
  test('while GitHub cannot be reached', async () => {
    const { world, first, storage } = await interrupt('stop:repo')
    world.change({ fail: '', unreadable: ['octocat/wine-log'] })
    const second = await world.mount(storage)
    const run = await world.finished(second)
    assert.ok(run.status === 'unfinished')
    assert.match(run.exists, /octocat\/wine-log, if it was created \(GitHub couldn't be asked\)/)

    // The next worker asks again.
    world.change({ fail: '' })
    const third = await world.mountOn(second.host)
    const later = await world.finished(third)
    assert.ok(later.status === 'unfinished')
    assert.match(later.exists, /octocat\/wine-log, and no local folder/)
    await Promise.all([first, second, third].map((worker) => worker.deactivate()))
  })
})

test('what was found after a restart is kept, whatever the person does next', async () => {
  const { world, first, storage } = await interrupt('stop:cloned')
  const second = await world.mount(storage)
  const run = await world.finished(second)
  rmSync(join(world.folder, 'README.md'))
  const third = await world.mountOn(second.host)
  assert.deepEqual(await third.request('run.get'), run)
  await Promise.all([first, second, third].map((worker) => worker.deactivate()))
})

test('stopping the worker ends its programs and leaves the run saved', async () => {
  const { first, storage } = await interrupt('stop:repo')
  await first.deactivate()
  assert.deepEqual(first.host.data().storage, storage)
})

test('a finished run comes back after a restart until it is cleared', async () => {
  const world = makeWorld({ fail: 'add' })
  const first = await world.mount()
  await first.request('run.start', request())
  const run = await world.finished(first)
  await first.deactivate()

  const second = await world.mountOn(first.host)
  assert.deepEqual(await second.request('run.get'), run)
  await second.request('run.clear')
  assert.deepEqual(second.host.data().storage, {})
  await second.deactivate()

  const third = await world.mountOn(first.host)
  assert.deepEqual(await third.request('run.get'), { status: 'idle' })
  await third.deactivate()
})

test('a created run saved before runs had the agent still comes back', async () => {
  const world = makeWorld()
  const run = {
    status: 'created',
    repo: 'octocat/wine-log',
    startedAt: 1000,
    url: 'https://github.com/octocat/wine-log',
    folder: world.folder,
    opened: 'chat',
    notes: []
  }
  const worker = await world.mount({ run: { version: 1, state: 'finished', run } })
  assert.deepEqual(await worker.request('run.get'), run)
  await worker.deactivate()
})

test('a worker that was replaced does not touch what its successor saved', async () => {
  const world = makeWorld({ fail: 'stop:cloned' }, { createLimit: 3000 })
  const old = await world.mount()
  await old.request('run.start', request())
  while (!existsSync(join(world.home, 'hanging'))) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  const next = await world.mountOn(old.host)
  await world.finished(next)
  await next.request('run.clear')
  await next.request('run.start', request({ name: '-x' }))
  const run = await world.finished(next)
  await world.finished(old)
  assert.deepEqual(world.callsTo('orca', 'agent', 'launch'), [])
  assert.deepEqual(await next.request('run.get'), run)
  const third = await world.mountOn(old.host)
  assert.deepEqual(await third.request('run.get'), run)
  await Promise.all([old, next, third].map((worker) => worker.deactivate()))
})

test('a saved run that cannot be read is reported, with the repo when that is known', async () => {
  const cases: [JsonValue, RegExp][] = [
    ['damaged', /look on GitHub/],
    [{ version: 1, state: 'going', job: { repo: 'octocat/wine-log' } }, /octocat\/wine-log/],
    [{ version: 2, state: 'finished', run: { repo: 'octocat/wine-log' } }, /octocat\/wine-log/]
  ]
  for (const [saved, message] of cases) {
    const world = makeWorld()
    const worker = await world.mount({ run: saved })
    const run = await worker.request('run.get')
    assert.ok(run.status === 'failed' && run.problem.kind === 'record-unreadable')
    assert.match(run.problem.message, message)
    assert.deepEqual(world.calls(), [])
    assert.deepEqual(await worker.request('run.clear'), { status: 'idle' })
    assert.deepEqual(worker.host.data().storage, {})
    await worker.deactivate()
  }
})
