// `orca plugin check` draws the panel once per scenario, and `orca plugin shot` takes a picture of one.
import { defineCheck, hostError } from 'orca/testing'
import type { Run, Setup, SetupProblem } from './protocol'
import { created, failed, ready, started, unfinished } from './testing/samples'

const refuse = () => {
  throw hostError('unavailable', "The plugin's worker isn't running.")
}
const idle: Run = { status: 'idle' }
const notices = [
  {
    kind: 'added-template-skipped' as const,
    entry: 'octocat/old-template',
    message: 'octocat/old-template is archived on GitHub.'
  }
]

const showing = (run: Run, setup: Setup = ready()) => ({
  requests: { 'run.get': run, 'setup.load': setup }
})
const setupProblem = (problem: SetupProblem) => showing(idle, { status: 'problem', problem })
const without = {
  kind: 'no-templates' as const,
  message: 'On GitHub, open a repo\'s settings and turn on "Template repository".',
  notices: []
}
const noTemplates = setupProblem(without)
const draft = {
  template: 'octocat/starter-template',
  name: 'wine-log',
  idea: 'A log of the wines I try, with a photo and a score.',
  owner: null,
  visibility: null,
  sentFor: null
}
const filled = { persisted: { plugin: { draft } } }

export default defineCheck({
  form: showing(idle),
  'form-filled': { ...showing(idle), ...filled },
  // Check waits for every answer, so this one is what the panel holds before it has any.
  loading: { results: { 'plugin.request': { output: { status: 'loading' } } } },
  unanswered: { requests: { 'run.get': refuse, 'setup.load': refuse } },
  notices: showing(idle, ready({ notices })),
  'gh-missing': setupProblem({
    kind: 'gh-missing',
    message:
      "GitHub's command-line tool isn't installed. Get it at https://cli.github.com, then run:",
    command: 'gh auth login'
  }),
  'gh-signed-out': setupProblem({
    kind: 'gh-signed-out',
    message:
      "GitHub's command-line tool isn't signed in. Run this in a terminal, then try again:",
    command: 'gh auth login'
  }),
  'git-missing': setupProblem({
    kind: 'git-missing',
    message: "Git isn't installed. Run this in a terminal to get it:",
    command: 'xcode-select --install'
  }),
  'orca-missing': setupProblem({
    kind: 'orca-missing',
    message:
      "Orca's command-line tool wasn't found. Register it in Orca: Settings, General, Orca CLI."
  }),
  'github-failed': setupProblem({
    kind: 'github-failed',
    message: "GitHub couldn't be read: error connecting to api.github.com."
  }),
  'no-templates': noTemplates,
  'template-refused': {
    ...noTemplates,
    persisted: {
      plugin: {
        'new-template': {
          name: 'octocat/old-template',
          refusal: 'octocat/old-template is archived on GitHub.'
        }
      }
    }
  },
  'no-templates-notice': setupProblem({ ...without, notices }),
  running: showing({ ...started, status: 'running' }),
  checking: showing({ ...started, status: 'checking' }),
  created: showing(created()),
  'created-terminal': showing(
    created({
      opened: 'terminal',
      notes: [
        "The agent opened in a terminal, not as a chat. Aider can't open as a chat here because this agent has no structured session. Start it in a terminal instead."
      ]
    })
  ),
  failed: { ...showing(failed()), ...filled },
  unfinished: showing(unfinished)
})
