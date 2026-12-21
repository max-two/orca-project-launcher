import { mock } from 'node:test'
import { settings } from 'orca'
import {
  afterEach,
  assert,
  describe,
  hostError,
  type MockHost,
  mockHost,
  mount,
  test,
  type TestPanel
} from 'orca/testing'
import * as panelModule from './panel'
import type { AddedTemplate, Run, RunProblem, RunRequest, Setup } from './protocol'
import { created, failed, ready, started, unfinished } from './testing/samples'

const CREATE = { role: 'button', text: 'Create' }
const DISMISS = { role: 'button', text: 'Dismiss' }
const ADD = { role: 'button', text: 'Add' }
const NEW_TEMPLATE = { type: 'Input', label: 'Template' }
const TRY_AGAIN = { role: 'button', text: 'Try again' }
const running: Run = { ...started, status: 'running' }

let panel: TestPanel | undefined
afterEach(() => panel?.unmount())

/** What the worker answers now; change `run` and `setup` to change it. */
type Answers = { run: Run; setup: Setup; sent: RunRequest[] }

/** A worker that keeps one run, as the real one does. */
function makeWorker(run: Run = { status: 'idle' }, setup: Setup = ready()) {
  const answers: Answers = { run, setup, sent: [] }
  const host = mockHost({
    requests: {
      'run.get': () => answers.run,
      'setup.load': () => answers.setup,
      'run.start': (request) => {
        answers.sent.push(request)
        return (answers.run = running)
      },
      'run.clear': () => (answers.run = { status: 'idle' })
    }
  })
  return Object.assign(answers, { host })
}

async function open(worker: Answers & { host: MockHost }, before?: TestPanel): Promise<TestPanel> {
  const persisted = { plugin: before?.persisted.plugin ?? {} }
  await before?.unmount()
  panel = await mount(panelModule, { host: worker.host, persisted })
  return panel
}

async function fillIn(view: TestPanel): Promise<void> {
  await view.select({ label: 'Template' }, 'octocat/starter-template')
  await view.type({ label: 'Name' }, ' wine-log ')
  await view.type({ label: 'Idea (optional)' }, `it's "mine" $HOME`)
}

function assertClean(view: TestPanel): void {
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
}

test('draws something before the worker has said anything', async () => {
  panel = await mount(panelModule.default)
  assert.ok(panel.find({ type: 'Spinner', label: 'Loading' }))
})

test('sends the choices, starting at the defaults, and waits for a template and a name', async () => {
  const defaults = { owner: 'octo-org', visibility: 'public' as const }
  const worker = makeWorker({ status: 'idle' }, ready({ defaults }))
  const view = await open(worker)
  assert.equal(view.find(CREATE)?.props.disabled, true)
  await view.submit({ label: 'Name' })
  assert.deepEqual(worker.sent, [])

  await fillIn(view)
  await view.press(CREATE)
  const request = {
    template: 'octocat/starter-template',
    name: 'wine-log',
    idea: `it's "mine" $HOME`,
    owner: 'octo-org',
    visibility: 'public'
  }
  assert.deepEqual(worker.sent, [request])
  assert.ok(view.find({ type: 'Spinner', label: 'Creating octocat/wine-log' }))
  assert.equal(view.find(CREATE), null)
  assertClean(view)
})

test('sends the owner and visibility the person picks', async () => {
  const worker = makeWorker()
  const view = await open(worker)
  await fillIn(view)
  await view.select({ label: 'Owner' }, 'octo-org')
  await view.select({ label: 'Visibility' }, 'public')
  await view.press(CREATE)
  assert.equal(worker.sent[0]?.owner, 'octo-org')
  assert.equal(worker.sent[0]?.visibility, 'public')
})

