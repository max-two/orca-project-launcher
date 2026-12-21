import { Failure, findTemplate, listOwners, listTemplates } from './github'
import { errorText } from './json'
import type { Machine } from './machine'
import { requirePrograms } from './programs'
import type { AddedTemplate, Notice, Setup, SetupProblem } from './protocol'
import type { Settings } from './settings'

/** Orca draws no list with more choices. */
const LONGEST_LIST = 500

/** What the panel needs to start: templates, owners and defaults, or why there are none. */
export async function loadSetup(machine: Machine, settings: Settings): Promise<Setup> {
  try {
    const { gh } = await requirePrograms(machine)
    const github = { machine, gh }
    const [owners, { templates, notices }] = await Promise.all([
      listOwners(github),
      listTemplates(github, settings.addTemplates, settings.hideTemplates)
    ])
    if (templates.length === 0) {
      return problem({
        kind: 'no-templates',
        message:
          'On GitHub, open a repo\'s settings and turn on "Template repository".',
        notices
      })
    }
    const owner = defaultOwner(owners, settings.owner)
    return {
      status: 'ready',
      templates: templates.slice(0, LONGEST_LIST),
      owners: shortOwners(owners, owner.name),
      defaults: { owner: owner.name, visibility: settings.visibility },
      notices: [...notices, ...owner.notices, ...tooMany(templates.length, owners.length)]
    }
  } catch (error) {
    if (!(error instanceof Failure)) {
      throw error
    }
    switch (error.kind) {
      case 'gh-missing':
      case 'gh-signed-out':
      case 'git-missing':
      case 'orca-missing':
        return problem({ ...error.problem, kind: error.kind })
      default:
        return problem({ kind: 'github-failed', message: error.message })
    }
  }
}

/** Checks a repo as the setting's own entries are checked, and saves it only when it can be used. */
export async function addTemplate(
  machine: Machine,
  name: string,
  save: (fullName: string) => Promise<'saved' | 'hidden'>
): Promise<AddedTemplate> {
  try {
    const { gh } = await requirePrograms(machine)
    const found = await findTemplate({ machine, gh }, name)
    if ('issue' in found) {
      return { status: 'refused', message: found.issue }
    }
    const { fullName } = found.repo
    return (await save(fullName)) === 'saved'
      ? { status: 'added' }
      : { status: 'refused', message: `${fullName} is hidden in this plugin's settings.` }
  } catch (error) {
    if (error instanceof Failure) {
      const { message, command } = error.problem
      return { status: 'failed', message, ...(command !== undefined && { command }) }
    }
    return {
      status: 'failed',
      message: `This plugin's settings couldn't be saved. ${errorText(error)}`
    }
  }
}

const problem = (value: SetupProblem): Setup => ({ status: 'problem', problem: value })

function shortOwners(owners: string[], chosen: string): string[] {
  const first = owners.slice(0, LONGEST_LIST)
  return first.includes(chosen) ? first : [...first.slice(0, -1), chosen]
}

function tooMany(templates: number, owners: number): Notice[] {
  const notices: Notice[] = []
  if (templates > LONGEST_LIST) {
    const message = `Orca can list only ${LONGEST_LIST} templates, and you have ${templates}. To see the ones left out, hide others in this plugin's settings.`
    notices.push({ kind: 'too-many-templates', message })
  }
  if (owners > LONGEST_LIST) {
    const message = `Orca can list only ${LONGEST_LIST} owners, and you have ${owners}. To use one that is left out, make it the default owner in this plugin's settings.`
    notices.push({ kind: 'too-many-owners', message })
  }
  return notices
}

function defaultOwner(
  owners: readonly string[],
  setting: string
): { name: string; notices: Notice[] } {
  const [account = ''] = owners
  if (setting === '') {
    return { name: account, notices: [] }
  }
  const match = owners.find((owner) => owner.toLowerCase() === setting.toLowerCase())
  if (match !== undefined) {
    return { name: match, notices: [] }
  }
  const message = `The default owner in this plugin's settings, ${setting}, isn't your account or one of your organizations.`
  return {
    name: account,
    notices: [{ kind: 'default-owner-unavailable', owner: setting, message }]
  }
}
