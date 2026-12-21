// A temporary computer for the tests: the real worker and the real git, with stand-ins for gh and
// orca. Nothing reaches GitHub or Orca.
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { assert, type MockHost, mockHost, mountWorker, type TestWorker } from 'orca/testing'
import type { JsonValue } from 'orca/worker'
import { findProgram, type Machine, programFile, thisMachine } from '../machine'
import type { FinishedRun, RunRequest, Setup } from '../protocol'
import { start } from '../worker'

export const manifest: {
  id: string
  contributes: { settings: { key: string; default: string }[] }
} = JSON.parse(readFileSync(new URL('../../orca-plugin.json', import.meta.url), 'utf8'))

export type StandInRepo = {
  full_name: string
  description: string | null
  private: boolean
  is_template: boolean
  archived: boolean
  default_branch: string
}

export type Scenario = {
  /** The one thing that goes wrong; see stand-in.ts. */
  fail: string
  account: string
  organizations: string[]
  /** What GitHub lists for the person. */
  reachable: StandInRepo[]
  /** Repos GitHub has but doesn't list for the person. */
  others: StandInRepo[]
  /** Repos GitHub can't answer for. */
  unreadable: string[]
  agents: { id: string; name: string; default: boolean }[]
  /** A repo with the template's files on `branch`, which new repos are filled from. */
  source: string
  branch: string
  /** What the person's git calls the place it cloned from. */
  remote: string
  git: string
  /** What `orca plugin list` shows. */
  plugins: { pluginKey: string; status: string; panels: { id: string }[] }[]
  /** What `orca worktree ps` shows. */
  worktrees: {
    worktreeId: string
    workspaceKind: string
    hostId: string
    isArchived: boolean
    isActive: boolean
    lastActivityAt: number
  }[]
}

export const repo = (full_name: string, more: Partial<StandInRepo> = {}): StandInRepo => ({
  full_name,
  description: null,
  private: true,
  is_template: true,
  archived: false,
  default_branch: 'trunk',
  ...more
})

export const request = (more: Partial<RunRequest> = {}): RunRequest => ({
  template: 'octocat/starter-template',
  owner: 'octocat',
  name: 'wine-log',
  visibility: 'private',
  idea: '',
  ...more
})

/** Every character that a shell might read as something else. */
export const IDEA = `--a "wine" log & it's mine: $HOME %PATH% \`id\` \\n café 🍷 ^|<>\n!second line`

export const FIRST_MESSAGE =
  'This is a new project, just created from the template octocat/starter-template. Read the ' +
  "repo's docs and follow their setup steps; the GitHub repo already exists. Plan it with me " +
  'before you build anything.'

/** The first message a call to `orca agent launch` carries. */
export const promptOf = (call: string[] | undefined) =>
  call?.find((word) => word.startsWith('--prompt='))?.replace('--prompt=', '')

/** The shells a person may paste into. `powershell` is 5.1, which every Windows has. */
export const SHELLS: readonly [string, ...string[]] =
  process.platform === 'win32'
    ? ['powershell.exe', 'pwsh.exe']
    : [process.platform === 'linux' ? '/bin/bash' : '/bin/sh']

// Windows folders have no such mode, and root may go anywhere.
export const canLockFolders = process.platform !== 'win32' && process.getuid?.() !== 0

/** What Orca reads for a setting the person hasn't touched. */
const defaultSettings = Object.fromEntries(
  manifest.contributes.settings.map((setting) => [setting.key, setting.default])
)

const foundGit = (await findProgram(thisMachine(), 'git')) ?? 'git'
/** On Windows always the one in Git's `cmd` folder, which a person's PATH has. Git Bash has another
 *  one first, which needs the rest of Git Bash's PATH. */
