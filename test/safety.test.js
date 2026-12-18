import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_PATH = ':memory:';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.MEDIA_DIR = (await import('node:os')).tmpdir() + '/gb-test-media';
const { server, io } = await import('../server/index.js');
const { db } = await import('../server/db.js');

let base;
before(async () => { await new Promise((r) => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}/api`; });
after(() => { io.close(); server.close(); });

async function call(path, { token, method = 'GET', body } = {}) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
}
const login = async (u, p = 'password123') => (await call('/auth/login', { method: 'POST', body: { username: u, password: p } })).data.token;
const idOf = (u) => db.prepare('SELECT id FROM users WHERE username = ?').get(u).id;

test('blocking hides posts, comments, messages and search, and stops direct messages', async () => {
  const grace = await login('grace'), daniel = await login('daniel');
  const g = idOf('grace'), d = idOf('daniel');
  const post = (await call('/posts', { token: daniel, method: 'POST', body: { body: 'Sabbath greetings from Kisumu' } })).data.post;
  const mine = (await call('/posts', { token: grace, method: 'POST', body: { body: 'Prayer meeting tonight' } })).data.post;
  await call(`/posts/${mine.id}/comments`, { token: daniel, method: 'POST', body: { body: 'I will be there' } });
  const { id: cid } = (await call('/conversations', { token: grace, method: 'POST', body: { user_ids: [d] } })).data;
  assert.equal((await call(`/conversations/${cid}/messages`, { token: daniel, method: 'POST', body: { body: 'Hello sister' } })).status, 200);

  let r = await call(`/blocks/${d}`, { token: grace, method: 'POST' });
  assert.deepEqual(r.data.blocked, [d]);
  assert.deepEqual((await call('/me', { token: grace })).data.blocked, [d]);

  const feed = (await call('/posts', { token: grace })).data;
  assert.ok(!feed.some((p) => p.id === post.id), 'blocked author post hidden');
  assert.ok((await call('/posts', { token: daniel })).data.some((p) => p.id === mine.id), 'the blocked person still sees the feed');
  assert.equal((await call(`/posts/${mine.id}/comments`, { token: grace })).data.length, 0);
  assert.equal((await call(`/conversations/${cid}/messages`, { token: grace })).data.length, 0);
  assert.ok(!(await call('/users?q=daniel', { token: grace })).data.some((u) => u.id === d));
  assert.equal((await call(`/users/${d}`, { token: grace })).data.blocked, true);

  r = await call(`/conversations/${cid}/messages`, { token: daniel, method: 'POST', body: { body: 'Are you there?' } });
  assert.equal(r.status, 422, 'blocked person cannot message');
  r = await call(`/conversations/${cid}/messages`, { token: grace, method: 'POST', body: { body: 'test' } });
  assert.equal(r.status, 422, 'the blocker cannot message either');
  assert.equal((await call('/conversations', { token: daniel, method: 'POST', body: { user_ids: [g, idOf('admin')] } })).status, 403);

  assert.equal((await call(`/blocks/${g}`, { token: grace, method: 'POST' })).status, 400, 'cannot block yourself');
  r = await call(`/blocks/${d}`, { token: grace, method: 'DELETE' });
  assert.deepEqual(r.data.blocked, []);
  assert.ok((await call('/posts', { token: grace })).data.some((p) => p.id === post.id), 'visible again after unblocking');
  assert.equal((await call(`/conversations/${cid}/messages`, { token: daniel, method: 'POST', body: { body: 'Hello again' } })).status, 200);
});

test('members report content; moderators remove or dismiss it', async () => {
  const grace = await login('grace'), daniel = await login('daniel'), admin = await login('admin', 'changeme123');
  const post = (await call('/posts', { token: daniel, method: 'POST', body: { body: 'Buy cheap watches at my link' } })).data.post;
  const other = (await call('/posts', { token: daniel, method: 'POST', body: { body: 'Happy Sabbath everyone' } })).data.post;

  assert.equal((await call('/reports', { token: grace, method: 'POST', body: { kind: 'post', id: post.id } })).status, 400, 'needs a reason');
  assert.equal((await call('/reports', { token: daniel, method: 'POST', body: { kind: 'post', id: post.id, reason: 'spam' } })).status, 400, 'not your own');
  assert.equal((await call('/reports', { token: grace, method: 'POST', body: { kind: 'post', id: 999999, reason: 'spam' } })).status, 404);
  let r = await call('/reports', { token: grace, method: 'POST', body: { kind: 'post', id: post.id, reason: 'spam', details: 'Selling things' } });
  assert.equal(r.status, 200);
  await call('/reports', { token: grace, method: 'POST', body: { kind: 'post', id: post.id, reason: 'spam' } }); // same again is ignored
  await call('/reports', { token: admin, method: 'POST', body: { kind: 'post', id: post.id, reason: 'other' } });
  await call('/reports', { token: grace, method: 'POST', body: { kind: 'post', id: other.id, reason: 'false' } });
  await call('/reports', { token: grace, method: 'POST', body: { kind: 'user', id: idOf('daniel'), reason: 'abuse' } });

  assert.equal((await call('/admin/reports', { token: grace })).status, 403, 'members cannot see reports');
  const list = (await call('/admin/reports', { token: admin })).data;
  const spam = list.filter((x) => x.kind === 'post' && x.target_id === post.id);
  assert.equal(spam.length, 2);
  assert.equal(spam[0].times, 2);
  assert.equal(spam[0].excerpt, 'Buy cheap watches at my link');
  assert.equal(spam[0].target_name, 'Daniel Otieno');

  assert.equal((await call(`/admin/reports/${spam[0].id}`, { token: admin, method: 'POST', body: { action: 'remove' } })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM posts WHERE id = ?').get(post.id).n, 0, 'post removed');
  const dismiss = list.find((x) => x.target_id === other.id && x.kind === 'post');
  await call(`/admin/reports/${dismiss.id}`, { token: admin, method: 'POST', body: { action: 'dismiss' } });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM posts WHERE id = ?').get(other.id).n, 1, 'dismissed post stays');
  const user = list.find((x) => x.kind === 'user');
  assert.equal((await call(`/admin/reports/${user.id}`, { token: admin, method: 'POST', body: { action: 'remove' } })).status, 400);
  const left = (await call('/admin/reports', { token: admin })).data;
  assert.deepEqual(left.map((x) => x.kind), ['user']);
});

test('messages can only be reported by people in that chat', async () => {
  const grace = await login('grace'), daniel = await login('daniel'), admin = await login('admin', 'changeme123');
  const { id: cid } = (await call('/conversations', { token: grace, method: 'POST', body: { user_ids: [idOf('daniel')] } })).data;
  const m = (await call(`/conversations/${cid}/messages`, { token: daniel, method: 'POST', body: { body: 'You are a fool' } })).data.message;
  assert.equal((await call('/reports', { token: admin, method: 'POST', body: { kind: 'message', id: m.id, reason: 'abuse' } })).status, 404);
  assert.equal((await call('/reports', { token: grace, method: 'POST', body: { kind: 'message', id: m.id, reason: 'abuse' } })).status, 200);
  const rep = (await call('/admin/reports', { token: admin })).data.find((x) => x.kind === 'message');
  await call(`/admin/reports/${rep.id}`, { token: admin, method: 'POST', body: { action: 'remove' } });
  assert.equal(db.prepare('SELECT body FROM messages WHERE id = ?').get(m.id).body, '[Removed by a moderator]');
});

test('deleting an account also clears its blocks and reports', async () => {
  const t = (await call('/auth/register', { method: 'POST', body: { username: 'leaver', password: 'password123', display_name: 'Leaver', email: 'leaver@example.com' } })).data.token;
  const uid = idOf('leaver');
  await call(`/blocks/${idOf('daniel')}`, { token: t, method: 'POST' });
  const p = (await call('/posts', { token: await login('daniel'), method: 'POST', body: { body: 'Hello' } })).data.post;
  await call('/reports', { token: t, method: 'POST', body: { kind: 'post', id: p.id, reason: 'other' } });
  assert.equal((await call('/me', { token: t, method: 'DELETE', body: { password: 'password123' } })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM user_blocks WHERE blocker_id = ?').get(uid).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ?').get(uid).n, 0);
});

test('content hides itself after 3 reports (or one from a moderator) until a moderator decides', async () => {
  const daniel = await login('daniel'), grace = await login('grace'), admin = await login('admin', 'changeme123');
  const reg = async (u) => (await call('/auth/register', { method: 'POST', body: { username: u, password: 'password123', display_name: 'Member ' + u, email: u + '@example.com' } })).data.token;
  const [r1, r2, r3] = [await reg('rep1'), await reg('rep2'), await reg('rep3')];
  const post = (await call('/posts', { token: daniel, method: 'POST', body: { body: 'Questionable post' } })).data.post;
  const seen = async (t) => (await call('/posts', { token: t })).data.some((p) => p.id === post.id);

  let r = await call('/reports', { token: r1, method: 'POST', body: { kind: 'post', id: post.id, reason: 'other' } });
  assert.equal(r.data.hidden, false);
  await call('/reports', { token: r1, method: 'POST', body: { kind: 'post', id: post.id, reason: 'other' } }); // same person twice counts once
  await call('/reports', { token: r2, method: 'POST', body: { kind: 'post', id: post.id, reason: 'other' } });
  assert.equal(await seen(grace), true, 'still visible after 2 people');
  r = await call('/reports', { token: r3, method: 'POST', body: { kind: 'post', id: post.id, reason: 'other' } });
  assert.equal(r.data.hidden, true);
  assert.equal(await seen(grace), false, 'hidden from members');
  assert.equal(await seen(daniel), true, 'author still sees it');
  assert.equal(await seen(admin), true, 'moderators still see it');
  const rep = (await call('/admin/reports', { token: admin })).data.find((x) => x.target_id === post.id && x.kind === 'post');
  assert.equal(rep.hidden, true);
  await call(`/admin/reports/${rep.id}`, { token: admin, method: 'POST', body: { action: 'dismiss' } });
  assert.equal(await seen(grace), true, 'dismissed: shown again');

  // A moderator's report hides a comment at once.
  const c = (await call(`/posts/${post.id}/comments`, { token: daniel, method: 'POST', body: { body: 'odd comment' } })).data.comment;
  r = await call('/reports', { token: admin, method: 'POST', body: { kind: 'comment', id: c.id, reason: 'spam' } });
  assert.equal(r.data.hidden, true);
  assert.equal((await call(`/posts/${post.id}/comments`, { token: grace })).data.length, 0);
  assert.equal((await call(`/posts/${post.id}/comments`, { token: daniel })).data[0].hidden, 1);
});

test('repeat offenders get strikes and are suspended; moderators can suspend and lift', async () => {
  const grace = await login('grace'), daniel = await login('daniel'), admin = await login('admin', 'changeme123');
  const d = idOf('daniel');
  db.prepare('UPDATE users SET content_strikes = 0, suspended_until = NULL WHERE id = ?').run(d);
  for (let i = 1; i <= 3; i++) {
    const post = (await call('/posts', { token: daniel, method: 'POST', body: { body: `Junk advert number ${i}` } })).data.post;
    await call('/reports', { token: grace, method: 'POST', body: { kind: 'post', id: post.id, reason: 'spam' } });
    const rep = (await call('/admin/reports', { token: admin })).data.find((r) => r.kind === 'post' && r.target_id === post.id);
    const r = await call(`/admin/reports/${rep.id}`, { token: admin, method: 'POST', body: { action: 'remove' } });
    assert.equal(r.data.suspended_days, i === 3 ? 7 : 0);
  }
  const me = (await call('/me', { token: daniel })).data;
  assert.ok(me.suspended_until, 'suspended after 3 removed posts');
  let r = await call('/posts', { token: daniel, method: 'POST', body: { body: 'Hello again' } });
  assert.equal(r.status, 403);
  assert.equal(r.data.suspended, true);
  assert.equal((await call('/posts', { token: daniel })).status, 200, 'can still read');
  assert.equal((await call('/reports', { token: daniel, method: 'POST', body: { kind: 'user', id: idOf('grace'), reason: 'other' } })).status, 200, 'can still report');

  const off = (await call('/admin/offenders', { token: admin })).data.find((u) => u.id === d);
  assert.ok(off.removed >= 3);
  assert.ok(off.suspended_until);
  assert.equal((await call('/admin/offenders', { token: grace })).status, 403);

  r = await call(`/admin/users/${d}/suspend`, { token: admin, method: 'POST', body: { days: 0 } });
  assert.equal(r.data.suspended_until, null);
  assert.equal((await call('/posts', { token: daniel, method: 'POST', body: { body: 'Thank you' } })).status, 200);

  // Suspending straight from a report about the person.
  await call('/reports', { token: grace, method: 'POST', body: { kind: 'user', id: d, reason: 'abuse' } });
  const rep = (await call('/admin/reports', { token: admin })).data.find((x) => x.kind === 'user' && x.target_id === d);
  r = await call(`/admin/reports/${rep.id}`, { token: admin, method: 'POST', body: { action: 'suspend', days: 30 } });
  assert.equal(r.data.suspended_days, 30);
  assert.equal((await call('/posts', { token: daniel, method: 'POST', body: { body: 'x' } })).status, 403);
  assert.equal((await call(`/admin/users/${idOf('admin')}/suspend`, { token: admin, method: 'POST', body: { days: 7 } })).status, 400);
  await call(`/admin/users/${d}/suspend`, { token: admin, method: 'POST', body: { days: 0 } });
});
