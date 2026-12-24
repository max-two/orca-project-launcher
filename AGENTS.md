# AGENTS.md

Instructions for every coding agent (and human) working in this repo. Read this file in full before starting. Claude Code reads it natively; **don't add a `CLAUDE.md`**, because one would stop Claude Code reading this file.

**Project Launcher** is a plugin for [Orca](https://orca.dev). It starts a project from a GitHub template: it creates the repo, clones it, adds it to Orca and opens an agent in it. [docs/brief.md](docs/brief.md) says what it does and is the source of truth.

## Private and public

This repo is written to be public, and so is its whole history.

- Never commit secrets, a person's name or email address, the names of private repos, or paths from someone's computer. That covers code, tests, docs, screenshots, commit messages and pull requests. Use made-up names such as `octocat` and `starter-template`.
- Commit with the GitHub username and noreply address set in this repo's git config. Don't override either.

## How agents work here

- **The main chat is the orchestrator.** It talks with the owner, decides, writes briefs and merges. It doesn't implement.
- **Implementation goes to Orca workers.** One worker = one worktree = one pull request, always started with `--worktree new-child`. Follow-up work on a pull request goes back to the worker that made it.
- **Reading and research go to subagents** in the current workspace, which send back a summary. A small lookup is done inline.
- **Every worker brief says:** subagents are allowed for reading and research; questions for the owner go to the orchestrator; the pull request description quotes the owner's request, which the brief gives word for word; done means the pull request is open, its checks are green and `review` is set on its latest commit, not merged; follow this file.
- **Every pull request is reviewed, whatever its size.** The owner's review bot reviews each new pull request and each later commit: is it what the owner asked for, and does it have bugs? It posts its findings as a comment and sets the commit status `review` to `success` or `failure`.
- **The worker waits for the checks and for `review`** before it reports done. The status doesn't exist until the review ends: `until gh api repos/max-two/orca-project-launcher/commits/<sha>/statuses --jq '.[] | select(.context=="review") | .state' | grep -q .; do sleep 60; done`.
  - On `failure`, it reads the comment, fixes what it found in one more push and waits again. After a second failure it reports the findings instead of pushing again.
  - If only the description is at fault, it edits the description and asks the orchestrator for a new review, without a push. The old status stays on the commit, so it waits for a newer one.
- **Durable instructions live in this repo,** not in an agent's private memory.

## How to work

1. **Read before you write.** Orca's plugin API changes fast. Load `orca skills get orca-plugin-authoring` and the references it names before using an API. They match the installed Orca; memory doesn't.
2. **Verify before you assert.** If a claim decides something, check it in the primary source or try it. Say what you couldn't verify.
3. **Anything a user would notice is the owner's call:** behaviour, scope, naming, look. Engineering choices are yours; explain them in the pull request. Build only what the brief or the owner asks for.
4. **Talk to the owner in plain, short language.** Recommend an option and ask a clear question. Leave out effort and time estimates.
5. **Use tools the way their docs intend.** When that fails, find the root cause. Don't stack workarounds, silence errors, or hide flakiness behind sleeps and retries. If you're stuck, stop and say so.
6. **Verify like a user would.** Passing tests don't prove that the panel opens. Check it in Orca too. The owner may be using that Orca, so the orchestrator tells them before anything drives its window, and keeps it short.
7. **Stay in scope.** Note follow-ups in the pull request.

## Quality bar

- **Small and clear.** The smallest solution that fully solves the problem. Prefer deleting code to adding it. No dead code. A new dependency needs a reason in the pull request.
- **Strict TypeScript.** No `any`, `!` or suppression comments. Model states as discriminated unions. Check data from outside (command output, settings, panel requests) once, where it comes in.
- **macOS, Windows and Linux.** No shell scripts. Run programs with an argument list, never through a shell. Build paths with `node:path`.
- **Safe with people's work.** Every check runs before anything is created. Nothing is ever deleted. A failure says what exists and how to finish. Never ask for, store or print a token.
- **Least access.** Request a capability only when the code uses it.
- **Tests:** enough to be confident, not more. Test behaviour. Each test names a realistic bug it would catch, and every real bug fixed gets one regression test.
- **Tests never touch GitHub or a real Orca.** Use stand-ins for `gh` and `orca`. Creating or deleting a real repo needs the owner's OK first.
- **UI:** designed loading, empty and error states; everything reachable by keyboard; clear labels. No explanatory text the owner didn't ask for. An error or an empty state may say what to do.

## Commands

| Command | What it does |
|---|---|
| `npm install` | Installs the type checker, once per clone |
| `orca plugin types .` | Writes Orca's types to `.orca/` (not committed) |
| `npx tsc -p .` | Type check |
| `orca plugin test . --json` | The tests |
| `orca plugin check . --json` | Validates the plugin and draws every panel state |
| `orca plugin validate . --json` | Validates the plugin the way Orca will load it |

GitHub runs these on Linux, Windows and macOS for every pull request and on `main`: [check.yml](.github/workflows/check.yml). It names the Orca it downloads, with a checksum for each system. When `engines.orca` changes, change those too.

## Git and pull requests

- One change, one branch, one pull request, ready for review.
- **Push once.** Run every command above, see them pass, rebase onto `main` as one commit, then push and open the pull request. After that, one push per round of review. Don't re-run a failed check hoping it passes; find the cause.
- The description quotes the owner's request in the owner's own words, because the review bot sees only the pull request. It says what changed, with evidence: commands and their results, and screenshots for UI. Something you couldn't check is reported as not done, with the reason.
- **New features and visible design changes need the owner to see screenshots before merging.** Minor work doesn't.
- **Merge only when the checks are green and `review` is `success`,** however small the change.
- **Never merge with GitHub's button or `gh pr merge`:** GitHub writes the account's display name into the merge commit. A pull request is one commit on top of `main`. The orchestrator merges it with `git merge --ff-only <branch>` and pushes `main`; GitHub then marks it merged.
- Keep the docs true: a change that alters what the brief says updates the brief in the same pull request.
- Nothing may cost money without the owner's OK.
- Commit messages and pull request descriptions end with the attribution lines the agent's session gives it.
