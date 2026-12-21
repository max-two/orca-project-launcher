// Creates a project: every check first, then the repo, its clone, Orca and the agent. Nothing is
// ever deleted; a step that fails says what exists and gives the commands that finish the job.
import { access, constants, lstat, mkdir } from 'node:fs/promises'
import { agentName } from './agents'
import { Failure, findRepo, findTemplate, listOwners } from './github'
import {
  cloneTrouble,
  commandsFor,
  type Job,
  LOOK_IN_ORCA,
  lookBack,
  type Step,
  unfinished,
  type Work,
  workOn
} from './job'
import { errorText, excerpt } from './json'
import { type Machine, type Output, pathFor, run } from './machine'
import { addProject, chooseAgent, openAgent } from './orca-cli'
import { type Programs, requirePrograms } from './programs'
import type { FinishedRun, RunRequest } from './protocol'
import { firstMessage, projectsFolder, type Settings } from './settings'

/** Windows allows about 32,000 characters in a whole command, and quotes in the idea take two. */
const LONGEST_MESSAGE = 15_000

type Plan = {
  job: Job
  programs: Programs
  template: string
  visibility: RunRequest['visibility']
}

/** Saves that `job` is about to start `step`. Throws when it can't, and then the step must not run. */
export type SaveStep = (job: Job, step: Step) => Promise<void>

export async function createProject(
  machine: Machine,
  settings: Settings,
  request: RunRequest,
  startedAt: number,
  save: SaveStep
): Promise<FinishedRun> {
  try {
    const plan = await check(machine, settings, request, startedAt)
    await save(plan.job, 'create-repo').catch((error: unknown) => {
      throw new Failure(
        'not-saved',
        `Orca couldn't save this run, so nothing was created. ${errorText(error)}`
      )
    })
    await makeProjectsFolder(plan.job.projects)
    const work = await workOn(plan.job, machine, plan.programs)
    return await finish(work, await createRepo(work, plan), save)
  } catch (error) {
    // Only what comes before the repo ends here; `finish` never throws.
    const problem =
      error instanceof Failure
        ? error.problem
        : {
            kind: 'unexpected' as const,
            message: `Something went wrong, and nothing was created: ${errorText(error)}`
          }
    const repo = `${request.owner}/${request.name}`
    return { status: 'failed', repo, startedAt, problem }
  }
}

/** Changes nothing. Throws a `Failure` when the project can't be created. */
async function check(
  machine: Machine,
  settings: Settings,
  { template, owner, name, visibility, idea }: RunRequest,
  startedAt: number
): Promise<Plan> {
  if (!isProjectName(name, machine.platform)) {
    throw new Failure(
      'invalid-name',
      `"${name}" can't be the name. Use letters, digits, "-", "_" and ".", and start with a letter or digit.`
    )
  }
  const projects = projectsFolder(settings.folder, machine)
  if (projects === null) {
    throw new Failure(
      'invalid-folder',
      `The folder in this plugin's settings, ${settings.folder}, must be a full path or start with "~".`
    )
  }
  const folder = pathFor(machine.platform).join(projects, name)
  if (await exists(folder)) {
    throw new Failure('folder-exists', `${folder} already exists. Pick another name.`)
  }

  const programs = await requirePrograms(machine)
  const github = { machine, gh: programs.gh }
  const owners = await listOwners(github)
  if (!owners.includes(owner)) {
    throw new Failure('owner-unavailable', `You can't create a repo for ${owner} on GitHub.`)
  }
  const found = await findTemplate(github, template)
  if ('issue' in found) {
    throw new Failure('template-unavailable', found.issue)
  }
  const prompt = firstMessage(settings.firstMessage, found.repo.fullName, idea.trim())
  if (prompt.length > LONGEST_MESSAGE) {
    throw new Failure(
      'idea-too-long',
      `The idea is too long. With the first message it can have ${LONGEST_MESSAGE} characters, and it has ${prompt.length}.`
    )
  }
  const repo = `${owner}/${name}`
  const taken = await findRepo(github, repo)
  if (taken) {
    throw new Failure(
      'repo-exists',
      `${taken.fullName} already exists on GitHub. Pick another name.`
    )
  }
  const agent = await chooseAgent({ machine, orca: programs.orca }, settings.agent)
  const branch = found.repo.defaultBranch
  return {
    job: { startedAt, repo, projects, name, branch, agent, prompt },
    programs,
    template: found.repo.fullName,
    visibility
  }
}

