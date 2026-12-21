// The contract between the panel and the worker. Both sides include this file.

export type Visibility = 'private' | 'public'

export type Template = {
  /** `owner/name`; what `run.start` takes. */
  fullName: string
  description: string
  visibility: Visibility
}

/** Something in the settings that couldn't be used. The rest still works. */
export type Notice =
  | { kind: 'added-template-skipped'; entry: string; message: string }
  | { kind: 'default-owner-unavailable'; owner: string; message: string }
  | { kind: 'too-many-templates' | 'too-many-owners'; message: string }

/** Why the panel can't offer anything yet. `message` says what to do; `command` is what it says to
 *  run. */
export type SetupProblem =
  | {
      kind: 'gh-missing' | 'gh-signed-out' | 'git-missing' | 'orca-missing' | 'github-failed'
      message: string
      command?: string
    }
  | { kind: 'no-templates'; message: string; notices: Notice[] }

export type Setup =
  | {
      status: 'ready'
      /** At most as many as a list in Orca takes; so are `owners`. */
      templates: Template[]
      /** The person's account first, then their organizations. */
      owners: string[]
      /** Where the owner and visibility choices start; `owner` is always one of `owners`. */
      defaults: { owner: string; visibility: Visibility }
      notices: Notice[]
    }
  | { status: 'problem'; problem: SetupProblem }

/** How adding a template to the settings went. */
export type AddedTemplate =
  | { status: 'added' }
  /** This repo can't be added; `message` says why. Nothing was saved. */
  | { status: 'refused'; message: string }
  /** It couldn't be checked or saved. */
  | { status: 'failed'; message: string; command?: string }

export type RunRequest = {
  template: string
  owner: string
  name: string
  visibility: Visibility
  /** Empty when the person described none. */
  idea: string
}

/** Why a run stopped at a check or while creating the repo. `message` says what to do;
 *  `command` is what it says to run. */
export type RunProblem = {
  kind:
    | 'invalid-name'
    | 'idea-too-long'
    | 'invalid-folder'
    | 'folder-exists'
    | 'repo-exists'
    | 'gh-missing'
    | 'gh-signed-out'
    | 'git-missing'
    | 'orca-missing'
    | 'orca-unreachable'
    | 'agent-unavailable'
    | 'owner-unavailable'
    | 'template-unavailable'
    | 'github-failed'
    /** Orca couldn't save the run, so nothing was created. */
    | 'not-saved'
    /** Orca stopped before the repo was created. */
    | 'interrupted'
    /** What was saved about the last run is damaged. */
    | 'record-unreadable'
    /** GitHub didn't confirm the repo; the message says where to look before trying again. */
    | 'create-failed'
    | 'unexpected'
  message: string
  command?: string
}

/** The step a run stopped at after the repo was created. */
export type UnfinishedStep = 'clone' | 'template-files' | 'add-project' | 'open-agent'

/** `repo` is the new repo's `owner/name`. `startedAt` is in milliseconds and tells runs apart: a
 *  run from before Orca restarted keeps its own. */
type Started = { repo: string; startedAt: number }

export type FinishedRun = Started &
  (
    | {
        status: 'created'
        url: string
        folder: string
        /** The agent's name. Missing from runs saved before the plugin kept it. */
        agent?: string
        /** What the person should know, such as that it opened in a terminal. Usually empty. */
        notes: string[]
      }
    | { status: 'failed'; problem: RunProblem }
    | {
        status: 'unfinished'
        step: UnfinishedStep
        /** What went wrong. */
        message: string
        /** What was created and is still there, or what isn't known about it. */
        exists: string
        /** Finishes the job when pasted into a terminal: PowerShell on Windows, else a POSIX shell. */
        commands: string
      }
  )

export type Run =
  | { status: 'idle' }
  | (Started & { status: 'running' })
  /** Orca stopped during this run, and the worker is looking at what it left. */
  | (Started & { status: 'checking' })
  | FinishedRun

declare module 'orca' {
  interface PluginRequests {
    /** Reads settings and GitHub again on every call. */
    'setup.load': { output: Setup }
    /** Checks the repo, then adds it to the `addTemplates` setting. */
    'template.add': { input: { name: string }; output: AddedTemplate }
    'run.get': { output: Run }
    /** Answers at once; `run.changed` reports how it ended. A run that is running or being checked
     *  is returned as is; a finished one is replaced. */
    'run.start': { input: RunRequest; output: Run }
    /** Forgets a finished run, which otherwise comes back after a restart. A run that is running
     *  or being checked is kept. */
    'run.clear': { output: Run }
  }
  interface PluginPanelEvents {
    /** Also repeats a running run about once a minute, which keeps the worker going. */
    'run.changed': Run
  }
}
