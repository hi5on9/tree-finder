'use strict'
// Tree Finder panel: plain DOM. Text reaches the page through textContent; the only innerHTML
// uses are constant SVG markup, highlight.js output (it escapes its input) and DOMPurify-cleaned Markdown.

import { marked } from './vendor/marked.esm.js'
import DOMPurify from './vendor/purify.es.js'
import hljs from './vendor/hljs-core.js'
import java from './vendor/hljs-languages/java.js'
import typescript from './vendor/hljs-languages/typescript.js'
import json from './vendor/hljs-languages/json.js'
import yaml from './vendor/hljs-languages/yaml.js'
import sql from './vendor/hljs-languages/sql.js'
import bash from './vendor/hljs-languages/bash.js'
import xml from './vendor/hljs-languages/xml.js'
import css from './vendor/hljs-languages/css.js'
import markdown from './vendor/hljs-languages/markdown.js'
import kotlin from './vendor/hljs-languages/kotlin.js'
import groovy from './vendor/hljs-languages/groovy.js'
import properties from './vendor/hljs-languages/properties.js'

for (const [name, def] of Object.entries({ java, typescript, json, yaml, sql, bash, xml, css, markdown, kotlin, groovy, properties })) {
  hljs.registerLanguage(name, def)
}

// Row heights follow the font sizes (applySizes).
let ROW_H = 24
const OVERSCAN = 6
const MIN_ROWS = 4 // a file box shows at least this many rows
let CODE_H = 20
const BASE = { fs: 13, sm: 12, code: 13 }
const ZOOMS = [0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6]
const HL_MAX_LINES = 5000
const HL_MAX_CHARS = 1024 * 1024
const LETTER = { M: 'M', A: 'A', D: 'D', R: 'R', '?': 'U' }

const EXT_LANG = {
  java: 'java',
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'typescript',
  jsx: 'typescript',
  mjs: 'typescript',
  cjs: 'typescript',
  json: 'json',
  yml: 'yaml',
  yaml: 'yaml',
  sql: 'sql',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  xml: 'xml',
  html: 'xml',
  htm: 'xml',
  svg: 'xml',
  xsd: 'xml',
  css: 'css',
  md: 'markdown',
  markdown: 'markdown',
  kt: 'kotlin',
  kts: 'kotlin',
  gradle: 'groovy',
  groovy: 'groovy',
  properties: 'properties'
}

// File list sidebar width: px, between SIDE_MIN and the smaller of SIDE_MAX and SIDE_SHARE of the panel.
const SIDE_MIN = 160
const SIDE_MAX = 520
const SIDE_SHARE = 0.7
const SIDE_DEFAULT = 280

const S = {
  view: 'list',
  dmode: 'unified',
  zoom: 1,
  typo: null, // editor typography from Orca, when available
  sideW: SIDE_DEFAULT, // file list sidebar width in px (clamped by applyDrawer)
  drawerOpen: true, // the file list sidebar is shown
  secOpen: {}, // "worktree|section" -> the person's open/closed choice (this session only)
  selected: null, // the one worktree id being shown
  selByProject: {},
  query: '',
  rows: [],
  all: [],
  project: '',
  base: null, // base branch in use for the committed sections
  bases: [],
  defaultBase: null,
  projectKey: '',
  baseByProject: {},
  pausedByProject: {}, // projectKey -> true: turned off there, no git runs
  paused: false, // the focused project is turned off
  loaded: false,
  loading: false,
  fresh: false,
  error: '',
  dirOpen: {}, // worktree id -> Set of expanded folder keys
  dirShut: {}, // worktree id -> Set of folders closed while searching
  scroll: {}, // worktree id -> file box scrollTop
  diff: null, // { wtId, section, path, status, text, truncated, workingExists, error }
  place: null, // { key, top: { before, after }, blk, at }: where the open file is scrolled to, kept across refreshes
  files: new Map(), // "wt|section|base|path|side" -> { status, text, truncated, missing, binary, error }
  hl: new Map(), // same key -> highlighted line chunks (or null)
  pickerOpen: false
}

let listSeq = 0
let diffSeq = 0
let freshInFlight = false
let searchTimer = 0
let changedTimer = 0

const $ = (id) => document.getElementById(id)

/** Worker requests must be plain JSON: drop undefined fields (Orca rejects them as invalid input). */
function req(name, input) {
  const clean = {}
  for (const k of Object.keys(input || {})) if (input[k] !== undefined) clean[k] = input[k]
  return orca.plugin.request(name, clean)
}

function h(tag, cls, text) {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

function icon(inner, cls) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  s.setAttribute('viewBox', '0 0 24 24')
  if (cls) s.setAttribute('class', cls)
  s.innerHTML = inner // constant markup only
  return s
}

const ICON = {
  branch:
    '<line x1="6" x2="6" y1="3" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
  chev: '<path d="m9 18 6-6-6-6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  panel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
  list: '<path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/>',
  tree: '<path d="M21 12h-8"/><path d="M21 6H8"/><path d="M21 18h-8"/><path d="M3 6v4c0 1.1.9 2 2 2h3"/><path d="M3 10v6c0 1.1.9 2 2 2h3"/>',
  power: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>',
  open: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  expandAll: '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
  collapseAll: '<path d="m7 20 5-5 5 5"/><path d="m7 4 5 5 5-5"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  folder:
    '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>'
}