test('a failed check says why and keeps the form as it was', async () => {
  const worker = makeWorker()
  const view = await open(worker)
  await fillIn(view)
  await view.press(CREATE)
  worker.run = failed()
  await view.post('run.changed', worker.run)
  assert.ok(view.find({ text: /already exists on GitHub/ }))
  assert.equal(view.valueOf({ label: 'Template' }), 'octocat/starter-template')
  assert.equal(view.valueOf({ label: 'Name' }), ' wine-log ')
  assert.equal(view.valueOf({ label: 'Idea (optional)' }), `it's "mine" $HOME`)
  assert.equal(view.find({ label: 'Name' })?.props.invalid, true)

  await view.type({ label: 'Name' }, 'beer-log', { replace: true })
  assert.equal(view.find({ label: 'Name' })?.props.invalid, false)
  await view.press(CREATE)
  assert.equal(worker.sent[1]?.name, 'beer-log')
})

test('dismissing a failed check clears the run and keeps the form', async () => {
  const worker = makeWorker()
  let view = await open(worker)
  await fillIn(view)
  await view.select({ label: 'Owner' }, 'octo-org')
  await view.select({ label: 'Visibility' }, 'public')
  await view.press(CREATE)
  const request = worker.sent[0]
  worker.run = failed()
  await view.post('run.changed', worker.run)
  await view.press(DISMISS)
  assert.equal(worker.run.status, 'idle')

  // Closed and opened again, so that a run only hidden here would come back.
  view = await open(worker, view)
  assert.equal(view.find({ text: /already exists on GitHub/ }), null)
  assert.equal(view.find(DISMISS), null)
  await view.press(CREATE)
  assert.deepEqual(worker.sent[1], request)
  assertClean(view)
})

test('what was typed is there again after the panel closes, until the project is created', async () => {
  const worker = makeWorker()
  let view = await open(worker)
  await fillIn(view)
  view = await open(worker, view)
  assert.equal(view.valueOf({ label: 'Name' }), ' wine-log ')
  await view.press(CREATE)

  // Opening the chat closes the panel, so it misses the message.
  worker.run = created()
  view = await open(worker, view)
  assert.ok(view.find({ type: 'Link', text: 'octocat/wine-log' }))
  await view.press(DISMISS)
  assert.equal(view.valueOf({ label: 'Name' }), '')
  assert.equal(view.valueOf({ label: 'Template' }), '')
})

test('opened in the middle of a run, it follows that run to its end', async () => {
  const worker = makeWorker(running)
  const view = await open(worker)
  assert.ok(view.find({ type: 'Spinner', label: 'Creating octocat/wine-log' }))
  worker.run = created()
  await view.post('run.changed', worker.run)
  assert.ok(view.find({ type: 'Link', text: 'octocat/wine-log' }))
})

test('a run that goes silent is asked about again', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const worker = makeWorker(running)
    const view = await open(worker)
    // The worker that ran it is gone, and nothing was saved.
    worker.run = { status: 'idle' }
    mock.timers.tick(100_000)
    await view.settled()
    assert.ok(view.find({ type: 'Spinner' }))
    mock.timers.tick(100_000)
    await view.settled()
    assert.ok(view.find(CREATE))
  } finally {
    mock.timers.reset()
  }
})

test("another window's finished project leaves what was typed here", async () => {
  const worker = makeWorker()
  const view = await open(worker)
  await fillIn(view)
  worker.run = created({ repo: 'octocat/beer-log' })
  await view.post('run.changed', worker.run)
  await view.press(DISMISS)
  assert.equal(view.valueOf({ label: 'Name' }), ' wine-log ')
})

test('a saved form that cannot be used becomes a blank one', async () => {
  for (const draft of [null, 'damaged', { template: 1 }, { name: 'wine-log' }]) {
    await panel?.unmount()
    const persisted = { plugin: { draft } }
    panel = await mount(panelModule, { host: makeWorker().host, persisted })
    assert.equal(panel.valueOf({ label: 'Name' }), '')
    assertClean(panel)
  }
})

test('a late message from an old run changes nothing', async () => {
  const worker = makeWorker(running)
  const view = await open(worker)
  const old = { repo: 'octocat/old', startedAt: started.startedAt + 1 }
  // The old run can look newer: the computer's clock may have been set back.
  await view.post('run.changed', { ...unfinished, ...old })
  await view.post('run.changed', created({ repo: 'octocat/older', startedAt: 1 }))
  assert.ok(view.find({ type: 'Spinner', label: 'Creating octocat/wine-log' }))

  worker.run = { status: 'idle' }
  await view.post('run.changed', worker.run)
  await view.post('run.changed', { ...unfinished, ...old })
  assert.ok(view.find(CREATE))
})

