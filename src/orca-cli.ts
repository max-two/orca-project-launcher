// What the worker asks of Orca's own command. Plugins have no API to add a project, and theirs
// for starting an agent opens only terminals.
import { AGENT_ORDER } from './agents'
import { Failure } from './github'
import { at, excerpt, parseJson, textAt } from './json'
import { type Machine, type Output, run } from './machine'
import type { Settings } from './settings'
import type { Command } from './shell'

export type OrcaCli = { machine: Machine; orca: string }

/** The agent to open, checked against the ones Orca can start on this computer. */
export async function chooseAgent({ machine, orca }: OrcaCli, setting: string): Promise<string> {
  const output = await run(machine, orca, ['agent', 'installed', '--json'], { timeout: 60_000 })
  const agents = at(parseJson(output.stdout), 'result', 'agents')
  if (!output.ok || !Array.isArray(agents)) {
    throw new Failure(
      'orca-unreachable',
      `Orca isn't answering. Try again, or restart it. It said: ${errorOf(output).message}`
    )
  }
  const ids = agents.map((agent: unknown) => textAt(agent, 'id'))
  if (setting !== 'default' && setting !== '') {
    if (ids.includes(setting)) {
      return setting
    }
    throw new Failure(
      'agent-unavailable',
      `The agent in this plugin's settings, ${setting}, isn't installed or is turned off in Orca.`
    )
  }
  const marked = ids.find((_, index) => at(agents[index], 'default') === true)
  // Orca marks none until the person picks a default; then it uses the first of these it finds.
  const chosen = marked ?? AGENT_ORDER.find((id) => ids.includes(id)) ?? ids[0]
  if (!chosen) {
    throw new Failure('agent-unavailable', 'Orca found no agent on this computer. Install one first.')
  }
  return chosen
}

export function addCommand(orca: string, folder: string): Command {
  return [orca, 'repo', 'add', '--path', folder, '--json']
}

/** Why Orca didn't add the project, or null when it did. Adding one twice is harmless. */
export async function addProject(cli: OrcaCli, folder: string): Promise<string | null> {
  const [file, ...args] = addCommand(cli.orca, folder)
  const output = await run(cli.machine, file, args)
  return output.ok ? null : errorOf(output).message
}

/** Null when Orca doesn't answer. */
export async function hasProject(
  { machine, orca }: OrcaCli,
  folder: string
): Promise<boolean | null> {
  const output = await run(machine, orca, ['repo', 'list', '--json'], { timeout: 60_000 })
  const projects = at(parseJson(output.stdout), 'result', 'repos')
  return output.ok && Array.isArray(projects)
    ? projects.some((project: unknown) => textAt(project, 'path') === folder)
    : null
}

export type Launch =
  | { status: 'opened'; surface: 'chat' | 'terminal'; notes: string[] }
  /** No agent is running. */
  | { status: 'refused'; message: string; command: Command }
  /** An agent may be running. Repeating `command` is safe only with an `operationId`. */
  | { status: 'unknown'; message: string; command: Command; operationId: string | null }

type Target = {
  agent: string
  folder: string
  prompt: string
  /** The folder the command runs in; repeating a lost launch must use the same one. */
  from: string
}

export function launchCommand(
  orca: string,
  { agent, folder, prompt }: Target,
  surface?: 'chat' | 'terminal'
): Command {
  return [
    orca,
    'agent',
    'launch',
    '--agent',
    agent,
    ...(surface ? ['--surface', surface] : []),
    '--worktree',
    `path:${folder}`,
    '--focus',
    // One word, so a message that starts with "--" isn't read as another option.
    `--prompt=${prompt}`,
    '--json'
  ]
}

/** Opens the agent as a chat, or in a terminal when Orca can't open it as one. */
export async function openAgent(
  cli: OrcaCli,
  target: Target
): Promise<Launch> {
  const chat = await launch(cli, target, 'chat')
  if (chat.status !== 'refused' || chat.code !== 'agent_launch_surface_unavailable') {
    return chat
  }
  const terminal = await launch(cli, target, 'terminal')
  return terminal.status === 'opened'
    ? { ...terminal, notes: [terminalNote(chat.message), ...terminal.notes] }
    : terminal
}

async function launch(
  { machine, orca }: OrcaCli,
  target: Target,
  surface: 'chat' | 'terminal'
): Promise<Launch & { code?: string }> {
  const command = launchCommand(orca, target, surface)
  const [file, ...args] = command
  const output = await run(machine, file, args, { cwd: target.from })
  const answer = parseJson(output.stdout)
  const kind = textAt(answer, 'result', 'outcome', 'kind')
  if (output.ok && kind !== '') {
    const opened = kind === 'terminal' ? 'terminal' : 'chat'
    const notes: string[] = []
    if (opened === 'terminal' && surface === 'chat') {
      notes.push(terminalNote(textAt(answer, 'result', 'receipt', 'detail')))
    }
    if (textAt(answer, 'result', 'prompt', 'outcome') === 'not-delivered') {
      notes.push(`The agent didn't get its first message. Send it yourself: ${target.prompt}`)
    }
    return { status: 'opened', surface: opened, notes }
  }
  const { code, message } = errorOf(output)
  // Orca gives this code whenever an agent may have started, and any other only when none is
  // running. No code at all means the command itself was cut off.
  if (code === '' || code === 'agent_session_operation_unknown') {
    const operationId = textAt(answer, 'error', 'data', 'operationId') || null
    return { status: 'unknown', message, command, operationId }
  }
  return { status: 'refused', message, command, code }
}

function terminalNote(reason: string): string {
  return `The agent opened in a terminal, not as a chat. ${excerpt(reason)}`.trim()
}

export function errorOf(output: Output): { code: string; message: string } {
  const answer = parseJson(output.stdout)
  const message = textAt(answer, 'error', 'message') || output.stderr || output.stdout
  return {
    code: textAt(answer, 'error', 'code'),
    message: excerpt(message) || 'The orca command gave no answer.'
  }
}
