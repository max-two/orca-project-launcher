import { Failure } from './github'
import { findProgram, type Machine, type Program, run } from './machine'

export type Programs = Record<Program, string>

/** The programs the plugin runs. Throws a `Failure` that says how to get the first missing one. */
export async function requirePrograms(machine: Machine): Promise<Programs> {
  const { gh, git, orca } = await lookFor(machine)
  if (!gh) {
    throw new Failure(
      'gh-missing',
      "GitHub's command-line tool isn't installed. Get it at https://cli.github.com, then run: gh auth login"
    )
  }
  const getGit =
    machine.platform === 'darwin'
      ? 'Run this in a terminal to get it: xcode-select --install'
      : 'Get it at https://git-scm.com'
  if (!git) {
    throw new Failure('git-missing', `Git isn't installed. ${getGit}`)
  }
  // A Mac without Apple's developer tools has a git that only says so.
  const version = await run(machine, git, ['--version'], { timeout: 30_000 })
  if (!version.ok) {
    throw new Failure('git-missing', `Git doesn't work on this computer. ${getGit}`)
  }
  if (!orca) {
    throw new Failure(
      'orca-missing',
      "Orca's command-line tool wasn't found. Register it in Orca: Settings, General, Orca CLI."
    )
  }
  return { gh, git, orca }
}

/** The programs, or for a missing one its plain name, which then fails to run. */
export async function findPrograms(machine: Machine): Promise<Programs> {
  const { gh, git, orca } = await lookFor(machine)
  return { gh: gh ?? 'gh', git: git ?? 'git', orca: orca ?? 'orca' }
}

async function lookFor(machine: Machine): Promise<Record<Program, string | null>> {
  const [gh, git, orca] = await Promise.all([
    findProgram(machine, 'gh'),
    findProgram(machine, 'git'),
    findProgram(machine, 'orca')
  ])
  return { gh, git, orca }
}