function fmt(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

function extOf(path) {
  const i = path.lastIndexOf('.')
  return i < 0 ? '' : path.slice(i + 1).toLowerCase()
}

/** The worktree folder joined with a repo-relative path, in the folder's own separator; the relative path when the folder is unknown. */
const wtPaths = {} // worktree id -> folder, kept while a refresh empties S.rows

function absPath(wtId, path) {
  const root = wtPaths[wtId]
  if (!root) return path
  const sep = root.indexOf('\\') !== -1 ? '\\' : '/'
  return root.replace(/[\\/]+$/, '') + sep + (sep === '/' ? path : path.replace(/\//g, '\\'))
}

function isMarkdown(path) {
  const e = extOf(path)
  return e === 'md' || e === 'markdown'
}

// ---- persistence ----

async function save(key, value) {
  try {
    await orca.storage.set('panel.' + key, value)
  } catch (e) {
    /* storage is a convenience */
  }
}

async function restore() {
  try {
    const [v, d, sp, bp, sw, zm, pz] = await Promise.all([
      orca.storage.get('panel.view'),
      orca.storage.get('panel.dmode'),
      orca.storage.get('panel.selected'),
      orca.storage.get('panel.bases'),
      orca.storage.get('panel.sidebar'),
      orca.storage.get('panel.zoom'),
      orca.storage.get('panel.paused')
    ])
    if (v === 'list' || v === 'tree') S.view = v
    if (d === 'unified' || d === 'split' || d === 'current' || d === 'preview') S.dmode = d
    if (sp && typeof sp === 'object' && !Array.isArray(sp)) S.selByProject = sp
    if (typeof zm === 'number' && ZOOMS.indexOf(zm) !== -1) S.zoom = zm
    if (typeof sw === 'number' && sw >= SIDE_MIN && sw <= SIDE_MAX) S.sideW = sw
    if (bp && typeof bp === 'object' && !Array.isArray(bp)) S.baseByProject = bp
    if (pz && typeof pz === 'object' && !Array.isArray(pz)) S.pausedByProject = pz
    // The branch mode is gone; drop its stored value.
    void orca.storage.delete('panel.mode').catch(() => undefined)
    // The multi-select picker is gone: drop its stored list.
    void orca.storage.delete('panel.excluded').catch(() => undefined)
    // The Wrap option is gone too.
    void orca.storage.delete('panel.wrap').catch(() => undefined)
    // The top/bottom split became a drawer with its own width.
    void orca.storage.delete('panel.split').catch(() => undefined)
    // The overlay drawer (a share of the width) became a fixed sidebar with a px width.
    void orca.storage.delete('panel.drawer').catch(() => undefined)
  } catch (e) {
    /* defaults */
  }
}

// ---- loading ----

async function load(cached) {
  const seq = ++listSeq
  const useCache = cached && !freshInFlight
  if (!useCache) {
    freshInFlight = true
    // A fresh load drops the old sections at once; cached search typing keeps the list until results arrive.
    S.fresh = true
    S.rows = []
    S.error = ''
    S.files.clear()
    S.hl.clear()
  }
  S.loading = true
  updateToolbar()
  if (S.fresh) renderList()
  try {
    if (!useCache) {
      // Ask Orca (no git) which project this is first: a turned-off project stops here.
      const p = await req('wt.project', {})
      if (seq !== listSeq) return
      S.projectKey = p.projectKey
      S.project = p.project || ''
      S.paused = !!(p.projectKey && S.pausedByProject[p.projectKey])
      if (S.paused) {
        showPaused()
        return
      }
      await refreshBases()
      if (seq !== listSeq) return
    }
    const requested = S.selected
    const res = await req('wt.list', {
      base: S.base,
      only: requested || undefined,
      query: S.query.trim(),
      cached: useCache,
      limit: 0
    })
    if (seq !== listSeq) return
    if (!useCache) {
      const sel = chooseSelected(res)
      if (sel !== (requested || null)) {
        // First load, another project, or the remembered worktree is gone: load again for the one we picked.
        // The open file belongs to the old worktree, so close it.
        S.selected = sel
        S.all = res.all
        if (S.diff) {
          closeDiff()
          renderPreview()
        }
        return load(false)
      }
    }
    S.rows = res.worktrees
    for (const r of S.rows) if (r.path) wtPaths[r.id] = r.path
    S.all = res.all
    S.project = res.project || ''
    S.error = ''
  } catch (e) {
    if (seq !== listSeq) return
    S.error = String((e && e.message) || e)
  }
  freshInFlight = false
  S.loaded = true
  S.loading = false
  if (!useCache || S.fresh) {
    S.fresh = false
    if (S.diff && !S.error) {
      const d = S.diff
      void openDiff(d.wtId, d.section, d.path, true)
    }
  }
  updateToolbar()
  renderPicker()
  render()
}

/** Turned off here: no worktree, no files, no git until it is turned on again. */
function showPaused() {
  S.selected = null
  S.all = []
  S.rows = []
  S.bases = []
  S.base = null
  S.error = ''
  if (S.diff) closeDiff()
  setDrawer(true)
  freshInFlight = false
  S.fresh = false
  S.loaded = true
  S.loading = false
  setPicker(false)
  updateToolbar()
  render()
}

function setPaused(off) {
  if (!S.projectKey) return
  if (off) S.pausedByProject[S.projectKey] = true
  else delete S.pausedByProject[S.projectKey]
  void save('paused', S.pausedByProject)
  void load(false)
}

/** Last selected worktree of this project if it still exists, else one with an agent working, else the focused one. */
function chooseSelected(res) {
  const ids = res.all.map((p) => p.id)
  if (S.selected && ids.indexOf(S.selected) !== -1) return S.selected
  const stored = S.selByProject[S.projectKey]
  if (stored && ids.indexOf(stored) !== -1) return stored
  const working = res.all.find((p) => p.state === 'working' || p.state === 'permission')
  if (working) return working.id
  if (ids.indexOf(res.focusedId) !== -1) return res.focusedId
  return ids.length ? ids[0] : null
}

/** Remote branches of the focused project; the chosen base is remembered per project. */
async function refreshBases() {
  const r = await req('wt.bases', {})
  S.bases = r.bases
  S.defaultBase = r.defaultBase
  S.projectKey = r.projectKey
  const stored = S.baseByProject[S.projectKey]
  S.base = stored && S.bases.indexOf(stored) !== -1 ? stored : S.defaultBase
}

/** With nothing to preview, the file list comes back. */
function closeDiff() {
  diffSeq++
  S.diff = null
  setDrawer(true)
}

// ---- diff + file contents ----

async function openDiff(wtId, section, path, quiet) {
  const seq = ++diffSeq
  if (!quiet) S.place = null // a file picked by hand starts at its first change
  if (!quiet || !S.diff) S.diff = { wtId, section, path, status: 'loading', text: '', truncated: false, workingExists: true, error: '', openError: '' }
  if (!quiet) render()
  ensureFiles()
  try {
    const res = await req('wt.diff', { workspaceId: wtId, path, section, base: S.base })
    if (seq !== diffSeq) return
    S.diff = { wtId, section, path, status: 'ok', text: res.text, truncated: res.truncated, workingExists: res.workingExists, error: '', openError: '' }
  } catch (e) {
    if (seq !== diffSeq) return
    S.diff = { wtId, section, path, status: 'error', text: '', truncated: false, workingExists: true, error: String((e && e.message) || e) }
  }
  renderPreview()
}

function fileKey(side) {
  const d = S.diff
  return d.wtId + '|' + d.section + '|' + (d.section === 'committed' ? S.base : '') + '|' + d.path + '|' + side
}

/** The mode actually shown: Preview only exists for Markdown files. */
function effMode() {
  if (S.dmode === 'preview' && !(S.diff && isMarkdown(S.diff.path))) return 'unified'
  return S.dmode
}

function neededSides() {
  const m = effMode()
  return m === 'split' ? ['before', 'after'] : m === 'current' || m === 'preview' ? ['after'] : []
}

/** Fetches whole-file contents lazily, only for the sides the chosen diff mode shows. */
function ensureFiles() {
  if (!S.diff) return
  for (const side of neededSides()) {
    const key = fileKey(side)
    if (S.files.has(key)) continue
    const entry = { status: 'loading' }
    S.files.set(key, entry)
    const d = S.diff
    req('wt.file', { workspaceId: d.wtId, path: d.path, side, section: d.section, base: S.base })
      .then((res) => {
        if (S.files.get(key) !== entry) return
        S.files.set(key, { status: 'ok', ...res })
      })
      .catch((e) => {
        if (S.files.get(key) !== entry) return
        S.files.set(key, { status: 'error', error: String((e && e.message) || e) })
      })
      .then(() => {
        if (S.diff && S.diff.wtId === d.wtId && S.diff.section === d.section && S.diff.path === d.path) renderPreview()
      })
  }
}

/** Mirror of parseHunkMarks in src/git.ts. */
function hunkMarks(diff) {
  const before = new Set()
  const after = new Set()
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
    const c = line.charAt(0)
    if (c === '+') after.add(n++)
    else if (c === '-') before.add(o++)
    else if (c === ' ') {
      o++
      n++
    } else if (line.indexOf('diff ') === 0) inHunk = false
  }
  return { before, after }
}

/**
 * Where each change starts, 1-based: { o, n } is the first removed line before and the first added
 * line after. A change with nothing on one side gets the line it sits in front of on that side.
 */
function changeStarts(diff) {
  const out = []
  let o = 0
  let n = 0
  let inHunk = false
  let inRun = false
  for (const line of diff.split('\n')) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (m) {
      o = Number(m[1])
      n = Number(m[2])
      inHunk = true
      inRun = false
      continue
    }
    if (!inHunk) continue
    const c = line.charAt(0)
    if (c === '+' || c === '-') {
      if (!inRun) out.push({ o: Math.max(o, 1), n: Math.max(n, 1) })
      inRun = true
      if (c === '+') n++
      else o++
    } else if (c === ' ') {
      o++
      n++
      inRun = false
    } else if (line.indexOf('diff ') === 0) {
      inHunk = false
      inRun = false
    }
  }
  return out
}

// ---- change navigation (Stacked, Current file) ----

/** The open file's place in the preview; a different file starts fresh. */
function viewOf(d) {
  const key = d.wtId + '|' + d.section + '|' + d.path
  if (!S.place || S.place.key !== key) S.place = { key, top: {}, blk: 0, at: -1 }
  return S.place
}

/** Scroll position that puts change `i` a third of the way down the box. */
function changeTop(box, side, starts, i) {
  const c = starts[i]
  if (!c) return 0
  const line = side === 'before' ? c.o : c.n
  return Math.max(0, (line - 1) * CODE_H - Math.round(box.clientHeight / 3))
}

function codeBoxes() {
  return Array.from($('preview').querySelectorAll('.cbox[data-side]'))
}

/** Moves every code box to the previous (-1) or next (+1) change, from where the view is now. */
function stepChange(dir) {
  const d = S.diff
  if (!d || d.status !== 'ok') return
  const starts = changeStarts(d.text)
  const boxes = codeBoxes()
  if (starts.length === 0 || boxes.length === 0) return
  const v = viewOf(d)
  // The after side leads when both are shown.
  const lead = boxes.find((b) => b.dataset.side === 'after') || boxes[0]
  const side = lead.dataset.side
  let i
  if (lead.scrollTop === v.at) {
    // Not scrolled since the last jump: go on from that change.
    i = v.blk + dir
  } else {
    // Scrolled by hand: the first change below (or last above) the line at the third of the box.
    const cur = Math.round((lead.scrollTop + Math.round(lead.clientHeight / 3)) / CODE_H) + 1
    const lineOf = (c) => (side === 'before' ? c.o : c.n)
    if (dir > 0) {
      i = starts.findIndex((c) => lineOf(c) > cur)
      if (i === -1) i = starts.length
    } else {
      i = -1
      starts.forEach((c, k) => {
        if (lineOf(c) < cur) i = k
      })
    }
  }
  if (i < 0 || i >= starts.length) {
    toast(dir > 0 ? 'No more changes below' : 'No more changes above')
    return
  }
  v.blk = i
  for (const b of boxes) {
    b.scrollTop = changeTop(b, b.dataset.side, starts, i)
    v.top[b.dataset.side] = b.scrollTop
  }
  v.at = lead.scrollTop
  const count = $('preview').querySelector('.chcount')
  if (count) count.textContent = i + 1 + ' / ' + starts.length
}

/** Previous / next change buttons with "2 / 5" between them; null when there is nothing to step through. */
function changeNav(d, mode) {
  if (d.status !== 'ok' || (mode !== 'split' && mode !== 'current')) return null
  const starts = changeStarts(d.text)
  if (starts.length === 0) return null
  const v = viewOf(d)
  if (v.blk >= starts.length) v.blk = starts.length - 1
  const nav = h('div', 'chnav')
  const btn = (ic, label, dir) => {
    const b = h('button', 'ibtn')
    b.type = 'button'
    b.title = label
    b.setAttribute('aria-label', label)
    b.append(icon(ic))
    b.addEventListener('click', () => stepChange(dir))
    return b
  }
  nav.append(
    btn(ICON.up, 'Previous change (Alt+Up)', -1),
    h('span', 'chcount', v.blk + 1 + ' / ' + starts.length),
    btn(ICON.down, 'Next change (Alt+Down)', 1)
  )
  return nav
}

// ---- syntax highlighting ----

/**
 * Splits highlight.js HTML (only <span class>, </span>, escaped text and newlines) into one
 * self-contained HTML chunk per line: open spans are closed at a line break and reopened on the next.
 */
function splitHtmlLines(html) {
  const lines = []
  const stack = []
  let cur = ''
  const re = /(<span class="[^"]*">)|(<\/span>)|(\n)|([^<\n]+)/g
  let m
  while ((m = re.exec(html))) {
    if (m[1]) {
      stack.push(m[1])
      cur += m[1]
    } else if (m[2]) {
      stack.pop()
      cur += m[2]
    } else if (m[3]) {
      lines.push(cur + '</span>'.repeat(stack.length))
      cur = stack.join('')
    } else {
      cur += m[4]
    }
  }
  lines.push(cur + '</span>'.repeat(stack.length))
  return lines
}

/** Per-line highlighted HTML for `lines`, or null when the language is unknown or the text is too big. */
function highlightLines(lines, path) {
  const lang = EXT_LANG[extOf(path)]
  if (!lang || lines.length > HL_MAX_LINES) return null
  const text = lines.join('\n')
  if (text.length > HL_MAX_CHARS) return null
  try {
    const out = splitHtmlLines(hljs.highlight(text, { language: lang, ignoreIllegals: true }).value)
    return out.length === lines.length ? out : null
  } catch (e) {
    return null
  }
}

/** Whole-file lines for one side, plus cached highlighted chunks. */
function fileLines(side, f) {
  const key = fileKey(side)
  const plain = f.text.split('\n')
  if (!S.hl.has(key)) S.hl.set(key, highlightLines(plain, S.diff.path))
  return { plain, html: S.hl.get(key) }
}

/** Unified diff lines with highlighting: each hunk's old and new sides are highlighted as a block. */
function unifiedRows(d) {
  const lines = d.text.split('\n')
  const out = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.indexOf('@@') !== 0) {
      const meta = line.indexOf('+++') === 0 || line.indexOf('---') === 0 || line.indexOf('diff ') === 0 || line.indexOf('index ') === 0
      out.push({ cls: meta || line.charAt(0) === '\\' ? 'm' : '', text: line })
      i++
      continue
    }
    let j = i + 1
    while (j < lines.length && lines[j].indexOf('@@') !== 0 && lines[j].indexOf('diff ') !== 0) j++
    const oldL = []
    const newL = []
    const refs = []
    for (let k = i + 1; k < j; k++) {
      const c = lines[k].charAt(0)
      const body = lines[k].slice(1)
      if (c === '+') {
        newL.push(body)
        refs.push({ cls: 'a', mark: '+', side: 'n', idx: newL.length - 1 })
      } else if (c === '-') {
        oldL.push(body)
        refs.push({ cls: 'd', mark: '-', side: 'o', idx: oldL.length - 1 })
      } else if (c === ' ') {
        oldL.push(body)
        newL.push(body)
        refs.push({ cls: '', mark: ' ', side: 'n', idx: newL.length - 1 })
      } else {
        refs.push({ cls: 'm', mark: '', side: '', text: lines[k] })
      }
    }
    const hn = highlightLines(newL, d.path)
    const ho = highlightLines(oldL, d.path)
    out.push({ cls: 'h', text: line })
    for (const r of refs) {
      if (!r.side) out.push({ cls: 'm', text: r.text })
      else {
        const src = r.side === 'n' ? newL : oldL
        const html = r.side === 'n' ? hn : ho
        out.push({ cls: r.cls, mark: r.mark, text: src[r.idx], html: html ? html[r.idx] : null })
      }
    }
    i = j
  }
  return out
}

