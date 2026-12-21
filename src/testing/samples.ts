// Made-up answers from the worker, for the panel's tests and check scenarios.
import type { FinishedRun, RunProblem, Setup } from '../protocol'

type Of<Status extends FinishedRun['status']> = Extract<FinishedRun, { status: Status }>

export const ready = (more: Partial<Extract<Setup, { status: 'ready' }>> = {}): Setup => ({
  status: 'ready',
  templates: [
    { fullName: 'octo-org/app-template', description: 'An app', visibility: 'private' },
    { fullName: 'octocat/starter-template', description: '', visibility: 'public' }
  ],
  owners: ['octocat', 'octo-org'],
  defaults: { owner: 'octocat', visibility: 'private' },
  notices: [],
  ...more
})

export const started = { repo: 'octocat/wine-log', startedAt: 1000 }

export const created = (more: Partial<Of<'created'>> = {}): Of<'created'> => ({
  ...started,
  status: 'created',
  url: 'https://github.com/octocat/wine-log',
  folder: '/home/octocat/orca/projects/wine-log',
  agent: 'Claude',
  notes: [],
  ...more
})

export const failed = (
  kind: RunProblem['kind'] = 'repo-exists',
  message = 'octocat/wine-log already exists on GitHub. Pick another name.'
): Of<'failed'> => ({ ...started, status: 'failed', problem: { kind, message } })

export const unfinished: Of<'unfinished'> = {
  ...started,
  status: 'unfinished',
  step: 'add-project',
  message:
    "Orca didn't add the project. Not a valid git repository: /home/octocat/orca/projects/wine-log.",
  exists:
    "https://github.com/octocat/wine-log and /home/octocat/orca/projects/wine-log, with the template's files",
  commands: [
    'orca repo add --path /home/octocat/orca/projects/wine-log --json',
    "orca agent launch --agent claude --worktree path:/home/octocat/orca/projects/wine-log --focus '--prompt=This is a new project, just created from the template octocat/starter-template.' --json"
  ].join('\n')
}
