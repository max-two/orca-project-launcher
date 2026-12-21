import { Failure, listOwners, listTemplates } from './github'
import type { Machine } from './machine'
import { requirePrograms } from './programs'
import type { Notice, Setup, SetupProblem } from './protocol'
import type { Settings } from './settings'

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
          'No templates yet. On GitHub, open a repo\'s settings and turn on "Template repository", or add one in this plugin\'s settings.',
        notices
      })
    }
    const owner = defaultOwner(owners, settings.owner)
    return {
      status: 'ready',
      templates,
      owners,
      defaults: { owner: owner.name, visibility: settings.visibility },
      notices: [...notices, ...owner.notices]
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
        return problem({ kind: error.kind, message: error.message })
      default:
        return problem({ kind: 'github-failed', message: error.message })
    }
  }
}

const problem = (value: SetupProblem): Setup => ({ status: 'problem', problem: value })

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
