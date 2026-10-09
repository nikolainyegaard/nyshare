'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const cryptoMod = import('../../app/src/common/crypto.js');

function randomBytes(n) {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 65536) crypto.getRandomValues(out.subarray(i, Math.min(n, i + 65536)));
  return out;
}

function collect() {
  const chunks = [];
  const writable = new WritableStream({ write(c) { chunks.push(c); } });
  return { writable, bytes: () => Buffer.concat(chunks) };
}

test('size helpers round trip', async () => {
  const { cipherSize, plainSize, CHUNK } = await cryptoMod;
  for (const n of [0, 1, CHUNK - 1, CHUNK, CHUNK + 1, 2 * CHUNK + 12345]) {
    assert.strictEqual(plainSize(cipherSize(n)), n);
  }
});

test('deriveKeys is deterministic and keeps the password off the wire', async () => {
  const { deriveKeys } = await cryptoMod;
  const a = await deriveKeys('hunter2', 'abc1234');
  const b = await deriveKeys('hunter2', 'abc1234');
  const c = await deriveKeys('hunter2', 'zzz9999');
  assert.strictEqual(a.authToken, b.authToken);
  assert.notStrictEqual(a.authToken, c.authToken);
  assert.match(a.authToken, /^[0-9a-f]{64}$/);
  assert.ok(!a.authToken.includes('hunter2'));
});

test('tus reader slices at arbitrary offsets and decryptStream restores the file', async () => {
  const { deriveKeys, randomIv, encryptingReader, decryptStream, cipherSize, CHUNK } = await cryptoMod;
  const { key } = await deriveKeys('pw', 'sid');
  const iv = randomIv();
  const plain = randomBytes(2 * CHUNK + 777);
  const source = await encryptingReader(key, iv).openFile(new Blob([plain]));
  assert.strictEqual(source.size, cipherSize(plain.length));

  // unaligned slices, as tus produces after a resume mid chunk
  const cuts = [0, 1000, CHUNK - 3, CHUNK + 20, 2 * CHUNK + 16, source.size];
  const parts = [];
  for (let i = 1; i < cuts.length; i++) {
    const { value } = await source.slice(cuts[i - 1], cuts[i]);
    parts.push(await value.arrayBuffer());
  }
  const cipher = new Blob(parts);
  assert.strictEqual(cipher.size, source.size);

  const sink = collect();
  await decryptStream(key, iv, cipher.stream(), sink.writable);
  assert.ok(sink.bytes().equals(Buffer.from(plain)));
});

test('decryptStream rejects a wrong key', async () => {
  const { deriveKeys, randomIv, encryptingReader, decryptStream } = await cryptoMod;
  const iv = randomIv();
  const { key } = await deriveKeys('pw', 'sid');
  const { key: wrong } = await deriveKeys('pw2', 'sid');
  const source = await encryptingReader(key, iv).openFile(new Blob([randomBytes(100)]));
  const { value } = await source.slice(0, source.size);
  await assert.rejects(decryptStream(wrong, iv, value.stream(), collect().writable));
});
