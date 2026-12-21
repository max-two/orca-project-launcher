// The computer the worker runs on: where its programs are, and running them.
import { type ChildProcess, spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import { errorText } from './json'

export type Program = 'gh' | 'git' | 'orca'

export type Machine = {
  platform: NodeJS.Platform
  home: string
  env: NodeJS.ProcessEnv
  /** Where to look for programs, best first. */
  programFolders: readonly string[]
  /** Milliseconds gh and git get to create and clone a repo. */
  createLimit: number
  /** Where this copy of the plugin is. */
  pluginFolder: string
  /** Ends every program that is running, and refuses new ones. */
  signal?: AbortSignal
}

export type Output = { ok: boolean; exitCode: number | null; stdout: string; stderr: string }

export function thisMachine(): Machine {
  const { platform, env } = process
  const home = homedir()
  const resources =
    env.ORCA_APP_RESOURCES_PATH ??
    ('resourcesPath' in process && typeof process.resourcesPath === 'string'
      ? process.resourcesPath
      : undefined)
  return {
    platform,
    home,
    env,
    programFolders: programFolders(platform, env, home, resources),
    createLimit: 15 * 60_000,
    pluginFolder: fileURLToPath(new URL('..', import.meta.url))
  }
}

export function pathFor(platform: NodeJS.Platform): typeof posix {
  return platform === 'win32' ? win32 : posix
}

/** An app started from the Dock or Start menu can have a bare PATH, so the usual places follow it.
 *  The running Orca's own command comes first: another one could belong to another Orca. */
export function programFolders(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  home: string,
  orcaResources: string | undefined
): string[] {
  const path = pathFor(platform)
  const onPath = (env.PATH ?? env.Path ?? '').split(path.delimiter)
  const folders = [
    ...(orcaResources ? [path.join(orcaResources, 'bin')] : []),
    ...onPath,
    ...usualFolders(platform, env, home)
  ]
  // A relative entry would run whatever is in the current folder.
  return [...new Set(folders.filter((folder) => path.isAbsolute(folder)))]
}

function usualFolders(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string[] {
  if (platform === 'win32') {
    // Orca gives its workers no ProgramFiles variable.
    const drive = env.SYSTEMDRIVE ?? env.SystemDrive ?? 'C:'
    const programs = env.ProgramFiles ?? `${drive}\\Program Files`
    const programData = env.PROGRAMDATA ?? env.ProgramData ?? `${drive}\\ProgramData`
    const local = env.LOCALAPPDATA ?? win32.join(home, 'AppData', 'Local')
    return [
      win32.join(programs, 'GitHub CLI'),
      win32.join(programs, 'Git', 'cmd'),
      win32.join(local, 'Programs', 'Git', 'cmd'),
      win32.join(local, 'Microsoft', 'WinGet', 'Links'),
      win32.join(local, 'mise', 'shims'),
      win32.join(home, 'scoop', 'shims'),
      win32.join(programData, 'chocolatey', 'bin'),
      win32.join(local, 'Programs', 'Orca', 'resources', 'bin'),
      win32.join(programs, 'Orca', 'resources', 'bin')
    ]
  }
  const own = [posix.join(home, '.local/bin'), posix.join(home, '.local/share/mise/shims')]
  const system = [
    posix.join(home, '.nix-profile/bin'),
    '/run/current-system/sw/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin'
  ]
  return platform === 'darwin'
    ? [
        ...own,
        '/opt/homebrew/bin',
        '/opt/local/bin',
        ...system,
        '/Applications/Orca.app/Contents/Resources/bin',
        posix.join(home, 'Applications/Orca.app/Contents/Resources/bin')
      ]
    : [
        ...own,
        '/home/linuxbrew/.linuxbrew/bin',
        '/snap/bin',
        ...system,
        '/opt/Orca/resources/bin'
      ]
}

export function programFile(platform: NodeJS.Platform, program: Program): string {
  // On Windows only .exe files run without a shell; Orca ships one beside its orca.cmd.
  if (platform === 'win32') {
    return `${program}.exe`
  }
  // On Linux `orca` is the GNOME screen reader.
  return program === 'orca' && platform === 'linux' ? 'orca-ide' : program
}

export async function findProgram(machine: Machine, program: Program): Promise<string | null> {
  for (const folder of machine.programFolders) {
    const file = pathFor(machine.platform).join(
      folder,
      programFile(machine.platform, program)
    )
    if (await isProgram(file)) {
      return file
    }
  }
  return null
}

async function isProgram(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK)
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

/** Values are passed as arguments; no shell reads them. A failure is an answer, not an error. A
 *  program that takes too long is ended with every program it started. */
export async function run(
  machine: Machine,
  file: string,
  args: readonly string[],
  options: { cwd?: string; timeout?: number } = {}
): Promise<Output> {
  const { cwd = machine.home, timeout = 5 * 60_000 } = options
  const failed = (stderr: string): Output => ({ ok: false, exitCode: null, stdout: '', stderr })
  if (machine.signal?.aborted) {
    return failed('Orca is stopping.')
  }
  let child: ReturnType<typeof start>
  try {
    child = start(machine, file, args, cwd)
  } catch (error) {
    return failed(errorText(error))
  }
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', (text: string) => (stdout += text))
  child.stderr.setEncoding('utf8').on('data', (text: string) => (stderr += text))

  let interrupt = (_reason: string) => {}
  const interrupted = new Promise<string>((resolve) => (interrupt = resolve))
  const timer = setTimeout(() => interrupt('It took too long and was stopped.'), timeout)
  const onAbort = () => interrupt('Orca is stopping.')
  machine.signal?.addEventListener('abort', onAbort)
  const ended = new Promise<number | string | null>((resolve) => {
    child.once('error', (error) => resolve(error.message))
    child.once('close', (exitCode) => resolve(exitCode))
  })
  const end = await Promise.race([ended, interrupted])
  clearTimeout(timer)
  machine.signal?.removeEventListener('abort', onAbort)

  if (typeof end === 'string') {
    await endTree(machine, child)
    return { ...failed(`${stderr.trim()}\n${end}`.trim()), stdout: stdout.trim() }
  }
  return { ok: end === 0, exitCode: end, stdout: stdout.trim(), stderr: stderr.trim() }
}

function start(machine: Machine, file: string, args: readonly string[], cwd: string) {
  return spawn(file, args, {
    cwd,
    env: childEnv(machine),
    windowsHide: true,
    // Puts it in a process group of its own, which can be ended as a whole.
    detached: machine.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe']
  })
}

/** Ends a program and everything it started, such as gh's git, and waits until they are gone. */
async function endTree(machine: Machine, child: ChildProcess): Promise<void> {
  const { pid } = child
  if (pid === undefined) {
    return
  }
  if (machine.platform === 'win32') {
    const taskkill = win32.join(machine.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe')
    await new Promise((resolve) => {
      const kill = spawn(taskkill, ['/pid', String(pid), '/t', '/f'], {
        windowsHide: true,
        stdio: 'ignore'
      })
      kill.once('error', resolve)
      kill.once('close', resolve)
    })
    return
  }
  // git removes a clone it hasn't finished when it is asked to end, so give it time to.
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    for (let waited = 0; waited < 5000; waited += 50) {
      if (!signalGroup(pid, waited === 0 ? signal : 0)) {
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }
}

/** False once no process of the group is left. */
function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    return process.kill(-pid, signal)
  } catch {
    return false
  }
}

function childEnv(machine: Machine): NodeJS.ProcessEnv {
  // Windows ignores the case of variable names, so a second spelling of PATH could win.
  const rest = Object.entries(machine.env).filter(([name]) => name.toUpperCase() !== 'PATH')
  return {
    ...Object.fromEntries(rest),
    PATH: machine.programFolders.join(pathFor(machine.platform).delimiter),
    GH_HOST: 'github.com',
    GH_PROMPT_DISABLED: '1',
    GIT_TERMINAL_PROMPT: '0',
    // Git waits forever on a dead connection unless told to give up; here after two minutes.
    GIT_HTTP_LOW_SPEED_LIMIT: '1',
    GIT_HTTP_LOW_SPEED_TIME: '120'
  }
}