// ---- tree / list items ----

function sortedFiles(files) {
  return files.slice().sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

function isDirOpen(wtId, key) {
  if (S.query.trim()) return !(S.dirShut[wtId] && S.dirShut[wtId].has(key))
  return !!(S.dirOpen[wtId] && S.dirOpen[wtId].has(key))
}

function toggleDir(wtId, key) {
  const sets = S.query.trim() ? S.dirShut : S.dirOpen
  if (!sets[wtId]) sets[wtId] = new Set()
  if (sets[wtId].has(key)) sets[wtId].delete(key)
  else sets[wtId].add(key)
}

/** Every folder key the tree can show for these files: each prefix of each file's folder. */
function allDirKeys(files) {
  const keys = new Set()
  for (const f of files) {
    const parts = f.path.split('/')
    parts.pop()
    let key = ''
    for (const p of parts) {
      key = key ? key + '/' + p : p
      keys.add(key)
    }
  }
  return keys
}

/** True when the shown worktree has folders and every one of them is open. */
function allDirsOpen() {
  const row = S.rows[0]
  if (!row) return false
  let any = false
  for (const name of ['uncommitted', 'committed']) {
    const scId = row.id + '|' + name
    for (const key of allDirKeys(row[name].files)) {
      any = true
      if (!isDirOpen(scId, key)) return false
    }
  }
  return any
}

/** Tree view: opens (or closes) every folder in both sections of the shown worktree. */
function setAllDirs(open) {
  const row = S.rows[0]
  if (!row) return
  const searching = !!S.query.trim()
  for (const name of ['uncommitted', 'committed']) {
    const scId = row.id + '|' + name
    const keys = allDirKeys(row[name].files)
    // Normal view remembers open folders; while searching all are open except the ones in dirShut.
    if (searching) S.dirShut[scId] = open ? new Set() : keys
    else S.dirOpen[scId] = open ? keys : new Set()
  }
  renderList()
  updateToolbar()
}

/** scId = "worktree|section": folder state is kept per section. */
function buildItems(scId, data) {
  const files = sortedFiles(data.files)
  if (S.view === 'list') {
    return files.map((f) => {
      const i = f.path.lastIndexOf('/')
      return { t: 'file', f, dir: i >= 0 ? f.path.slice(0, i + 1) : '', name: f.path.slice(i + 1) }
    })
  }
  const root = { dirs: new Map(), files: [], count: 0 }
  for (const f of files) {
    const parts = f.path.split('/')
    const name = parts.pop()
    let node = root
    node.count++
    for (const p of parts) {
      let c = node.dirs.get(p)
      if (!c) {
        c = { dirs: new Map(), files: [], count: 0 }
        node.dirs.set(p, c)
      }
      c.count++
      node = c
    }
    node.files.push({ f, name })
  }
  const out = []
  const walk = (node, depth, prefix) => {
    const names = Array.from(node.dirs.keys()).sort()
    for (const nm of names) {
      let cur = node.dirs.get(nm)
      let label = nm
      let key = prefix + nm
      while (cur.files.length === 0 && cur.dirs.size === 1) {
        const [n2, c2] = Array.from(cur.dirs)[0]
        label += '/' + n2
        key += '/' + n2
        cur = c2
      }
      const open = isDirOpen(scId, key)
      out.push({ t: 'dir', key, label, count: cur.count, depth, open })
      if (open) walk(cur, depth + 1, key + '/')
    }
    for (const it of node.files) out.push({ t: 'file', f: it.f, name: it.name, depth })
  }
  walk(root, 0, '')
  return out
}

// ---- rendering ----

let pending = []
let ppending = [] // preview pane: boxes to paint after they are attached
let listObs = [] // file list: size observers of the current boxes
let presizers = [] // preview pane: boxes to refit when the pane changes size

/** Both panes: the file lists on top, the preview below. */
function render() {
  renderList()
  renderPreview()
}

function renderList() {
  const pane = $('pane-top')
  const root = $('content')
  const y = pane.scrollTop
  pending = []
  for (const ro of listObs) ro.disconnect()
  listObs = []
  root.replaceChildren()
  const msg = (t) => root.append(h('div', 'msg', t))
  if (S.paused) {
    const box = h('div', 'paused')
    const on = h('button', 'retry', 'Turn on')
    on.type = 'button'
    on.addEventListener('click', () => setPaused(false))
    box.append(
      h('div', 'ptitle', 'Off for ' + (S.project || 'this project')),
      h('div', 'pnote', 'Tree Finder runs no git here until you turn it on.'),
      on
    )
    root.append(box)
    return
  }
  if (S.fresh || !S.loaded) {
    root.append(skeletonSection('uncommitted'), skeletonSection('committed'))
    return
  }
  if (S.error && S.rows.length === 0) {
    // Failed load: the error once, in the uncommitted section, with a way to try again.
    const sec = h('div', 'section')
    const head = h('div', 'chead static')
    head.append(h('span', 'ctitle', 'Uncommitted'))
    const card = h('div', 'card')
    const retry = h('button', 'retry', 'Retry')
    retry.type = 'button'
    retry.addEventListener('click', () => void load(false))
    card.append(h('div', 'warn', S.error), retry)
    sec.append(head, card)
    root.append(sec)
    return
  }
  if (S.error) root.append(h('div', 'warn', S.error))
  if (S.all.length === 0) {
    if (!S.error) msg('No worktrees')
    return
  }
  if (S.rows.length === 0) {
    if (!S.error) msg(S.query.trim() ? 'No matching files' : 'No worktrees')
    return
  }
  const row = S.rows[0]
  root.append(sectionCard(row, 'uncommitted'), sectionCard(row, 'committed'))
  fitBoxes()
  for (const fn of pending) fn()
  pane.scrollTop = y
}

/**
 * Open file boxes share the drawer height left after the titles: each starts at a few rows, then the
 * room is handed out evenly, a box never getting more than its rows need. Past that the drawer scrolls.
 */
function fitBoxes() {
  const pane = $('pane-top')
  const boxes = Array.from(pane.querySelectorAll('.vbox'))
  if (boxes.length === 0) return
  const want = boxes.map((b) => Number(b.dataset.rows) * ROW_H)
  const size = want.map((w) => Math.min(MIN_ROWS * ROW_H, w))
  boxes.forEach((b, i) => (b.style.height = size[i] + 'px'))
  let room = pane.clientHeight - $('content').getBoundingClientRect().height
  let open = boxes.map((_, i) => i).filter((i) => want[i] > size[i])
  while (room >= 1 && open.length) {
    const share = Math.floor(room / open.length) || room
    for (const i of open) {
      const give = Math.min(share, want[i] - size[i], room)
      size[i] += give
      room -= give
    }
    open = open.filter((i) => want[i] > size[i])
  }
  boxes.forEach((b, i) => (b.style.height = size[i] + 'px'))
}

/** The preview pane: path and mode bar on top, the file or diff filling the rest. */
function renderPreview() {
  const root = $('preview')
  ppending = []
  presizers = []
  root.replaceChildren()
  if (!S.diff) {
    root.append(h('div', 'pempty', S.paused ? 'Off for this project' : 'Select a file to preview'))
    return
  }
  root.append(diffSection())
  for (const fn of ppending) fn()
}

/** "Committed vs <base>", the branch set like inline code. */
function committedTitle(cls, base) {
  const t = h('span', cls, base ? 'Committed vs ' : 'Committed')
  if (base) t.append(h('code', 'bref', base))
  return t
}

function badge() {
  return h('span', 'badge', 'main')
}

function plural(n, one, many) {
  return fmt(n) + ' ' + (n === 1 ? one : many)
}

/** Placeholder section while a fresh load runs: spinner instead of the count, shimmer bars instead of files. */
function skeletonSection(name) {
  const sec = h('div', 'section')
  const head = h('div', 'chead static')
  head.setAttribute('aria-busy', 'true')
  head.append(
    name === 'uncommitted' ? h('span', 'ctitle', 'Uncommitted') : committedTitle('ctitle', S.base),
    h('span', 'spinner')
  )
  const card = h('div', 'card')
  const widths = [72, 55, 82, 46]
  for (const w of widths) {
    const r = h('div', 'skrow')
    r.append(h('span', 'skbar sk-ic'), Object.assign(h('span', 'skbar'), { style: 'width:' + w + '%' }))
    card.append(r)
  }
  card.setAttribute('aria-hidden', 'true')
  sec.append(head, card)
  return sec
}

/** One section: title above a box that holds only the files; the diff shows in the preview pane. */
function sectionCard(row, name) {
  const data = row[name]
  const searching = !!S.query.trim()
  const count = searching ? fmt(data.matched) + ' of ' + plural(data.total, 'file', 'files') : plural(data.total, 'file', 'files')
  // Title sits above the box; the box holds only the files and the diff.
  const sec = h('div', 'section')
  const card = h('div', 'card')
  const head = h('button', 'chead')
  head.type = 'button'
  // Empty sections start collapsed; errors stay open; a search opens only the sections with matches.
  const empty = name === 'uncommitted' ? data.total === 0 : !data.base || data.ahead === 0 || data.total === 0
  const key = row.id + '|' + name
  let open
  if (data.error) open = true
  else if (searching) open = data.matched > 0
  else open = S.secOpen[key] !== undefined ? S.secOpen[key] : !empty
  head.setAttribute('aria-expanded', open ? 'true' : 'false')
  head.append(icon(ICON.chev, 'chev' + (open ? ' open' : '')))
  head.addEventListener('click', () => {
    if (data.error || searching) return
    S.secOpen[key] = !open
    renderList()
  })
  if (name === 'uncommitted') {
    head.append(h('span', 'ctitle', 'Uncommitted'), h('span', 'ccount', count))
  } else if (!data.base) {
    head.append(h('span', 'ctitle', 'Committed'))
  } else {
    head.append(
      committedTitle('ctitle', data.base),
      h('span', 'ccount', data.ahead === 0 ? '0 commits' : count + ' · ' + plural(data.ahead, 'commit', 'commits'))
    )
  }
  sec.append(head)
  if (!open) return sec
  sec.append(card)
  if (data.error) card.append(h('div', 'warn', data.error))
  else if (name === 'committed' && !data.base) card.append(h('div', 'empty', 'No base branch'))
  else if (name === 'committed' && data.ahead === 0) card.append(h('div', 'empty', 'No commits ahead of ' + data.base))
  else if (data.total === 0) card.append(h('div', 'empty', 'No changes'))
  else if (data.files.length === 0) card.append(h('div', 'empty', 'No matching files'))
  else card.append(fileBox(row, name))
  return sec
}

function fileBox(row, secName) {
  const scId = row.id + '|' + secName
  const items = buildItems(scId, row[secName])
  const box = h('div', 'vbox')
  const space = h('div', 'vspace')
  space.style.height = items.length * ROW_H + 'px'
  // fitBoxes sizes the box to its share of the drawer.
  box.dataset.rows = String(items.length)
  box.style.height = Math.min(MIN_ROWS, items.length) * ROW_H + 'px'
  box.append(space)
  let lo = -1
  let hi = -1
  const paint = () => {
    const top = box.scrollTop
    const start = Math.max(0, Math.floor(top / ROW_H) - OVERSCAN)
    const end = Math.min(items.length, Math.ceil((top + box.clientHeight) / ROW_H) + OVERSCAN)
    if (start === lo && end === hi) return
    lo = start
    hi = end
    const frag = document.createDocumentFragment()
    for (let i = start; i < end; i++) frag.append(itemRow(row, secName, items[i], i))
    space.replaceChildren(frag)
  }
  let raf = 0
  box.addEventListener('scroll', () => {
    S.scroll[scId] = box.scrollTop
    if (!raf)
      raf = requestAnimationFrame(() => {
        raf = 0
        paint()
      })
  })
  box.addEventListener('click', (e) => {
    const r = e.target.closest('.row')
    if (!r) return
    const it = items[Number(r.dataset.i)]
    if (!it) return
    if (it.t === 'dir') {
      toggleDir(scId, it.key)
      render()
      updateToolbar()
    } else {
      if (!(S.diff && S.diff.wtId === row.id && S.diff.section === secName && S.diff.path === it.f.path)) {
        void openDiff(row.id, secName, it.f.path, false)
      }
    }
  })
  pending.push(() => {
    box.scrollTop = S.scroll[scId] || 0
    paint()
    // The drawer's height decides how tall the box ends up: paint again when it changes.
    const ro = new ResizeObserver(() => paint())
    ro.observe(box)
    listObs.push(ro)
  })
  return box
}

function itemRow(row, secName, it, i) {
  const r = h('div', 'row')
  r.dataset.i = String(i)
  r.style.top = i * ROW_H + 'px'
  if (it.t === 'dir') {
    r.classList.add('dirrow')
    r.style.paddingLeft = 8 + it.depth * 12 + 'px'
    r.title = it.key
    r.append(icon(ICON.chev, 'chev' + (it.open ? ' open' : '')), h('span', 'dname', it.label), h('span', 'cnt', String(it.count)))
    return r
  }
  const f = it.f
  if (S.diff && S.diff.wtId === row.id && S.diff.section === secName && S.diff.path === f.path) r.classList.add('sel')
  r.title = f.path
  if (S.view === 'tree') r.style.paddingLeft = 8 + it.depth * 12 + 'px'
  const letter = LETTER[f.code] || f.code
  r.append(h('span', 'code ' + letter, letter))
  if (S.view === 'tree') {
    r.append(h('span', 'tfn', it.name))
  } else {
    const p = h('span', 'path')
    if (it.dir) p.append(h('span', 'dir', it.dir))
    p.append(h('span', 'fn', it.name))
    r.append(p)
  }
  if (f.added > 0) r.append(h('span', 'num add', '+' + fmt(f.added)))
  if (f.deleted > 0) r.append(h('span', 'num del', '−' + fmt(f.deleted)))
  return r
}

// ---- diff section ----

function diffSection() {
  const d = S.diff
  const mode = effMode()
  const sec = h('div', 'diff')
  // Row 1: which file, and from which section.
  const phead = h('div', 'phead')
  const full = absPath(d.wtId, d.path)
  const slash = Math.max(full.lastIndexOf('/'), full.lastIndexOf('\\'))
  const pfile = h('span', 'pfile')
  pfile.title = full
  const pdir = slash >= 0 ? h('span', 'dir', full.slice(0, slash + 1)) : null
  if (pdir) pfile.append(pdir)
  pfile.append(h('span', 'fn', full.slice(slash + 1)))
  // One click selects the folder part only (the copy button copies the whole path); no drag, and
  // double/triple clicks do not spread past it.
  pfile.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    const range = document.createRange()
    range.selectNodeContents(pdir || pfile)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
  })
  const cp = h('button', 'ibtn pcopy')
  cp.type = 'button'
  cp.title = 'Copy path'
  cp.setAttribute('aria-label', 'Copy path')
  cp.append(icon(ICON.copy))
  cp.addEventListener('click', () => void copyText(full))
  phead.append(pfile, cp, d.section === 'committed' ? committedTitle('psec', S.base) : h('span', 'psec', 'Uncommitted'))
  sec.append(phead)
  // Row 2: modes, Open, close.
  const bar = h('div', 'dbar')
  // Two groups: what changed (Unified/Stacked) vs read the file (Current file/Preview).
  const changeModes = [
    ['unified', 'Unified'],
    ['split', 'Stacked']
  ]
  const fileModes = [['current', 'Current file']]
  if (isMarkdown(d.path)) fileModes.push(['preview', 'Preview'])
  const group = (modes, label) => {
    const seg = h('div', 'seg')
    seg.setAttribute('role', 'group')
    seg.setAttribute('aria-label', label)
    for (const [v, text] of modes) {
      const b = h('button', v === mode ? 'on' : '', text)
      b.type = 'button'
      b.setAttribute('aria-pressed', v === mode ? 'true' : 'false')
      if (v === 'current' && d.section === 'committed') b.title = 'File at HEAD'
      b.addEventListener('click', () => {
        if (mode === v) return
        S.dmode = v
        void save('dmode', v)
        ensureFiles()
        renderPreview()
      })
      seg.append(b)
    }
    return seg
  }
  const right = h('div', 'dright')
  if (d.status === 'ok' && d.workingExists) {
    const show = h('button', 'ibtn')
    show.type = 'button'
    show.title = 'Show in file explorer'
    show.setAttribute('aria-label', 'Show in file explorer')
    show.append(icon(ICON.folder))
    show.addEventListener('click', () => void openFile(d, true))
    right.append(show)
    const open = h('button', 'ibtn')
    open.type = 'button'
    open.title = 'Open in default app'
    open.setAttribute('aria-label', 'Open in default app')
    open.append(icon(ICON.open))
    open.addEventListener('click', () => void openFile(d, false))
    right.append(open)
  }
  const x = h('button', 'ibtn')
  x.type = 'button'
  x.title = 'Close · ' + d.path
  x.setAttribute('aria-label', 'Close diff')
  x.append(icon(ICON.close))
  x.addEventListener('click', () => {
    closeDiff()
    render()
  })
  right.append(x)
  bar.append(group(changeModes, 'Changes'), group(fileModes, 'File'))
  const nav = changeNav(d, mode)
  if (nav) bar.append(nav)
  bar.append(right)
  sec.append(bar)
  if (d.openError) sec.append(h('div', 'warn', d.openError))
  const body = h('div', 'pbody')
  sec.append(body)

  if (d.status === 'loading') {
    body.append(h('div', 'dmsg', 'Loading…'))
    return sec
  }
  if (d.status === 'error') {
    body.append(h('div', 'warn', d.error))
    return sec
  }
  if (mode === 'unified') {
    body.append(unifiedBody(d))
    return sec
  }
  if (mode === 'preview') {
    body.append(previewBody())
    return sec
  }
  const marks = hunkMarks(d.text)
  if (mode === 'split') {
    body.append(sideBox('Before', 'before', marks.before, 'd'), sideBox('After', 'after', marks.after, 'a'))
  } else {
    body.append(sideBox('', 'after', marks.after, 'a'))
  }
  return sec
}

