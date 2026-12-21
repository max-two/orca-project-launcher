import { assert, describe, test } from 'orca/testing'
import type { Setup } from './protocol'
import { makeWorld, repo, type Scenario } from './testing/world'

const names = (setup: Setup) =>
  setup.status === 'ready' ? setup.templates.map((template) => template.fullName) : setup

const notices = (setup: Setup) =>
  setup.status === 'ready' ? setup.notices : assert.fail(JSON.stringify(setup))

test('lists the templates the person can reach, their owners and defaults', async () => {
  const world = makeWorld({
    reachable: [
      repo('octo-org/site', { private: false, description: 'A site' }),
      repo('octocat/app'),
      repo('octocat/not-a-template', { is_template: false }),
      repo('octocat/old', { archived: true })
    ]
  })
  assert.deepEqual(await world.load(), {
    status: 'ready',
    templates: [
      { fullName: 'octo-org/site', description: 'A site', visibility: 'public' },
      { fullName: 'octocat/app', description: '', visibility: 'private' }
    ],
    owners: ['octocat', 'octo-org'],
    defaults: { owner: 'octocat', visibility: 'private' },
    notices: []
  })
  // Without --paginate, templates past the first 100 repos would be missing.
  assert.ok(world.callsTo('gh', 'api', '--paginate').some((call) => /user\/repos/.test(call[3])))
})

test('settings choose the defaults, add templates and hide others', async () => {
  const world = makeWorld(
    { reachable: [repo('octocat/app'), repo('octocat/site')], others: [repo('hubot/starter')] },
    {
      settings: {
        owner: 'Octo-Org',
        visibility: 'public',
        addTemplates: 'hubot/starter\noctocat/app',
        hideTemplates: 'Octocat/Site'
      }
    }
  )
  const setup = await world.load()
  assert.deepEqual(names(setup), ['hubot/starter', 'octocat/app'])
  assert.deepEqual(setup.status === 'ready' && setup.defaults, {
    owner: 'octo-org',
    visibility: 'public'
  })
})

test('an added template that cannot be used is reported and the rest still load', async () => {
  const world = makeWorld(
    { others: [repo('hubot/plain', { is_template: false })], unreadable: ['hubot/flaky'] },
    { settings: { addTemplates: 'not a-repo hubot/gone hubot/plain hubot/flaky ../user' } }
  )
  const setup = await world.load()
  assert.deepEqual(names(setup), ['octocat/starter-template'])
  assert.deepEqual(
    notices(setup).map((notice) => notice.kind === 'added-template-skipped' && notice.entry),
    ['not', 'a-repo', 'hubot/gone', 'hubot/plain', 'hubot/flaky', '../user']
  )
})

test('an unknown default owner falls back to the account and says so', async () => {
  const setup = await makeWorld({}, { settings: { owner: 'former-org' } }).load()
  assert.equal(setup.status === 'ready' && setup.defaults.owner, 'octocat')
  assert.equal(notices(setup)[0]?.kind, 'default-owner-unavailable')
})

test('more templates and owners than Orca can list are cut, never the default owner', async () => {
  const many = (name: string) => Array.from({ length: 501 }, (_, index) => `${name}${index}`)
  const setup = await makeWorld(
    { reachable: many('octocat/app').map((name) => repo(name)), organizations: many('org') },
    { settings: { owner: 'org500' } }
  ).load()
  assert.ok(setup.status === 'ready')
  assert.equal(setup.templates.length, 500)
  assert.equal(setup.owners.length, 500)
  assert.ok(setup.owners.includes('org500'))
  assert.deepEqual(
    setup.notices.map((notice) => notice.kind),
    ['too-many-templates', 'too-many-owners']
  )
})

describe('says why there is nothing to offer', () => {
  const cases: [string, Partial<Scenario>, ('gh' | 'git' | 'orca')[] | undefined][] = [
    ['gh-missing', {}, ['orca']],
    ['git-missing', {}, ['gh', 'orca']],
    ['orca-missing', {}, ['gh', 'git']],
    ['gh-signed-out', { fail: 'signed-out' }, undefined],
    ['no-templates', { reachable: [] }, undefined]
  ]
  for (const [kind, scenario, programs] of cases) {
    test(kind, async () => {
      const setup = await makeWorld(scenario, programs ? { programs } : {}).load()
      assert.equal(setup.status === 'problem' && setup.problem.kind, kind)
    })
  }
  test('a command to run is given apart from the sentence', async () => {
    const setup = await makeWorld({ fail: 'signed-out' }).load()
    assert.ok(setup.status === 'problem' && setup.problem.kind === 'gh-signed-out')
    assert.equal(setup.problem.command, 'gh auth login')
    assert.match(setup.problem.message, /then try again:$/)
  })
})
