import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_PATH = ':memory:';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.MEDIA_DIR = (await import('node:os')).tmpdir() + '/gb-test-media';
const { server, io } = await import('../server/index.js');

let base;
before(async () => { await new Promise((r) => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}/api`; });
after(() => { io.close(); server.close(); });

async function call(path, { token, method = 'GET', body } = {}) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
}
const register = async (username) => (await call('/auth/register', { method: 'POST', body: { username, password: 'password123', display_name: username, email: `${username}@example.com` } })).data.token;

test('the whole EGW commentary comes in one file for offline use, with only the reader\'s own notes', async () => {
  assert.equal((await call('/bible-notes/all')).status, 401);
  const ruth = await register('ruth_k'), eli = await register('eli_m');
  const note = { book: 43, chapter: 3, verse_from: 16, text: 'My note on John 3:16' };
  assert.equal((await call('/bible-notes', { token: ruth, method: 'POST', body: note })).status, 200);

  const mine = (await call('/bible-notes/all', { token: ruth })).data;
  const theirs = (await call('/bible-notes/all', { token: eli })).data;
  assert.ok(mine.filter((n) => n.starter).length > 1800, 'all 7 volumes are included');
  for (const b of [1, 43, 66]) assert.ok(mine.some((n) => n.starter && n.book === b), `book ${b} has comments`);
  assert.ok(mine.some((n) => n.mine && n.text === note.text));
  assert.ok(!theirs.some((n) => n.text === note.text), 'private notes stay private');

  // The per-chapter list matches the offline file for that chapter.
  const john3 = (await call('/bible-notes/43/3', { token: ruth })).data;
  assert.deepEqual(john3.map((n) => n.id).sort(), mine.filter((n) => n.book === 43 && n.chapter === 3).map((n) => n.id).sort());
});
