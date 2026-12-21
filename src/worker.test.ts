import { mock } from 'node:test'
import { assert, mockHost, test } from 'orca/testing'
import { makeWorld, request } from './testing/world'

test('a run is posted, kept for a panel that opens later, and cleared on request', async () => {
  const world = makeWorld()
  const worker = await world.mount()
  assert.deepEqual(await worker.request('run.get'), { status: 'idle' })
  const running = await worker.request('run.start', request())
  assert.ok(running.status === 'running' && running.repo === 'octocat/wine-log')
  assert.deepEqual(await worker.request('run.clear'), running)
  const run = await world.finished(worker)
  assert.equal(run.status, 'created')
  assert.equal(run.startedAt, running.startedAt)
  assert.deepEqual(
    worker.posts.map((post) => post.payload),
    [{ status: 'idle' }, running, run]
  )
  assert.deepEqual(await worker.request('run.clear'), { status: 'idle' })
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('a new worker says which run it has, since a panel may show one that was lost', async () => {
  const world = makeWorld({ fail: 'signed-out' })
  const first = await world.mount()
  await first.request('run.get')
  assert.deepEqual(first.posts, [{ event: 'run.changed', payload: { status: 'idle' } }])
  await first.request('run.start', request())
  const run = await world.finished(first)
  const second = await world.mountOn(first.host)
  await second.request('run.get')
  assert.deepEqual(second.posts, [{ event: 'run.changed', payload: run }])
  await Promise.all([first.deactivate(), second.deactivate()])
})

test('starting twice creates one project', async () => {
  const world = makeWorld()
  const worker = await world.mount()
  await Promise.all([worker.request('run.start', request()), worker.request('run.start', request())])
  await world.finished(worker)
  assert.equal(world.callsTo('gh', 'repo', 'create').length, 1)
  await worker.deactivate()
})

test('clearing a run while another starts neither hides it nor lets a third in', async () => {
  const world = makeWorld()
  const host = mockHost({
    capabilities: ['settings:own', 'storage:own'],
    results: {
      'storage.delete': () => new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 60))
    }
  })
  const worker = await world.mountOn(host)
  await Promise.all([worker.request('run.clear'), worker.request('run.start', request())])
  assert.equal((await worker.request('run.get')).status, 'running')
  await worker.request('run.start', request())
  await world.finished(worker)
  assert.equal(world.callsTo('gh', 'repo', 'create').length, 1)
  await worker.deactivate()
})

test('a clock set back between runs does not stop the next one', async () => {
  mock.timers.enable({ apis: ['Date'], now: new Date('2030-01-02') })
  try {
    const world = makeWorld()
    const worker = await world.mount()
    await worker.request('run.start', request({ name: '-x' }))
    await world.finished(worker)
    mock.timers.setTime(new Date('2030-01-01').getTime())
    await worker.request('run.start', request())
    const run = await world.finished(worker)
    assert.equal(run.status, 'created', JSON.stringify(run))
    await worker.deactivate()
  } finally {
    mock.timers.reset()
  }
})

test('shows signs of life only during a run, so Orca can stop the worker after it', async () => {
  mock.timers.enable({ apis: ['setInterval'] })
  try {
    const world = makeWorld({ fail: 'add' })
    const worker = await world.mount()
    // Orca stops a worker as idle after five minutes without one.
    const signs = () => {
      const before = worker.posts.length
      mock.timers.tick(4 * 60_000)
      return worker.posts.length > before
    }
    await worker.request('run.start', request())
    assert.ok(signs())
    assert.equal((await world.finished(worker)).status, 'unfinished')
    assert.ok(!signs())
    await worker.deactivate()
  } finally {
    mock.timers.reset()
  }
})

test('refuses a request without an owner, before anything runs', async () => {
  const world = makeWorld()
  const worker = await world.mount()
  await assert.rejects(worker.request('run.start', request({ owner: '' })), /needs a template/)
  assert.deepEqual(world.calls(), [])
  await worker.deactivate()
})
