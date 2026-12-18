import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_PATH = ':memory:';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.MEDIA_DIR = (await import('node:os')).tmpdir() + '/gb-test-media';
const { server, io } = await import('../server/index.js');
const { outbox } = await import('../server/mail.js');

let base;
before(async () => { await new Promise((r) => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}/api`; });
after(() => { io.close(); server.close(); });

async function call(path, { token, method = 'GET', body } = {}) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
}
const tokenFrom = (mail) => /#\/reset\/([\w-]+)/.exec(mail.text)[1];

test('sign up with email, forget password, reset by emailed link once', async () => {
  let r = await call('/auth/register', { method: 'POST', body: { username: 'ruth_m', password: 'oldpassword1', display_name: 'Ruth M', email: 'Ruth@Example.com' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.email, 'ruth@example.com');
  const oldToken = r.data.token;

  // Other members never see the email.
  const other = await call('/auth/register', { method: 'POST', body: { username: 'boaz_k', password: 'password123', display_name: 'Boaz', email: 'ruth@example.com' } });
  assert.equal(other.status, 409, 'same email twice is refused');
  const boaz = (await call('/auth/register', { method: 'POST', body: { username: 'boaz_k', password: 'password123', display_name: 'Boaz', email: 'boaz@example.com' } })).data.token;
  const seen = await call('/users/' + r.data.user.id, { token: boaz });
  assert.equal(seen.data.email, undefined);

  // Sign in with the email address works too.
  assert.equal((await call('/auth/login', { method: 'POST', body: { username: 'RUTH@example.com', password: 'oldpassword1' } })).status, 200);

  // Unknown accounts get the same answer and no email.
  const before = outbox.length;
  r = await call('/auth/forgot', { method: 'POST', body: { login: 'nobody_here' } });
  assert.equal(r.status, 200);
  assert.equal(outbox.length, before);

  r = await call('/auth/forgot', { method: 'POST', body: { login: 'ruth@example.com' } });
  assert.equal(r.status, 200);
  const mail = outbox.at(-1);
  assert.equal(mail.to, 'ruth@example.com');
  const token = tokenFrom(mail);
  assert.match(mail.text, /https:\/\/gospelbanker\.org\/#\/reset\//);

  assert.equal((await call('/auth/reset/' + token)).data.username, 'ruth_m');
  assert.equal((await call('/auth/reset', { method: 'POST', body: { token, password: 'short' } })).status, 400);
  await new Promise((res) => setTimeout(res, 1100)); // new password time is in whole seconds
  r = await call('/auth/reset', { method: 'POST', body: { token, password: 'newpassword1' } });
  assert.equal(r.status, 200);
  assert.ok(r.data.token);
  assert.equal((await call('/me', { token: r.data.token })).status, 200, 'signed in after reset');
  assert.equal((await call('/me', { token: oldToken })).status, 401, 'old sign-ins are signed out');

  // Link works only once; old password no longer works, new one does.
  assert.equal((await call('/auth/reset', { method: 'POST', body: { token, password: 'another-pass1' } })).status, 400);
  assert.equal((await call('/auth/login', { method: 'POST', body: { username: 'ruth_m', password: 'oldpassword1' } })).status, 401);
  assert.equal((await call('/auth/login', { method: 'POST', body: { username: 'ruth_m', password: 'newpassword1' } })).status, 200);
});

test('email is required at sign-up and cannot be removed later', async () => {
  const noEmail = await call('/auth/register', { method: 'POST', body: { username: 'naomi', password: 'password123', display_name: 'Naomi' } });
  assert.equal(noEmail.status, 400, 'sign-up without email is refused');
  const t = (await call('/auth/register', { method: 'POST', body: { username: 'naomi', password: 'password123', display_name: 'Naomi', email: 'naomi@example.com' } })).data.token;
  assert.equal((await call('/me', { token: t, method: 'PATCH', body: { email: 'not-an-email' } })).status, 400);
  assert.equal((await call('/me', { token: t, method: 'PATCH', body: { email: '' } })).status, 400, 'cannot remove the email');
  const r = await call('/me', { token: t, method: 'PATCH', body: { email: 'naomi@example.org' } });
  assert.equal(r.data.user.email, 'naomi@example.org');
  await call('/auth/forgot', { method: 'POST', body: { login: 'naomi' } });
  assert.equal(outbox.at(-1).to, 'naomi@example.org');
});

test('a fake or expired link is refused', async () => {
  assert.equal((await call('/auth/reset', { method: 'POST', body: { token: 'made-up', password: 'password123' } })).status, 400);
});
