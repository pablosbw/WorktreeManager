# Engineering vault

Obsidian vault for **projects** (work spanning issues or repositories) and **task logs** (one note per WorktreeManager task: a branch and its worktrees). Paths below are relative to this folder.

## Repos

Keep this index current: it is how agents map a repository name to a path.

| Repo | Path | Description |
| --- | --- | --- |
| my-api | `~/code/my-api` | Example — replace with your repos |
| my-web | `~/code/my-web` | Example — replace with your repos |

## Always

- **Secrets:** never put credentials, tokens or `.env` contents in the vault or its notes. It may be synced.
- **Worktrees:** WorktreeManager owns them. Never run `git worktree add` or `git worktree remove`, use `EnterWorktree`, or create sibling clones. If `wtm` is unavailable, ask the user to create the task in the app.
- **Mutations:** create, link or delete tasks only when the user asked or agreed. After a disconnect, never retry automatically: check `wtm task list` first. Use `--force` only when the user intends to lose local changes.
- **Repositories:** never clone one inside the vault. Each repository's own `AGENTS.md` or `CLAUDE.md` also applies.
- **Vault:** never modify `.obsidian/`. Vault language: **English** (the setting for all note content). Before writing any note other than a task log, read [skills/vault-notes/SKILL.md](skills/vault-notes/SKILL.md).
- **Decisions:** if there was a real decision (an alternative was rejected, for a reason), or a surprising learning that would save time later, record it with [skills/task-log/SKILL.md](skills/task-log/SKILL.md).

## Small changes

A change is small only if **all** of these hold:

- One repository, at most 3 files and 50 changed lines, tests included.
- No new dependency, data or schema migration, or change to a public API, permissions, authentication or CI.

For a small change, work where the session already is and skip orientation, proposing a task, vault projects and past logs. Everything under **Always** and the repository's own checks still apply.

Before editing, note the current commit and any uncommitted changes. Before finishing, check `git diff --stat <starting-commit>` plus new untracked files, ignoring changes that were already there. If it is no longer small, stop and ask the user whether to move it to a task.

## Larger changes

Before starting a change that is not small, search `task-logs/` (including `_archive/`) and `projects/` for the domain terms: titles and matching lines first, then open at most two notes. Open more only after saying in one line why those two were not enough. When resuming a task, start from its own log instead.

## Skills

Read the matching skill before acting. When a trigger appears, propose the skill even if the user did not ask for it, except for starting a task on a small change.

| Trigger | Skill |
| --- | --- |
| About to create a worktree or branch, work in parallel, or use `wtm` | [skills/wtm/SKILL.md](skills/wtm/SKILL.md) |
| An issue to start, or a change that is not small requested outside a WTM task | [skills/wtm-start-task/SKILL.md](skills/wtm-start-task/SKILL.md) |
| Resuming work in a WTM worktree, or the user asks for status | [skills/wtm-where-am-i/SKILL.md](skills/wtm-where-am-i/SKILL.md) |
| Work grows past one PR, or a second repository needs its own PR | [skills/wtm-split-work/SKILL.md](skills/wtm-split-work/SKILL.md) |
| Work spans issues or repositories, or needs a lasting plan or decision | [skills/wtm-vault-project/SKILL.md](skills/wtm-vault-project/SKILL.md) |
| The task's PR merged, or the user wants to clean up a task | [skills/wtm-finish-task/SKILL.md](skills/wtm-finish-task/SKILL.md) |
| Setup warnings, or missing dependencies or env files in a new worktree | [skills/wtm-repo-setup/SKILL.md](skills/wtm-repo-setup/SKILL.md) |
| Automate a recurring flow, turn the conversation into an automation, or edit one | [skills/wtm-automation/SKILL.md](skills/wtm-automation/SKILL.md) |

## WorktreeManager chat

In WorktreeManager chat only, when a chart or mockup is needed and text or a Markdown table cannot show it well, read and use [the HTML preview skill](skills/wtm-html-preview/SKILL.md) directly, even if the user did not request HTML.