/** Clipboard API first; the frame may not allow it, so fall back to a selected textarea and copy. */
async function copyText(text) {
  let ok = false
  try {
    await navigator.clipboard.writeText(text)
    ok = true
  } catch (e) {
    const ta = h('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.cssText = 'position:fixed;left:-9999px;top:0'
    document.body.append(ta)
    ta.select()
    try {
      ok = document.execCommand('copy')
    } catch (e2) {
      ok = false
    }
    ta.remove()
  }
  toast(ok ? 'Path copied' : 'Could not copy: click the path to select it')
}

async function openFile(d, reveal) {
  d.openError = ''
  try {
    const res = await req('wt.openFile', { workspaceId: d.wtId, path: d.path, reveal: reveal || undefined })
    if (!res.opened) d.openError = res.error || 'Could not open the file'
  } catch (e) {
    d.openError = String((e && e.message) || e)
  }
  if (S.diff === d) renderPreview()
}

function unifiedBody(d) {
  const wrap = h('div', 'ufill')
  const body = h('div', 'dbody')
  const lines = h('div', 'dlines')
  const frag = document.createDocumentFragment()
  if (d.text === '') frag.append(h('div', 'dl m', 'No changes'))
  for (const r of unifiedRows(d)) {
    const el = h('div', 'dl' + (r.cls ? ' ' + r.cls : ''))
    if (r.mark !== undefined) {
      if (r.html != null) {
        el.append(r.mark)
        const span = h('span', 'hl')
        span.innerHTML = r.html // highlight.js output: text is escaped
        el.append(span)
      } else {
        el.textContent = r.mark + r.text
      }
    } else {
      el.textContent = r.text === '' ? ' ' : r.text
    }
    frag.append(el)
  }
  lines.append(frag)
  body.append(lines)
  wrap.append(body)
  if (d.truncated) wrap.append(h('div', 'dnote', 'Only the first 2,000 lines are shown'))
  return wrap
}

/** Loads a whole-file side into a state: returns { f } when ready, or { el } with a message to show. */
function sideState(side) {
  const f = S.files.get(fileKey(side))
  if (!f || f.status === 'loading') return { el: h('div', 'dmsg', 'Loading…') }
  if (f.status === 'error') return { el: h('div', 'warn', f.error) }
  if (f.binary) return { el: h('div', 'dmsg', 'Binary file') }
  if (f.missing) return { el: h('div', 'dmsg', side === 'before' ? 'New file' : 'File was deleted') }
  return { f }
}

function sideBox(title, side, marks, kind) {
  const wrap = h('div', 'side')
  if (title) wrap.append(h('div', 'stitle', title))
  const st = sideState(side)
  if (st.el) {
    wrap.append(st.el)
    return wrap
  }
  const { plain, html } = fileLines(side, st.f)
  wrap.append(codeBox(plain, html, marks, kind, side))
  if (st.f.truncated) wrap.append(h('div', 'dnote', 'Only the first 5,000 lines are shown'))
  return wrap
}

/**
 * Code view with line numbers, virtualized with a fixed row height, filling its container; long lines
 * scroll sideways. It opens where the file was left, or at the current change.
 */
function codeBox(plain, html, marks, kind, side) {
  const n = plain.length
  const box = h('div', 'cbox')
  box.dataset.side = side
  const digits = String(n).length
  const line = (i) => {
    const r = h('div', 'cl' + (marks.has(i + 1) ? ' ' + kind : ''))
    const ln = h('span', 'ln', String(i + 1))
    ln.style.minWidth = digits + 2 + 'ch'
    const ct = h('span', 'ct')
    if (html) ct.innerHTML = html[i] === '' ? ' ' : html[i] // highlight.js output: text is escaped
    else ct.textContent = plain[i] === '' ? ' ' : plain[i]
    r.append(ln, ct)
    return r
  }
  const space = h('div', 'cspace')
  space.style.height = n * CODE_H + 'px'
  const inner = h('div', 'cinner')
  space.append(inner)
  box.append(space)
  let lo = -1
  let hi = -1
  const paint = () => {
    const top = box.scrollTop
    const start = Math.max(0, Math.floor(top / CODE_H) - OVERSCAN)
    const end = Math.min(n, Math.ceil((top + box.clientHeight) / CODE_H) + OVERSCAN)
    if (start === lo && end === hi) return
    lo = start
    hi = end
    inner.style.top = start * CODE_H + 'px'
    const frag = document.createDocumentFragment()
    for (let i = start; i < end; i++) frag.append(line(i))
    inner.replaceChildren(frag)
  }
  let raf = 0
  box.addEventListener('scroll', () => {
    if (S.diff) viewOf(S.diff).top[side] = box.scrollTop
    if (!raf)
      raf = requestAnimationFrame(() => {
        raf = 0
        paint()
      })
  })
  // The box fills its pane (CSS); repaint when the pane is resized.
  ppending.push(() => {
    const d = S.diff
    if (d && d.status === 'ok') {
      const v = viewOf(d)
      const starts = changeStarts(d.text)
      if (v.top[side] != null) {
        box.scrollTop = v.top[side]
      } else {
        box.scrollTop = changeTop(box, side, starts, Math.min(v.blk, starts.length - 1))
        v.top[side] = box.scrollTop
        if (side === 'after' || v.at === -1) v.at = box.scrollTop
      }
    }
    paint()
  })
  presizers.push(() => {
    lo = -1
    paint()
  })
  return box
}

// ---- Markdown preview ----

function previewBody() {
  const wrap = h('div', 'side')
  const st = sideState('after')
  if (st.el) {
    wrap.append(st.el)
    return wrap
  }
  const md = h('div', 'md')
  const dirty = marked.parse(st.f.text, { gfm: true, async: false })
  const clean = DOMPurify.sanitize(dirty, { USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select'] })
  const tpl = document.createElement('template')
  tpl.innerHTML = clean
  // No network: images become their alt text. Links never navigate the frame.
  for (const img of Array.from(tpl.content.querySelectorAll('img'))) {
    const alt = img.getAttribute('alt') || ''
    img.replaceWith(h('span', 'imgalt', alt))
  }
  for (const a of Array.from(tpl.content.querySelectorAll('a'))) {
    const href = a.getAttribute('href') || ''
    a.removeAttribute('href')
    a.removeAttribute('target')
    if (/^https?:\/\//i.test(href)) {
      a.dataset.href = href
      a.title = href
      a.classList.add('ext')
    }
  }
  md.append(tpl.content)
  md.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[data-href]')
    if (!a) return
    e.preventDefault()
    orca.host.call('shell.openExternal', { url: a.dataset.href }).catch(() => undefined)
  })
  wrap.append(md)
  if (st.f.truncated) wrap.append(h('div', 'dnote', 'Only the first 5,000 lines are shown'))
  return wrap
}

// ---- toolbar / picker ----

function updateToolbar() {
  // Shows the icon of the view a click switches to.
  const vb = $('btn-view')
  const next = S.view === 'list' ? 'tree' : 'list'
  const label = next === 'tree' ? 'View as tree' : 'View as list'
  vb.title = label
  vb.setAttribute('aria-label', label)
  vb.replaceChildren(icon(next === 'tree' ? ICON.tree : ICON.list))
  const lb = $('btn-list')
  const ll = S.drawerOpen ? 'Hide file list' : 'Show file list'
  lb.title = ll
  lb.setAttribute('aria-label', ll)
  lb.setAttribute('aria-expanded', S.drawerOpen ? 'true' : 'false')
  lb.classList.toggle('on', S.drawerOpen)
  const sel = $('base')
  const opts = S.bases.length ? S.bases : ['']
  if (sel.dataset.sig !== opts.join('|')) {
    sel.dataset.sig = opts.join('|')
    sel.replaceChildren(
      ...opts.map((b) => {
        const o = document.createElement('option')
        o.value = b
        o.textContent = b || 'none'
        return o
      })
    )
  }
  sel.value = S.base || ''
  sel.disabled = S.bases.length === 0
  $('btn-refresh').classList.toggle('busy', S.fresh)
  $('btn-refresh').disabled = S.fresh || S.paused
  if (S.paused) sel.disabled = true
  $('search').disabled = S.paused
  $('btn-view').disabled = S.paused
  // Like the view button: shows the icon of what a click does (open all, or close all when all are open).
  const fb = $('btn-fold')
  fb.hidden = S.view !== 'tree'
  fb.disabled = S.paused
  const allOpen = allDirsOpen()
  const fl = allOpen ? 'Collapse all folders' : 'Expand all folders'
  fb.title = fl
  fb.setAttribute('aria-label', fl)
  if (fb.dataset.state !== String(allOpen)) {
    fb.dataset.state = String(allOpen)
    fb.replaceChildren(icon(allOpen ? ICON.collapseAll : ICON.expandAll))
  }
  const pw = $('btn-power')
  const pl = S.paused ? 'Turn on for this project' : 'Turn off for this project'
  pw.title = pl
  pw.setAttribute('aria-label', pl)
  pw.setAttribute('aria-pressed', S.paused ? 'true' : 'false')
  pw.classList.toggle('off', S.paused)
  pw.disabled = !S.projectKey
  // The title is the target worktree; before one is known it shows the project, muted.
  const pick = $('btn-pick')
  pick.classList.toggle('on', S.pickerOpen)
  const cur = S.all.find((p) => p.id === S.selected)
  const row = S.rows.find((r) => r.id === S.selected)
  const nm = pick.querySelector('.tname')
  // Folder name as the title, the branch small beside it (left out when it is the same text).
  nm.textContent = cur ? cur.folder || cur.branch : S.project || 'Worktrees'
  nm.classList.toggle('muted', !cur)
  const br = pick.querySelector('.tbranch')
  br.textContent = cur && cur.branch && cur.branch !== cur.folder ? cur.branch : ''
  br.hidden = !br.textContent
  const tb = pick.querySelector('.tbadge')
  tb.replaceChildren(...(cur && cur.isMain ? [badge()] : []))
  pick.title = (S.project || 'Worktree') + (cur ? ' · ' + cur.branch : '') + (row ? ' · ' + row.path : '')
  pick.setAttribute('aria-label', 'Select worktree')
}

function renderPicker() {
  const pop = $('popover')
  pop.hidden = !S.pickerOpen
  if (!S.pickerOpen) return
  const frag = document.createDocumentFragment()
  if (S.all.length === 0) {
    frag.append(h('div', 'popmsg', S.error ? 'Could not load worktrees' : 'Loading worktrees…'))
    pop.replaceChildren(frag)
    return
  }
  for (const p of S.all) {
    const on = p.id === S.selected
    const opt = h('button', 'opt' + (on ? ' on' : ''))
    opt.type = 'button'
    opt.setAttribute('role', 'radio')
    opt.setAttribute('aria-checked', on ? 'true' : 'false')
    const nm = h('span', 'nm', p.folder || p.branch)
    if (p.branch && p.branch !== p.folder) nm.append(h('span', 'nbr', p.branch))
    opt.append(h('span', 'tick', on ? '\u2713' : ''), nm)
    if (p.isMain) opt.append(badge())
    if (p.state === 'working' || p.state === 'permission') {
      const dot = h('span', 'dot')
      dot.title = 'Agent working'
      opt.append(dot)
    }
    opt.addEventListener('click', () => {
      setPicker(false)
      if (p.id === S.selected) return
      S.selected = p.id
      S.selByProject[S.projectKey] = p.id
      void save('selected', S.selByProject)
      closeDiff()
      renderPreview()
      void load(false)
    })
    frag.append(opt)
  }
  pop.replaceChildren(frag)
}

function setPicker(open) {
  S.pickerOpen = open
  renderPicker()
  updateToolbar()
}

// ---- font sizes and zoom ----

/**
 * UI sizes are 13px / 12px, code uses the editor font Orca reports (13px when it does not); the zoom
 * multiplies all of them. Row heights derive from them, so every list is redrawn on a change.
 */
function applySizes() {
  const z = S.zoom
  const t = S.typo
  const code = (t && t.fontSize > 0 ? t.fontSize : BASE.code) * z
  let lh = Math.round(code * 1.5)
  if (t && t.lineHeight > 0) lh = Math.round(t.lineHeight > 4 ? t.lineHeight * z : t.lineHeight * code)
  const fs = BASE.fs * z
  ROW_H = Math.round(fs * 1.85)
  CODE_H = Math.max(Math.ceil(code), lh)
  const st = document.documentElement.style
  st.setProperty('--fs', fs.toFixed(2) + 'px')
  st.setProperty('--fs-sm', (BASE.sm * z).toFixed(2) + 'px')
  st.setProperty('--fs-code', code.toFixed(2) + 'px')
  st.setProperty('--lh-code', CODE_H + 'px')
  st.setProperty('--row-h', ROW_H + 'px')
  if (t && t.cssFontFamily) st.setProperty('--font-code', t.cssFontFamily + ', ui-monospace, Consolas, monospace')
  else st.removeProperty('--font-code')
  render()
  applyDrawer()
}

let toastTimer = 0

function toast(text) {
  let el = $('toast')
  if (!el) {
    el = h('div', 'toast')
    el.id = 'toast'
    document.body.append(el)
  }
  el.textContent = text
  el.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('show'), 1000)
}

