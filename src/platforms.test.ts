// The rules that differ between systems, checked on whichever one runs the tests.
import { assert, describe, test } from 'orca/testing'
import { AGENT_ORDER } from './agents'
import { isProjectName } from './create'
import { programFile, programFolders } from './machine'
import { firstMessage, projectsFolder } from './settings'
import { script } from './shell'
import { manifest } from './testing/world'

const windows = { platform: 'win32', home: 'C:\\Users\\Mona' } as const
const mac = { platform: 'darwin', home: '/Users/mona' } as const

test('finds programs when an app started from the Dock or Start menu has a bare PATH', () => {
  const onMac = programFolders('darwin', { PATH: '/usr/bin:/bin' }, mac.home, '/Apps/Orca/Resources')
  assert.equal(onMac[0], '/Apps/Orca/Resources/bin')
  assert.ok(onMac.includes('/opt/homebrew/bin'))
  const onWindows = programFolders('win32', { Path: 'C:\\Windows;.' }, windows.home, undefined)
  assert.equal(onWindows[0], 'C:\\Windows')
  assert.ok(onWindows.includes('C:\\Program Files\\GitHub CLI'))
  assert.ok(onWindows.includes('C:\\Users\\Mona\\AppData\\Local\\Programs\\Orca\\resources\\bin'))
  // The current folder could hold anything.
  assert.ok(!onWindows.includes('.'))
})

test('never runs orca.cmd on Windows, nor the GNOME screen reader on Linux', () => {
  assert.equal(programFile('win32', 'orca'), 'orca.exe')
  assert.equal(programFile('linux', 'orca'), 'orca-ide')
  assert.equal(programFile('darwin', 'orca'), 'orca')
})

test('reads the folder setting the way each system writes paths', () => {
  assert.equal(projectsFolder('', mac), '/Users/mona/orca/projects')
  assert.equal(projectsFolder('~/code', mac), '/Users/mona/code')
  assert.equal(projectsFolder('~', mac), '/Users/mona')
  assert.equal(projectsFolder('~other/code', mac), null)
  assert.equal(projectsFolder('', windows), 'C:\\Users\\Mona\\orca\\projects')
  assert.equal(projectsFolder('~\\code', windows), 'C:\\Users\\Mona\\code')
  assert.equal(projectsFolder('D:\\code', windows), 'D:\\code')
  assert.equal(projectsFolder('code', windows), null)
})

test('refuses names Windows cannot have as a folder, only there', () => {
  for (const name of ['nul', 'CON', 'com1.app', 'site.']) {
    assert.equal(isProjectName(name, 'win32'), false)
    assert.equal(isProjectName(name, 'darwin'), true)
  }
  assert.equal(isProjectName('console', 'win32'), true)
})

test('puts the template in the first message as it is', () => {
  assert.equal(
    firstMessage('From {template}. {template}!', 'octocat/$&', 'x'),
    'From octocat/$&. octocat/$&! The idea, in my words: x'
  )
})

describe('commands to paste', () => {
  test('a POSIX shell', () => {
    assert.equal(
      script('linux', [
        ['cd', '/home/mona/my code'],
        ['orca-ide', `--prompt=it's "$HOME"\n!`]
      ]),
      `cd '/home/mona/my code' &&\norca-ide '--prompt=it'\\''s "$HOME"\n!'`
    )
  })
  test('PowerShell', () => {
    assert.equal(
      script('win32', [
        ['C:\\Program Files\\GitHub CLI\\gh.exe', 'repo', 'clone'],
        ['git.exe', 'fetch'],
        ['orca.exe', `--prompt=it’s 'a "$HOME" \\"\nend\\`]
      ]),
      [
        `$PSNativeCommandArgumentPassing = 'Legacy'`,
        `& 'C:\\Program Files\\GitHub CLI\\gh.exe' repo clone`,
        'if ($?) {',
        '& git.exe fetch',
        'if ($?) {',
        `& orca.exe '--prompt=it’’s ''a \\"$HOME\\" \\\\\\"\nend\\ '`,
        '}}'
      ].join('\n')
    )
  })
})

test('the agent setting offers exactly the agents the worker knows', () => {
  const agent = manifest.contributes.settings.find((setting) => setting.key === 'agent')
  assert.deepEqual(agent?.enum, ['default', ...AGENT_ORDER])
})
