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
  if (fails('long-output')) {
    end(1, '', `${'x'.repeat(20_000)} HTTP 502`)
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

/** Answers as Orca 1.4.316 does, but for the parts nothing here reads. */
function orca(): never {
  const refuse = (error: object): never => end(1, JSON.stringify({ ok: false, error }))
  const answer = (result: object): never => end(0, JSON.stringify({ ok: true, result }))
  if (args[1] === 'installed') {
    return fails('orca-long-output')
      ? refuse({ code: 'runtime_error', message: `${'x'.repeat(20_000)} the reason` })
      : fails('orca-down')
      ? refuse({ code: 'runtime_unavailable', message: 'Could not read Orca runtime metadata at orca-runtime.json.' })
      : answer({ agents: scenario.agents })
  }
  if (args[0] === 'plugin' && args[1] === 'list') {
    return answer({ plugins: scenario.plugins })
  }
  // A full-page view hides every workspace until one is activated.
  const activatedFile = join(root, 'activated')
  if (args[0] === 'plugin') {
    const invalid = (message: string) =>
      refuse({
        code: 'invalid_argument',
        message,
        data: {
          nextSteps: [
            'Fix the command flags or RPC params exactly as described by the error message.',
            'Do not retry the same command unchanged.'
          ]
        }
      })
    const pluginKey = args[2] ?? ''
    const plugin = scenario.plugins.find((each) => each.pluginKey === pluginKey)
    if (plugin?.status === 'disabled') {
      invalid(`${pluginKey} is disabled, so Orca shows none of its panels or editors.`)
    }
    const [panel] = plugin?.panels ?? []
    if (!panel) {
      return invalid(`${pluginKey} contributes no panels.`)
    }
    if (fails('no-workspace') || (fails('full-page') && !existsSync(activatedFile))) {
      invalid(
        'Orca shows plugin panels and editors beside an open workspace, and none is showing or could be selected.'
      )
    }
    return answer({ pluginKey, kind: 'panel', panelId: panel.id, title: 'Project Launcher' })
  }
  if (args[0] === 'worktree' && args[1] === 'list') {
    return answer({ worktrees: scenario.worktrees })
  }
  if (args[0] === 'worktree') {
    writeFileSync(activatedFile, '')
    return answer({ activated: true, hostWindow: 'requested' })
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
    const path = args[args.indexOf('--path') + 1] ?? ''
    if (fails('add')) {
      refuse({ code: 'runtime_error', message: `Not a valid git repository: ${path}` })
    }
    writeFileSync(projectsFile, path)
    return answer({ repo: { path } })
  }
  if (fails('stop:agent')) {
    hang()
  }
  const chat = args.includes('chat')
  // An agent that can't take its first message is one without a chat.
  const noChat = fails('no-chat') || fails('not-delivered')
  if (noChat && chat) {
    const message =
      "Aider can't open as a chat here because this agent has no structured session. Start it in a terminal instead."
    refuse({ code: 'agent_launch_surface_unavailable', message })
  }
  if (fails('launch')) {
    refuse({ code: 'agent_unconfigured', message: 'Agent claude is disabled. Choose an enabled agent.' })
  }
  // An older Orca on the other end gives no operation id.
  if (fails('launch-lost') || fails('launch-unknown')) {
    refuse({
      code: 'agent_session_operation_unknown',
      message:
        'Orca could not confirm the launch outcome; the agent may already be running and the prompt may already be submitted.',
      data: {
        launchOutcome: 'unknown',
        retrySafe: fails('launch-lost'),
        ...(fails('launch-lost') && { operationId: 'op-1' })
      }
    })
  }
  if (fails('launch-cut-off')) {
    end(1, '', 'killed')
  }
  if (args.includes('terminal') || noChat || fails('late-terminal')) {
    return answer({
      outcome: { kind: 'terminal' },
      receipt: {
        detail: fails('late-terminal')
          ? 'You asked for a structured chat session, but the execution host has not established structured session support; started a terminal agent instead.'
          : 'Started a terminal agent, as requested.'
      },
      prompt: { outcome: fails('not-delivered') ? 'not-delivered' : 'handed-to-terminal' }
    })
  }
  return answer({
    outcome: { kind: 'structured' },
    receipt: { detail: 'Started a structured chat session, as requested.' },
    prompt: { outcome: 'journaled' }
  })
}

if (program === 'gh') {
  gh()
}
orca()