function setZoom(z) {
  if (z === S.zoom) {
    toast('Zoom ' + Math.round(z * 100) + '%')
    return
  }
  S.zoom = z
  void save('zoom', z)
  applySizes()
  toast('Zoom ' + Math.round(z * 100) + '%')
}

function stepZoom(dir) {
  const i = ZOOMS.indexOf(S.zoom)
  const next = Math.max(0, Math.min(ZOOMS.length - 1, (i === -1 ? ZOOMS.indexOf(1) : i) + dir))
  setZoom(ZOOMS[next])
}

function initZoom() {
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    if (e.key === '=' || e.key === '+' || e.code === 'NumpadAdd') stepZoom(1)
    else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') stepZoom(-1)
    else if (e.key === '0' || e.code === 'Numpad0') setZoom(1)
    else return
    e.preventDefault()
  })
  document.addEventListener(
    'wheel',
    (e) => {
      if (!(e.ctrlKey || e.metaKey)) return
      e.preventDefault()
      if (e.deltaY !== 0) stepZoom(e.deltaY < 0 ? 1 : -1)
    },
    { passive: false }
  )
}

/** Follows the editor's font (size, family, line height) and its changes. */
async function initTypography() {
  try {
    if (orca.host.has('editor.readTypography')) {
      S.typo = await orca.host.call('editor.readTypography', {})
      applySizes()
    }
  } catch (e) {
    /* keep the 13px fallback */
  }
  try {
    orca.on('editor.typography.changed', (t) => {
      S.typo = t
      applySizes()
    })
  } catch (e) {
    /* no live updates with this host */
  }
}

