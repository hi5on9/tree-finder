import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { open, stat } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { promisify } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  DIFF_LINE_LIMIT,
  FILE_BYTE_LIMIT,
  limitFileText,
  looksBinary,
  MAX_FILES_PER_WORKTREE,
  countBufferLines,
  isSafeRelPath,
  limitLines,
  mergeChanges,
  parseCount,
  parseLsFiles,
  parseNameStatus,
  parseRemoteRefs,
  pickDefaultBase,
  validBase,
  samePath,
  parseNumstat,
  parsePorcelain,
  totals
} from './git'
import type { WtFile, WtPick, WtRow, WtSection } from './protocol'

const execFileP = promisify(execFile)
const MAX_BUFFER = 32 * 1024 * 1024
const READ_CAP = 2 * 1024 * 1024

interface Workspace {
  id: string
  kind: string
  name: string
  project?: string | null
  projectId?: string | null
  path: string
  branch: string | null
  hostId: string | null
  status?: { state: string }
}

interface RunResult {
  stdout: string
  code: number
}

/** Runs git; `okCodes` are exit codes that are not failures (diff --no-index exits 1). */
async function git(cwd: string, args: string[], okCodes: number[] = [0]): Promise<RunResult> {
  const full = ['--no-optional-locks', '-c', 'core.quotepath=false'].concat(args)
  try {
    const r = await execFileP('git', full, {
      cwd,
      windowsHide: true,
      timeout: 15000,
      maxBuffer: MAX_BUFFER,
      encoding: 'utf8'
    })
    return { stdout: String(r.stdout), code: 0 }
  } catch (e) {
    const err = e as { code?: unknown; stdout?: unknown; stderr?: unknown; message?: string }
    if (typeof err.code === 'number' && okCodes.indexOf(err.code) !== -1) {
      return { stdout: String(err.stdout || ''), code: err.code }
    }
    if (err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      return { stdout: String(err.stdout || ''), code: -1 }
    }
    const stderr = String(err.stderr || '').trim()
    throw new Error(stderr || err.message || 'git failed')
  }
}

async function countFileLines(cwd: string, rel: string): Promise<number> {
  let handle
  try {
    handle = await open(join(cwd, rel), 'r')
    const buf = Buffer.alloc(READ_CAP)
    const { bytesRead } = await handle.read(buf, 0, READ_CAP, 0)
    return countBufferLines(buf.subarray(0, bytesRead))
  } catch {
    return 0
  } finally {
    if (handle) await handle.close().catch(() => undefined)
  }
}

/** Reads up to FILE_BYTE_LIMIT + 1 bytes of a working-tree file; throws when it does not exist. */
async function readWorkingFile(cwd: string, rel: string): Promise<string> {
  const handle = await open(join(cwd, rel), 'r')
  try {
    const buf = Buffer.alloc(FILE_BYTE_LIMIT + 1)
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
    return buf.subarray(0, bytesRead).toString('utf8')
  } finally {
    await handle.close().catch(() => undefined)
  }
}

async function collectFiles(cwd: string): Promise<WtFile[]> {
  const results = await Promise.all([
    git(cwd, ['diff', 'HEAD', '--numstat', '-z']),
    git(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])
  ])
  const status = parsePorcelain(results[1].stdout)
  const untracked = await Promise.all(
    status.untracked.map(async (p) => ({
      path: p,
      code: '?',
      added: await countFileLines(cwd, p),
      deleted: 0
    }))
  )
  return mergeChanges(parseNumstat(results[0].stdout), status.codes, untracked)
}

function sectionOf(files: WtFile[]): WtSection {
  const sum = totals(files)
  return { files, total: files.length, matched: files.length, moreFiles: 0, added: sum.added, deleted: sum.deleted }
}

function failed(e: unknown): WtSection {
  return { ...sectionOf([]), error: String((e as Error).message || e).slice(0, 500) }
}

