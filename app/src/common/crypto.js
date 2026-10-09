// End-to-end encryption for password protected shares.
//
// Key material: PBKDF2(password, salt = share id) -> 64 bytes. The first half
// is the AES-GCM key and never leaves the device. The second half, hex
// encoded, is sent to the server in place of the password; the server hashes
// and verifies it exactly as it did the raw password.
//
// Files are encrypted in fixed chunks so upload and download can stream and
// any byte range can be reproduced on resume. Nonce = 8 random bytes per file
// + 4 byte big-endian chunk index. Each chunk grows by the 16 byte GCM tag.

export const CHUNK = 5000000;
export const TAG = 16;
export const CIPHER_CHUNK = CHUNK + TAG;
const ITERATIONS = 600000;

const subtle = globalThis.crypto.subtle;
const encoder = new TextEncoder();

export const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
export const unhex = str => new Uint8Array(str.match(/../g).map(h => parseInt(h, 16)));

export async function deriveKeys(password, sid) {
  const base = await subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(sid), iterations: ITERATIONS }, base, 512);
  const key = await subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { key, authToken: hex(bits.slice(32)) };
}

export const randomIv = () => globalThis.crypto.getRandomValues(new Uint8Array(8));

function nonce(iv, index) {
  const n = new Uint8Array(12);
  n.set(iv);
  new DataView(n.buffer).setUint32(8, index);
  return n;
}

export const encryptChunk = (key, iv, index, data) => subtle.encrypt({ name: 'AES-GCM', iv: nonce(iv, index) }, key, data);
export const decryptChunk = (key, iv, index, data) => subtle.decrypt({ name: 'AES-GCM', iv: nonce(iv, index) }, key, data);

export const cipherSize = size => size + TAG * Math.ceil(size / CHUNK);
export const plainSize = size => size - TAG * Math.ceil(size / CIPHER_CHUNK);

// tus-js-client fileReader: presents the ciphertext as a sliceable source.
// Deterministic nonces mean re-encrypting a chunk gives identical bytes, so
// resuming from any offset is safe.
export function encryptingReader(key, iv) {
  return {
    openFile(file) {
      return Promise.resolve({
        size: cipherSize(file.size),
        async slice(start, end) {
          const first = Math.floor(start / CIPHER_CHUNK);
          const last = Math.ceil(end / CIPHER_CHUNK);
          const parts = [];
          for (let i = first; i < last; i++) {
            const plain = await file.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer();
            parts.push(await encryptChunk(key, iv, i, plain));
          }
          const offset = first * CIPHER_CHUNK;
          return { value: new Blob(parts).slice(start - offset, end - offset) };
        },
        close() {}
      });
    }
  };
}

// Regroups a byte stream into exact `size` frames (last one may be shorter).
export async function* reframe(stream, size) {
  const reader = stream.getReader();
  let parts = [];
  let have = 0;
  const take = n => {
    const out = new Uint8Array(n);
    let off = 0;
    while (off < n) {
      const p = parts[0];
      const len = Math.min(p.length, n - off);
      out.set(p.subarray(0, len), off);
      off += len;
      if (len === p.length) parts.shift(); else parts[0] = p.subarray(len);
    }
    have -= n;
    return out;
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    parts.push(value);
    have += value.length;
    while (have >= size) yield take(size);
  }
  if (have > 0) yield take(have);
}

// Decrypts a ciphertext stream chunk by chunk into `writable`.
export async function decryptStream(key, iv, stream, writable) {
  const writer = writable.getWriter();
  try {
    let index = 0;
    for await (const chunk of reframe(stream, CIPHER_CHUNK)) {
      await writer.write(new Uint8Array(await decryptChunk(key, iv, index++, chunk)));
    }
    await writer.close();
  } catch (e) {
    await writer.abort(e).catch(() => {});
    throw e;
  }
}
