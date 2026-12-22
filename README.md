# Project Launcher

A plugin for [Orca](https://orca.dev) that starts a project from a GitHub template. You pick a template and a name. It creates the repo, clones it, adds it to Orca and opens an agent in it.

![Project Launcher: start a project in Orca from a GitHub template. Beside the name, the plugin's panel with a template, a name and an idea filled in.](media/cover.png)

## What it needs

- Orca 1.4.316 or newer, with at least one agent it can start
- [GitHub's command-line tool](https://cli.github.com), `gh`, signed in with `gh auth login`
- [Git](https://git-scm.com)

So far it has only been used for real on macOS. On Windows and Linux, every change is tested on GitHub's machines with the real Git and with stand-ins for `gh` and Orca, down to pasting the commands that finish a job into PowerShell and Bash. On Linux it has also created a project once in Orca itself, with stand-ins for `gh` and the agent. In Orca on Windows it hasn't been tried yet.

## Install

In Orca, open **Plugins**, choose **Add plugin**, then **From a Git URL…**, and paste:

```text
https://github.com/max-two/orca-project-launcher
```

Orca shows what the plugin can access and asks before it runs.

Or in a terminal:

```sh
orca plugin install max-two/orca-project-launcher
```

This stops and lists the access, with the command that approves it. Orca lists the plugin as `max-two.project-launcher`.

## Use

1. Open Orca's command palette (Cmd+K on a Mac) and choose **New Project** or **Create Project** (they do the same), press Cmd+Shift+P (Ctrl+Shift+P on Windows and Linux), or press the rocket in the right sidebar. You can change the shortcut in Orca's Settings, **Shortcuts**, under **Plugins**.
2. Pick a template and type a name. If you like, describe your idea, and change the owner or the visibility.
3. Press **Create**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/form-dark.webp">
  <img src="media/form-light.webp" alt="Orca with the hello-world project open and the form beside it, filled in: a template, the name recipe-box, an idea, the owner octocat and Private.">
</picture>

The agent opens as a chat, or in a terminal if Orca can't open it as one. Its first message tells it to read the repo's docs, follow their setup steps and plan with you before it builds anything. Your idea is added at the end.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/created-dark.webp">
  <img src="media/created-light.webp" alt="Orca with the new project recipe-box open: an agent chat that starts with the first message and the idea, and the panel showing the new repo, folder and agent.">
</picture>

Everything is checked before anything is created, and the plugin never deletes anything. If a step fails after the repo is created, the panel says what exists and gives the commands that finish the job.

## Templates

The list shows every repo your GitHub account can reach that is marked as a template, private ones included, except archived ones. To mark one of yours, open its **Settings** on GitHub and turn on **Template repository**.

To use someone else's public template, add it in the plugin's settings.

## Settings

They are on the plugin's page in Orca, under **Plugins**.

| Setting | Default |
|---|---|
| Default owner | Your account |
| Default visibility | Private |
| Folder for new projects | `orca/projects` in your home folder |
| Agent | The default agent in Orca |
| First message to the agent | The message described above |
| Templates to add | None |
| Templates to hide | None |

## Access

Orca calls this plugin **Full access**: its code runs as a normal program, with everything your user account can do. It needs that to run three programs on your computer: `gh` to read your templates and create the repo, `git`, and `orca` to add the project and open the agent.

It also asks for two things in Orca:

- **Its own settings**, to read the ones above and to save a template you add in the panel.
- **Its own storage**, to report the last project if Orca quits halfway. That is kept only on your computer, until you dismiss it.

What you type in the panel is also kept on your computer until the project is created. The plugin uses your existing `gh` sign-in and never asks for, stores or prints a token. It collects no data.

## License

[MIT](LICENSE)

## Developing

See [AGENTS.md](AGENTS.md).
