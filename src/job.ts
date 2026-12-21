// A project being created: what is needed to finish it, and what is there when it stops halfway.
import { lstat, realpath } from 'node:fs/promises'
import { findRepo, type GitHub, type Repo } from './github'
import { type Machine, pathFor, run } from './machine'
import { addCommand, hasProject, launchCommand, type OrcaCli } from './orca-cli'
import type { FinishedRun, UnfinishedStep } from './protocol'
import type { Programs } from './programs'
import { type Command, script } from './shell'

/** Saved on this computer while a project is being created, so that a restart can report it. */
export type Job = {
  startedAt: number
  /** The new repo's `owner/name`. */
  repo: string
  /** Holds every project. */
  projects: string
  name: string
  branch: string
  agent: string
  prompt: string
}

/** The step a job is at. Each is saved before it starts. */
export type Step = 'create-repo' | 'add-project' | 'open-agent'

/** A job with the programs and places it uses on this computer. */
export type Work = {
  job: Job
  machine: Machine
  git: string
  github: GitHub
  cli: OrcaCli
  url: string
  /** The real path of `job.projects`: Orca knows a project by it, even when a link leads there. */
  projects: string
  folder: string
}

export const LOOK_IN_ORCA =
  "The agent may be open too: look in Orca first, and continue only if it isn't"

export async function workOn(job: Job, machine: Machine, programs: Programs): Promise<Work> {
  const projects = await realpath(job.projects).catch(() => job.projects)
  return {
    job,
    machine,
    git: programs.git,
    github: { machine, gh: programs.gh },
    cli: { machine, orca: programs.orca },
    url: `https://github.com/${job.repo}`,
    projects,
    folder: pathFor(machine.platform).join(projects, job.name)
  }
}

export function unfinished(
  { job, machine }: Work,
  step: UnfinishedStep,
  message: string,
  exists: string,
  commands: readonly Command[]
): FinishedRun {
  return {
    status: 'unfinished',
    repo: job.repo,
    startedAt: job.startedAt,
    step,
    message: message.trim(),
    exists,
    commands: script(machine.platform, commands)
  }
}

/** The commands that finish a job. However often they are pasted, they reset no branch and
 *  overwrite no file: git refuses to clone into a folder that has files. */
export function commandsFor({ job, github, cli, folder, projects }: Work) {
  const repo = `github.com/${job.repo}`
  const clone: Command = [github.gh, 'repo', 'clone', repo, folder, '--', '--branch', job.branch]
  return {
    clone,
    add: addCommand(cli.orca, folder),
    // Leaves the surface to Orca, which refuses an explicit chat for an agent that has none.
    launch: launchCommand(cli.orca, { ...job, folder, from: projects })
  }
}

type FolderState =
  | 'missing'
  /** Something else is there. */
  | 'foreign'
  /** Our clone, with no commit yet. */
  | 'empty'
  /** Our clone, with files missing. */
  | 'partial'
  | 'complete'
  | 'unknown'

/** `cloned` means gh said it made the clone, so whose it is needs no check. */
async function lookAtFolder(
  { job, machine, git, folder }: Work,
  cloned: boolean
): Promise<FolderState> {
  try {
    await lstat(folder)
  } catch (error) {
    const missing = error instanceof Error && 'code' in error && error.code === 'ENOENT'
    return missing ? 'missing' : 'unknown'
  }
  const ask = (...args: string[]) => run(machine, git, ['-C', folder, ...args])
  if (!cloned) {
    // The person's git may give the remote another name than origin.
    const remotes = await ask('config', '--get-regexp', String.raw`^remote\..*\.url$`)
    if (!remotes.ok) {
      // git says nothing when there is simply no such setting.
      return remotes.stderr === '' ? 'foreign' : 'unknown'
    }
    if (!remotes.stdout.split('\n').some((line) => isAddressOf(job.repo, line))) {
      return 'foreign'
    }
  }
  const committed = await ask('ls-tree', '--name-only', 'HEAD')
  if (!committed.ok || committed.stdout === '') {
    return 'empty'
  }
  const absent = await ask('diff', '--name-only', '--diff-filter=D', 'HEAD')
  if (!absent.ok) {
    return 'unknown'
  }
  return absent.stdout === '' ? 'complete' : 'partial'
}

/** gh clones over HTTPS or SSH, as the person chose: github.com/owner/name or github.com:owner/name. */
function isAddressOf(repo: string, address: string): boolean {
  const [, found = ''] = /github\.com[/:](.+?)(?:\.git)?$/i.exec(address) ?? []
  return found.toLowerCase() === repo.toLowerCase()
}

