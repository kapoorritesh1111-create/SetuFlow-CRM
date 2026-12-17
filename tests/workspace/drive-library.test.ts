import assert from 'node:assert/strict';
import test from 'node:test';
import { parseDriveLibraryQuery, driveLibraryFilenamePattern, driveLibraryRange } from '../../src/lib/workspace/drive/library';

test('library query accepts international names and bounded pages but not owner or org overrides', () => {
  assert.deepEqual(parseDriveLibraryQuery({ query: '  აპრილი.pdf  ', sort: 'name', page: 1 }), {
    query: 'აპრილი.pdf', sort: 'name', page: 1,
  });
  const good = { query: '', sort: 'newest', page: 1 };
  for (const bad of [null, [], { ...good, owner: 'outside' }, { ...good, sort: 'created_at' },
    { ...good, page: 0 }, { ...good, page: 501 }, { ...good, page: 1.5 },
    { ...good, query: 'a'.repeat(101) }, { ...good, query: 'x\x00y' }]) {
    assert.equal(parseDriveLibraryQuery(bad), null);
  }
});

test('pagination requests one lookahead row and filename patterns are literal', () => {
  assert.deepEqual(driveLibraryRange(1), { from: 0, to: 24 });
  assert.deepEqual(driveLibraryRange(2), { from: 24, to: 48 });
  assert.equal(driveLibraryFilenamePattern('Q4*.(a)[b]'), '***=Q4*.(a)[b]');
});
