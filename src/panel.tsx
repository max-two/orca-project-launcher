// What the person sees: the form, and how a run is going. src/worker.ts does the work, and keeps
// the run, because opening the new chat can close this panel.
import {
  atom,
  Box,
  Button,
  Callout,
  Code,
  CodeView,
  EmptyState,
  Field,
  Input,
  Link,
  type OrcaNode,
  type PanelContext,
  plugin,
  RadioGroup,
  read,
  Row,
  Select,
  set,
  settings,
  Spinner,
  Stack,
  Text,
  Textarea,
  update
} from 'orca'
import { at, errorText } from './json'
import type {
  AddedTemplate,
  Notice,
  Run,
  RunProblem,
  RunRequest,
  Setup,
  SetupProblem,
  Visibility
} from './protocol'

/** What the worker said, or that it hasn't yet, or that it couldn't. */
type Asked<T> = T | { status: 'loading' } | { status: 'unanswered'; message: string }

type Draft = {
  template: string
  name: string
  idea: string
  /** Null until the person picks one, so that a changed default shows up. */
  owner: string | null
  visibility: Visibility | null
  /** The repo it was sent to create, until the person changes it. */
  sentFor: string | null
}

/** The template being typed when there is none to choose, and why it was refused. */
type NewTemplate = { name: string; refusal: string | null }

type ReadySetup = Extract<Setup, { status: 'ready' }>
type Created = Extract<Run, { status: 'created' }>
type Unfinished = Extract<Run, { status: 'unfinished' }>

const LOADING = { status: 'loading' } as const
const BLANK: Draft = { template: '', name: '', idea: '', owner: null, visibility: null, sentFor: null }
const NO_TEMPLATE: NewTemplate = { name: '', refusal: null }
const NAME_PROBLEMS: RunProblem['kind'][] = ['invalid-name', 'folder-exists', 'repo-exists']
/** The most Orca lets a field show. The worker refuses a longer idea than it can pass on, which is
 *  less, so an idea cut off here is never used. */
const LONGEST_IDEA = 16_384
/** The worker repeats a run that is going on once a minute. */
const SILENCE = 150_000

const NOTICE_TITLES: Record<Notice['kind'], string> = {
  'added-template-skipped': 'Template skipped',
  'default-owner-unavailable': 'Default owner not used',
  'too-many-templates': 'Some templates left out',
  'too-many-owners': 'Some owners left out'
}

const runState = atom<Asked<Run>>(LOADING)
const setupState = atom<Asked<Setup>>(LOADING)
const draft = atom<Draft>('draft', BLANK, { persist: 'plugin' })
/** A press the worker is still answering. */
const sending = atom(false)
/** Why the last press did nothing. */
const pressProblem = atom('')
const newTemplate = atom<NewTemplate>('new-template', NO_TEMPLATE, { persist: 'plugin' })
const adding = atom(false)
/** Why the template couldn't be checked or saved. */
const addProblem = atom<Extract<Asked<AddedTemplate>, { status: 'failed' | 'unanswered' }> | null>(null)

function unanswered(error: unknown): { status: 'unanswered'; message: string } {
  return { status: 'unanswered', message: `Project Launcher didn't answer. ${errorText(error)}` }
}

const isShort = (text: unknown) => typeof text === 'string' && text.length <= 1024

const isNewTemplate = (value: unknown): value is NewTemplate =>
  isShort(at(value, 'name')) && (at(value, 'refusal') === null || isShort(at(value, 'refusal')))

const isBusy = (state: Asked<Run>) => state.status === 'running' || state.status === 'checking'

const isSameRun = (a: Asked<Run>, b: Asked<Run>) =>
  'startedAt' in a && 'startedAt' in b && a.startedAt === b.startedAt