/** Remote branches of the repo (shared by all its worktrees) and the default one. */
async function listBases(cwd: string): Promise<{ bases: string[]; defaultBase: string | null }> {
  let bases: string[] = []
  try {
    bases = parseRemoteRefs((await git(cwd, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes'])).stdout)
  } catch {
    // no remotes: no base
  }
  let symbolic = ''
  try {
    symbolic = (await git(cwd, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).stdout
  } catch {
    // origin/HEAD not set: fall back
  }
  return { bases, defaultBase: pickDefaultBase(symbolic, bases) }
}

async function mergeBase(cwd: string, base: string): Promise<string> {
  const sha = (await git(cwd, ['merge-base', 'HEAD', base])).stdout.trim()
  if (!sha) throw new Error('No merge base with ' + base)
  return sha
}

/** Committed changes only: merge-base(HEAD, base)..HEAD, never the working tree. */
async function collectCommitted(cwd: string, base: string): Promise<{ files: WtFile[]; ahead: number }> {
  const mb = await mergeBase(cwd, base)
  const results = await Promise.all([
    git(cwd, ['diff', mb, 'HEAD', '--numstat', '-z']),
    git(cwd, ['diff', mb, 'HEAD', '--name-status', '-z']),
    git(cwd, ['rev-list', '--count', mb + '..HEAD'])
  ])
  return {
    files: mergeChanges(parseNumstat(results[0].stdout), parseNameStatus(results[1].stdout), []),
    ahead: parseCount(results[2].stdout)
  }
}

async function loadWorkspaces(orca: OrcaWorkerApi): Promise<Workspace[]> {
  const res = (await orca.host.call('workspace.list', { includeStatus: true })) as {
    workspaces: Workspace[]
  }
  return res.workspaces || []
}

async function focusedWorkspaceId(orca: OrcaWorkerApi): Promise<string> {
  const ctx = (await orca.host.call('workspace.readContext', {})) as { workspaceId?: string } | null
  return (ctx && ctx.workspaceId) || ''
}

/** Last part of a path, either slash style, trailing slashes ignored. */
export function folderName(path: string): string {
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || ''
}

/** Project name from workspace.list, else the repo folder name of the worktree path. */
export function projectName(w: Workspace | undefined): string {
  if (!w) return ''
  if (w.project) return w.project
  return folderName(w.path)
}

/** The project's own folder (its primary worktree), from Orca; '' when unknown or when this Orca has no `project.list` (before 1.4.259: no `main` badge). */
async function mainProjectPath(orca: OrcaWorkerApi, focused: Workspace | undefined): Promise<string> {
  if (!focused || !focused.projectId) return ''
  if (!orca.host.has('project.list')) return ''
  try {
    const res = (await orca.host.call('project.list', {})) as { projects: { id: string; path: string }[] }
    const p = (res.projects || []).find((x) => x.id === focused.projectId)
    return p ? p.path : ''
  } catch {
    return ''
  }
}

function pickWorktrees(all: Workspace[], focusedId: string): Workspace[] {
  const local = all.filter((w) => w.kind === 'worktree' && w.hostId === 'local')
  const focused = all.find((w) => w.id === focusedId)
  if (focused && focused.projectId) {
    return local.filter((w) => w.projectId === focused.projectId)
  }
  return local
}

async function buildRow(w: Workspace, focusedId: string, isMain: boolean, base: string | null): Promise<WtRow> {
  const [uncommitted, committed] = await Promise.all([
    collectFiles(w.path).then(sectionOf, failed),
    base
      ? collectCommitted(w.path, base).then(
          (r) => ({ ...sectionOf(r.files), ahead: r.ahead, base }),
          (e) => ({ ...failed(e), ahead: 0, base })
        )
      : Promise.resolve({ ...sectionOf([]), ahead: 0, base: null })
  ])
  return {
    id: w.id,
    name: w.name,
    branch: w.branch || '',
    path: w.path,
    state: (w.status && w.status.state) || 'none',
    isFocused: w.id === focusedId,
    isMain,
    uncommitted,
    committed
  }
}

const DIFF_FLAGS = ['--no-color', '--no-ext-diff']

async function diffText(cwd: string, path: string, section: string, base: string | null): Promise<string> {
  if (section === 'committed') {
    if (!base) throw new Error('No base branch')
    const mb = await mergeBase(cwd, base)
    return (await git(cwd, ['diff', mb, 'HEAD'].concat(DIFF_FLAGS, ['--', path]))).stdout
  }
  const tracked = (await git(cwd, ['ls-files', '--', path])).stdout.trim() !== ''
  if (!tracked) {
    const r = await git(
      cwd,
      ['diff', '--no-index'].concat(DIFF_FLAGS, ['--', process.platform === 'win32' ? 'NUL' : '/dev/null', path]),
      [1]
    )
    return r.stdout
  }
  const r = await git(cwd, ['diff', 'HEAD'].concat(DIFF_FLAGS, ['--', path]))
  return r.stdout
}

/** Space-separated terms, all of which must appear in the path (case-insensitive). */
export function matchesQuery(path: string, query: string): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  const p = path.toLowerCase()
  return terms.every((t) => p.indexOf(t) !== -1)
}

function viewSection<T extends WtSection>(sec: T, q: string, limit: number): T {
  const hits = q ? sec.files.filter((f) => matchesQuery(f.path, q)) : sec.files
  const shown = limit > 0 ? hits.slice(0, limit) : hits
  return { ...sec, files: shown, matched: hits.length, moreFiles: hits.length - shown.length }
}

/** Applies the search and the per-section cap (`limit` 0 = no cap, for the virtualized HTML panel); with a search, worktrees with no match in either section drop out. */
export function viewRows(rows: WtRow[], query: string, limit: number = MAX_FILES_PER_WORKTREE): WtRow[] {
  const q = (query || '').trim()
  const out: WtRow[] = []
  for (const row of rows) {
    const u = viewSection(row.uncommitted, q, limit)
    const cm = viewSection(row.committed, q, limit)
    if (q && u.matched === 0 && cm.matched === 0) continue
    out.push({ ...row, uncommitted: u, committed: cm })
  }
  return out
}

function rankWorkspace(w: Workspace, focusedId: string): number {
  if (w.id === focusedId) return 0
  const s = w.status && w.status.state
  return s === 'working' || s === 'permission' ? 1 : 2
}

/** File types the OS would run rather than open: never launched from the panel. */
const BLOCKED_EXT = new Set([
  '.exe', '.com', '.scr', '.msi', '.bat', '.cmd', '.ps1', '.psm1', '.vbs', '.vbe', '.js', '.jse',
  '.wsf', '.wsh', '.hta', '.lnk', '.reg', '.cpl', '.jar', '.sh', '.command', '.app', '.desktop'
])

export function isLaunchBlocked(path: string): boolean {
  return BLOCKED_EXT.has(extname(path).toLowerCase())
}

/** explorer.exe by full path: some machines have only System32 on PATH, not the Windows folder. */
function explorerExe(): string {
  return join(process.env.SystemRoot || process.env.windir || 'C:\\Windows', 'explorer.exe')
}

/** Resolves once the program has started; rejects when it cannot start (e.g. not found). */
function started(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
    child.once('error', reject)
  })
}

/**
 * Opens a file with the OS default program. No shell is involved: the path is a single argv entry
 * (explorer.exe on Windows, open on macOS, xdg-open elsewhere), so nothing in it is parsed.
 */
function launchDefault(absPath: string): Promise<void> {
  const cmd = process.platform === 'win32' ? explorerExe() : process.platform === 'darwin' ? 'open' : 'xdg-open'
  return started(spawn(cmd, [absPath], { windowsHide: true, detached: true, stdio: 'ignore' }))
}

/**
 * Shows a file selected in the OS file manager; the file itself is not run. Windows: explorer.exe with
 * `/select,"<path>"` passed verbatim (a Windows path cannot contain `"`); macOS: `open -R`; elsewhere the
 * folder opens with xdg-open.
 */
function revealDefault(absPath: string): Promise<void> {
  let child
  if (process.platform === 'win32') {
    if (absPath.indexOf('"') !== -1) throw new Error('invalid path')
    // No windowsHide: explorer would create its window hidden (SW_HIDE) and nothing would show.
    child = spawn(explorerExe(), ['/select,"' + absPath + '"'], {
      windowsVerbatimArguments: true,
      detached: true,
      stdio: 'ignore'
    })
  } else if (process.platform === 'darwin') {
    child = spawn('open', ['-R', absPath], { detached: true, stdio: 'ignore' })
  } else {
    child = spawn('xdg-open', [dirname(absPath)], { detached: true, stdio: 'ignore' })
  }
  return started(child)
}

type Launcher = (absPath: string, reveal: boolean) => void | Promise<void>

const launchOrReveal: Launcher = (absPath, reveal) => (reveal ? revealDefault(absPath) : launchDefault(absPath))

let launcher: Launcher = launchOrReveal

/** Tests swap the launcher so nothing is really started. */
export function setLauncherForTest(fn: Launcher | null): void {
  launcher = fn || launchOrReveal
}

/** The workspace a panel request names: local worktrees only, cwd always from workspace.list. */
async function findTarget(orca: OrcaWorkerApi, id: unknown): Promise<Workspace> {
  const target = (await loadWorkspaces(orca)).find((w) => w.id === id && w.kind === 'worktree' && w.hostId === 'local')
  if (!target) throw new Error('unknown workspace')
  return target
}

/** The base for a committed request: must be in the repo's remote branch list. */
async function committedBase(cwd: string, base: unknown): Promise<string> {
  const ok = validBase(base, (await listBases(cwd)).bases)
  if (!ok) throw new Error('unknown base')
  return ok
}

export default function activate(orca: OrcaWorkerApi): void {
  // Last scan, so search typing never reruns git. `key` = the requested worktree and base it was made for.
  let cache: { key: string; focusedId: string; project: string; rows: WtRow[]; all: WtPick[] } | null = null

  // The focused project from Orca alone: no git, so a project the person turned off costs nothing.
  orca.panels.handle('wt.project', async () => {
    const focusedId = await focusedWorkspaceId(orca)
    const everything = await loadWorkspaces(orca)
    const candidates = pickWorktrees(everything, focusedId)
    const focused = everything.find((w) => w.id === focusedId) || candidates[0]
    if (!focused) return { projectKey: '', project: '' }
    return { projectKey: focused.projectId || projectName(focused), project: projectName(focused) }
  })

  orca.panels.handle('wt.bases', async () => {
    const focusedId = await focusedWorkspaceId(orca)
    const everything = await loadWorkspaces(orca)
    const candidates = pickWorktrees(everything, focusedId)
    const focused = everything.find((w) => w.id === focusedId) || candidates[0]
    if (!focused) return { bases: [], defaultBase: null, projectKey: '' }
    const r = await listBases(focused.path)
    return { bases: r.bases, defaultBase: r.defaultBase, projectKey: focused.projectId || projectName(focused) }
  })

  orca.panels.handle('wt.list', async (input) => {
    const query = (input && input.query) || ''
    const limit = input && typeof input.limit === 'number' && input.limit >= 0 ? input.limit : MAX_FILES_PER_WORKTREE
    const only = input && typeof input.only === 'string' ? input.only : ''
    const baseKey = input && typeof input.base === 'string' ? input.base : ''
    const key = only + '|' + baseKey
    if (input && input.cached && cache && cache.key === key) {
      return { focusedId: cache.focusedId, project: cache.project, all: cache.all, worktrees: viewRows(cache.rows, query, limit) }
    }
    const focusedId = await focusedWorkspaceId(orca)
    const everything = await loadWorkspaces(orca)
    const candidates = pickWorktrees(everything, focusedId)
    const focused = everything.find((w) => w.id === focusedId) || candidates[0]
    const project = projectName(focused)
    const projectPath = await mainProjectPath(orca, focused)
    // The picker list comes from Orca alone: no git runs for worktrees that are not selected.
    const all: WtPick[] = candidates
      .map((w, index) => ({ w, index, rank: rankWorkspace(w, focusedId) }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map(({ w }) => ({
        id: w.id,
        folder: folderName(w.path) || w.name,
        branch: w.branch || w.name,
        state: (w.status && w.status.state) || 'none',
        isFocused: w.id === focusedId,
        isMain: samePath(w.path, projectPath)
      }))
    const target = candidates.find((w) => w.id === only)
    let rows: WtRow[] = []
    if (target && focused) {
      const known = await listBases(focused.path)
      const base = validBase(baseKey, known.bases) || known.defaultBase
      rows = [await buildRow(target, focusedId, samePath(target.path, projectPath), base)]
    }
    cache = { key, focusedId, project, rows, all }
    return { focusedId, project, all, worktrees: viewRows(rows, query, limit) }
  })

  orca.panels.handle('wt.file', async (input) => {
    if (!input || !isSafeRelPath(input.path)) throw new Error('invalid path')
    if (input.side !== 'before' && input.side !== 'after') throw new Error('invalid side')
    const target = await findTarget(orca, input.workspaceId)
    const committed = input.section === 'committed'
    let raw: string
    try {
      if (committed) {
        const mb = await mergeBase(target.path, await committedBase(target.path, input.base))
        raw = (await git(target.path, ['show', (input.side === 'before' ? mb : 'HEAD') + ':' + input.path])).stdout
      } else if (input.side === 'before') {
        raw = (await git(target.path, ['show', 'HEAD:' + input.path])).stdout
      } else {
        raw = await readWorkingFile(target.path, input.path)
      }
    } catch (e) {
      if (committed && String((e as Error).message) === 'unknown base') throw e
      return { text: '', truncated: false, missing: true, binary: false }
    }
    if (looksBinary(raw)) return { text: '', truncated: false, missing: false, binary: true }
    const cut = limitFileText(raw)
    return { text: cut.text, truncated: cut.truncated, missing: false, binary: false }
  })

  orca.panels.handle('wt.openFile', async (input) => {
    if (!input || !isSafeRelPath(input.path)) throw new Error('invalid path')
    const target = await findTarget(orca, input.workspaceId)
    const abs = join(target.path, input.path)
    try {
      if (!(await stat(abs)).isFile()) return { opened: false, error: 'Not a file' }
    } catch {
      return { opened: false, error: 'File not found' }
    }
    // Revealing only selects the file in the file manager, so blocked types may be revealed.
    const reveal = input.reveal === true
    if (!reveal && isLaunchBlocked(input.path)) return { opened: false, error: 'Executable and script files are not opened from here' }
    try {
      await launcher(abs, reveal)
      return { opened: true }
    } catch (e) {
      return { opened: false, error: String((e as Error).message || e).slice(0, 200) }
    }
  })

  orca.panels.handle('wt.diff', async (input) => {
    if (!input || !isSafeRelPath(input.path)) throw new Error('invalid path')
    const target = await findTarget(orca, input.workspaceId)
    const committed = input.section === 'committed'
    const base = committed ? await committedBase(target.path, input.base) : null
    const raw = await diffText(target.path, input.path, committed ? 'committed' : 'uncommitted', base)
    let workingExists = false
    try {
      workingExists = (await stat(join(target.path, input.path))).isFile()
    } catch {
      // deleted in the working tree
    }
    return { ...limitLines(raw, DIFF_LINE_LIMIT), workingExists }
  })
}
