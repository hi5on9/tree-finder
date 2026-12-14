import { assert, test } from 'orca/testing'
import {
  countBufferLines,
  isSafeRelPath,
  limitFileText,
  limitLines,
  looksBinary,
  parseHunkMarks,
  mergeChanges,
  parseLsFiles,
  samePath,
  parseNumstat,
  parsePorcelain,
  totals
} from './git'

test('parseNumstat reads counts, binary and renames', () => {
  const out = '3\t1\tsrc/a.ts\0-\t-\timg/x.png\0' + '2\t0\t\0old name.ts\0new name.ts\0'
  assert.deepEqual(parseNumstat(out), [
    { path: 'src/a.ts', code: 'M', added: 3, deleted: 1 },
    { path: 'img/x.png', code: 'M', added: 0, deleted: 0 },
    { path: 'new name.ts', code: 'M', added: 2, deleted: 0 }
  ])
  assert.deepEqual(parseNumstat(''), [])
})

test('parsePorcelain splits tracked codes from untracked and skips the old rename path', () => {
  const out = ' M a.ts\0A  b.ts\0 D c.ts\0R  new.ts\0old.ts\0?? u/new file.txt\0!! ignored\0MM both.ts\0'
  const res = parsePorcelain(out)
  assert.deepEqual(res.codes, [
    { path: 'a.ts', code: 'M' },
    { path: 'b.ts', code: 'A' },
    { path: 'c.ts', code: 'D' },
    { path: 'new.ts', code: 'R' },
    { path: 'both.ts', code: 'M' }
  ])
  assert.deepEqual(res.untracked, ['u/new file.txt'])
})

test('parseLsFiles drops empties', () => {
  assert.deepEqual(parseLsFiles('a\0b/c\0'), ['a', 'b/c'])
  assert.deepEqual(parseLsFiles(''), [])
})

test('countBufferLines counts lines and ignores binary', () => {
  const enc = new TextEncoder()
  assert.equal(countBufferLines(enc.encode('')), 0)
  assert.equal(countBufferLines(enc.encode('a\nb\n')), 2)
  assert.equal(countBufferLines(enc.encode('a\nb')), 2)
  assert.equal(countBufferLines(new Uint8Array([97, 0, 98, 10])), 0)
})

test('mergeChanges joins numstat, codes and untracked, sorted by path', () => {
  const merged = mergeChanges(
    [
      { path: 'b.ts', code: 'M', added: 2, deleted: 1 },
      { path: 'a.ts', code: 'M', added: 5, deleted: 0 }
    ],
    [
      { path: 'a.ts', code: 'A' },
      { path: 'mode.sh', code: 'M' }
    ],
    [{ path: 'z.txt', code: '?', added: 7, deleted: 0 }]
  )
  assert.deepEqual(merged, [
    { path: 'a.ts', code: 'A', added: 5, deleted: 0 },
    { path: 'b.ts', code: 'M', added: 2, deleted: 1 },
    { path: 'mode.sh', code: 'M', added: 0, deleted: 0 },
    { path: 'z.txt', code: '?', added: 7, deleted: 0 }
  ])
  assert.deepEqual(totals(merged), { added: 14, deleted: 1 })
})

test('limitLines cuts past the cap', () => {
  assert.deepEqual(limitLines('a\nb\nc', 3), { text: 'a\nb\nc', truncated: false })
  assert.deepEqual(limitLines('a\nb\nc\nd', 3), { text: 'a\nb\nc', truncated: true })
})

test('isSafeRelPath rejects escapes', () => {
  assert.equal(isSafeRelPath('src/a.ts'), true)
  assert.equal(isSafeRelPath('../a.ts'), false)
  assert.equal(isSafeRelPath('a/../../b'), false)
  assert.equal(isSafeRelPath('/etc/passwd'), false)
  assert.equal(isSafeRelPath('C:\\x'), false)
  assert.equal(isSafeRelPath('-rf'), false)
  assert.equal(isSafeRelPath(''), false)
})

test('parseHunkMarks numbers removed lines on the old side and added lines on the new side', () => {
  const diff = [
    'diff --git a/x b/x',
    'index 1..2 100644',
    '--- a/x',
    '+++ b/x',
    '@@ -3,4 +3,4 @@ fn',
    ' ctx',
    '-old1',
    '+new1',
    '+new2',
    ' ctx2',
    '@@ -20 +21,0 @@',
    '-gone'
  ].join('\n')
  const m = parseHunkMarks(diff)
  assert.deepEqual(m.before, [4, 20])
  assert.deepEqual(m.after, [4, 5])
})

test('looksBinary and limitFileText', () => {
  assert.equal(looksBinary('ab\0c'), true)
  assert.equal(looksBinary('abc'), false)
  const many = Array.from({ length: 5003 }, (_, i) => 'l' + i).join('\n')
  const r = limitFileText(many)
  assert.equal(r.truncated, true)
  assert.equal(r.text.split('\n').length, 5000)
  assert.equal(limitFileText('a\nb').truncated, false)
})

test('samePath ignores slash style, trailing slash and drive-letter case', () => {
  assert.equal(samePath('D:/repo', 'd:\\repo\\'), true)
  assert.equal(samePath('D:/repo', 'D:/repo-2'), false)
  assert.equal(samePath('', ''), false)
})
