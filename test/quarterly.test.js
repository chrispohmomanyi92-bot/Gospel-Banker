import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sabbathRefs, quarterIds, ssnetIndex } from '../server/quarterly.js';

test('Sabbath day: reading list and memory text reference only', () => {
  const md = `---\ntitle: X\ndate: 26/12/2026\n---\n\n### Read for This Week’s Study\n\nDan. 2:28; Luke 24:27.\n\n> <p>Memory Text:</p>\n> “ ‘No wise man …’ ” (Daniel 2:27, 28, NIV).\n\nBody text.`;
  assert.deepEqual(sabbathRefs(md), { reading: 'Dan. 2:28; Luke 24:27', memory_ref: 'Daniel 2:27, 28', memory_version: 'NIV' });
});

test('quarter ids and Sabbath School Net links', () => {
  assert.deepEqual(quarterIds(new Date('2026-12-26T12:00:00Z')), ['2026-04', '2027-01', '2026-03']);
  assert.deepEqual(quarterIds(new Date('2027-02-01T12:00:00Z')), ['2027-01', '2027-02', '2026-04']);
  assert.equal(ssnetIndex('2027-01'), 'https://www.ssnet.org/lessons/27a/');
  assert.equal(ssnetIndex('2026-04'), 'https://www.ssnet.org/lessons/26d/');
});
