import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchSession } from '../src/server/session.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function session(limit) {
  const ended = [];
  const s = new MatchSession({
    seats: { A: { userId: 'ua', name: 'A', rating: 1500, clientSeed: 'a' }, B: { userId: 'ub', name: 'B', rating: 1500, clientSeed: 'b' } },
    config: { mode: 'classic', length: 3, cube: true }, turnLimitMs: limit,
    hooks: { send() {}, onEnd: (x) => ended.push(x) },
  });
  s.start();
  return { s, ended };
}

test('running out of time loses the whole match, not just the game', async () => {
  const { s, ended } = session(60);
  const late = s.actor(0); const v = s.view(late);
  assert.equal(v.boards[0].clock.seat, late);
  assert.ok(v.boards[0].clock.msLeft <= 60 && v.boards[0].clock.limitMs === 60);
  await wait(160);
  assert.equal(ended.length, 1);
  assert.equal(s.match.over, true);
  assert.equal(s.match.winner, late === 'A' ? 'B' : 'A');
  assert.deepEqual(s.match.forfeited, { seat: late, reason: 'timeout' });
  assert.equal(s.view('A').forfeited.reason, 'timeout');
  assert.equal(s.match.score.A + s.match.score.B < 3, true, 'match ended early by forfeit');
});

test('acting in time restarts the clock', async () => {
  const { s } = session(250);
  await wait(150);
  const seat = s.actor(0); const g = s.match.current();
  assert.equal(g.phase, 'move');
  s.act(seat === 'A' ? 'ua' : 'ub', { action: 'move', moves: g.legal[0].moves });
  await wait(150); // 300ms since start, but only 150ms since the last action
  assert.equal(s.match.over, false);
  await wait(250);
  assert.equal(s.match.over, true);
  for (const t of s.timers.values()) clearTimeout(t);
});
