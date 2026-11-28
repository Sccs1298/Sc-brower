import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/server/store.js';
import { App } from '../src/server/app.js';

test('leaderboard orders by level (XP), breaks ties by rating, hides private fields, reports own rank', () => {
  const app = new App(new Store(null));
  const mk = (name, xp, rating, games = 1) => { const { user } = app.register({ name, birthDate: '1990-01-01', acceptTerms: '2026-11-beta-1' }); Object.assign(user, { xp, rating, games, wins: 0 }); return user; };
  const a = mk('אלף', 100, 1500); const b = mk('בית', 900, 1400); const c = mk('גימל', 900, 1600); const lurker = mk('נעלם', 0, 1500, 0);
  const lb = app.leaderboard();
  assert.deepEqual(lb.map((r) => r.name), ['גימל', 'בית', 'אלף'], 'XP first, rating breaks the tie, never-played users are left out');
  assert.equal(lb[0].level, 5); assert.equal(lb[2].level, 2);
  assert.ok(lb.every((r) => !('id' in r) && !('tokenHash' in r)));
  assert.equal(app.myRank(a).rank, 3);
  assert.equal(app.myRank(lurker).rank, 4, 'someone who has not played yet still sees their own row, after everyone ranked');
});