export function isProjectName(name: string, platform: NodeJS.Platform): boolean {
  return (
    /^[A-Za-z0-9][\w.-]{0,99}$/.test(name) &&
    !/\.git$/i.test(name) &&
    // Windows drops a last dot, and keeps these names for devices.
    !(platform === 'win32' && /\.$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name))
  )
}

/** Also true for a link that points nowhere. */
async function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    (error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return false
      }
      throw new Failure('invalid-folder', `${path} can't be read: ${errorText(error)}`)
    }
  )
}

async function makeProjectsFolder(projects: string): Promise<void> {
  try {
    await mkdir(projects, { recursive: true })
    await access(projects, constants.W_OK)
  } catch (error) {
    throw new Failure('invalid-folder', `${projects} can't be used: ${errorText(error)}`)
  }
}

/** GitHub fills a new repo from its template in the background. gh clones the template's default
 *  branch by name and retries while it isn't there yet, then gives up with the repo created.
 *  Throws a `Failure` unless the repo is known to exist. */
async function createRepo(work: Work, { template, visibility }: Plan): Promise<Output> {
  const { job, machine, github, url, projects } = work
  const output = await run(
    machine,
    github.gh,
    ['repo', 'create', job.repo, '--template', template, `--${visibility}`, '--clone'],
    { cwd: projects, timeout: machine.createLimit }
  )
  // gh prints the new repo's address before it clones.
  if (output.ok || output.stdout.includes('https://')) {
    return output
  }
  const found = await findRepo(github, job.repo).catch(() => null)
  if (!found) {
    throw new Failure(
      'create-failed',
      `GitHub didn't confirm that ${job.repo} was created. Look at ${url} before you try again. ${excerpt(output.stderr)}`.trim()
    )
  }
  return output
}

/** Everything after the repo exists. Whatever goes wrong, the answer names the repo. */
async function finish(work: Work, created: Output, save: SaveStep): Promise<FinishedRun> {
  const { job, cli, url, folder, projects } = work
  let step: Step = 'create-repo'
  const enter = async (next: Step) => {
    await save(job, next)
    step = next
  }
  try {
    const trouble = await cloneTrouble(work, url, created.ok ? null : cloneFailure(created))
    if (trouble) {
      return trouble
    }

    const { add, launch } = commandsFor(work)
    await enter('add-project')
    const refusal = await addProject(cli, folder)
    if (refusal !== null) {
      const message = `Orca didn't add the project. ${refusal}`
      const exists = `${url} and ${folder}, with the template's files`
      return unfinished(work, 'add-project', message, exists, [add, launch])
    }

    await enter('open-agent')
    const opening = await openAgent(cli, { ...job, folder, from: projects })
    const added = `${url} and ${folder}, added to Orca`
    const unclear = `Orca couldn't tell whether the agent opened.`
    switch (opening.status) {
      case 'opened': {
        const { repo, startedAt } = job
        const { notes } = opening
        return { status: 'created', repo, startedAt, url, folder, agent: agentName(job.agent), notes }
      }
      case 'refused':
        return unfinished(work, 'open-agent', `The agent didn't open. ${opening.message}`, added, [
          opening.command
        ])
      case 'unknown':
        return opening.operationId === null
          ? unfinished(
              work,
              'open-agent',
              `${unclear} ${opening.message}`,
              `${added}. ${LOOK_IN_ORCA}`,
              [opening.command]
            )
          : unfinished(
              work,
              'open-agent',
              `${unclear} ${opening.message}`,
              `${added}. The agent may be open too; the command below won't open a second one`,
              [
                // PowerShell's cd reads [ and ] in a path as a pattern.
                work.machine.platform === 'win32'
                  ? ['Set-Location', '-LiteralPath', projects]
                  : ['cd', projects],
                [...opening.command, '--retry-launch', opening.operationId]
              ]
            )
    }
  } catch (error) {
    return (await lookBack(work, step, `Something went wrong: ${errorText(error)}`)).run
  }
}

function cloneFailure({ stderr, exitCode }: Output) {
  const failed = 'The repo was created, but cloning it failed.'
  // gh waits for the template's branch only a short while.
  const copying = /Remote branch .* not found/i.test(stderr)
    ? ' GitHub may still be copying the template.'
    : ''
  return { message: `${failed}${copying} ${excerpt(stderr)}`, ended: exitCode === null }
}
