import { assert, test } from 'orca/testing'
import { parseCount, parseNameStatus, parseRemoteRefs, pickDefaultBase, validBase } from './git'

test('parseNameStatus maps letters and takes the new path of a rename', () => {
  const out = 'M\0a.ts\0A\0b.ts\0D\0c.ts\0R092\0old.ts\0new.ts\0'
  assert.deepEqual(parseNameStatus(out), [
    { path: 'a.ts', code: 'M' },
    { path: 'b.ts', code: 'A' },
    { path: 'c.ts', code: 'D' },
    { path: 'new.ts', code: 'R' }
  ])
})

test('base branch helpers: list, default, validation, ahead count', () => {
  const bases = parseRemoteRefs('origin\norigin/HEAD\norigin/main\norigin/dev\nupstream/x\n')
  assert.deepEqual(bases, ['origin/dev', 'origin/main', 'upstream/x'])
  assert.equal(pickDefaultBase('origin/dev', bases), 'origin/dev')
  assert.equal(pickDefaultBase('origin/gone', bases), 'origin/main')
  assert.equal(pickDefaultBase('', ['origin/dev']), 'origin/dev')
  assert.equal(pickDefaultBase('', ['upstream/x']), null)
  assert.equal(validBase('origin/main', bases), 'origin/main')
  assert.equal(validBase('origin/nope', bases), null)
  assert.equal(validBase('--output=x', ['--output=x']), null)
  assert.equal(validBase(null, bases), null)
  assert.equal(parseCount('12\n'), 12)
  assert.equal(parseCount(''), 0)
})