/** What was saved can be damaged, or come from another version. */
function isDraft(value: unknown): value is Draft {
  const isText = (text: unknown) => typeof text === 'string' && text.length <= LONGEST_IDEA
  const visibility = at(value, 'visibility')
  return (
    ['template', 'name', 'idea'].every((key) => isText(at(value, key))) &&
    ['owner', 'sentFor'].every((key) => at(value, key) === null || isText(at(value, key))) &&
    (visibility === null || visibility === 'private' || visibility === 'public')
  )
}

let silence: ReturnType<typeof setTimeout> | undefined

function show(next: Run): void {
  const current = read(runState)
  // An answer can arrive after the message that this run ended.
  if (isSameRun(current, next) && isBusy(next) && !isBusy(current)) {
    return
  }
  set(runState, next)
  set(pressProblem, '')
  clearTimeout(silence)
  if (isBusy(next)) {
    // Asking also starts a worker that has stopped.
    silence = setTimeout(() => void loadRun(), SILENCE)
  }
  // The run may be another window's, with something else typed here.
  if (next.status === 'created' && next.repo === read(draft).sentFor) {
    set(draft, BLANK)
  }
}

async function loadRun(): Promise<void> {
  try {
    show(await plugin.request('run.get'))
  } catch (error) {
    set(runState, unanswered(error))
  }
}

/** A message about another run than the one shown may be late, so the worker says which counts. */
function onRunChanged(next: Run): void {
  if (isSameRun(read(runState), next)) {
    show(next)
  } else {
    void loadRun()
  }
}

let latestLoad = 0

async function loadSetup(): Promise<void> {
  const load = ++latestLoad
  // The worker asks GitHub several things, each with a time limit of its own.
  const answer = await plugin
    .request('setup.load', undefined, { timeoutMs: 120_000 })
    .catch(unanswered)
  if (load === latestLoad) {
    set(setupState, answer)
  }
}

function retry(): void {
  if (read(runState).status === 'unanswered') {
    set(runState, LOADING)
    void loadRun()
  }
  set(setupState, LOADING)
  void loadSetup()
}

async function press(ask: () => Promise<Run>): Promise<void> {
  if (read(sending)) {
    return
  }
  set(sending, true)
  try {
    show(await ask())
  } catch (error) {
    set(pressProblem, unanswered(error).message)
  } finally {
    set(sending, false)
  }
}

const dismiss = () => press(() => plugin.request('run.clear'))

/** What the form shows: the person's choices, where they can still be made. */
function choices({ templates, owners, defaults }: ReadySetup): RunRequest {
  const { template, name, idea, owner, visibility } = read(draft)
  return {
    template: templates.some((each) => each.fullName === template) ? template : '',
    name: name.trim(),
    idea: idea.trim(),
    owner: owner !== null && owners.includes(owner) ? owner : defaults.owner,
    visibility: visibility ?? defaults.visibility
  }
}

const isComplete = ({ template, name }: RunRequest) => template !== '' && name !== ''

async function create(): Promise<void> {
  const ready = read(setupState)
  if (ready.status !== 'ready') {
    return
  }
  const request = choices(ready)
  if (isComplete(request) && !read(sending)) {
    update(draft, (before) => ({ ...before, sentFor: `${request.owner}/${request.name}` }))
    await press(() => plugin.request('run.start', request))
  }
}

async function add(): Promise<void> {
  const name = read(newTemplate).name.trim()
  if (name === '' || read(adding)) {
    return
  }
  set(adding, true)
  set(addProblem, null)
  const answer = await plugin
    .request('template.add', { name }, { timeoutMs: 120_000 })
    .catch(unanswered)
  set(adding, false)
  switch (answer.status) {
    case 'added':
      set(newTemplate, NO_TEMPLATE)
      set(setupState, LOADING)
      void loadSetup()
      return
    case 'refused':
      // Another name may have been typed since.
      update(newTemplate, (before) =>
        before.name.trim() === name ? { ...before, refusal: answer.message } : before
      )
      return
    default:
      set(addProblem, answer)
  }
}