// ---- file list drawer ----

/** Shows or hides the sidebar. Not stored: the panel starts with no file open, so with the list. */
function setDrawer(open) {
  if (S.drawerOpen === open) return
  S.drawerOpen = open
  $('split').classList.toggle('open', open)
  updateToolbar()
  applyDrawer()
}

/** Widest the sidebar may be in a split this wide: SIDE_MAX, or less so the preview keeps room. */
function sideMax(w) {
  return Math.max(SIDE_MIN, Math.min(SIDE_MAX, Math.round(w * SIDE_SHARE)))
}

/** Sidebar width: the chosen px, kept between SIDE_MIN and sideMax. */
function applyDrawer() {
  const w = $('split').clientWidth
  if (w <= 0) return
  const max = sideMax(w)
  const px = Math.max(SIDE_MIN, Math.min(max, Math.round(S.sideW)))
  $('drawer').style.width = px + 'px'
  const dv = $('divider')
  dv.setAttribute('aria-valuemin', String(SIDE_MIN))
  dv.setAttribute('aria-valuemax', String(max))
  dv.setAttribute('aria-valuenow', String(px))
}

function setDrawerW(px, persist) {
  const w = $('split').clientWidth
  S.sideW = Math.max(SIDE_MIN, Math.min(w > 0 ? sideMax(w) : SIDE_MAX, Math.round(px)))
  applyDrawer()
  if (persist) void save('sidebar', S.sideW)
}

