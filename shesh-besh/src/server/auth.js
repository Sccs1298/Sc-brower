// Passwords + OAuth sign-in (Google, Apple, Facebook). No third-party dependencies.
//
// Providers switch on only when their credentials are present in the environment:
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
//   FACEBOOK_APP_ID, FACEBOOK_APP_SECRET            (FB_GRAPH_VERSION optional, default v23.0)
//   APPLE_CLIENT_ID (Services ID), APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY (.p8 contents)
// Redirect URI for each provider:  <PUBLIC_URL>/auth/<google|facebook|apple>/callback
import crypto from 'node:crypto';
import { promisify } from 'node:util';
const scryptAsync = promisify(crypto.scrypt);

const b64u = (x) => Buffer.from(x).toString('base64url');
const STATE_TTL = 10 * 60_000;

// ---------- passwords (scrypt, per-user salt) ----------
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return { alg: 'scrypt', salt: salt.toString('hex'), hash: crypto.scryptSync(String(pw), salt, 64).toString('hex') };
}
const DUMMY = { salt: '00'.repeat(16), hash: '00'.repeat(64) };
/** Always does the same amount of work, whether or not the account exists. */
export function verifyPassword(pw, rec) {
  const r = rec || DUMMY;
  const h = crypto.scryptSync(String(pw), Buffer.from(r.salt, 'hex'), 64);
  return crypto.timingSafeEqual(h, Buffer.from(r.hash, 'hex')) && !!rec;
}
/** Same as above but on libuv's thread pool, so a burst of logins never blocks the game loop. */
export async function hashPasswordAsync(pw) {
  const salt = crypto.randomBytes(16);
  return { alg: 'scrypt', salt: salt.toString('hex'), hash: (await scryptAsync(String(pw), salt, 64)).toString('hex') };
}
export async function verifyPasswordAsync(pw, rec) {
  const r = rec || DUMMY;
  const h = await scryptAsync(String(pw), Buffer.from(r.salt, 'hex'), 64);
  return crypto.timingSafeEqual(h, Buffer.from(r.hash, 'hex')) && !!rec;
}
export function passwordProblem(pw, name = '') {
  pw = String(pw ?? '');
  if (pw.length < 8) return 'הסיסמה חייבת להכיל לפחות 8 תווים';
  if (pw.length > 128) return 'הסיסמה ארוכה מדי';
  if (name && pw.toLowerCase() === String(name).toLowerCase()) return 'הסיסמה לא יכולה להיות זהה לכינוי';
  if (/^(.)\1+$/.test(pw) || ['12345678', '123456789', '1234567890', 'password', 'qwertyui', '11111111'].includes(pw.toLowerCase())) return 'הסיסמה קלה מדי לניחוש';
  return null;
}

// ---------- OAuth ----------
export const PROVIDERS = ['google', 'facebook', 'apple'];

