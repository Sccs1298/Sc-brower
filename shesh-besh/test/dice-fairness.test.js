// Fairness checks for the dice (adapted from the card-game skill's shuffle checks).
// Chi-square critical values at p = 0.01: 5 dof → 15.09, 35 dof → 57.34.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { rollAt, newServerSeed, gameDiceFactory, verifyCommitment } from '../src/server/dice.js';

const chi = (counts, expected) => counts.reduce((s, c) => s + (c - expected) ** 2 / expected, 0);

test('each die face is uniform (60,000 rolls, chi-square, p=0.01)', () => {
  const { serverSeed } = newServerSeed(); const faces = new Array(6).fill(0);
  for (let i = 0; i < 30000; i++) { const [a, b] = rollAt(serverSeed, 'client', 'g0', i); faces[a - 1]++; faces[b - 1]++; }
  const x2 = chi(faces, 10000);
  assert.ok(x2 < 15.09, `faces ${faces} chi2=${x2.toFixed(2)}`);
});

test('all 36 ordered pairs are uniform and the two dice are independent (72,000 rolls)', () => {
  const { serverSeed } = newServerSeed(); const pairs = new Array(36).fill(0); let doubles = 0;
  for (let i = 0; i < 72000; i++) { const [a, b] = rollAt(serverSeed, 'c2', 'g1', i); pairs[(a - 1) * 6 + (b - 1)]++; if (a === b) doubles++; }
  const x2 = chi(pairs, 2000);
  assert.ok(x2 < 57.34, `chi2=${x2.toFixed(2)}`);
  assert.ok(Math.abs(doubles / 72000 - 1 / 6) < 0.006, `doubles rate ${(doubles / 72000).toFixed(4)}`);
});

test('no streak bias: consecutive rolls are uncorrelated', () => {
  const { serverSeed } = newServerSeed(); let same = 0; let prev = null; const N = 60000;
  for (let i = 0; i < N; i++) { const [a] = rollAt(serverSeed, 'c3', 'g2', i); if (a === prev) same++; prev = a; }
  assert.ok(Math.abs(same / (N - 1) - 1 / 6) < 0.008, `repeat rate ${(same / N).toFixed(4)}`);
});

test('same seeds replay the same dice; a different client seed changes them; commitment verifies', () => {
  const { serverSeed, commitment } = newServerSeed();
  const f1 = gameDiceFactory(serverSeed, 'abc'); const f2 = gameDiceFactory(serverSeed, 'abc'); const f3 = gameDiceFactory(serverSeed, 'abd');
  const seq = (f) => Array.from({ length: 50 }, (_, i) => f('g')(i).join('')).join(',');
  assert.equal(seq(f1), seq(f2));
  assert.notEqual(seq(f1), seq(f3));
  assert.ok(verifyCommitment(serverSeed, commitment));
  assert.ok(!verifyCommitment(crypto.randomBytes(32).toString('hex'), commitment));
});