function initDrawer() {
  const sp = $('split')
  const dv = $('divider')
  let dragging = false
  sp.classList.toggle('open', S.drawerOpen)
  dv.addEventListener('pointerdown', (e) => {
    dragging = true
    dv.classList.add('drag')
    dv.setPointerCapture(e.pointerId)
    e.preventDefault()
  })
  dv.addEventListener('pointermove', (e) => {
    const w = sp.clientWidth
    if (!dragging || w <= 0) return
    setDrawerW(e.clientX - sp.getBoundingClientRect().left, false)
  })
  const end = () => {
    if (!dragging) return
    dragging = false
    dv.classList.remove('drag')
    void save('sidebar', S.sideW)
  }
  dv.addEventListener('pointerup', end)
  dv.addEventListener('pointercancel', end)
  dv.addEventListener('dblclick', () => setDrawerW(SIDE_DEFAULT, true))
  dv.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const w = sp.clientWidth
    if (w <= 0) return
    const cur = $('drawer').offsetWidth
    setDrawerW(cur + (e.key === 'ArrowLeft' ? -16 : 16), true)
  })
  // Sizes follow the frame: refit the drawer and repaint the preview boxes.
  new ResizeObserver(() => applyDrawer()).observe(sp)
  new ResizeObserver(() => fitBoxes()).observe($('pane-top'))
  new ResizeObserver(() => {
    for (const fn of presizers) fn()
  }).observe($('preview'))
}

