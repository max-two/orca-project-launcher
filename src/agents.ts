// The agents Orca can start, as the agent setting in orca-plugin.json lists them.
import manifest from '../orca-plugin.json' with { type: 'json' }

const setting = manifest.contributes.settings.find(({ key }) => key === 'agent')
const ids = setting?.enum ?? []
const names = setting?.enumLabels ?? []

/** In the order Orca itself tries them when the person has set no default. */
export const AGENT_ORDER: readonly string[] = ids.filter((id) => id !== 'default')

/** The name the setting shows, or the id of an agent it doesn't have. */
export const agentName = (id: string): string => names[ids.indexOf(id)] ?? id
