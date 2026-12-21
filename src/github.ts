// What the worker reads from GitHub, through the person's own `gh`.
import { at, errorText, excerpt, parseJson, textAt } from './json'
import { type Machine, type Output, run } from './machine'
import type { Notice, RunProblem, Template } from './protocol'

/** A check that failed. Nothing has been created when one is thrown. */
export class Failure extends Error {
  readonly kind: RunProblem['kind']
  readonly problem: RunProblem

  constructor(kind: RunProblem['kind'], message: string, command?: string) {
    super(message)
    this.kind = kind
    this.problem = { kind, message, ...(command !== undefined && { command }) }
  }
}

/** `gh` answered, but GitHub has no such thing, or the person can't see it. */
type Lookup<T> = { found: true; value: T } | { found: false }

export type GitHub = { machine: Machine; gh: string }

export type Repo = Template & { defaultBranch: string; isTemplate: boolean; archived: boolean }

const READ_TIMEOUT = 60_000
const REPO_FIELDS =
  '{full_name, description, private, is_template, archived, default_branch} | tojson'

export function isRepoName(text: string): boolean {
  return /^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/.test(text)
}

async function api(github: GitHub, args: readonly string[]): Promise<Lookup<string>> {
  const output = await run(github.machine, github.gh, ['api', ...args], { timeout: READ_TIMEOUT })
  if (output.ok) {
    return { found: true, value: output.stdout }
  }
  if (output.stderr.includes('HTTP 404')) {
    return { found: false }
  }
  throw readFailure(output)
}

function readFailure(output: Output): Failure {
  // gh exits with 4 when it has no sign-in; GitHub answers 401 to one that stopped working.
  return output.exitCode === 4 || output.stderr.includes('HTTP 401')
    ? new Failure(
        'gh-signed-out',
        "GitHub's command-line tool isn't signed in. Run this in a terminal, then try again:",
        'gh auth login'
      )
    : new Failure('github-failed', `GitHub couldn't be read: ${excerpt(output.stderr)}`)
}

async function lines(github: GitHub, path: string, filter: string): Promise<string[]> {
  const answer = await api(github, ['--paginate', path, '--jq', filter])
  return answer.found ? answer.value.split('\n').filter(Boolean) : []
}

/** The person's account, then their organizations. */
export async function listOwners(github: GitHub): Promise<string[]> {
  const [account, organizations] = await Promise.all([
    lines(github, 'user', '.login'),
    lines(github, 'user/orgs?per_page=100', '.[].login')
  ])
  return [...account, ...organizations]
}

/** The repo with its name as GitHub spells it now, even when `name` is an older one. */
export async function findRepo(github: GitHub, name: string): Promise<Repo | null> {
  const answer = await api(github, [`repos/${name}`, '--jq', REPO_FIELDS])
  return answer.found ? parseRepo(answer.value) : null
}

function parseRepo(line: string): Repo {
  const repo = parseJson(line)
  const fullName = textAt(repo, 'full_name')
  const defaultBranch = textAt(repo, 'default_branch')
  if (!fullName || !defaultBranch) {
    throw new Failure('github-failed', `GitHub gave an unexpected answer: ${excerpt(line)}`)
  }
  return {
    fullName,
    defaultBranch,
    description: textAt(repo, 'description'),
    visibility: at(repo, 'private') === false ? 'public' : 'private',
    isTemplate: at(repo, 'is_template') === true,
    archived: at(repo, 'archived') === true
  }
}

const isUsable = (repo: Repo) => repo.isTemplate && !repo.archived

/** The template called `name`, or why it can't start a project. */
export async function findTemplate(
  github: GitHub,
  name: string
): Promise<{ repo: Repo } | { issue: string }> {
  if (!isRepoName(name)) {
    return { issue: `"${name}" isn't a repo name such as octocat/starter-template.` }
  }
  const repo = await findRepo(github, name)
  if (!repo) {
    return { issue: `${name} isn't on GitHub, or you can't see it.` }
  }
  if (isUsable(repo)) {
    return { repo }
  }
  return {
    issue: repo.archived
      ? `${name} is archived on GitHub.`
      : `${name} isn't marked as a template repository on GitHub.`
  }
}

export async function listTemplates(
  github: GitHub,
  added: readonly string[],
  hidden: readonly string[]
): Promise<{ templates: Template[]; notices: Notice[] }> {
  const affiliation = 'owner,collaborator,organization_member'
  const [reachable, extra] = await Promise.all([
    lines(github, `user/repos?per_page=100&affiliation=${affiliation}`, `.[] | ${REPO_FIELDS}`),
    Promise.all(added.map((entry) => findAdded(github, entry)))
  ])
  const usable = [
    ...reachable.map(parseRepo).filter(isUsable),
    ...extra.flatMap((each) => ('repo' in each ? [each.repo] : []))
  ]
  const hide = new Set(hidden.map((name) => name.toLowerCase()))
  const byName = new Map(usable.map((repo) => [repo.fullName.toLowerCase(), repo]))
  const templates = [...byName]
    .filter(([name]) => !hide.has(name))
    .map(([, { fullName, description, visibility }]) => ({ fullName, description, visibility }))
    .sort((a, b) => a.fullName.localeCompare(b.fullName))
  return { templates, notices: extra.flatMap((each) => ('notice' in each ? [each.notice] : [])) }
}

async function findAdded(
  github: GitHub,
  entry: string
): Promise<{ repo: Repo } | { notice: Notice }> {
  const answer = await findTemplate(github, entry).catch((error: unknown) => ({
    issue: errorText(error)
  }))
  return 'repo' in answer
    ? answer
    : { notice: { kind: 'added-template-skipped', entry, message: answer.issue } }
}