const realGit =
  process.platform === 'win32'
    ? join(execFileSync(foundGit, ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../cmd/git.exe')
    : foundGit
const shared = realpathSync.native(mkdtempSync(join(tmpdir(), 'project-launcher-')))
// Windows lets only administrators make symbolic links, so there the stand-ins are hard links to
// a copy of Node, which has to be on the same drive.
const node = process.platform === 'win32' ? join(shared, 'node.exe') : process.execPath
if (process.platform === 'win32') {
  copyFileSync(process.execPath, node)
}
const source = join(shared, 'template')
mkdirSync(source)
writeFileSync(join(source, 'README.md'), 'Start here\n')
const identity = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false']
for (const words of [['init', '-b', 'trunk'], ['add', '.'], [...identity, 'commit', '-m', 'x']]) {
  execFileSync(realGit, words, { cwd: source, stdio: 'ignore' })
}

export function makeWorld(
  scenario: Partial<Scenario> = {},
  options: {
    settings?: Record<string, string>
    programs?: ('gh' | 'git' | 'orca')[]
    /** Puts a git in place that can't run, like the one on a Mac without developer tools. */
    brokenGit?: boolean
    /** Milliseconds; see `Machine`. */
    createLimit?: number
    /** The folder this copy of the plugin runs from. */
    pluginFolder?: string
  } = {}
) {
  // The folder's odd name checks that every path is passed and printed whole.
  const settings = { ...defaultSettings, ...options.settings }
  const home = realpathSync.native(
    mkdtempSync(join(tmpdir(), "project launcher's [café] 🍷 & $HOME %PATH% "))
  )
  const bin = join(home, 'bin')
  mkdirSync(bin)
  const programs = options.programs ?? ['gh', 'git', 'orca']
  for (const program of ['gh', 'orca'] as const) {
    if (programs.includes(program)) {
      const file = join(bin, programFile(process.platform, program))
      const place = process.platform === 'win32' ? linkSync : symlinkSync
      place(node, file)
    }
  }
  const git = join(bin, programFile(process.platform, 'git'))
  if (options.brokenGit) {
    writeFileSync(git, 'not a program', { mode: 0o755 })
  } else if (programs.includes('git') && process.platform !== 'win32') {
    symlinkSync(realGit, git)
  }
  const all: Scenario = {
    fail: '',
    account: 'octocat',
    organizations: ['octo-org'],
    reachable: [repo('octocat/starter-template')],
    others: [],
    unreadable: [],
    agents: [{ id: 'claude', name: 'Claude', default: true }],
    source,
    branch: 'trunk',
    remote: 'origin',
    git: realGit,
    plugins: [],
    worktrees: [],
    ...scenario
  }
  const setScenario = (next: Scenario) =>
    writeFileSync(join(home, 'scenario.json'), JSON.stringify(next))
  setScenario(all)

  const env = {
    ...process.env,
    STAND_IN: home,
    NODE_OPTIONS: `--import ${new URL('./stand-in.ts', import.meta.url).href}`,
    // Git takes these GitHub addresses to mean the source, and can't reach any other.
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_CONFIG_COUNT: '3',
    GIT_CONFIG_KEY_0: `url.${source}.insteadOf`,
    GIT_CONFIG_VALUE_0: 'https://github.com/octocat/wine-log.git',
    GIT_CONFIG_KEY_1: `url.${source}.insteadOf`,
    GIT_CONFIG_VALUE_1: 'https://github.com/octo-org/wine-log.git',
    GIT_CONFIG_KEY_2: 'clone.defaultRemoteName',
    GIT_CONFIG_VALUE_2: all.remote
  }
  const machine: Machine = {
    platform: process.platform,
    home,
    env,
    // Never git's own folder where it holds other programs, such as a real gh or orca-ide. On
    // Windows git only runs from its own folder, which holds nothing else.
    programFolders:
      process.platform === 'win32' && programs.includes('git') && !options.brokenGit
        ? [bin, dirname(realGit)]
        : [bin],
    createLimit: options.createLimit ?? 60_000,
    pluginFolder: options.pluginFolder ?? home
  }

  const mountOn = (host: MockHost) => {
    let stop = async () => {}
    return mountWorker(
      {
        default: (orca: Parameters<typeof start>[0]) => {
          stop = start(orca, machine)
        },
        deactivate: () => stop()
      },
      { host }
    )
  }

  /** Waits for the end of whatever the worker is doing. */
  const finished = async (worker: TestWorker): Promise<FinishedRun> => {
    let run = await worker.request('run.get')
    while (run.status === 'running' || run.status === 'checking') {
      await new Promise((resolve) => setTimeout(resolve, 20))
      run = await worker.request('run.get')
    }
    return run.status === 'idle' ? assert.fail() : run
  }

  /** Waits until a stand-in hangs. A run that ends before that fails the test. */
  const hanging = async (worker: TestWorker): Promise<void> => {
    while (!existsSync(join(home, 'hanging'))) {
      const run = await worker.request('run.get')
      assert.equal(run.status, 'running', JSON.stringify(run))
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }

  const calls = (): string[][] => {
    const file = join(home, 'calls')
    return existsSync(file)
      ? readFileSync(file, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
      : []
  }

  return {
    home,
    projects: join(home, 'orca', 'projects'),
    /** The new project's folder. */
    folder: join(home, 'orca', 'projects', 'wine-log'),
    git: (...words: string[]) =>
      execFileSync(realGit, ['-C', join(home, 'orca', 'projects', 'wine-log'), ...identity, ...words], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      }).trim(),
    calls,
    callsTo: (...words: string[]) =>
      calls().filter((call) => words.every((word, index) => call[index] === word)),
    /** From here on, for `gh` and `orca`. */
    change: (more: Partial<Scenario>) => setScenario({ ...all, ...more }),
    /** Starts the worker, with `storage` as an earlier one left it. */
    mount: (storage: Record<string, JsonValue> = {}) =>
      mountOn(mockHost({ capabilities: ['settings:own', 'storage:own'], settings, storage })),
    /** Starts another worker on the same Orca. */
    mountOn,
    finished,
    hanging,
    async load(): Promise<Setup> {
      const worker = await this.mount()
      const setup = await worker.request('setup.load')
      await worker.deactivate()
      return setup
    },
    /** Starts a run and waits for its end. */
    async create(input: RunRequest = request()): Promise<FinishedRun> {
      const worker = await this.mount()
      await worker.request('run.start', input)
      const run = await finished(worker)
      await worker.deactivate()
      return run
    },
    /** Pastes `commands` into a shell of this system, once what went wrong is over. */
    paste(commands: string, { fail = '', shell = SHELLS[0] } = {}): string[][] {
      setScenario({ ...all, fail })
      const before = calls().length
      const words = process.platform === 'win32' ? ['-NoProfile', '-Command'] : ['-c']
      execFileSync(shell, [...words, commands], { env, cwd: home, stdio: 'ignore' })
      return calls().slice(before)
    }
  }
}