test('a run that ends before its start is answered is not shown as going on', async () => {
  const worker = makeWorker()
  let answer = (_: Run) => {}
  worker.host.respond(
    'plugin.request',
    ({ name }: { name: string }) =>
      name === 'run.start'
        ? new Promise((resolve) => (answer = (output) => resolve({ output })))
        : { output: name === 'run.get' ? worker.run : worker.setup }
  )
  const view = await open(worker)
  await fillIn(view)
  const pressed = view.press(CREATE)
  worker.run = failed()
  const posted = view.post('run.changed', worker.run)
  setTimeout(() => answer(running), 50)
  await Promise.all([pressed, posted])
  assert.ok(view.find({ text: /already exists on GitHub/ }))
  assert.ok(view.find(CREATE))
})

describe('how a run ended', () => {
  test('created: links to the repo and shows the folder and the agent, and says it is a terminal', async () => {
    const notes = ['The agent opened in a terminal, not as a chat.']
    const view = await open(makeWorker(created({ notes })))
    const link = view.find({ type: 'Link', text: 'octocat/wine-log' })
    assert.equal(link?.props.href, 'https://github.com/octocat/wine-log')
    assert.ok(view.find({ type: 'Code', text: '/home/octocat/orca/projects/wine-log' }))
    assert.ok(view.find({ type: 'Text', text: 'Claude' }))
    assert.ok(view.find({ text: /opened in a terminal, not as a chat/ }))
    assertClean(view)
  })
  test('created, from a run saved without the agent: leaves that row out', async () => {
    const { agent: _, ...older } = created()
    const view = await open(makeWorker(older))
    assert.ok(view.find({ type: 'Link', text: 'octocat/wine-log' }))
    assert.equal(view.find({ text: 'Agent' }), null)
    assertClean(view)
  })
  test('unfinished: what happened, what exists and the commands, until dismissed', async () => {
    const view = await open(makeWorker(unfinished))
    assert.ok(view.find({ text: unfinished.message }))
    assert.ok(view.find({ text: unfinished.exists }))
    assert.equal(view.find({ type: 'CodeView' })?.props.code, unfinished.commands)
    assertClean(view)
    await view.press(DISMISS)
    assert.ok(view.find(CREATE))
  })
  test('checking after a restart: names the project', async () => {
    const view = await open(makeWorker({ ...started, status: 'checking' }))
    assert.ok(view.find({ type: 'Spinner', label: 'Checking octocat/wine-log' }))
  })
})

test('a run that may have created the repo is not said to have failed', async () => {
  const titleOf = async (kind: RunProblem['kind']) => {
    await panel?.unmount()
    return (await open(makeWorker(failed(kind)))).find({ type: 'Callout' })?.props.title
  }
  assert.equal(await titleOf('repo-exists'), "Can't create the project")
  assert.equal(await titleOf('create-failed'), "Can't tell if the project was created")
  assert.equal(await titleOf('interrupted'), "Can't tell if the project was created")
})

test('a setup problem can be tried again', async () => {
  const problem = { kind: 'gh-signed-out' as const, message: 'Run:', command: 'gh auth login' }
  const worker = makeWorker({ status: 'idle' }, { status: 'problem', problem })
  const view = await open(worker)
  assert.ok(view.find({ text: 'Run:' }))
  assert.equal(view.find({ type: 'CodeView' })?.props.code, 'gh auth login')
  assert.equal(view.find(CREATE), null)
  worker.setup = ready()
  await view.press(TRY_AGAIN)
  assert.ok(view.find(CREATE))
})

