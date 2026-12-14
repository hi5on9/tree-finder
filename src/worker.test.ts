// Runs src/worker.ts's activate(orca) with the orca object Orca passes, over a mock host.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

function workspace(id, projectId, state, hostId = 'local') {
  return {
    id,
    kind: 'worktree',
    name: id,
    project: 'p',
    projectId,
    path: 'Z:/does/not/exist/' + id,
    branch: 'b-' + id,
    hostId,
    status: { state, unread: false, terminalCount: 0, lastActivityAt: null }
  }
}

function hostWith(workspaces, focused) {
  return mockHost({
    results: {
      'workspace.list': { workspaces, truncated: false },
      'workspace.readContext': { workspaceId: focused, branch: 'x', displayName: 'x', terminals: [] }
    }
  })
}

test('lists only local worktrees of the focused project; a failing one gets an error row', async () => {
  const host = hostWith(
    [
      workspace('focus', 'p1', 'active'),
      workspace('other', 'p1', 'working'),
      workspace('elsewhere', 'p2', 'working'),
      workspace('remote', 'p1', 'working', 'ssh:box'),
      { ...workspace('folder', 'p1', 'active'), kind: 'folder' }
    ],
    'focus'
  )
  const worker = await mountWorker(main, { host })
  // No selection: nothing is scanned (no git), the picker list still comes back.
  const idle = await worker.request('wt.list', {})
  assert.equal(idle.focusedId, 'focus')
  assert.equal(idle.project, 'p')
  assert.deepEqual(idle.worktrees, [])
  assert.deepEqual(
    idle.all.map((w) => w.id),
    ['focus', 'other']
  )
  assert.equal(idle.all[0].isFocused, true)
  // The title shows the worktree folder; the branch rides along.
  assert.equal(idle.all[0].folder, 'focus')
  assert.equal(idle.all[0].branch, 'b-focus')
  assert.equal(main.folderName('C:\\wt\\tre-mvp-2279\\'), 'tre-mvp-2279')
  assert.equal(idle.all[1].state, 'working')
  assert.equal(main.projectName({ ...workspace('x', 'p1', 'active'), project: null, path: 'C:\\repos\\my-repo\\' }), 'my-repo')
  // Only the chosen worktree is scanned; its fake path makes the uncommitted section fail.
  const res = await worker.request('wt.list', { only: 'other' })
  assert.deepEqual(
    res.worktrees.map((w) => w.id),
    ['other']
  )
  assert.ok(res.worktrees[0].uncommitted.error)
  // An id outside the project is not scanned either.
  assert.deepEqual((await worker.request('wt.list', { only: 'elsewhere' })).worktrees, [])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('wt.project names the focused project without running git', async () => {
  const host = hostWith([workspace('focus', 'p1', 'active'), workspace('elsewhere', 'p2', 'inactive')], 'focus')
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('wt.project', {}), { projectKey: 'p1', project: 'p' })
  const empty = await mountWorker(main, { host: hostWith([], 'gone') })
  assert.deepEqual(await empty.request('wt.project', {}), { projectKey: '', project: '' })
})

test('the project folder from project.list marks its worktree as main', async () => {
  const host = mockHost({
    results: {
      'workspace.list': { workspaces: [workspace('focus', 'p1', 'active'), workspace('other', 'p1', 'active')], truncated: false },
      'workspace.readContext': { workspaceId: 'focus', branch: 'x', displayName: 'x', terminals: [] },
      'project.list': {
        projects: [{ id: 'p1', name: 'p', kind: 'git', hostId: 'local', path: 'Z:/does/not/exist/other' }],
        truncated: false
      }
    }
  })
  const worker = await mountWorker(main, { host })
  const res = await worker.request('wt.list', {})
  assert.deepEqual(
    res.all.map((w) => [w.id, w.isMain]),
    [
      ['focus', false],
      ['other', true]
    ]
  )
  await worker.deactivate()
})

test('viewRows filters by every search term, drops worktrees with no match and caps the list', () => {
  const sec = (paths) => ({
    files: paths.map((p) => ({ path: p, code: 'M', added: 1, deleted: 0 })),
    moreFiles: 0,
    total: paths.length,
    matched: paths.length,
    added: paths.length,
    deleted: 0
  })
  const mk = (id, paths) => ({
    id,
    name: id,
    branch: id,
    path: '/' + id,
    state: 'active',
    isFocused: false,
    isMain: false,
    uncommitted: sec(paths),
    committed: { ...sec(paths.slice(0, 1)), ahead: 1, base: 'origin/dev' }
  })
  const rows = [mk('a', ['src/Foo.java', 'src/bar.ts', 'docs/foo.md']), mk('b', ['x.txt'])]
  const hit = main.viewRows(rows, 'FOO src')
  assert.deepEqual(hit.map((r) => r.id), ['a'])
  assert.deepEqual(hit[0].uncommitted.files.map((f) => f.path), ['src/Foo.java'])
  assert.equal(hit[0].uncommitted.matched, 1)
  assert.equal(hit[0].uncommitted.total, 3)
  // The committed section is filtered on its own: here its one file is src/Foo.java too.
  assert.equal(hit[0].committed.matched, 1)
  const onlyCommitted = main.viewRows(rows, 'bar')
  assert.equal(onlyCommitted[0].committed.matched, 0)
  assert.equal(onlyCommitted[0].uncommitted.matched, 1)
  assert.deepEqual(main.viewRows(rows, '  ').map((r) => r.id), ['a', 'b'])
  const many = mk('m', Array.from({ length: 305 }, (_, i) => 'f' + i))
  const capped = main.viewRows([many], '')[0]
  assert.equal(capped.uncommitted.files.length, 300)
  assert.equal(capped.uncommitted.moreFiles, 5)
  const all = main.viewRows([many], '', 0)[0]
  assert.equal(all.uncommitted.files.length, 305)
  assert.equal(all.uncommitted.moreFiles, 0)
})

test('wt.diff refuses unknown workspaces and unsafe paths', async () => {
  const host = hostWith([workspace('a', 'p1', 'active')], 'a')
  const worker = await mountWorker(main, { host })
  await assert.rejects(() => worker.request('wt.diff', { workspaceId: 'nope', path: 'a.ts' }))
  await assert.rejects(() => worker.request('wt.diff', { workspaceId: 'a', path: '../a.ts' }))
  // A committed diff needs a base from the repo's remote branch list: an arbitrary or dash-leading one is refused.
  const committed = { workspaceId: 'a', path: 'a.ts', section: 'committed' }
  await assert.rejects(() => worker.request('wt.diff', { ...committed, base: 'origin/dev' }))
  await assert.rejects(() => worker.request('wt.diff', { ...committed, base: '--output=x' }))
  await assert.rejects(() => worker.request('wt.diff', { ...committed, path: '../a.ts', base: 'origin/dev' }))
  await assert.rejects(() => worker.request('wt.file', { ...committed, side: 'after', base: '--x' }))
  await worker.deactivate()
})

test('wt.file refuses unknown workspaces, unsafe paths and bad sides; a missing file is reported as missing', async () => {
  const host = hostWith([workspace('a', 'p1', 'active')], 'a')
  const worker = await mountWorker(main, { host })
  const base = { side: 'after' }
  await assert.rejects(() => worker.request('wt.file', { ...base, workspaceId: 'nope', path: 'a.ts' }))
  await assert.rejects(() => worker.request('wt.file', { ...base, workspaceId: 'a', path: '../a.ts' }))
  await assert.rejects(() => worker.request('wt.file', { ...base, workspaceId: 'a', path: 'a.ts', side: 'x' }))
  const r = await worker.request('wt.file', { ...base, workspaceId: 'a', path: 'a.ts' })
  assert.equal(r.missing, true)
  await worker.deactivate()
})

test('wt.openFile refuses unknown workspaces and unsafe paths, reports missing files, never launches blocked types', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'wtd-'))
  writeFileSync(join(dir, 'note.txt'), 'hi')
  writeFileSync(join(dir, 'run.bat'), 'echo hi')
  const calls = []
  main.setLauncherForTest((p, reveal) => calls.push({ p, reveal }))
  try {
    const host = hostWith([{ ...workspace('a', 'p1', 'active'), path: dir }], 'a')
    const worker = await mountWorker(main, { host })
    await assert.rejects(() => worker.request('wt.openFile', { workspaceId: 'nope', path: 'note.txt' }))
    await assert.rejects(() => worker.request('wt.openFile', { workspaceId: 'a', path: '../note.txt' }))
    const missing = await worker.request('wt.openFile', { workspaceId: 'a', path: 'gone.txt' })
    assert.equal(missing.opened, false)
    const blocked = await worker.request('wt.openFile', { workspaceId: 'a', path: 'run.bat' })
    assert.equal(blocked.opened, false)
    assert.deepEqual(calls, [])
    const ok = await worker.request('wt.openFile', { workspaceId: 'a', path: 'note.txt' })
    assert.equal(ok.opened, true)
    assert.equal(calls.length, 1)
    assert.ok(calls[0].p.endsWith('note.txt'))
    assert.equal(calls[0].reveal, false)
    // Reveal only selects the file in the file manager, so blocked types are allowed.
    const shown = await worker.request('wt.openFile', { workspaceId: 'a', path: 'run.bat', reveal: true })
    assert.equal(shown.opened, true)
    assert.equal(calls.length, 2)
    assert.ok(calls[1].p.endsWith('run.bat'))
    assert.equal(calls[1].reveal, true)
    const goneReveal = await worker.request('wt.openFile', { workspaceId: 'a', path: 'gone.txt', reveal: true })
    assert.equal(goneReveal.opened, false)
    assert.equal(calls.length, 2)
    await worker.deactivate()
  } finally {
    main.setLauncherForTest(null)
  }
})
