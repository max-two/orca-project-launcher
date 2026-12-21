// The Cmd+K commands. Plugins have no API to show their own panel, so this asks Orca's command.
import { at, parseJson, textAt } from './json'
import { type Machine, type Output, run } from './machine'
import { errorOf } from './orca-cli'
import { requireOrca } from './programs'

const PLUGIN_ID = 'project-launcher'
/** With any other status, Orca shows none of a plugin's panels. */
const WORKING = ['running', 'idle', 'restarting']

/** Panels sit beside a workspace. Orca refuses to show one while a full-page view such as Tasks
 *  covers it, so go back to the workspace the person last had open and ask again.
 *
 *  Orca's command doesn't give that reason as data. It answers `invalid_argument`, as it does for a
 *  plugin that isn't working or has no panel. The list of plugins rules those two out, so that they
 *  never change the person's workspace. */
export async function showPanel(machine: Machine): Promise<void> {
  const orca = await requireOrca(machine)
  const ask = (...args: string[]) => run(machine, orca, [...args, '--json'], { timeout: 10_000 })

  const plugin = ownPlugin(machine.pluginFolder, await ask('plugin', 'list'))
  const key = keyOf(plugin)
  let shown = await ask('plugin', 'open', key)
  if (!shown.ok && errorOf(shown).code === 'invalid_argument' && hasWorkingPanel(plugin)) {
    const workspace = workspaceToOpen(await ask('worktree', 'ps'))
    if (workspace !== undefined) {
      await ask('worktree', 'activate', '--worktree', `id:${workspace}`)
      shown = await ask('plugin', 'open', key)
    }
  }
  if (!shown.ok) {
    throw new Error(errorOf(shown).message)
  }
}

/** Orca calls a plugin `<owner>.<id>` when it comes from GitHub and `local.<id>` when it comes from
 *  a folder, and doesn't tell the worker which. With both installed, the folder it runs from does:
 *  Orca keeps an installed plugin in a folder named after its key. */
function ownPlugin(pluginFolder: string, output: Output): unknown {
  const copies = listAt(output, 'plugins').filter((each) => keyOf(each).endsWith(`.${PLUGIN_ID}`))
  const folders = pluginFolder.split(/[\\/]/)
  const own =
    copies.find((each) => folders.includes(keyOf(each))) ??
    copies.find((each) => keyOf(each) === `local.${PLUGIN_ID}`) ??
    copies[0]
  if (own === undefined) {
    throw new Error("Orca doesn't list this plugin. Restart Orca, then try again.")
  }
  return own
}

const keyOf = (plugin: unknown) => textAt(plugin, 'pluginKey')

function hasWorkingPanel(plugin: unknown): boolean {
  const panels = at(plugin, 'panels')
  return WORKING.includes(textAt(plugin, 'status')) && Array.isArray(panels) && panels.length > 0
}

/** The workspace the person last had open, or the one with the latest activity when Orca marks none
 *  that can be used. Orca's command can't open a folder workspace. */
function workspaceToOpen(output: Output): string | undefined {
  const usable = listAt(output, 'worktrees')
    .filter(
      (each) =>
        at(each, 'hostId') === 'local' &&
        at(each, 'isArchived') !== true &&
        at(each, 'workspaceKind') !== 'folder-workspace'
    )
    .sort((a, b) => lastActivity(b) - lastActivity(a))
  const lastOpen = usable.find((each) => at(each, 'isActive') === true)
  return textAt(lastOpen ?? usable[0], 'worktreeId') || undefined
}

const lastActivity = (workspace: unknown) => Number(at(workspace, 'lastActivityAt') ?? 0)

function listAt(output: Output, name: string): unknown[] {
  const list = at(parseJson(output.stdout), 'result', name)
  if (!output.ok || !Array.isArray(list)) {
    throw new Error(errorOf(output).message)
  }
  return list
}