describe('with no templates, one can be added', () => {
  const none: Setup = {
    status: 'problem',
    problem: { kind: 'no-templates', message: 'None', notices: [] }
  }
  /** `answer` is what the worker says to an add, which it may take its time for. */
  const openEmpty = async (answer: () => AddedTemplate | Promise<AddedTemplate>) => {
    const worker = makeWorker({ status: 'idle' }, none)
    const names: string[] = []
    worker.host.respond(
      'plugin.request',
      async ({ name, input }: { name: string; input: { name: string } }) => {
        if (name === 'template.add') {
          names.push(input.name)
          return { output: await answer() }
        }
        return { output: name === 'run.get' ? worker.run : worker.setup }
      }
    )
    return { worker, names, view: await open(worker) }
  }

  for (const how of ['Add', 'Enter']) {
    test(`with ${how}, which then shows the form`, async () => {
      const { worker, names, view } = await openEmpty(() => {
        worker.setup = ready()
        return { status: 'added' }
      })
      assert.equal(view.find(ADD)?.disabled, true)
      await view.type(NEW_TEMPLATE, ' ')
      assert.equal(view.find(ADD)?.disabled, true)
      await view.submit(NEW_TEMPLATE)
      assert.deepEqual(names, [])
      await view.type(NEW_TEMPLATE, 'octocat/starter-template ')
      await (how === 'Add' ? view.press(ADD) : view.submit(NEW_TEMPLATE))
      assert.deepEqual(names, ['octocat/starter-template'])
      assert.ok(view.find(CREATE))
      assertClean(view)
    })
  }

  test('once, however often it is sent while that goes on', async () => {
    const answers: ((answer: AddedTemplate) => void)[] = []
    const { names, view } = await openEmpty(() => new Promise((resolve) => answers.push(resolve)))
    await view.type(NEW_TEMPLATE, 'octocat/app')
    const pressed = view.press(ADD)
    setTimeout(() => {
      assert.equal(view.find(ADD)?.disabled, true)
      void view.submit(NEW_TEMPLATE)
      setTimeout(() => {
        for (const answer of answers) {
          answer({ status: 'refused', message: 'No' })
        }
      }, 20)
    }, 20)
    await pressed
    await view.settled()
    assert.deepEqual(names, ['octocat/app'])
  })

  test('a name typed during the check does not get the reason for the one before', async () => {
    let answer = (_: AddedTemplate) => {}
    const { view } = await openEmpty(() => new Promise((resolve) => (answer = resolve)))
    await view.type(NEW_TEMPLATE, 'octocat/app')
    const pressed = view.press(ADD)
    setTimeout(() => {
      void view.type(NEW_TEMPLATE, '2')
      setTimeout(() => answer({ status: 'refused', message: 'No' }), 100)
    }, 20)
    await pressed
    await view.settled()
    assert.equal(view.valueOf(NEW_TEMPLATE), 'octocat/app2')
    assert.equal(view.find({ type: 'Field' })?.props.error, undefined)
  })

  test('a refused one stays in the field with the reason, until it is changed', async () => {
    const { view } = await openEmpty(() => ({ status: 'refused', message: 'It is archived.' }))
    await view.type(NEW_TEMPLATE, 'octocat/old')
    await view.press(ADD)
    assert.equal(view.find({ type: 'Field' })?.props.error, 'It is archived.')
    assert.equal(view.valueOf(NEW_TEMPLATE), 'octocat/old')
    await view.type(NEW_TEMPLATE, 'er')
    assert.equal(view.find({ type: 'Field' })?.props.error, undefined)
    assertClean(view)
  })

  test('a failure is reported and keeps what was typed', async () => {
    const answers: (() => AddedTemplate)[] = [
      () => ({ status: 'failed', message: 'Run:', command: 'gh auth login' }),
      () => {
        throw hostError('timeout', 'It took too long.')
      }
    ]
    const { view } = await openEmpty(() => answers.shift()?.() ?? assert.fail())
    await view.type(NEW_TEMPLATE, 'octocat/app')
    await view.press(ADD)
    assert.equal(view.find({ type: 'CodeView' })?.props.code, 'gh auth login')
    await view.press(ADD)
    assert.ok(view.find({ text: /didn't answer.*It took too long/ }))
    assert.equal(view.valueOf(NEW_TEMPLATE), 'octocat/app')
    assert.equal(view.find(ADD)?.disabled, false)
  })

  test('a saved field that cannot be used becomes an empty one', async () => {
    const persisted = { plugin: { 'new-template': { name: 1 } } }
    panel = await mount(panelModule, { host: makeWorker({ status: 'idle' }, none).host, persisted })
    assert.equal(panel.valueOf(NEW_TEMPLATE), '')
    assertClean(panel)
  })
})

test('settings that could not be used are named, with and without templates', async () => {
  const notices = [{ kind: 'added-template-skipped' as const, entry: 'x', message: 'x is skipped' }]
  const worker = makeWorker({ status: 'idle' }, ready({ notices }))
  let view = await open(worker)
  assert.ok(view.find({ text: 'x is skipped' }))
  assert.ok(view.find(CREATE))
  worker.setup = { status: 'problem', problem: { kind: 'no-templates', message: 'None', notices } }
  view = await open(worker, view)
  assert.ok(view.find({ text: 'x is skipped' }))
  assert.equal(view.find({ type: 'EmptyState' })?.props.description, 'None')
  assert.ok(view.find(TRY_AGAIN))
})

test('a worker that does not answer is reported, and can be asked again', async () => {
  const worker = makeWorker()
  worker.host.respond('plugin.request', () => {
    throw hostError('timeout', 'It took too long.')
  })
  const view = await open(worker)
  assert.ok(view.find({ text: /didn't answer.*It took too long/ }))
  worker.host.respond('plugin.request', ({ name }: { name: string }) => ({
    output: name === 'run.get' ? worker.run : worker.setup
  }))
  await view.press(TRY_AGAIN)
  assert.ok(view.find(CREATE))
})

test('a press the worker does not answer is reported, with the form still there', async () => {
  const worker = makeWorker()
  const view = await open(worker)
  await fillIn(view)
  worker.host.respond('plugin.request', () => {
    throw hostError('timeout', 'It took too long.')
  })
  await view.press(CREATE)
  assert.ok(view.find({ text: /didn't answer/ }))
  assert.equal(view.valueOf({ label: 'Name' }), ' wine-log ')
  assert.equal(view.find(CREATE)?.props.disabled, false)

  // The run may have started all the same.
  worker.host.respond('plugin.request', { output: running })
  await view.post('run.changed', running)
  assert.ok(view.find({ type: 'Spinner', label: 'Creating octocat/wine-log' }))
  assert.equal(view.find({ text: /didn't answer/ }), null)
})

test('a changed setting shows up when the panel opens again, but not over a choice', async () => {
  const worker = makeWorker()
  let view = await open(worker)
  await view.select({ label: 'Visibility' }, 'private')
  worker.setup = ready({ defaults: { owner: 'octo-org', visibility: 'public' } })
  view = await open(worker, view)
  assert.equal(view.valueOf({ label: 'Owner' }), 'octo-org')
  assert.equal(view.valueOf({ label: 'Visibility' }), 'private')
})

test('a setting changed while the panel is open shows up', async () => {
  const worker = makeWorker()
  const view = await open(worker)
  worker.setup = ready({ defaults: { owner: 'octo-org', visibility: 'private' } })
  await settings.set('owner', 'octo-org')
  await view.settled()
  assert.equal(view.valueOf({ label: 'Owner' }), 'octo-org')
})

test('a template or owner that is gone is not sent', async () => {
  const worker = makeWorker()
  let view = await open(worker)
  await fillIn(view)
  await view.select({ label: 'Owner' }, 'octo-org')
  const [template] = worker.setup.status === 'ready' ? worker.setup.templates : []
  worker.setup = ready({ templates: template ? [template] : [], owners: ['octocat'] })
  view = await open(worker, view)
  assert.equal(view.find(CREATE)?.props.disabled, true)
  await view.select({ label: 'Template' }, 'octo-org/app-template')
  await view.press(CREATE)
  assert.equal(worker.sent[0]?.owner, 'octocat')
})
