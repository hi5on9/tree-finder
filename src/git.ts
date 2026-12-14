// Pure helpers: parse git output and shape results. No I/O here, so tests can feed sample strings.

export interface FileChange {
  path: string
  code: string
  added: number
  deleted: number
}

export interface CodeEntry {
  path: string
  code: string
}

export const DIFF_LINE_LIMIT = 2000
export const MAX_FILES_PER_WORKTREE = 300

/** Splits NUL-separated git output, dropping the empty tail. */
export function splitZ(text: string): string[] {
  const parts = text.split('\0')
  if (parts.length > 0 && parts[parts.length - 1] === '') parts.pop()
  return parts
}

/** `git diff --numstat -z`: "A\tD\tpath\0", renames "A\tD\t\0old\0new\0", binary "-\t-\tpath". */
export function parseNumstat(out: string): FileChange[] {
  const tokens = splitZ(out)
  const result: FileChange[] = []
  let i = 0
  while (i < tokens.length) {
    const token = tokens[i]
    i += 1
    const m = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/.exec(token)
    if (!m) continue
    let path = m[3]
    if (path === '') {
      path = tokens[i + 1] || ''
      i += 2
    }
    if (path === '') continue
    result.push({
      path,
      code: 'M',
      added: m[1] === '-' ? 0 : Number(m[1]),
      deleted: m[2] === '-' ? 0 : Number(m[2])
    })
  }
  return result
}

/** Folds the two porcelain columns into one of M A D R. */
export function codeFromXY(x: string, y: string): string {
  if (x === 'R' || y === 'R' || x === 'C' || y === 'C') return 'R'
  if (x === 'D' || y === 'D') return 'D'
  if (x === 'A' || y === 'A') return 'A'
  return 'M'
}

export interface PorcelainResult {
  codes: CodeEntry[]
  untracked: string[]
}

/** `git status --porcelain=v1 -z --untracked-files=all`: "XY path\0", renames "XY new\0old\0". */
export function parsePorcelain(out: string): PorcelainResult {
  const tokens = splitZ(out)
  const codes: CodeEntry[] = []
  const untracked: string[] = []
  let i = 0
  while (i < tokens.length) {
    const token = tokens[i]
    i += 1
    if (token.length < 4) continue
    const x = token.charAt(0)
    const y = token.charAt(1)
    const path = token.slice(3)
    if (x === '!' && y === '!') continue
    if (x === '?' && y === '?') {
      untracked.push(path)
      continue
    }
    if (x === 'R' || y === 'R' || x === 'C' || y === 'C') i += 1
    codes.push({ path, code: codeFromXY(x, y) })
  }
  return { codes, untracked }
}

/** `git ls-files --others --exclude-standard -z`. */
export function parseLsFiles(out: string): string[] {
  return splitZ(out).filter((p) => p !== '')
}

/** Lines in a text file: newline count, plus one when the last line has no newline. Binary (NUL) counts 0. */
export function countBufferLines(buf: Uint8Array): number {
  if (buf.length === 0) return 0
  let lines = 0
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0) return 0
    if (buf[i] === 10) lines += 1
  }
  if (buf[buf.length - 1] !== 10) lines += 1
  return lines
}

/** Joins numstat counts, status codes and untracked line counts into one sorted list. */
export function mergeChanges(
  numstat: FileChange[],
  codes: CodeEntry[],
  untracked: FileChange[]
): FileChange[] {
  const byPath: Record<string, FileChange> = {}
  for (const f of numstat) byPath[f.path] = { ...f }
  for (const c of codes) {
    const existing = byPath[c.path]
    if (existing) existing.code = c.code
    else byPath[c.path] = { path: c.path, code: c.code, added: 0, deleted: 0 }
  }
  for (const u of untracked) {
    if (!byPath[u.path]) byPath[u.path] = { path: u.path, code: '?', added: u.added, deleted: 0 }
  }
  return Object.keys(byPath)
    .sort()
    .map((k) => byPath[k])
}

export function totals(files: FileChange[]): { added: number; deleted: number } {
  let added = 0
  let deleted = 0
  for (const f of files) {
    added += f.added
    deleted += f.deleted
  }
  return { added, deleted }
}

export function limitLines(text: string, max: number): { text: string; truncated: boolean } {
  const lines = text.split('\n')
  if (lines.length <= max) return { text, truncated: false }
  return { text: lines.slice(0, max).join('\n'), truncated: true }
}

