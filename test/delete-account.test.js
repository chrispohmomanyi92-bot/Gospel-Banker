import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_PATH = ':memory:';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.MEDIA_DIR = (await import('node:os')).tmpdir() + '/gb-test-media';
const { server, io } = await import('../server/index.js');
const { db } = await import('../server/db.js');

let base, root;
before(async () => { await new Promise((r) => server.listen(0, r)); root = `http://127.0.0.1:${server.address().port}`; base = root + '/api'; });
after(() => { io.close(); server.close(); });

async function call(path, { token, method = 'GET', body } = {}) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
}
const login = async (username, password) => (await call('/auth/login', { method: 'POST', body: { username, password } })).data.token;

// Every column in the database that points at a user.
function userLinks() {
  const out = [];
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
    for (const fk of db.prepare(`PRAGMA foreign_key_list("${name}")`).all()) if (fk.table === 'users') out.push([name, fk.from]);
  }
  return out;
}

test('a member deletes their own account and everything that points at it', async () => {
  const t = await login('grace', 'password123');
  const uid = db.prepare("SELECT id FROM users WHERE username = 'grace'").get().id;
  const other = await login('daniel', 'password123');
  const daniel = db.prepare("SELECT id FROM users WHERE username = 'daniel'").get().id;
  // Give grace a chat, a post with a comment and like from someone else, a store, and a CV.
  const conv = await call('/conversations', { token: t, method: 'POST', body: { user_ids: [daniel] } });
  const post = await call('/posts', { token: t, method: 'POST', body: { body: 'Hello church family' } });
  await call(`/posts/${post.data.post.id}/comments`, { token: other, method: 'POST', body: { body: 'Amen' } });
  await call(`/posts/${post.data.post.id}/like`, { token: other, method: 'POST' });
  db.prepare("INSERT INTO stores (owner_id, name, category) VALUES (?, 'Grace Health Foods', 'food')").run(uid);
  db.prepare("INSERT INTO content (section, title, submitted_by) VALUES ('music', 'Grace sings', ?)").run(uid);
  await call('/applicant', { token: t, method: 'PUT', body: { full_name: 'Grace', phone: '+254 700 000 000' } });
  assert.ok(conv.status < 300 && post.status < 300);
  const before = userLinks().reduce((n, [tb, col]) => n + db.prepare(`SELECT COUNT(*) AS n FROM "${tb}" WHERE "${col}" = ?`).get(uid).n, 0);
  assert.ok(before > 3, 'grace has data to delete');

  let r = await call('/me', { token: t, method: 'DELETE', body: { password: 'wrong-password' } });
  assert.equal(r.status, 403);
  r = await call('/me', { token: t, method: 'DELETE', body: { password: 'password123' } });
  assert.equal(r.status, 200);

  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users WHERE id = ?').get(uid).n, 0);
  for (const [tb, col] of userLinks()) assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM "${tb}" WHERE "${col}" = ?`).get(uid).n, 0, `${tb}.${col}`);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM posts WHERE id = ?').get(post.data.post.id).n, 0);
  assert.equal((await call('/me', { token: t })).status, 401, 'old sign-in no longer works');
  assert.equal(await login('grace', 'password123'), undefined);
  assert.equal((await call('/me', { token: other })).status, 200, 'other members are untouched');
});

test('the only admin cannot delete their account', async () => {
  const t = await login('admin', 'changeme123');
  const r = await call('/me', { token: t, method: 'DELETE', body: { password: 'changeme123' } });
  assert.equal(r.status, 400);
});

test('the privacy policy and asset links are served', async () => {
  for (const p of ['/privacy', '/delete-account', '/privacy.html']) {
    const res = await fetch(root + p);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Delete your account/);
  }
  const res = await fetch(root + '/.well-known/assetlinks.json');
  assert.equal(res.status, 200);
  const links = await res.json();
  assert.equal(links[0].target.namespace, 'android_app');
});
