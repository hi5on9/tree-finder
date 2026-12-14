# Tree Finder

**English** | [한국어](README.ko.md)

![Tree Finder: a worktree's changed files on the left, a preview on the right](assets/cover.png)

An Orca sidebar panel that shows what changed in **any worktree of the current project without switching to it**.
Keep your terminal and editor on `main` and watch the files an agent is editing in another worktree.

- **Uncommitted** — files changed but not committed yet (including new files).
- **Committed vs `<base>`** — files changed by commits on the worktree's branch since it left the base branch (e.g. `origin/dev`), plus the number of commits.
- **Preview pane** — click a file to show it next to the list, with its absolute path (copy button included):
  - `Unified` — classic diff
  - `Stacked` — the whole file before (top) and after (bottom), changed lines marked
  - `Current file` — the whole file as it is now
  - In `Stacked` and `Current file` the file opens at its first change; the ↑ ↓ buttons (or `Alt+↑` / `Alt+↓`) move both sides to the previous or next change
  - `Preview` — rendered Markdown (for `.md` files)
- Syntax highlighting, list or tree view (expand / collapse all), file search, an **Open** button that opens the file in your OS default app, and a folder button that shows it in your file explorer.

Only the worktree you pick is scanned, so the panel stays fast even with thousands of changed files.

## Requirements

- Orca **1.4.248 or newer** (built and tested on 1.4.293)
- Plugins turned on: **Settings → Plugins → Turn on plugins**
- `git` on your `PATH`

## Install

```sh
orca plugin install hi5on9/tree-finder
```

Or in Orca: **Settings → Plugins → Add plugin → From a Git URL**, `https://github.com/hi5on9/tree-finder`.

Orca answers with `approval_required`: it lists what the plugin asks for (below) and prints the exact command to run, ending in `--approve <fingerprint>`. Read the list and run that command if you agree. Then open **Tree Finder** from the right sidebar.

## Update

```sh
orca plugin update hi5on9.tree-finder
```

Your approval stays valid unless a new version asks for more access (then Orca asks again). Check your version with `orca plugin list`, and see what changed in [CHANGELOG.md](CHANGELOG.md).

### Permissions it asks for

| Permission | Why |
| --- | --- |
| Run its own code (Node.js worker) | Runs `git status` / `git diff` / `git show` in the worktree you pick |
| Read workspaces | Lists the project's worktrees and whether an agent is working in them |
| Read agents | Refreshes when the agent in the worktree you picked stops (done, or waiting for you) |
| Own storage | Remembers your view, base branch, file list width, zoom and the projects you turned it off for |

The worker only runs read-only git commands. The **Open** button passes the file path to `explorer.exe` / `open` / `xdg-open` as a single argument (no shell) and refuses executable and script types (`.exe`, `.bat`, `.ps1`, `.js`, …). The folder button only selects the file in `explorer.exe /select` / `open -R` (on Linux, `xdg-open` opens its folder); nothing is run.

## Use

1. Open the panel from the right sidebar (**Tree Finder**).
2. Click the title (top left) to pick a worktree. `main` marks the primary worktree; a dot means an agent is working there.
3. Pick the base branch at the top of the file list, above the search box. The default is the remote's default branch (`origin/HEAD`); your choice is remembered per project.
4. Click a file to preview it on the right. The button left of the title hides the list so the preview takes the full width, and brings it back. Drag the list's right edge to resize it (160–520 px, at most 70% of the panel; double-click resets it).
5. In the preview header, the copy button copies the absolute path; one click on the path selects its folder part.

| Shortcut | Action |
| --- | --- |
| `Ctrl` + `=` / `-` / `0` (or `Ctrl` + wheel) | Zoom the panel in / out / reset |
| `Esc` | Close the worktree picker |

The icon next to the search box switches between list and tree view; in tree view the one before it expands or collapses every folder. At the top right, the power icon turns Tree Finder off for the current project (no git runs there until you turn it back on) and the last one refreshes. It refreshes by itself when the agent in the worktree you picked stops (done, or waiting for you) and when you switch to another project; opening or closing terminals and switching worktrees within the project run no git. While the panel is out of sight it does not refresh; it catches up once when you show it again.

## Limits

- Diffs and file views show the first 2,000 / 5,000 lines. Binary files are not shown.
- Markdown preview shows images as their alt text (the panel has no network access).
- Only local worktrees of the project Orca is focused on are listed (no SSH or paired-server worktrees).
- Built and tested on Windows. On macOS and Linux it should work, but **Open** and the folder button (`open` / `open -R`, `xdg-open`) have not been tried there yet.

Feedback and bugs: open an issue in this repository.