/** A repo-relative path safe to hand to git after `--`: no absolute, no `..`, no NUL, no leading dash. */
export function isSafeRelPath(path: string): boolean {
  if (typeof path !== 'string' || path === '' || path.length > 4096) return false
  if (path.indexOf('\0') !== -1) return false
  if (path.charAt(0) === '/' || path.charAt(0) === '\\' || path.charAt(0) === '-') return false
  if (/^[A-Za-z]:/.test(path)) return false
  return !path.split(/[\\/]/).some((seg) => seg === '..')
}

export const FILE_LINE_LIMIT = 5000
export const FILE_BYTE_LIMIT = 2 * 1024 * 1024

/** NUL byte in the first 8 KB: git's own binary test. */
export function looksBinary(text: string): boolean {
  return text.slice(0, 8192).indexOf('\0') !== -1
}

/** Caps a whole-file text by bytes (approximated by UTF-16 length) and then lines. */
export function limitFileText(text: string): { text: string; truncated: boolean } {
  let cut = false
  let t = text
  if (t.length > FILE_BYTE_LIMIT) {
    t = t.slice(0, FILE_BYTE_LIMIT)
    cut = true
  }
  const r = limitLines(t, FILE_LINE_LIMIT)
  return { text: r.text, truncated: cut || r.truncated }
}

/**
 * Line numbers a unified diff touches: `before` = removed lines (old file numbers),
 * `after` = added lines (new file numbers). The panel mirrors this in panel/panel.js.
 */
export function parseHunkMarks(diff: string): { before: number[]; after: number[] } {
  const before: number[] = []
  const after: number[] = []
  let o = 0
  let n = 0
  let inHunk = false
  for (const line of diff.split('\n')) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (m) {
      o = Number(m[1])
      n = Number(m[2])
      inHunk = true
      continue
    }
    if (!inHunk) continue
    if (line.charAt(0) === '+') after.push(n++)
    else if (line.charAt(0) === '-') before.push(o++)
    else if (line.charAt(0) === ' ') {
      o++
      n++
    } else if (line.indexOf('diff ') === 0) inHunk = false
  }
  return { before, after }
}

/** Normalizes a path for comparison: forward slashes, no trailing slash, lower case on Windows drives. */
function normGitPath(p: string): string {
  let t = p.trim().replace(/\\/g, '/').replace(/\/+$/, '')
  if (/^[A-Za-z]:/.test(t)) t = t.toLowerCase()
  return t
}

/** Same folder, ignoring slash style, trailing slashes and (on Windows drives) case. */
export function samePath(a: string, b: string): boolean {
  return a !== '' && b !== '' && normGitPath(a) === normGitPath(b)
}

function nameStatusCode(letter: string): string {
  if (letter === 'A' || letter === 'C') return 'A'
  if (letter === 'D') return 'D'
  if (letter === 'R') return 'R'
  return 'M'
}

/** `git diff --name-status -z`: "M", NUL, path, NUL; renames carry old and new path. */
export function parseNameStatus(out: string): CodeEntry[] {
  const tokens = splitZ(out)
  const result: CodeEntry[] = []
  let i = 0
  while (i < tokens.length) {
    const letter = tokens[i].charAt(0)
    i += 1
    if (letter === 'R' || letter === 'C') {
      const to = tokens[i + 1] || ''
      i += 2
      if (to) result.push({ path: to, code: nameStatusCode(letter) })
    } else {
      const path = tokens[i] || ''
      i += 1
      if (path) result.push({ path, code: nameStatusCode(letter) })
    }
  }
  return result
}

/** `git for-each-ref refs/remotes` short names: keeps "origin/dev", drops the bare remote HEAD entries. */
export function parseRemoteRefs(out: string): string[] {
  const seen: string[] = []
  for (const raw of out.split('\n')) {
    const name = raw.trim()
    if (name === '' || name.indexOf('/') === -1 || name.endsWith('/HEAD')) continue
    if (seen.indexOf(name) === -1) seen.push(name)
  }
  return seen.sort()
}

/** The remote's default branch when it is listed, else the first existing of origin/main, origin/master, origin/dev. */
export function pickDefaultBase(symbolic: string, bases: string[]): string | null {
  const s = symbolic.trim()
  if (s !== '' && bases.indexOf(s) !== -1) return s
  for (const c of ['origin/main', 'origin/master', 'origin/dev']) {
    if (bases.indexOf(c) !== -1) return c
  }
  return null
}

/** Only a ref name from the for-each-ref list reaches git; anything else (or a leading dash) is refused. */
export function validBase(base: unknown, bases: string[]): string | null {
  if (typeof base !== 'string' || base === '' || base.charAt(0) === '-') return null
  return bases.indexOf(base) !== -1 ? base : null
}

/** `git rev-list --count` output. */
export function parseCount(out: string): number {
  const n = Number(out.trim())
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0
}
