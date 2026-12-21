import { mkdirSync, readFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { assert, describe, test } from 'orca/testing'
import { FIRST_MESSAGE, IDEA, makeWorld, promptOf, request } from './testing/world'

const flag = (call: string[] | undefined, name: string) => call?.[call.indexOf(name) + 1]

test('creates the repo, clones it, adds it to Orca and opens the chat', async () => {
  const world = makeWorld()
  const folder = join(world.projects, 'wine-log')
  const { startedAt, ...run } = await world.create(request({ idea: IDEA }))
  assert.ok(Date.now() - startedAt < 60_000)
  assert.deepEqual(run, {
    status: 'created',
    repo: 'octocat/wine-log',
    url: 'https://github.com/octocat/wine-log',
    folder,
    agent: 'Claude',
    notes: []
  })
  assert.equal(readFileSync(join(folder, 'README.md'), 'utf8').trim(), 'Start here')
  assert.deepEqual(world.callsTo('gh', 'repo'), [
    [
      ...['gh', 'repo', 'create', 'octocat/wine-log', '--template', 'octocat/starter-template'],
      ...['--private', '--clone']
    ]
  ])
  assert.deepEqual(world.callsTo('orca', 'repo'), [
    ['orca', 'repo', 'add', '--path', folder, '--json']
  ])
  const launches = world.callsTo('orca', 'agent', 'launch')
  assert.equal(launches.length, 1)
  assert.equal(flag(launches[0], '--agent'), 'claude')
  assert.equal(flag(launches[0], '--surface'), 'chat')
  assert.equal(flag(launches[0], '--worktree'), `path:${folder}`)
  assert.equal(promptOf(launches[0]), `${FIRST_MESSAGE} The idea, in my words: ${IDEA}`)
})

test('creates a project for someone whose git names remotes differently', async () => {
  const run = await makeWorld({ remote: 'hub' }).create()
  assert.equal(run.status, 'created', JSON.stringify(run))
})

test('without an idea, the agent is told to ask for it', async () => {
  const world = makeWorld()
  await world.create()
  assert.equal(
    promptOf(world.callsTo('orca', 'agent', 'launch')[0]),
    `${FIRST_MESSAGE} I haven't described the idea yet, so start by asking me for it.`
  )
})

test('a public repo for an organization, in the folder and with the agent from settings', async () => {
  const world = makeWorld(
    {
      agents: [
        { id: 'claude', name: 'Claude', default: true },
        { id: 'codex', name: 'Codex', default: false }
      ]
    },
    { settings: { folder: '~/my code', agent: 'codex' } }
  )
  const run = await world.create(request({ owner: 'octo-org', visibility: 'public' }))
  assert.ok(run.status === 'created', JSON.stringify(run))
  assert.equal(run.folder, join(world.home, 'my code', 'wine-log'))
  assert.equal(run.agent, 'Codex')
  const [create] = world.callsTo('gh', 'repo', 'create')
  assert.equal(create?.[3], 'octo-org/wine-log')
  assert.ok(create?.includes('--public') && !create.includes('--private'))
  assert.equal(flag(world.callsTo('orca', 'agent', 'launch')[0], '--agent'), 'codex')
})

test('with no default marked, opens the agent Orca would pick', async () => {
  const world = makeWorld({
    agents: ['aider', 'codex', 'gemini'].map((id) => ({ id, name: id, default: false }))
  })
  await world.create()
  assert.equal(flag(world.callsTo('orca', 'agent', 'launch')[0], '--agent'), 'codex')
})

test('an agent the setting does not list yet is named by its id', async () => {
  const world = makeWorld({ agents: [{ id: 'new-agent', name: 'New', default: true }] })
  const run = await world.create()
  assert.equal(run.status === 'created' && run.agent, 'new-agent')
})

describe('opens a terminal when Orca has no chat, and says so', () => {
  const cases: [fail: string, launches: number][] = [
    ['no-chat', 2],
    ['late-terminal', 1]
  ]
  for (const [fail, launches] of cases) {
    test(fail, async () => {
      const world = makeWorld({ fail })
      const run = await world.create()
      assert.ok(run.status === 'created', JSON.stringify(run))
      assert.deepEqual(run.notes, ['The agent opened in a terminal, not as a chat.'])
      assert.equal(world.callsTo('orca', 'agent', 'launch').length, launches)
    })
  }
})

test('says so when the agent opened without its first message', async () => {
  const run = await makeWorld({ fail: 'not-delivered' }).create(request({ idea: 'a wine log' }))
  assert.match(run.status === 'created' ? run.notes.join() : '', /didn't get.*a wine log/)
})

test('a projects folder behind a link is passed to Orca by its real path', async () => {
  const world = makeWorld({}, { settings: { folder: '~/link' } })
  mkdirSync(world.projects, { recursive: true })
  symlinkSync(world.projects, join(world.home, 'link'), 'junction')
  await world.create()
  const folder = join(world.projects, 'wine-log')
  assert.equal(flag(world.callsTo('orca', 'agent', 'launch')[0], '--worktree'), `path:${folder}`)
})

test('GitHub refusing the repo is not reported as created', async () => {
  const world = makeWorld({ fail: 'create' })
  const run = await world.create()
  assert.ok(run.status === 'failed' && run.problem.kind === 'create-failed')
  assert.match(run.problem.message, /didn't confirm that octocat\/wine-log was created.*HTTP 500/)
  assert.deepEqual(world.callsTo('orca', 'repo'), [])
})
