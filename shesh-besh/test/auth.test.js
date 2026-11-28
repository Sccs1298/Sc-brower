import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Store } from '../src/server/store.js';
import { App } from '../src/server/app.js';
import { SocialAuth, passwordProblem } from '../src/server/auth.js';

const T = '2026-11-beta-1';
const mk = (opts = {}) => new App(new Store(null), { requirePassword: true, ...opts });
const reg = (app, name, password = 'correct-horse-9') => app.register({ name, birthDate: '1990-01-01', acceptTerms: T, password });

test('password policy', () => {
  assert.ok(passwordProblem('short'));
  assert.ok(passwordProblem('aaaaaaaaaa'));
  assert.ok(passwordProblem('password'));
  assert.ok(passwordProblem('Dana12345', 'dana12345'));
  assert.equal(passwordProblem('correct-horse-9', 'dana'), null);
});

test('register needs a password; login works; errors do not reveal which part was wrong', () => {
  const app = mk();
  assert.throws(() => app.register({ name: 'dana', birthDate: '1990-01-01', acceptTerms: T }), /סיסמה/);
  assert.throws(() => reg(app, 'dana', '123'), /8 תווים/);
  const { user } = reg(app, 'Dana');
  assert.ok(user.pw && !JSON.stringify(user).includes('correct-horse'), 'only a hash is stored');
  const ok = app.login({ name: 'dana', password: 'correct-horse-9' }); // case-insensitive nickname
  assert.equal(ok.user.id, user.id);
  const e1 = (() => { try { app.login({ name: 'dana', password: 'nope-nope-1' }); } catch (e) { return e.message; } })();
  const e2 = (() => { try { app.login({ name: 'ghost', password: 'nope-nope-1' }); } catch (e) { return e.message; } })();
  assert.equal(e1, e2);
});

test('brute force is throttled even when the right password arrives later', () => {
  const app = mk(); reg(app, 'lock');
  for (let i = 0; i < 8; i++) assert.throws(() => app.login({ name: 'lock', password: 'wrong-pass-' + i, ip: '1.2.3.4' }), /שגויים/);
  assert.throws(() => app.login({ name: 'lock', password: 'correct-horse-9', ip: '1.2.3.4' }), /יותר מדי/);
});

test('each device has its own token; changing the password signs the others out', () => {
  const app = mk(); const a = reg(app, 'multi');
  const d2 = app.login({ name: 'multi', password: 'correct-horse-9' });
  assert.equal(app.auth(a.token).id, a.user.id);
  assert.equal(app.auth(d2.token).id, a.user.id);
  assert.throws(() => app.setPassword(a.user, { current: 'wrong', password: 'brand-new-pass-1', token: a.token }), /הנוכחית/);
  app.setPassword(a.user, { current: 'correct-horse-9', password: 'brand-new-pass-1', token: a.token });
  assert.equal(app.auth(a.token).id, a.user.id);
  assert.throws(() => app.auth(d2.token), /נכשלה/);
  assert.throws(() => app.login({ name: 'multi', password: 'correct-horse-9' }), /שגויים/);
  app.login({ name: 'multi', password: 'brand-new-pass-1' });
});

test('legacy account without a password can add one; admin recovery link works once and forces a new password', () => {
  const app = mk({ requirePassword: false });
  const legacy = app.register({ name: 'oldie', birthDate: '1980-01-01', acceptTerms: T });
  assert.equal(legacy.user.pw, undefined);
  assert.throws(() => app.login({ name: 'oldie', password: 'whatever-1' }), /שגויים/);
  app.setPassword(legacy.user, { password: 'first-pass-123', token: legacy.token });
  const code = app.adminRecover(legacy.user.id);
  const r = app.loginWithCode(code);
  assert.equal(r.user.mustSetPassword, true);
  assert.throws(() => app.loginWithCode(code), /פג תוקף/, 'single use');
  app.setPassword(r.user, { password: 'after-recovery-1', token: r.token }); // no current needed
  assert.equal(r.user.mustSetPassword, undefined);
  app.login({ name: 'oldie', password: 'after-recovery-1' });
});

// ---------- OAuth (provider endpoints mocked) ----------
const idToken = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
const ENV = { GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gsec', FACEBOOK_APP_ID: 'fid', FACEBOOK_APP_SECRET: 'fsec' };
const resp = (j, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => j });

test('providers are off until configured', () => {
  assert.deepEqual(new SocialAuth({}).enabled(), { google: false, facebook: false, apple: false });
  assert.throws(() => new SocialAuth({}).startUrl('google', 'https://x'), /disabled/);
  assert.equal(new SocialAuth(ENV).enabled().google, true);
});

