// Load test: N simultaneous players (default 100) against a fresh local server.
// 60% play a bot, 40% are paired with each other through the matchmaking queue.
// Reports: matches finished, server reply latency after each move (p50/p95/max), errors, server memory/CPU.
//   node scripts/loadtest.js [players=100]
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import WebSocket from 'ws';

const N = Number(process.argv[2] || 100); const PORT = 4100 + Math.floor(Math.random() * 500);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'load-'));
const srv = spawn(process.execPath, ['src/server/index.js'], { env: { ...process.env, PORT: String(PORT), DB_FILE: path.join(dir, 'db.json'), REQUIRE_PASSWORD: '0', RATE_LIMIT: '1000' }, stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((r) => srv.stdout.on('data', (d) => String(d).includes('beta on') && r()));

const lat = []; let errors = 0; let finished = 0; const errMsgs = new Map();
const cpu0 = fs.readFileSync(`/proc/${srv.pid}/stat`, 'utf8').split(' '); const t0 = Date.now();
function player(i, mode) {
  return new Promise((done) => {
    const ws = new WebSocket(`ws://localhost:${PORT}/ws`); let sentAt = 0; let over = false;
    const finish = () => { if (!over) { over = true; ws.close(); done(); } };
    const timer = setTimeout(finish, 150_000);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'register', name: `load${i}_${Date.now() % 100000}`, birthDate: '1990-01-01', acceptTerms: '2026-11-beta-1', password: 'load-test-pass-1' })));
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.t === 'error') { errors++; errMsgs.set(m.msg, (errMsgs.get(m.msg) || 0) + 1); return; }
      if (m.t === 'welcome') ws.send(JSON.stringify(mode === 'bot' ? { t: 'bot', mode: 'classic', length: 1, level: 'beginner', clientSeed: 's' + i } : { t: 'queue', mode: 'classic', length: 1, clientSeed: 'q' + i }));
      if (m.t !== 'match') return;
      if (sentAt) { lat.push(Date.now() - sentAt); sentAt = 0; }
      const v = m.view; if (v.over) { finished++; clearTimeout(timer); return finish(); }
      const b = v.boards[0];
      if (!b.yourTurn) return;
      const act = b.mustAnswerDouble ? { action: 'take' } : b.phase === 'roll' && b.canDouble ? { action: 'roll' } : b.legal ? { action: 'move', moves: b.legal[0] } : null;
      if (!act) return;
      setTimeout(() => { sentAt = Date.now(); ws.send(JSON.stringify({ t: 'act', matchId: v.id, board: 0, ...act })); }, 150 + Math.random() * 250); // a human-ish pause
    });
    ws.on('error', () => { errors++; finish(); });
  });
}
const jobs = Array.from({ length: N }, (_, i) => player(i, i < Math.round(N * 0.6) ? 'bot' : 'queue'));
let peakRss = 0; const memT = setInterval(() => { const kb = Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${srv.pid}/status`, 'utf8'))[1]); peakRss = Math.max(peakRss, kb); }, 250);
await Promise.all(jobs);
clearInterval(memT);
const cpu1 = fs.readFileSync(`/proc/${srv.pid}/stat`, 'utf8').split(' '); const ticks = (Number(cpu1[13]) + Number(cpu1[14])) - (Number(cpu0[13]) + Number(cpu0[14]));
const secs = (Date.now() - t0) / 1000; lat.sort((a, b) => a - b); const q = (f) => lat[Math.min(lat.length - 1, Math.floor(lat.length * f))];
const dbKB = Math.round(fs.statSync(path.join(dir, 'db.json')).size / 1024);
console.log(JSON.stringify({ dbSizeKB: dbKB, players: N, matchesFinished: finished, seconds: +secs.toFixed(1), moves: lat.length, replyMs: { p50: q(0.5), p95: q(0.95), p99: q(0.99), max: lat.at(-1) }, errors, errorKinds: Object.fromEntries(errMsgs), serverPeakMemMB: Math.round(peakRss / 1024), serverCpuAvgPct: +((ticks / 100) / secs * 100).toFixed(1) }, null, 1));
srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(0);