// ---- wiring ----

function init() {
  $('btn-pick').append(h('span', 'tname', ''), h('span', 'tbranch', ''), h('span', 'tbadge'), icon(ICON.down, 'pdown'))
  $('btn-refresh').append(icon(ICON.refresh))
  $('btn-list').append(icon(ICON.panel))
  $('btn-power').append(icon(ICON.power))
  $('btn-power').addEventListener('click', () => setPaused(!S.paused))
  $('btn-list').addEventListener('click', () => setDrawer(!S.drawerOpen))
  $('btn-fold').addEventListener('click', () => setAllDirs(!allDirsOpen()))
  $('btn-view').addEventListener('click', () => {
    S.view = S.view === 'list' ? 'tree' : 'list'
    void save('view', S.view)
    updateToolbar()
    render()
  })
  $('base').addEventListener('change', (e) => {
    const v = e.target.value
    if (!v || v === S.base) return
    S.baseByProject[S.projectKey] = v
    void save('bases', S.baseByProject)
    closeDiff()
    renderPreview()
    void load(false)
  })
  $('btn-pick').addEventListener('click', () => {
    if (!S.paused) setPicker(!S.pickerOpen)
  })
  $('btn-refresh').addEventListener('click', () => void load(false))
  $('search').addEventListener('input', (e) => {
    S.query = e.target.value
    closeDiff()
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => void load(true), 120)
  })
  initDrawer()
  initZoom()
  document.addEventListener('mousedown', (e) => {
    if (S.pickerOpen && !$('pickwrap').contains(e.target)) setPicker(false)
  })
  window.addEventListener('blur', () => {
    if (S.pickerOpen) setPicker(false)
  })
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    if (S.pickerOpen) setPicker(false)
  })
  // Alt+Up / Alt+Down: previous / next change in Stacked and Current file.
  document.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    if (codeBoxes().length === 0) return
    e.preventDefault()
    stepChange(e.key === 'ArrowDown' ? 1 : -1)
  })
}

let stale = false // something changed while the panel was out of sight

/** Hidden tab or window, or a frame with no size (Orca hid the panel). */
function panelVisible() {
  return !document.hidden && window.innerWidth > 0 && window.innerHeight > 0
}

function onShown() {
  if (!stale || !panelVisible()) return
  stale = false
  void load(false)
}

async function start() {
  init()
  document.addEventListener('visibilitychange', onShown)
  window.addEventListener('resize', onShown)
  await restore()
  applySizes()
  updateToolbar()
  void initTypography()
  await load(false)
  if (!orca.host.has('events.subscribe')) return
  try {
    let lastFocus = null
    orca.on('workspace.changed', (ev) => {
      const ctx = ev && ev.context
      const focus = ctx ? ctx.workspaceId || '' : ''
      // Terminals opened, closed or renamed (same focus) change no file: nothing to do.
      if (focus === lastFocus) return
      const first = lastFocus === null // each subscriber first gets the current context
      lastFocus = focus
      if (first || !focus) return
      // Another worktree of the project already shown: the panel shows the worktree picked in it.
      if (S.all.some((p) => p.id === focus)) {
        for (const p of S.all) p.isFocused = p.id === focus
        return
      }
      // Another project: its worktrees, bases and files.
      scheduleLoad()
    })
  } catch (e) {
    /* no workspace events with these capabilities */
  }
  try {
    orca.on('agent.status.changed', onAgentStatus)
  } catch (e) {
    /* no agent events (agent:read not granted): refresh stays manual for agent work */
  }
}

/** Refreshes 300 ms after the last trigger; out of sight, once when the panel shows again. */
function scheduleLoad() {
  clearTimeout(changedTimer)
  if (!panelVisible()) {
    stale = true
    return
  }
  changedTimer = setTimeout(() => void load(false), 300)
}

const paneState = new Map() // agent pane -> { ws, state }

/** The state the picker dot uses for a worktree, from its agents' panes. */
function worktreeAgentState(ws) {
  let st = 'done'
  for (const v of paneState.values()) {
    if (v.ws !== ws) continue
    if (v.state === 'working') return 'working'
    if (v.state === 'blocked' || v.state === 'waiting') st = 'permission'
  }
  return st
}

/**
 * An agent stopping (working -> done, or blocked/waiting for a person) in the shown worktree is when
 * its files settle: refresh then. Other worktrees of the project only get their picker dot updated.
 */
function onAgentStatus(ev) {
  if (!ev || !ev.paneKey) return
  const ws = ev.workspaceListId || ev.workspaceId || ''
  const prev = paneState.get(ev.paneKey)
  const pick = S.all.find((p) => p.id === ws)
  // A pane seen for the first time: the worktree's state from the last load says whether it was working.
  const wasWorking = prev ? prev.state === 'working' : !!(pick && pick.state === 'working')
  paneState.set(ev.paneKey, { ws, state: ev.state })
  if (pick) {
    pick.state = worktreeAgentState(ws)
    if (S.pickerOpen) renderPicker()
  }
  if (ws && ws === S.selected && !S.paused && wasWorking && ev.state !== 'working') scheduleLoad()
}

void start()