test('google: state, nonce and audience are enforced', async () => {
  let calls = [];
  const sa = new SocialAuth(ENV, { fetchFn: async (url, init) => { calls.push(url); return resp({ id_token: idToken({ iss: 'https://accounts.google.com', aud: 'gid', sub: 'g-1', email: 'a@b.c', name: 'Dana', nonce: sa._nonce, exp: Date.now() / 1000 + 600 }) }); } });
  const u = new URL(sa.startUrl('google', 'https://app.test'));
  assert.equal(u.searchParams.get('redirect_uri'), 'https://app.test/auth/google/callback');
  sa._nonce = u.searchParams.get('nonce');
  const id = await sa.handleCallback('google', { code: 'c', state: u.searchParams.get('state') }, 'https://app.test');
  assert.deepEqual([id.provider, id.sub, id.email], ['google', 'g-1', 'a@b.c']);
  await assert.rejects(sa.handleCallback('google', { code: 'c', state: u.searchParams.get('state') }, 'https://app.test'), /bad state/, 'state is single-use');
  await assert.rejects(sa.handleCallback('google', { code: 'c', state: 'forged' }, 'https://app.test'), /bad state/);
  // wrong audience
  const u2 = new URL(sa.startUrl('google', 'https://app.test')); sa._nonce = u2.searchParams.get('nonce');
  const bad = new SocialAuth(ENV, { fetchFn: async () => resp({ id_token: idToken({ iss: 'https://accounts.google.com', aud: 'someone-else', sub: 's', nonce: sa._nonce }) }) });
  bad.states = sa.states;
  await assert.rejects(bad.handleCallback('google', { code: 'c', state: u2.searchParams.get('state') }, 'https://app.test'), /bad token/);
});

test('facebook: code → access token → profile', async () => {
  const sa = new SocialAuth(ENV, { fetchFn: async (url) => (String(url).includes('/oauth/access_token') ? resp({ access_token: 'tok' }) : resp({ id: '777', name: 'Dan', email: null })) });
  const state = new URL(sa.startUrl('facebook', 'https://app.test')).searchParams.get('state');
  const id = await sa.handleCallback('facebook', { code: 'c', state }, 'https://app.test');
  assert.deepEqual([id.provider, id.sub], ['facebook', '777']);
});

test('apple: client secret is a valid ES256 JWT and form_post name is read', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const env = { APPLE_CLIENT_ID: 'com.x.web', APPLE_TEAM_ID: 'TEAM', APPLE_KEY_ID: 'KID', APPLE_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).replace(/\n/g, '\\n') };
  let secret; let nonce;
  const sa = new SocialAuth(env, { fetchFn: async (url, init) => { secret = init.body.get('client_secret'); return resp({ id_token: idToken({ iss: 'https://appleid.apple.com', aud: 'com.x.web', sub: 'a-1', email: 'p@privaterelay.appleid.com', nonce }) }); } });
  const u = new URL(sa.startUrl('apple', 'https://app.test'));
  assert.equal(u.searchParams.get('response_mode'), 'form_post'); nonce = u.searchParams.get('nonce');
  const id = await sa.handleCallback('apple', { code: 'c', state: u.searchParams.get('state'), user: JSON.stringify({ name: { firstName: 'Noa', lastName: 'L' } }) }, 'https://app.test');
  assert.deepEqual([id.sub, id.name], ['a-1', 'Noa L']);
  const [h, b, sig] = secret.split('.');
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${b}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  const claims = JSON.parse(Buffer.from(b, 'base64url')); assert.equal(claims.iss, 'TEAM'); assert.equal(claims.sub, 'com.x.web');
});

test('social sign-in keeps the age and terms gate; second visit logs straight in', () => {
  const app = mk(); const identity = { provider: 'google', sub: 'g-42', email: 'x@y.z' };
  const e1 = app.socialEntry(identity); assert.equal(e1.kind, 'new');
  assert.throws(() => app.socialRegister({ code: e1.code, name: 'kidd', birthDate: '2012-01-01', acceptTerms: T }), /18/);
  assert.throws(() => app.socialRegister({ code: e1.code, name: 'adult', birthDate: '1990-01-01', acceptTerms: 'no' }), /תקנון/);
  const { user } = app.socialRegister({ code: e1.code, name: 'adult', birthDate: '1990-01-01', acceptTerms: T });
  assert.equal(user.pw, undefined); assert.equal(user.identities[0].sub, 'g-42');
  assert.throws(() => app.socialRegister({ code: e1.code, name: 'adult2', birthDate: '1990-01-01', acceptTerms: T }), /פג תוקף/, 'code is single-use');
  const e2 = app.socialEntry(identity); assert.equal(e2.kind, 'login');
  assert.equal(app.loginWithCode(e2.code).user.id, user.id);
  assert.equal(app.publicUser(user).hasPassword, false);
});
