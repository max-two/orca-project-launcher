# Project Launcher: brief

What the owner has agreed to. Anything a user would notice that isn't here is the owner's call.

## Name

The plugin is called **Project Launcher** everywhere in Orca (plugin id `project-launcher`). Only the GitHub repo is `orca-project-launcher`.

## What it does

Cmd+K, "Project Launcher", opens a panel in Orca's right sidebar. The person picks a template, names the project and optionally describes the idea. The plugin then:

1. creates a GitHub repo from the template,
2. clones it,
3. adds it to Orca as a project,
4. opens an agent chat in it, with a first message that tells the agent to read the repo's docs, follow its setup steps, and plan with the person before building.

It is generic: nothing in it names a particular person, account or template.

## Templates

- By default the list is every repo the signed-in GitHub user can reach that is marked "Template repository" on GitHub (`is_template` in the API), private ones included.
- A setting adds other repos, such as someone else's public starter, and another hides ones the person doesn't want.

## Choices the person makes

| Choice | Default |
|---|---|
| Owner of the new repo: their account or one of their organizations | Their account |
| Private or public | Private |
| Folder projects are cloned into | A setting |
| Which agent opens | A setting |
| The agent's first message | A general one, editable in settings |

## Must hold

- Works on macOS, Windows and Linux: no bash script.
- Uses the person's own `gh` sign-in. It never asks for, stores or prints a token.
- Every check runs before anything is created. Nothing is ever deleted. If a step fails, the panel says what exists and how to finish.
- Values the person types are passed as arguments, never through a shell.
- Clear messages when `gh` is missing or signed out, when there are no templates, and when the name is taken.
- Asks Orca for the least access that does the job, and collects no data.

## Publishing

Orca's directory lists a public GitHub repo that has the `orca-plugin` topic, a detectable license and a `vX.Y.Z` tag, with `publisher` equal to the repo's owner. It needs a README for strangers, a cover image (16:10, at least 800x500) and screenshots (at least 1280x800).

- How to add a plugin: https://www.onorca.dev/plugins/add
- Listing policy: https://github.com/stablyai/orca/blob/main/docs/reference/plugin-listing-policy.md
- Authoring guide: https://github.com/stablyai/orca/blob/main/docs/reference/plugin-authoring.md

The repo stays private until the owner has seen screenshots and said yes to publishing.
