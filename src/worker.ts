// Answers the panel. A run lives here, so it goes on when the panel closes, and is saved, so it is
// reported after Orca or this worker restarts.
import type { OrcaWorkerApi } from 'orca/worker'
import { createProject } from './create'
import { isRepoName } from './github'
import { lookBack, workOn } from './job'
import { at, errorText, textAt } from './json'
import { type Machine, thisMachine } from './machine'
import { findPrograms } from './programs'
import type { FinishedRun, Run, RunRequest } from './protocol'
import { runRecord } from './record'
import { readSettings, saveTemplate, type Settings } from './settings'
import { addTemplate, loadSetup } from './setup'
import { showPanel } from './show-panel'

/** Orca stops a worker that is silent for five minutes, which would cut off a slow clone. */
const SIGN_OF_LIFE = 60_000

let stop = async () => {}

export default function activate(orca: OrcaWorkerApi): void {
  stop = start(orca, thisMachine())
}

export function deactivate(): Promise<void> {
  return stop()
}

/** Returns what stops the worker: it ends the programs a run is using and leaves the run saved. */
export function start(orca: OrcaWorkerApi, thisMachine: Machine): () => Promise<void> {
  const stopping = new AbortController()
  const machine = { ...thisMachine, signal: stopping.signal }
  const record = runRecord(orca.storage)
  let run: Run = { status: 'idle' }
  let work = Promise.resolve()
  let signOfLife: ReturnType<typeof setInterval> | undefined

  const isBusy = () => run.status === 'running' || run.status === 'checking'
  const change = (next: Run): Run => {
    run = next
    clearInterval(signOfLife)
    if (isBusy()) {
      signOfLife = setInterval(() => orca.panels.post('run.changed', run), SIGN_OF_LIFE)
      signOfLife.unref()
    }
    orca.panels.post('run.changed', run)
    return run
  }

  const create = async (
    settings: Settings,
    request: RunRequest,
    startedAt: number
  ): Promise<void> => {
    const end = await createProject(machine, settings, request, startedAt, record.step)
    await conclude(end, true)
  }

  /** Without `save`, a restart finds the run as it was at its last step, and looks again. */
  const conclude = async (end: FinishedRun, save: boolean): Promise<void> => {
    if (stopping.signal.aborted) {
      return
    }
    if (save) {
      await record
        .finish(end)
        .catch((error) => orca.log(`Couldn't save the run: ${errorText(error)}`))
    }
    change(end)
  }

  /** Reads the saved run. One that was interrupted is looked into, never continued. Always posts the
   *  run: a panel may still show one that an earlier worker lost before it was saved. */
  const restore = async (): Promise<void> => {
    const saved = await record.load().catch(() => ({ state: 'unreadable' as const, repo: '' }))
    switch (saved.state) {
      case 'none':
        change({ status: 'idle' })
        return
      case 'finished':
        change(saved.run)
        return
      case 'unreadable':
        change(unreadable(saved.repo))
        return
      case 'going': {
        const { job, step } = saved
        change({ status: 'checking', repo: job.repo, startedAt: job.startedAt })
        work = findPrograms(machine)
          .then((programs) => workOn(job, machine, programs))
          .then((found) => lookBack(found, step, 'Orca stopped before this project was finished.'))
          .then((end) => conclude(end.run, end.sure))
      }
    }
  }
  const restored = restore()

  /** Changes wait for each other, so that none acts on a run or setting another is changing. */
  let turn: Promise<unknown> = restored
  const inTurn = <T>(act: () => Promise<T>): Promise<T> => {
    const answer = turn.then(act)
    turn = answer.catch(() => {})
    return answer
  }

  // Two names for one command, so that Cmd+K puts it first for either search.
  for (const id of ['open', 'create-project']) {
    orca.commands.register(id, () => showPanel(machine))
  }
  orca.panels.handle('setup.load', async () => loadSetup(machine, await readSettings(orca)))
  orca.panels.handle('template.add', (input) =>
    addTemplate(machine, textAt(input, 'name').trim(), (fullName) =>
      inTurn(() => saveTemplate(orca, fullName))
    )
  )
  orca.panels.handle('run.get', async () => {
    await restored
    return run
  })
  orca.panels.handle('run.clear', () =>
    inTurn(async () => {
      if (isBusy()) {
        return run
      }
      await record.clear()
      return change({ status: 'idle' })
    })
  )
  orca.panels.handle('run.start', async (input) => {
    const request = parseRequest(input)
    return inTurn(async () => {
      const settings = await readSettings(orca)
      if (isBusy()) {
        return run
      }
      const startedAt = Date.now()
      work = create(settings, request, startedAt)
      return change({ status: 'running', repo: `${request.owner}/${request.name}`, startedAt })
    })
  })

  return async () => {
    stopping.abort()
    clearInterval(signOfLife)
    await restored
    await work
  }
}

function unreadable(repo: string): FinishedRun {
  const where = isRepoName(repo)
    ? `Look at https://github.com/${repo} and in your projects folder`
    : 'If a project was being created, look on GitHub and in your projects folder'
  const message = `What was saved about the last run can't be read. ${where} before you start it again.`
  return { status: 'failed', repo, startedAt: 0, problem: { kind: 'record-unreadable', message } }
}

function parseRequest(input: unknown): RunRequest {
  const visibility = at(input, 'visibility')
  const request = {
    template: textAt(input, 'template'),
    owner: textAt(input, 'owner'),
    name: textAt(input, 'name'),
    idea: textAt(input, 'idea')
  }
  if (!request.template || !request.owner || (visibility !== 'private' && visibility !== 'public')) {
    throw Object.assign(new Error('run.start needs a template, an owner and a visibility'), {
      code: 'invalid_params'
    })
  }
  return { ...request, visibility }
}