function jwtPayload(idToken) {
  const part = String(idToken || '').split('.')[1];
  if (!part) throw new Error('bad id_token');
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

export class SocialAuth {
  constructor(env = process.env, { fetchFn = fetch, now = () => Date.now() } = {}) {
    this.env = env; this.fetch = fetchFn; this.now = now;
    this.states = new Map(); // state -> { provider, nonce, at }
    this.gv = env.FB_GRAPH_VERSION || 'v23.0';
  }

  enabled() {
    const e = this.env;
    return {
      google: !!(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET),
      facebook: !!(e.FACEBOOK_APP_ID && e.FACEBOOK_APP_SECRET),
      apple: !!(e.APPLE_CLIENT_ID && e.APPLE_TEAM_ID && e.APPLE_KEY_ID && e.APPLE_PRIVATE_KEY),
    };
  }

  _gc() { for (const [k, v] of this.states) if (this.now() - v.at > STATE_TTL) this.states.delete(k); }

  /** Returns the provider's login URL (the caller redirects the browser there). */
  startUrl(provider, base) {
    if (!this.enabled()[provider]) throw new Error('provider disabled');
    this._gc();
    const state = crypto.randomBytes(16).toString('hex'); const nonce = crypto.randomBytes(16).toString('hex');
    this.states.set(state, { provider, nonce, at: this.now() });
    const redirect_uri = `${base}/auth/${provider}/callback`; const e = this.env;
    if (provider === 'google') {
      return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: e.GOOGLE_CLIENT_ID, redirect_uri, response_type: 'code', scope: 'openid email profile', state, nonce, prompt: 'select_account' });
    }
    if (provider === 'facebook') {
      return `https://www.facebook.com/${this.gv}/dialog/oauth?` + new URLSearchParams({ client_id: e.FACEBOOK_APP_ID, redirect_uri, response_type: 'code', scope: 'public_profile,email', state });
    }
    return 'https://appleid.apple.com/auth/authorize?' + new URLSearchParams({ client_id: e.APPLE_CLIENT_ID, redirect_uri, response_type: 'code', response_mode: 'form_post', scope: 'name email', state, nonce });
  }

  _appleSecret() {
    const e = this.env; const iat = Math.floor(this.now() / 1000);
    const head = b64u(JSON.stringify({ alg: 'ES256', kid: e.APPLE_KEY_ID, typ: 'JWT' }));
    const body = b64u(JSON.stringify({ iss: e.APPLE_TEAM_ID, iat, exp: iat + 600, aud: 'https://appleid.apple.com', sub: e.APPLE_CLIENT_ID }));
    const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: String(e.APPLE_PRIVATE_KEY).replace(/\\n/g, '\n'), dsaEncoding: 'ieee-p1363' });
    return `${head}.${body}.${b64u(sig)}`;
  }

  async _json(url, init) {
    const r = await this.fetch(url, init);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`provider http ${r.status}`);
    return j;
  }

  /** Exchanges the callback params for a verified identity: { provider, sub, email, name }. */
  async handleCallback(provider, params, base) {
    if (!PROVIDERS.includes(provider) || !this.enabled()[provider]) throw new Error('provider disabled');
    if (params.error) throw new Error('cancelled');
    const st = this.states.get(params.state); this.states.delete(params.state);
    if (!st || st.provider !== provider || this.now() - st.at > STATE_TTL) throw new Error('bad state');
    if (!params.code) throw new Error('no code');
    const redirect_uri = `${base}/auth/${provider}/callback`; const e = this.env;
    const form = (o) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o) });

    if (provider === 'facebook') {
      const t = await this._json(`https://graph.facebook.com/${this.gv}/oauth/access_token?` + new URLSearchParams({ client_id: e.FACEBOOK_APP_ID, client_secret: e.FACEBOOK_APP_SECRET, redirect_uri, code: params.code }));
      const me = await this._json(`https://graph.facebook.com/${this.gv}/me?` + new URLSearchParams({ fields: 'id,name,email', access_token: t.access_token }));
      if (!me.id) throw new Error('no id');
      return { provider, sub: String(me.id), email: me.email || null, name: me.name || '' };
    }

    // Google / Apple: OIDC id_token received straight from the token endpoint over TLS.
    const t = provider === 'google'
      ? await this._json('https://oauth2.googleapis.com/token', form({ code: params.code, client_id: e.GOOGLE_CLIENT_ID, client_secret: e.GOOGLE_CLIENT_SECRET, redirect_uri, grant_type: 'authorization_code' }))
      : await this._json('https://appleid.apple.com/auth/token', form({ code: params.code, client_id: e.APPLE_CLIENT_ID, client_secret: this._appleSecret(), redirect_uri, grant_type: 'authorization_code' }));
    const c = jwtPayload(t.id_token);
    const aud = provider === 'google' ? e.GOOGLE_CLIENT_ID : e.APPLE_CLIENT_ID;
    const issOk = provider === 'google' ? ['accounts.google.com', 'https://accounts.google.com'].includes(c.iss) : c.iss === 'https://appleid.apple.com';
    if (!issOk || c.aud !== aud || c.nonce !== st.nonce || !c.sub || (c.exp && c.exp * 1000 < this.now())) throw new Error('bad token');
    let name = c.name || '';
    if (provider === 'apple' && params.user) { try { const u = JSON.parse(params.user); name = [u.name?.firstName, u.name?.lastName].filter(Boolean).join(' '); } catch { /* optional */ } }
    return { provider, sub: String(c.sub), email: c.email || null, name };
  }
}
