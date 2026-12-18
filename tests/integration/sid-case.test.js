'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('node:http');

// The share must exist on disk before endpoints.js loads, since the db
// imports the upload dir when it is required
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nyshare-sidcase-'));
process.env.PSITRANSFER_UPLOAD_DIR = tmpDir;

const SID = 'abc2345';
const KEY = '00000000-0000-4000-8000-000000000002';
fs.mkdirSync(path.join(tmpDir, SID));
fs.writeFileSync(path.join(tmpDir, SID, KEY), 'hello');
fs.writeFileSync(path.join(tmpDir, SID, `${KEY}.json`), JSON.stringify({
  uploadLength: 5,
  size: 5,
  offset: 5,
  key: KEY,
  metadata: { sid: SID, key: KEY, retention: '3600', name: 'hello.txt', createdAt: String(Date.now()) },
}));

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const app = require('../../lib/endpoints');

let server;
let port;

function get(pathname) {
  return new Promise((resolve, reject) => {
    http.get({ hostname: '127.0.0.1', port, path: pathname }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location }));
    }).on('error', reject);
  });
}

before(async () => {
  // the db import is asynchronous per file
  await new Promise((resolve) => setTimeout(resolve, 200));
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('lowercase share code serves the download page', async () => {
  const res = await get(`/${SID}`);
  assert.strictEqual(res.status, 200);
});

test('uppercase share code redirects to the lowercase link', async () => {
  const res = await get(`/${SID.toUpperCase()}`);
  assert.strictEqual(res.status, 302);
  assert.strictEqual(res.location, `/${SID}`);
});

test('mixed case share code redirects too', async () => {
  const res = await get('/AbC2345');
  assert.strictEqual(res.status, 302);
  assert.strictEqual(res.location, `/${SID}`);
});

test('uppercase code of a share that does not exist is not redirected', async () => {
  const res = await get('/ZZZ9999');
  assert.notStrictEqual(res.status, 302);
});
