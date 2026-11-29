import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/server/store.js';
import { Ops } from '../src/server/ops.js';

test('errors from the same place fold into one row with a count; log is capped', () => {
  const st = new Store(null); const ops = new Ops(st);
  for (let i = 0; i < 3; i++) ops.error({ where: 'browser', msg: 'x is undefined', src: 'play.html', line: 10 });
  ops.error({ where: 'server', msg: 'boom' });
  assert.equal(st.data.errlog.length, 2);
  assert.equal(st.data.errlog[0].count, 3);
  for (let i = 0; i < 400; i++) ops.error({ where: 'browser', msg: 'e' + i });
  assert.equal(st.data.errlog.length, 300);
  ops.error({ where: 'browser', msg: 'y'.repeat(5000) }); assert.ok(st.data.errlog.at(-1).msg.length <= 300, 'clipped');
});

test('support tickets: stored, validated, closable; rate limiter counts per key', () => {
  const st = new Store(null); const ops = new Ops(st); const u = { id: 'u1', name: 'דנה' };
  assert.throws(() => ops.ticket(u, { text: ' ' }), /מילים/);
  const id = ops.ticket(u, { text: 'לא מצליח למשוך', screen: 'cash', build: 'b1' });
  assert.equal(st.data.tickets[0].status, 'open');
  assert.equal(ops.closeTicket(id).status, 'done');
  let blocked = 0; for (let i = 0; i < 7; i++) if (ops.limited('k', 5, 60_000)) blocked++;
  assert.equal(blocked, 2);
});