export function setup(ctx: PanelContext): () => void {
  if (!isDraft(read(draft))) {
    set(draft, BLANK)
  }
  if (!isNewTemplate(read(newTemplate))) {
    set(newTemplate, NO_TEMPLATE)
  }
  ctx.subscriptions.push(plugin.on('run.changed', onRunChanged))
  ctx.subscriptions.push(settings.onDidChange(() => void loadSetup()))
  void loadRun()
  void loadSetup()
  return () => clearTimeout(silence)
}

export default function Panel() {
  const problem = read(pressProblem)
  return (
    <Stack gap="md">
      {problem !== '' && <Unanswered message={problem} />}
      <Content />
    </Stack>
  )
}

function Content() {
  const run = read(runState)
  switch (run.status) {
    case 'loading':
      return <Spinner label="Loading" />
    case 'unanswered':
      return <Unanswered message={run.message} onRetry={retry} />
    case 'running':
      return <Spinner label={`Creating ${run.repo}`} />
    case 'checking':
      return <Spinner label={`Checking ${run.repo}`} />
    case 'created':
      return <CreatedRun run={run} />
    case 'unfinished':
      return <UnfinishedRun run={run} />
    case 'failed':
      return (
        <Stack gap="lg">
          <Stack gap="md">
            <Problem title={failedTitle(run.problem.kind)} problem={run.problem} />
            <Dismiss />
          </Stack>
          <Start />
        </Stack>
      )
    case 'idle':
      return <Start />
  }
}

function Start() {
  const setup = read(setupState)
  switch (setup.status) {
    case 'loading':
      return <Spinner label="Loading" />
    case 'unanswered':
      return <Unanswered message={setup.message} onRetry={retry} />
    case 'problem':
      return <NotReady problem={setup.problem} />
    case 'ready':
      return (
        <Stack gap="lg">
          <Notices notices={setup.notices} />
          <Form setup={setup} />
        </Stack>
      )
  }
}

function NotReady({ problem }: { problem: SetupProblem }) {
  if (problem.kind === 'no-templates') {
    return (
      <Stack gap="md">
        <Notices notices={problem.notices} />
        <EmptyState title="No templates yet" description={problem.message} />
        <AddTemplate />
        <TryAgain onPress={retry} />
      </Stack>
    )
  }
  const title = problem.kind === 'github-failed' ? "Can't read GitHub" : 'Setup needed'
  return <Problem title={title} problem={problem} onRetry={retry} />
}

function AddTemplate() {
  const { name, refusal } = read(newTemplate)
  const problem = read(addProblem)
  return (
    <Stack gap="md">
      {problem?.status === 'failed' && <Problem title="Can't add the template" problem={problem} />}
      {problem?.status === 'unanswered' && <Unanswered message={problem.message} />}
      <Field label="Template" error={refusal ?? undefined}>
        <Input
          label="Template"
          labelHidden
          placeholder="octocat/starter-template"
          value={name}
          maxLength={200}
          invalid={refusal !== null}
          onChange={(value) => {
            set(newTemplate, { name: value, refusal: null })
            set(addProblem, null)
          }}
          onSubmit={add}
        />
      </Field>
      <Button disabled={read(adding) || name.trim() === ''} onPress={add}>
        Add
      </Button>
    </Stack>
  )
}

