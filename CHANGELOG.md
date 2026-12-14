# Changelog

All notable changes to Tree Finder. Versions follow [Semantic Versioning](https://semver.org).

## [0.6.1] - 2026-12-14

### Fixed
- In the tree view, opening a file flattened the file rows (folders kept their indent). The view setting and the preview position shared one name; the preview position now has its own.

## [0.6.0] - 2026-12-14

### Added
- Stacked and Current file open at the file's first change, not at line 1.
- Previous / next change buttons with a "2 / 5" count beside the view buttons (also `Alt+Up` / `Alt+Down`). In Stacked both sides move to the same change together; after scrolling by hand, the next change is found from where you are.
- The preview keeps its scroll position when the panel refreshes by itself.

## [0.5.0] - 2026-12-10

### Changed
- The title shows the worktree's folder name, with its branch small beside it (the branch shrinks first when space is short, and is left out when it equals the folder name). The worktree picker shows them the same way.

## [0.4.0] - 2026-12-10

### Added
- Refreshes by itself when the agent in the worktree you picked stops (done, or waiting for you). The picker's working dot follows agent status without running git.
- New permission: read agents (`agent:read`), for the agent status events. Updating asks for approval once (`orca plugin update <plugin id> --approve <fingerprint>`).

### Changed
- Opening, closing or renaming terminals no longer refreshes: it changes no file. Switching to another project still does.

## [0.3.1] - 2026-12-10

### Fixed
- `orca plugin validate` warned that `project.list` needs Orca 1.4.259 while the manifest allows 1.4.248. The call is now made only when Orca offers it; on 1.4.248–1.4.258 the `main` badge is simply not shown.

## [0.3.0] - 2026-12-10

### Added
- Preview: a folder button shows the file selected in your file explorer (Explorer / Finder; the file is not run).
- Preview: the header shows the absolute path. A copy button copies the whole path; one click on the path selects its folder part.
- Tree view: one button expands or collapses every folder; its icon shows what a click does.

### Changed
- The file list is a sidebar fixed on the left instead of a drawer over the preview. Picking a file keeps it open; the button left of the title hides it and the preview takes the full width. Width: drag its right edge (160–520 px, at most 70% of the panel; double-click resets to 280 px).
- Switching to another worktree of the same project in Orca no longer rescans: the panel shows the worktree picked in it.

### Fixed
- Open and the new folder button did nothing on Windows machines whose `PATH` lacks the Windows folder: `explorer.exe` is now called by its full path, and a failure to start shows an error.

## [0.2.0] - 2026-12-09

### Added
- Power button: turn Tree Finder off for the current project. While off, it runs no git there; it remembers the projects you turned off.

### Changed
- The file list is now a drawer over the preview, so the preview always gets the full panel. Picking a file closes the drawer; the button left of the title, `Esc` or a click outside toggles it. Drag its right edge to resize (double-click resets).
- Base branch and search moved into the drawer, above the files.
- Open sections share the drawer height instead of stopping at 15 rows.
- The base branch in the Committed title is shown like inline code.
- While the panel is out of sight it does not refresh; it catches up once when shown again.
- Panel icon is now `layers`; the worktree title is only as wide as its name.

### Fixed
- Switching to another project closes the preview of the previous one.

## [0.1.1] - 2026-12-09

### Changed
- Install guide: clone and install the folder (Orca does not install from `http://` Git URLs).
- Added an Update section and a release checklist.

### Added
- Korean guide (`README.ko.md`), linked from the top of the README.
- This changelog.

## [0.1.0] - 2026-12-09

First release.

- Pick one worktree of the focused project; only that worktree is scanned.
- Uncommitted files and commits against a base branch (`origin/HEAD` by default, remembered per project).
- Preview pane with Unified, Stacked, Current file and Markdown Preview views, syntax highlighting.
- List or tree view, file search, draggable split, in-panel zoom (`Ctrl` + `=` / `-` / `0`).
- Open in the OS default app (no shell; executable and script types refused).
