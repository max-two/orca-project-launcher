# Project Launcher: brief

What the owner has agreed to. Anything a user would notice that isn't here is the owner's call.

## Name

The plugin is called **Project Launcher** in Orca (plugin id `project-launcher`), and its Cmd+K commands **New Project** and **Create Project**. Both do the same. There are two because Orca only reliably puts a command first when its title starts with what the person types. Only the GitHub repo is `orca-project-launcher`.

## What it does

Cmd+K, "New Project" or "Create Project", opens a panel in Orca's right sidebar. So does the shortcut Cmd+Shift+P (Ctrl+Shift+P on Windows and Linux), which people can change in Orca's Settings, Shortcuts, under Plugins. The person picks a template, names the project and optionally describes the idea. The plugin then:

1. creates a GitHub repo from the template,
2. clones it,
3. adds it to Orca as a project,
4. opens an agent chat in it, with a first message that tells the agent to read the repo's docs, follow its setup steps, and plan with the person before building.

It is generic: nothing in it names a particular person, account or template.

## Templates

- By default the list is every repo the signed-in GitHub user can reach that is marked "Template repository" on GitHub (`is_template` in the API), private ones included.
- A setting adds other repos, such as someone else's public starter, and another hides ones the person doesn't want.
- When there are no templates, the panel can add one to that setting. It checks the repo first.

## Choices the person makes

In the panel: the template, the name, the idea (optional), and these two, which start at the person's own defaults.

| Choice in the panel | Default |
|---|---|
| Owner of the new repo: their account or one of their organizations | A setting; their account until they change it |
| Private or public | A setting; private until they change it |

The panel keeps what the person typed and picked, on their computer only, until the project is created.

In Orca's settings for the plugin:

| Setting | Default |
|---|---|
| Default owner | Their account |
| Default visibility | Private |
| Folder projects are cloned into | `orca/projects` in the home folder, the same as Orca's own default. Orca doesn't share its own setting with plugins |
| Which agent opens | The default agent in Orca |
| The agent's first message | The one below |
| Templates to add, templates to hide | None |

The agent opens as a chat. If Orca can't open it as one, it opens in a terminal and the panel says so. Once the project is created, the panel names the agent that opened.

The first message, where `{template}` is the template's full name:

> You're starting from the template {template}. Read the repo's docs and follow their setup steps; the GitHub repo already exists. Plan it with me before you build anything.

It avoids the words "new project" and "create project": Orca titles the chat with this message and lists matching chats above commands in Cmd+K, so old chats would come up above our commands.

The idea is added at the end. Without one, the message tells the agent to start by asking for it.

## Must hold

- Works on macOS, Windows and Linux: no bash script.
- Uses the person's own `gh` sign-in. It never asks for, stores or prints a token.
- Every check runs before anything is created. Nothing is ever deleted. If a step fails, the panel says what exists and how to finish.
- A run interrupted by Orca quitting is reported when the panel opens again, with what exists and how to finish. The plugin stores this only on the person's computer, and only until the run is cleared.
- Values the person types are passed as arguments, never through a shell.
- Clear messages when `gh` is missing or signed out, when there are no templates, and when the name is taken.
- Asks Orca for the least access that does the job, and collects no data.

## Publishing

Orca's directory lists a public GitHub repo that has the `orca-plugin` topic, a detectable license and a `vX.Y.Z` tag. Orca takes the publisher from the repo's owner, so the manifest leaves it out. It needs a README for strangers, a cover image (16:10, at least 800x500) and screenshots (at least 1280x800).

- How to add a plugin: https://www.onorca.dev/plugins/add
- Listing policy: https://github.com/stablyai/orca/blob/main/docs/reference/plugin-listing-policy.md
- Authoring guide: https://github.com/stablyai/orca/blob/main/docs/reference/plugin-authoring.md

Every change is tested on GitHub's Linux, Windows and macOS machines, with stand-ins for `gh` and Orca.