/** What kept a clone from being made: gh failed, or something ended it halfway. */
export type Cause = { message: string; ended: boolean }

/** What is wrong with the clone and how to finish, or null when it has all its files. `site` says
 *  what is known about the repo. */
export async function cloneTrouble(
  work: Work,
  site: string,
  cause: Cause | null
): Promise<FinishedRun | null> {
  const { job, folder, git } = work
  const { clone, add, launch } = commandsFor(work)
  const again = [clone, add, launch]
  const why = cause?.message ?? "The repo was created, but its clone isn't there."
  const rename = `Rename ${folder} before you continue, so that it can be cloned again.`
  const state = await lookAtFolder(work, cause === null)
  switch (state) {
    case 'complete':
      return null
    case 'missing':
      return unfinished(work, 'clone', why, `${site}, and no local folder`, again)
    case 'foreign':
      return unfinished(
        work,
        'clone',
        `${cause?.ended ? `${why} ` : ''}${folder} is there, but it isn't a clone of the new repo. ${rename}`,
        `${site}, and no clone of it`,
        again
      )
    case 'unknown':
      return unfinished(
        work,
        'clone',
        `${why} ${folder} couldn't be checked. Look at it before you continue.`,
        `${site}. It isn't known what is in ${folder}`,
        again
      )
    case 'empty':
      if (cause === null) {
        return unfinished(
          work,
          'template-files',
          'The clone has no files yet. GitHub may still be copying the template.',
          `${site} and ${folder}, which has no files yet`,
          [
            [git, '-C', folder, 'fetch', '--all'],
            [git, '-C', folder, 'switch', job.branch],
            add,
            launch
          ]
        )
      }
      break
    case 'partial':
      break
  }
  const files = cause?.ended
    ? why
    : "Git made the clone but didn't write all its files. A program the template needs, such as Git LFS, may be missing; cloning again shows the reason."
  return unfinished(
    work,
    'template-files',
    `${files} ${rename}`,
    `${site} and ${folder}, without all its files`,
    again
  )
}

/** Reports a job that stopped at `step`, from what is there now. Changes nothing and repeats no
 *  step: the person decides whether to finish. `sure` is false when GitHub couldn't be asked. */
export async function lookBack(
  work: Work,
  step: Step,
  reason: string
): Promise<{ run: FinishedRun; sure: boolean }> {
  const found = await findRepo(work.github, work.job.repo).catch(() => 'unknown' as const)
  return { run: await report(work, step, reason, found), sure: found !== 'unknown' }
}

async function report(
  work: Work,
  step: Step,
  reason: string,
  found: Repo | null | 'unknown'
): Promise<FinishedRun> {
  const { job, url, folder, cli } = work
  const { add, launch } = commandsFor(work)
  if (found === null && step === 'create-repo') {
    const message = `${reason} GitHub doesn't show ${job.repo}, but it may still be creating it, or gh may be signed in to another account. Look at ${url} before you start again.`
    const { repo, startedAt } = job
    return { status: 'failed', repo, startedAt, problem: { kind: 'interrupted', message } }
  }
  const site =
    found === null
      ? `${url}, which GitHub no longer has`
      : found === 'unknown'
        ? `${url}, if it was created (GitHub couldn't be asked)`
        : url
  // A worker that crashed leaves gh running.
  const message =
    step === 'create-repo'
      ? `${reason} The clone may still be finishing, so wait a minute first.`
      : reason
  const trouble = await cloneTrouble(work, site, { message, ended: true })
  // Later steps start with every file there, so one missing since then is someone's own change.
  if (trouble?.status === 'unfinished' && (step === 'create-repo' || trouble.step === 'clone')) {
    return step === 'open-agent'
      ? { ...trouble, exists: `${trouble.exists}. ${LOOK_IN_ORCA}` }
      : trouble
  }
  const added = await hasProject(cli, folder)
  const exists = `${site} and ${folder}, ${
    added ? 'added to Orca' : "with the template's files"
  }${added === null ? ". Orca didn't say whether it has the project" : ''}`
  const commands = added ? [launch] : [add, launch]
  return step === 'open-agent'
    ? unfinished(work, 'open-agent', reason, `${exists}. ${LOOK_IN_ORCA}`, commands)
    : unfinished(work, added ? 'open-agent' : 'add-project', reason, exists, commands)
}