function Form({ setup }: { setup: ReadySetup }) {
  const request = choices(setup)
  const { template, owner, visibility } = request
  const { name, idea } = read(draft)
  const change = (part: Partial<Draft>) => update(draft, (before) => ({ ...before, ...part, sentFor: null }))
  return (
    <Stack gap="lg" align="stretch">
      <Select
        label="Template"
        placeholder="Choose a template"
        value={template}
        options={setup.templates.map(({ fullName }) => ({ value: fullName, label: fullName }))}
        onChange={(value) => change({ template: value })}
      />
      <Input
        label="Name"
        value={name}
        maxLength={100}
        invalid={isNameRefused(read(runState), request)}
        onChange={(value) => change({ name: value })}
        onSubmit={create}
      />
      <Textarea
        label="Idea (optional)"
        value={idea}
        rows={5}
        maxLength={LONGEST_IDEA}
        onChange={(value) => change({ idea: value })}
        onSubmit={create}
      />
      <Select
        label="Owner"
        value={owner}
        options={setup.owners.map((each) => ({ value: each, label: each }))}
        onChange={(value) => change({ owner: value })}
      />
      <RadioGroup
        label="Visibility"
        orientation="horizontal"
        value={visibility}
        options={[
          { value: 'private', label: 'Private' },
          { value: 'public', label: 'Public' }
        ]}
        onChange={(value) => change({ visibility: value === 'public' ? 'public' : 'private' })}
      />
      <Button size="md" disabled={read(sending) || !isComplete(request)} onPress={create}>
        Create
      </Button>
    </Stack>
  )
}

/** Only until the person types another name or picks another owner. */
const isNameRefused = (run: Asked<Run>, { owner, name }: RunRequest) =>
  run.status === 'failed' &&
  NAME_PROBLEMS.includes(run.problem.kind) &&
  run.repo === `${owner}/${name}`

function CreatedRun({ run }: { run: Created }) {
  return (
    <Stack gap="md">
      <Callout tone="success" title="Created">
        <Fact label="Repo">
          <Link href={run.url}>{run.repo}</Link>
        </Fact>
        <Fact label="Folder">
          <Code>{run.folder}</Code>
        </Fact>
        <Fact label="Agent">{run.opened === 'chat' ? 'Chat' : 'Terminal'}</Fact>
        {run.notes.map((note) => (
          <Text>{note}</Text>
        ))}
      </Callout>
      <Dismiss />
    </Stack>
  )
}

/** Orca's own `KeyValue` can't hold a link. */
function Fact({ label, children }: { label: string; children?: OrcaNode }) {
  return (
    <Row align="start">
      <Box width={48} shrink={false}>
        <Text muted>{label}</Text>
      </Box>
      <Text>{children}</Text>
    </Row>
  )
}

function UnfinishedRun({ run }: { run: Unfinished }) {
  return (
    <Stack gap="md">
      <Callout tone="warning" title={`${run.repo} isn't finished`}>
        <Text>{run.message}</Text>
      </Callout>
      <Stack gap="xs">
        <Text weight="medium">What exists</Text>
        <Text>{run.exists}</Text>
      </Stack>
      <Stack gap="xs">
        <Text weight="medium">To finish, run this in a terminal</Text>
        <CodeView code={run.commands} wrap />
      </Stack>
      <Dismiss />
    </Stack>
  )
}

function Dismiss() {
  return (
    <Button variant="outline" disabled={read(sending)} onPress={dismiss}>
      Dismiss
    </Button>
  )
}

function Notices({ notices }: { notices: Notice[] }) {
  return notices.map(({ kind, message }) => (
    <Callout tone="warning" title={NOTICE_TITLES[kind]}>
      <Text>{message}</Text>
    </Callout>
  ))
}

function failedTitle(kind: RunProblem['kind']): string {
  switch (kind) {
    case 'create-failed':
    case 'interrupted':
      return "Can't tell if the project was created"
    case 'record-unreadable':
      return "Can't read the last run"
    default:
      return "Can't create the project"
  }
}

type ProblemProps = {
  title: string
  problem: { message: string; command?: string }
  onRetry?: () => void
}

function Problem({ title, problem: { message, command }, onRetry }: ProblemProps) {
  return (
    <Callout tone="danger" title={title}>
      <Text>{message}</Text>
      {command !== undefined && <CodeView code={command} wrap />}
      {onRetry && <TryAgain onPress={onRetry} />}
    </Callout>
  )
}

function Unanswered({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <Problem title="No answer from the plugin" problem={{ message }} onRetry={onRetry} />
}

function TryAgain({ onPress }: { onPress: () => void }) {
  return (
    <Button variant="outline" onPress={onPress}>
      Try again
    </Button>
  )
}
