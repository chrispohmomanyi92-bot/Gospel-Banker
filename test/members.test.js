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
const login = async (u, p = 'password123') => (await call('/auth/login', { method: 'POST', body: { username: u, password: p } })).data.token;

test('admins see every member with email; nobody else does', async () => {
  const reg = await call('/auth/register', { method: 'POST', body: { username: 'naomi_w', password: 'password123', display_name: 'Naomi W', email: 'naomi@example.com' } });
  assert.equal(reg.status, 200);
  const naomi = reg.data.token, admin = await login('admin', 'changeme123');

  assert.equal((await call('/admin/members')).status, 401);
  assert.equal((await call('/admin/members', { token: naomi })).status, 403, 'members cannot list members');

  const all = (await call('/admin/members', { token: admin })).data;
  assert.ok(all.total >= 2);
  assert.equal(all.matches, all.total);
  assert.equal(all.members[0].username, 'naomi_w', 'newest first');
  assert.equal(all.members[0].email, 'naomi@example.com');
  assert.ok(all.members[0].created_at);
  assert.equal(all.members[0].password_hash, undefined);

  const found = (await call('/admin/members?q=NAOMI@example', { token: admin })).data;
  assert.equal(found.matches, 1);
  assert.equal(found.members[0].username, 'naomi_w');
  assert.equal((await call('/admin/members?q=' + encodeURIComponent('%'), { token: admin })).data.matches, 0, '% is matched literally');

  // A moderator can moderate but not see the member list.
  assert.equal((await call(`/admin/users/${reg.data.user.id}/role`, { token: admin, method: 'POST', body: { role: 'moderator' } })).status, 200);
  assert.equal((await call('/admin/members', { token: naomi })).status, 403);
});

test('the only admin cannot be demoted', async () => {
  const admin = await login('admin', 'changeme123');
  const me = (await call('/admin/members?q=admin', { token: admin })).data.members.find((u) => u.username === 'admin');
  const r = await call(`/admin/users/${me.id}/role`, { token: admin, method: 'POST', body: { role: 'member' } });
  assert.equal(r.status, 400);
  assert.equal((await call('/admin/users/99999/role', { token: admin, method: 'POST', body: { role: 'member' } })).status, 404);
});
