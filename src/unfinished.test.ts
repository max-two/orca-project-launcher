import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, describe, test } from 'orca/testing'
import type { UnfinishedStep } from './protocol'
import {
  canLockFolders,
  FIRST_MESSAGE,
  IDEA,
  makeWorld,
  promptOf,
  request,
  SHELLS
} from './testing/world'

describe('a later failure says what exists, and its commands finish the job', () => {
  type Case = {
    step: UnfinishedStep
    message?: RegExp
    exists: RegExp
    finishing: string[]
    /** The folder is in the way of a new clone, and the message says to rename it. */
    rename?: true
  }
  const clone = ['gh repo', 'orca repo', 'orca agent']
  const cases: Record<string, Case> = {
    clone: {
      step: 'clone',
      message: /may still be copying the template/,
      exists: /no local folder$/,
      finishing: clone
    },
    empty: { step: 'template-files', exists: /has no files yet$/, finishing: clone.slice(1) },
    checkout: {
      step: 'template-files',
      message: /^(?!.*copying).*Git LFS.*Rename/,
      exists: /wine-log, without all its files$/,
      finishing: clone,
      rename: true
    },
    'folder-appeared': {
      step: 'clone',
      message: /isn't a clone of the new repo.*Rename/,
      exists: /no clone of it$/,
      finishing: clone,
      rename: true
    },
    add: {
      step: 'add-project',
      message: /^Orca didn't add the project\. Not a valid git repository: .*wine-log\.$/,
      exists: /with the template's files$/,
      finishing: clone.slice(1)
    },
    launch: { step: 'open-agent', exists: /added to Orca$/, finishing: ['orca agent'] },
    'launch-lost': {
      step: 'open-agent',
      exists: /won't open a second one$/,
      finishing: ['orca agent']
    },
    'launch-unknown': {
      step: 'open-agent',
      exists: /look in Orca first/,
      finishing: ['orca agent']
    },
    'launch-cut-off': {
      step: 'open-agent',
      exists: /look in Orca first/,
      finishing: ['orca agent']
    }
  }
  for (const [fail, { step, message, exists, finishing, rename }] of Object.entries(cases)) {
    for (const shell of SHELLS) {
      test(`${fail}, in ${shell}`, async () => {
        const world = makeWorld({ fail })
        const run = await world.create(request({ idea: IDEA }))
        assert.ok(run.status === 'unfinished', JSON.stringify(run))
        assert.equal(run.step, step)
        assert.match(run.exists, /^https:\/\/github\.com\/octocat\/wine-log/)
        assert.match(run.exists, exists)
        assert.match(run.message, message ?? /./)
        const launches = world.callsTo('orca', 'agent', 'launch').length
        assert.equal(launches, step === 'open-agent' ? 1 : 0)

        const readme = join(world.folder, 'README.md')
        if (rename) {
          assert.throws(() => world.paste(run.commands, { shell }))
          assert.equal(readFileSync(readme, 'utf8'), 'Sta')
          renameSync(world.folder, `${world.folder}-old`)
        }
        const pasted = world.paste(run.commands, { shell })
        assert.deepEqual(
          pasted.map((call) => call.slice(0, 2).join(' ')),
          finishing
        )
        assert.equal(readFileSync(readme, 'utf8').trim(), 'Start here')
        assert.equal(
          promptOf(pasted.at(-1)),
          `${FIRST_MESSAGE} The idea, in my words: ${IDEA}`
        )
        assert.equal(pasted.at(-1)?.includes('--retry-launch'), fail === 'launch-lost')

        // Pasting them again must not touch what the person has done since.
        writeFileSync(readme, 'committed')
        world.git('commit', '-am', 'My work')
        writeFileSync(readme, 'edited')
        try {
          world.paste(run.commands, { shell })
        } catch {
          // Stopping is fine.
        }
        assert.equal(world.git('log', '-1', '--format=%s'), 'My work')
        assert.equal(readFileSync(readme, 'utf8'), 'edited')
      })
    }
  }
  test('with an agent that has no chat', async () => {
    const world = makeWorld({ fail: 'clone' })
    const run = await world.create()
    assert.ok(run.status === 'unfinished')
    // Fails if a command does, as an explicit chat would here.
    assert.equal(world.paste(run.commands, { fail: 'no-chat' }).length, 3)
  })
  if (canLockFolders) {
    test('when the folder can no longer be read', async () => {
      const world = makeWorld({ fail: 'locked' })
      const run = await world.create()
      chmodSync(world.projects, 0o755)
      assert.ok(run.status === 'unfinished', JSON.stringify(run))
      assert.match(run.exists, /^https:\/\/github\.com\/octocat\/wine-log/)
      assert.equal(world.paste(run.commands).length, 3)
    })
  }
  test('when the clone never ends, once every process of it is gone', async () => {
    const world = makeWorld({ fail: 'stop:repo' }, { createLimit: 1500 })
    const run = await world.create()
    assert.ok(run.status === 'unfinished', JSON.stringify(run))
    assert.equal(run.step, 'clone')
    assert.match(run.message, /took too long/)
    const pid = Number(readFileSync(join(world.home, 'hanging'), 'utf8'))
    assert.throws(() => process.kill(pid, 0), /ESRCH/)
    assert.equal(world.paste(run.commands).length, 3)
  })
  for (const fail of ['empty', 'checkout']) {
    test(`${fail}, for someone whose git names remotes differently`, async () => {
      const world = makeWorld({ fail, remote: 'hub' })
      const run = await world.create()
      assert.ok(run.status === 'unfinished' && run.step === 'template-files', JSON.stringify(run))
      if (fail === 'checkout') {
        renameSync(world.folder, `${world.folder}-old`)
      }
      world.paste(run.commands)
      assert.equal(readFileSync(join(world.folder, 'README.md'), 'utf8').trim(), 'Start here')
    })
  }
})
