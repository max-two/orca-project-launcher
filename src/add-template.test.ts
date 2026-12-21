import { assert, hostError, mockHost, test, type TestWorker } from 'orca/testing'
import { makeWorld, repo } from './testing/world'

const add = (worker: TestWorker, name: string) => worker.request('template.add', { name })
const saved = (worker: TestWorker) => worker.host.data().settings.addTemplates

test('a template is added below the ones already there, and is then listed', async () => {
  const world = makeWorld(
    { reachable: [], others: [repo('hubot/starter')] },
    { settings: { addTemplates: 'hubot/gone, hubot/old\n' } }
  )
  const worker = await world.mount()
  assert.deepEqual(await add(worker, ' hubot/starter '), { status: 'added' })
  assert.equal(saved(worker), 'hubot/gone, hubot/old\nhubot/starter')
  const setup = await worker.request('setup.load')
  assert.ok(setup.status === 'ready')
  assert.deepEqual(setup.templates.map((template) => template.fullName), ['hubot/starter'])

  assert.deepEqual(await add(worker, 'hubot/starter'), { status: 'added' })
  assert.equal(saved(worker), 'hubot/gone, hubot/old\nhubot/starter')
  await worker.deactivate()
})

test('two windows adding at once keep both templates', async () => {
  let addTemplates = ''
  // Saving takes longer than the two checks can differ, so the second add comes during it.
  const host = mockHost({
    capabilities: ['settings:own', 'storage:own'],
    results: {
      'settings.get': () => ({ settings: { addTemplates } }),
      'settings.set': async ({ value }: { value: string }) => {
        await new Promise((resolve) => setTimeout(resolve, 500))
        addTemplates = value
        return { ok: true }
      }
    }
  })
  const world = makeWorld({ others: [repo('hubot/one'), repo('hubot/two')] })
  const worker = await world.mountOn(host)
  await Promise.all([add(worker, 'hubot/one'), add(worker, 'hubot/two')])
  assert.deepEqual(addTemplates.split('\n').sort(), ['hubot/one', 'hubot/two'])
  await worker.deactivate()
})

test('a repo that cannot be used is refused, and nothing is saved', async () => {
  const world = makeWorld(
    {
      others: [
        repo('hubot/plain', { is_template: false }),
        repo('hubot/old', { archived: true }),
        repo('hubot/hidden')
      ]
    },
    { settings: { addTemplates: 'hubot/kept', hideTemplates: 'Hubot/Hidden' } }
  )
  const worker = await world.mount()
  const cases: [string, RegExp][] = [
    ['hubot/plain', /isn't marked as a template/],
    ['hubot/old', /archived/],
    ['hubot/gone', /isn't on GitHub/],
    ['hubot/one hubot/two', /isn't a repo name/],
    ['hubot/hidden', /^hubot\/hidden is hidden in this plugin's settings\.$/]
  ]
  await Promise.all(
    cases.map(async ([name, reason]) => {
      const answer = await add(worker, name)
      assert.ok(answer.status === 'refused', name)
      assert.match(answer.message, reason)
    })
  )
  assert.equal(saved(worker), 'hubot/kept')
  assert.deepEqual(worker.host.callsOf('settings.set'), [])
  await worker.deactivate()
})

test('a template that cannot be checked or saved is reported as that', async () => {
  const signedOut = await makeWorld({ fail: 'signed-out' }).mount()
  const unchecked = await add(signedOut, 'hubot/starter')
  assert.equal(unchecked.status === 'failed' && unchecked.command, 'gh auth login')

  const host = mockHost({
    capabilities: ['settings:own', 'storage:own'],
    results: {
      'settings.set': () => {
        throw hostError('action_failed', 'disk full')
      }
    }
  })
  const worker = await makeWorld({ others: [repo('hubot/starter')] }).mountOn(host)
  assert.deepEqual(await add(worker, 'hubot/starter'), {
    status: 'failed',
    message: "This plugin's settings couldn't be saved. disk full."
  })
  await Promise.all([signedOut.deactivate(), worker.deactivate()])
})
