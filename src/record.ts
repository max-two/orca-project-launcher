// The last run, kept in Orca's storage on this computer so that it survives a restart.
import type { OrcaWorkerApi } from 'orca/worker'
import type { Job, Step } from './job'
import { at, textAt } from './json'
import type { FinishedRun } from './protocol'

const KEY = 'run'
const VERSION = 1

export type Saved =
  | { state: 'none' }
  | { state: 'finished'; run: FinishedRun }
  | { state: 'going'; job: Job; step: Step }
  /** `repo` is empty when not even that can be read. */
  | { state: 'unreadable'; repo: string }

export type RunRecord = ReturnType<typeof runRecord>

/** A worker that Orca replaced can still be finishing. It must not touch its successor's run, so it
 *  writes only over the run it last read or wrote itself. */
export function runRecord(storage: OrcaWorkerApi['storage']) {
  /** Undefined until the record has been read once. */
  let known: number | undefined

  const read = async (): Promise<Saved> => {
    const saved = parse(await storage.get(KEY))
    known ??= startOf(saved)
    return saved
  }
  const isOurs = async () => startOf(await read()) === known

  return {
    load: read,

    /** Saves that `job` is about to start `step`. */
    async step(job: Job, step: Step): Promise<void> {
      if (!(await isOurs())) {
        throw new Error('Another run took its place.')
      }
      await storage.set(KEY, { version: VERSION, state: 'going', job, step })
      known = job.startedAt
    },

    async finish(run: FinishedRun): Promise<void> {
      if (await isOurs()) {
        await storage.set(KEY, { version: VERSION, state: 'finished', run })
        known = run.startedAt
      }
    },

    async clear(): Promise<void> {
      await storage.delete(KEY)
      known = 0
    }
  }
}

/** Tells saved runs apart; 0 when there is none that can be read. */
function startOf(saved: Saved): number {
  switch (saved.state) {
    case 'finished':
      return saved.run.startedAt
    case 'going':
      return saved.job.startedAt
    default:
      return 0
  }
}

function parse(value: unknown): Saved {
  if (value === null || value === undefined) {
    return { state: 'none' }
  }
  const job = at(value, 'job')
  const step = at(value, 'step')
  const run = at(value, 'run')
  if (at(value, 'version') === VERSION) {
    if (at(value, 'state') === 'going' && isJob(job) && isStep(step)) {
      return { state: 'going', job, step }
    }
    if (at(value, 'state') === 'finished' && isFinishedRun(run)) {
      return { state: 'finished', run }
    }
  }
  return { state: 'unreadable', repo: textAt(job, 'repo') || textAt(run, 'repo') }
}

const hasTexts = (value: unknown, ...keys: string[]) =>
  keys.every((key) => typeof at(value, key) === 'string')

const isStarted = (value: unknown) =>
  hasTexts(value, 'repo') && typeof at(value, 'startedAt') === 'number'

function isJob(value: unknown): value is Job {
  return isStarted(value) && hasTexts(value, 'projects', 'name', 'branch', 'agent', 'prompt')
}

function isStep(value: unknown): value is Step {
  return value === 'create-repo' || value === 'add-project' || value === 'open-agent'
}

function isFinishedRun(value: unknown): value is FinishedRun {
  if (!isStarted(value)) {
    return false
  }
  switch (at(value, 'status')) {
    case 'created': {
      const agent = at(value, 'agent')
      return (
        hasTexts(value, 'url', 'folder') &&
        (agent === undefined || typeof agent === 'string') &&
        Array.isArray(at(value, 'notes'))
      )
    }
    case 'failed': {
      const command = at(value, 'problem', 'command')
      return (
        hasTexts(at(value, 'problem'), 'kind', 'message') &&
        (command === undefined || typeof command === 'string')
      )
    }
    case 'unfinished':
      return hasTexts(value, 'step', 'message', 'exists', 'commands')
    default:
      return false
  }
}
