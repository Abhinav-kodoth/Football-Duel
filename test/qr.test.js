import test from 'node:test';
import assert from 'node:assert/strict';
import { joinUrl, qrSvg } from '../src/server/qr.js';
import { isValidCode, generateCode } from '../src/server/rooms.js';

test('joinUrl puts the code in a ?join= query, whatever the trailing slash', () => {
  assert.equal(joinUrl('http://192.168.1.5:3000', 'K7QF'), 'http://192.168.1.5:3000/?join=K7QF');
  assert.equal(joinUrl('https://duel.example.com/', 'K7QF'), 'https://duel.example.com/?join=K7QF');
});

test('qrSvg returns SVG markup', async () => {
  const svg = await qrSvg('http://localhost:3000/?join=K7QF');
  assert.match(svg, /^<svg /);
  assert.match(svg, /viewBox/);
});

test('the same text always gives the same picture, different text a different one', async () => {
  const a = await qrSvg(joinUrl('http://x.test', 'AAAA'));
  assert.equal(a, await qrSvg(joinUrl('http://x.test', 'AAAA')));
  assert.notEqual(a, await qrSvg(joinUrl('http://x.test', 'BBBB')));
});

test('isValidCode accepts generated codes and rejects everything else', () => {
  for (let i = 0; i < 100; i++) assert.ok(isValidCode(generateCode()));
  for (const bad of ['', 'ABC', 'ABCDE', 'abcd', 'AB0D', 'AB1D', 'ABOD', '../..', 'AB D', undefined, null, 1234]) {
    assert.equal(isValidCode(bad), false, `${bad} should be invalid`);
  }
});
