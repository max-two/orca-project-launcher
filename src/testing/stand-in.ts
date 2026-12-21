// Acts as `gh` and `orca` in the tests. A link to Node named after the program preloads this file,
// which answers from the scenario and exits, so it works without a shell on every system.
import { execFileSync, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync
} from 'node:fs'
import { basename, join } from 'node:path'
import type { Scenario } from './world.ts'

const root = process.env.STAND_IN ?? ''
const scenario: Scenario = JSON.parse(readFileSync(join(root, 'scenario.json'), 'utf8'))
const program = basename(process.argv0).startsWith('gh') ? 'gh' : 'orca'
// Node turns its first argument into a path.
const args = [basename(process.argv[1] ?? ''), ...process.argv.slice(2)]
const fails = (step: string) => scenario.fail === step
const createdFile = join(root, 'created')

appendFileSync(join(root, 'calls'), `${JSON.stringify([program, ...args])}\n`)

function end(code: number, stdout: string, stderr = ''): never {
  writeFileSync(1, stdout)
  writeFileSync(2, stderr)
  process.exit(code)
}

/** Never ends, waiting for a program of its own as gh does for git. That one writes down its
 *  process id. */
function hang(): void {
  const wait = `require('fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)`
  const env = { ...process.env, NODE_OPTIONS: '' }
  spawnSync(process.execPath, ['-e', wait, join(root, 'hanging')], { env, stdio: 'inherit' })
}

function git(...words: string[]): void {
  execFileSync(scenario.git, words, { stdio: 'ignore' })
}

function clone(repo: string, folder: string, ...more: string[]): void {
  git('clone', '--branch', scenario.branch, ...more, `https://github.com/${repo}.git`, folder)
}

function gh(): never {
  if (fails('signed-out')) {
    end(4, '', 'To get started with GitHub CLI, please run:  gh auth login')
  }
  if (args[0] === 'api') {
    api(args.find((arg, index) => index > 0 && !arg.startsWith('--')) ?? '')
  }
  if (args[1] === 'create') {
    if (fails('create')) {
      end(1, '', 'GraphQL: something went wrong (HTTP 500)')
    }
    if (fails('stop:before-repo')) {
      hang()
    }
    const repo = args[2] ?? ''
    writeFileSync(createdFile, repo)
    const url = `https://github.com/${repo}\n`
    const folder = repo.split('/')[1] ?? ''
    if (fails('clone')) {
      end(1, url, 'failed to run git: fatal: Remote branch trunk not found in upstream origin')
    }
    // gh clones again after a failure, so what it reports is that the folder is in the way.
    const inTheWay = `fatal: destination path '${folder}' already exists and is not an empty directory.`
    if (fails('checkout')) {
      // What git leaves when it stops halfway through writing the files.
      clone(repo, folder, '--no-checkout')
      writeFileSync(join(folder, 'README.md'), 'Sta')
      end(1, url, `failed to run git: ${inTheWay}`)
    }
    if (fails('folder-appeared')) {
      mkdirSync(folder)
      writeFileSync(join(folder, 'README.md'), 'Sta')
      end(1, url, `failed to run git: ${inTheWay}`)
    }
    if (fails('locked')) {
      chmodSync('.', 0)
      end(1, '', 'could not write')
    }
    if (fails('stop:repo')) {
      writeFileSync(1, url)
      hang()
    }
    if (fails('stop:partial-clone')) {
      clone(repo, folder, '--no-checkout')
      hang()
    }
    if (fails('stop:cloned')) {
      clone(repo, folder)
      hang()
    }
    if (fails('empty')) {
      git('init', folder)
      git('-C', folder, 'remote', 'add', scenario.remote, `https://github.com/${repo}.git`)
    } else {
      clone(repo, folder)
    }
    end(0, url)
  }
  clone((args[2] ?? '').replace('github.com/', ''), args[3] ?? '')
  end(0, '')
}

function api(path: string): never {
  if (path === 'user') {
    end(0, `${scenario.account}\n`)
  }
  if (path.startsWith('user/orgs')) {
    end(0, scenario.organizations.join('\n'))
  }
  if (path.startsWith('user/repos')) {
    end(0, scenario.reachable.map((repo) => JSON.stringify(repo)).join('\n'))
  }
  const name = path.replace('repos/', '')
  if (scenario.unreadable.includes(name)) {
    end(1, '', 'error connecting to api.github.com')
  }
  const repo = [...scenario.reachable, ...scenario.others].find((each) => each.full_name === name)
  if (repo) {
    end(0, JSON.stringify(repo))
  }
  if (existsSync(createdFile) && readFileSync(createdFile, 'utf8') === name) {
    end(0, JSON.stringify({ full_name: name, default_branch: scenario.branch }))
  }
  end(1, '{"message":"Not Found","status":"404"}', 'gh: Not Found (HTTP 404)')
}

function orca(): never {
  const refuse = (error: object): never => end(1, JSON.stringify({ ok: false, error }))
  const answer = (result: object): never => end(0, JSON.stringify({ ok: true, result }))
  if (args[1] === 'installed') {
    return fails('orca-down')
      ? refuse({ code: 'runtime_unavailable', message: 'Orca is not running' })
      : answer({ agents: scenario.agents })
  }
  const projectsFile = join(root, 'projects')
  if (args[1] === 'list') {
    const path = existsSync(projectsFile) ? readFileSync(projectsFile, 'utf8') : ''
    return answer({ repos: path ? [{ path }] : [] })
  }
  if (args[0] === 'repo') {
    if (fails('stop:add')) {
      hang()
    }
    if (!fails('add')) {
      writeFileSync(projectsFile, args[args.indexOf('--path') + 1] ?? '')
    }
    return fails('add') ? refuse({ code: 'runtime_error', message: 'add refused' }) : answer({})
  }
  if (fails('stop:agent')) {
    hang()
  }
  const chat = args.includes('chat')
  if (fails('no-chat') && chat) {
    refuse({ code: 'agent_launch_surface_unavailable', message: 'This agent has no chat.' })
  }
  if (fails('launch')) {
    refuse({ code: 'agent_unconfigured', message: 'launch refused' })
  }
  if (fails('launch-lost')) {
    const data = { operationId: 'op-1' }
    refuse({ code: 'agent_session_operation_unknown', message: 'no reply', data })
  }
  if (fails('launch-unknown')) {
    refuse({ code: 'agent_session_operation_unknown', message: 'no reply' })
  }
  if (fails('launch-cut-off')) {
    end(1, '', 'killed')
  }
  const terminal = args.includes('terminal') || fails('no-chat') || fails('late-terminal')
  return answer({
    outcome: { kind: terminal ? 'terminal' : 'structured' },
    receipt: { detail: 'Chat support is unknown.' },
    prompt: { outcome: fails('not-delivered') ? 'not-delivered' : 'journaled' }
  })
}

if (program === 'gh') {
  gh()
}
orca()
