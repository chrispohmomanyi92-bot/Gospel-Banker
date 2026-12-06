import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_PATH = ':memory:';
process.env.MEDIA_DIR = (await import('node:os')).tmpdir() + '/gb-test-media';
const { cleanTopicLabel, topicKey, VIDEO_CATEGORIES } = await import('../server/videos.js');
const { db } = await import('../server/db.js');

test('topic names are tidied and turned into link-safe keys', () => {
  assert.equal(cleanTopicLabel('  Sabbath   School  lessons '), 'Sabbath School lessons');
  assert.equal(cleanTopicLabel('x'.repeat(60)).length, 40);
  assert.equal(topicKey('Sabbath School lessons'), 'sabbath-school-lessons');
  assert.equal(topicKey('Kwaya ya Vijana – Nyimbo!'), 'kwaya-ya-vijana-nyimbo');
});

test('built-in topics are seeded as approved', () => {
  const rows = db.prepare(`SELECT key, status FROM video_topics ORDER BY sort`).all();
  assert.deepEqual(rows.map((r) => r.key), VIDEO_CATEGORIES.map((c) => c.key));
  assert.ok(rows.every((r) => r.status === 'approved'));
});
