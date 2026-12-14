export interface WtFile {
  path: string
  /** M modified, A added, D deleted, R renamed, ? untracked. */
  code: string
  added: number
  deleted: number
}

/** One list of changed files in a worktree card. */
export interface WtSection {
  files: WtFile[]
  /** Files past the per-worktree cap that are not listed. */
  moreFiles: number
  /** Every changed file in the section, before search and cap. */
  total: number
  /** Files matching the search (equals total when there is no search). */
  matched: number
  added: number
  deleted: number
  /** The git message when this section could not be read; the other section is unaffected. */
  error?: string
}

/** Files changed between merge-base(HEAD, base) and HEAD: commits only, not the working tree. */
export interface WtCommitted extends WtSection {
  /** Commits ahead of the base (`git rev-list --count <merge-base>..HEAD`). */
  ahead: number
  /** The base used; null when the project has no remote branch to compare with. */
  base: string | null
}

export interface WtRow {
  id: string
  name: string
  branch: string
  path: string
  /** working | permission | done | active | inactive | none */
  state: string
  isFocused: boolean
  /** The primary (non-linked) worktree. */
  isMain: boolean
  /** HEAD against the working tree, plus untracked files. */
  uncommitted: WtSection
  committed: WtCommitted
}

export interface WtPick {
  id: string
  /** The worktree's folder name (last part of its path). */
  folder: string
  branch: string
  state: string
  isFocused: boolean
  isMain: boolean
}

declare module 'orca' {
  interface PluginRequests {
    'wt.list': {
      /** `cached` reuses the last git scan (search typing, same base); otherwise git runs again. */
      /** `limit` caps files per section (default 300); 0 = no cap. */
      /** `only` = the one worktree id to scan with git; without it (or unknown) no worktree is scanned and only `all` comes back. */
      /** `base` must be one of `wt.bases`; anything else falls back to the default base. */
      input: { query?: string; cached?: boolean; only?: string; limit?: number; base?: string | null }
      /** `all` = every candidate worktree (for the picker), straight from Orca. */
      output: { focusedId: string; project: string; worktrees: WtRow[]; all: WtPick[] }
    }
    'wt.project': {
      input: Record<string, never>
      /** The focused project, from Orca only (no git); `projectKey` is the same key `wt.bases` gives. */
      output: { projectKey: string; project: string }
    }
    'wt.bases': {
      input: Record<string, never>
      /** Remote branches of the focused project; `projectKey` names it for storing the chosen base. */
      output: { bases: string[]; defaultBase: string | null; projectKey: string }
    }
    'wt.file': {
      /** `before`/`after` of the uncommitted section are HEAD and the working tree; of the committed section the merge-base and HEAD. */
      input: { workspaceId: string; path: string; side: string; section?: string; base?: string | null }
      /** `missing` = the file does not exist on that side; `binary` = text is empty on purpose. */
      output: { text: string; truncated: boolean; missing: boolean; binary: boolean }
    }
    'wt.openFile': {
      /** `reveal` = show the file selected in the OS file manager instead of opening it. */
      input: { workspaceId: string; path: string; reveal?: boolean }
      output: { opened: boolean; error?: string }
    }
    'wt.diff': {
      input: { workspaceId: string; path: string; section?: string; base?: string | null }
      /** `workingExists` = the working-tree file exists (the Open button needs it). */
      output: { text: string; truncated: boolean; workingExists: boolean }
    }
  }
  interface PluginPanelEvents {}
}
