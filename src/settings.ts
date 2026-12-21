import type { OrcaWorkerApi } from 'orca/worker'
import { textAt } from './json'
import { type Machine, pathFor } from './machine'
import type { Visibility } from './protocol'

export type Settings = {
  /** Empty for the person's own account. */
  owner: string
  visibility: Visibility
  /** As typed; see `projectsFolder`. */
  folder: string
  /** An agent id, or `default` for Orca's own default. */
  agent: string
  firstMessage: string
  addTemplates: string[]
  hideTemplates: string[]
}

export async function readSettings(orca: OrcaWorkerApi): Promise<Settings> {
  const values = await orca.settings.get()
  const text = (key: string) => textAt(values, key).trim()
  const list = (key: string) => text(key).split(/[\s,]+/).filter(Boolean)
  return {
    owner: text('owner'),
    visibility: text('visibility') === 'public' ? 'public' : 'private',
    folder: text('folder'),
    agent: text('agent'),
    firstMessage: text('firstMessage'),
    addTemplates: list('addTemplates'),
    hideTemplates: list('hideTemplates')
  }
}

/** Adds a template below the ones already there, which stay as they were typed. A hidden one would
 *  stay out of the list, so it isn't added. Calls must wait for each other. */
export async function saveTemplate(
  orca: OrcaWorkerApi,
  fullName: string
): Promise<'saved' | 'hidden'> {
  const { addTemplates, hideTemplates } = await readSettings(orca)
  const isIn = (list: string[]) =>
    list.some((entry) => entry.toLowerCase() === fullName.toLowerCase())
  if (isIn(hideTemplates)) {
    return 'hidden'
  }
  if (!isIn(addTemplates)) {
    const before = textAt(await orca.settings.get(), 'addTemplates').trimEnd()
    await orca.settings.set('addTemplates', before === '' ? fullName : `${before}\n${fullName}`)
  }
  return 'saved'
}

/** The folder projects are cloned into, or null when the setting isn't a full path. */
export function projectsFolder(
  setting: string,
  { platform, home }: Pick<Machine, 'platform' | 'home'>
): string | null {
  const path = pathFor(platform)
  if (setting === '') {
    return path.join(home, 'orca', 'projects')
  }
  const inHome = platform === 'win32' ? /^~(?=[\\/]|$)/ : /^~(?=\/|$)/
  if (inHome.test(setting)) {
    return path.join(home, setting.slice(1))
  }
  return path.isAbsolute(setting) ? path.normalize(setting) : null
}

export function firstMessage(setting: string, template: string, idea: string): string {
  const about =
    idea === ''
      ? "I haven't described the idea yet, so start by asking me for it."
      : `The idea, in my words: ${idea}`
  const message = `${setting.replaceAll('{template}', () => template)} ${about}`
  // No program can be given a null character.
  return message.replaceAll('\0', '').trim()
}
