import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createBackgroundExportHost } from '../server/background-export.mjs';
import { createExportRateLimiter } from '../server/export-rate-limit.mjs';

const frontendOrigin = 'https://hornbil.xyz';
const apiHost = 'api.hornbil.xyz';
const publicOrigin = `https://${apiHost}`;
const exportPath = '/api/exports';
const unknownJob = `${exportPath}/${'a'.repeat(48)}`;

async function startServer(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

async function createFixture(t) {
  let host;
  const local = createServer((req, res) => host.middleware(req, res, () => {
    res.writeHead(404).end();
  }));
  const proxy = createServer((req, res) => host.proxyHandler(req, res));
  t.after(async () => {
    host?.close();
    await Promise.all([local, proxy].filter(server => server.listening).map(server =>
      new Promise(resolve => server.close(resolve))));
  });

  const port = await startServer(local);
  const renderOrigin = `http://127.0.0.1:${port}`;
  const previousBrowser = process.env.RECAP_CHROME_BIN;
  // Node rejects Chrome's launch flags, producing a failed job without running a browser.
  const uid = process.getuid?.() === 0 ? t.mock.method(process, 'getuid', () => 1000) : undefined;
  try {
    process.env.RECAP_CHROME_BIN = process.execPath;
    host = createBackgroundExportHost({ renderOrigin, allowedOrigins: [renderOrigin], publicOrigin, frontendOrigin });
  } finally {
    uid?.mock.restore();
    if (previousBrowser === undefined) delete process.env.RECAP_CHROME_BIN;
    else process.env.RECAP_CHROME_BIN = previousBrowser;
  }

  const proxyPort = await startServer(proxy);
  return {
    local: (path, options) => send(port, path, options),
    proxy: (path, options = {}) => send(proxyPort, path, {
      ...options,
      headers: { Host: apiHost, 'X-Recap-Client-IP': '192.0.2.12', ...options.headers },
    }),
  };
}

function send(port, path, { method = 'GET', headers, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path, method, headers, signal: AbortSignal.timeout(5000) }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

function upload(headers = {}, spec = 'not JSON') {
  const body = Buffer.from(`--recap-test\r\nContent-Disposition: form-data; name="spec"\r\n\r\n${spec}\r\n--recap-test--\r\n`);
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'multipart/form-data; boundary=recap-test',
      'Content-Length': body.length,
      ...headers,
    },
    body,
  };
}

test('the public proxy exposes only the export API at its configured host', async t => {
  const { proxy } = await createFixture(t);
  assert.equal((await proxy(exportPath, { headers: { Host: 'other.example' } })).status, 403);
  assert.equal((await proxy(exportPath, { headers: { 'X-Recap-Client-IP': 'invalid', 'X-Forwarded-For': '192.0.2.12' } })).status, 403);

  for (const path of ['/api/renderer', `/api/renderer/${'a'.repeat(48)}`, '/background-renderer.html']) {
    assert.equal((await proxy(path, { headers: { Origin: frontendOrigin } })).status, 404);
  }
  for (const path of [unknownJob, `${unknownJob}/download`]) {
    const response = await proxy(path);
    assert.equal(response.status, 404);
    assert.equal(JSON.parse(response.body).error, 'This background export is no longer available.');
  }
});

test('the public proxy permits CORS only for the configured frontend', async t => {
  const { proxy } = await createFixture(t);
  const browser = { Origin: frontendOrigin, 'Sec-Fetch-Site': 'same-site' };
  const availability = await proxy(exportPath, { headers: browser });
  assert.equal(availability.status, 200);
  assert.deepEqual(JSON.parse(availability.body), { available: true });
  assert.equal(availability.headers['access-control-allow-origin'], frontendOrigin);
  assert.match(availability.headers.vary, /\bOrigin\b/i);

  const preflight = {
    ...browser,
    'Access-Control-Request-Method': 'DELETE',
    'Access-Control-Request-Headers': 'content-type',
  };
  const allowed = await proxy(unknownJob, { method: 'OPTIONS', headers: preflight });
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers['access-control-allow-origin'], frontendOrigin);
  assert.match(allowed.headers['access-control-allow-methods'], /\bDELETE\b/i);
  assert.match(allowed.headers['access-control-allow-headers'], /\bcontent-type\b/i);
  assert.equal((await proxy(unknownJob, { method: 'OPTIONS', headers: { ...preflight, 'Access-Control-Request-Headers': 'X-Recap-Client-IP' } })).status, 403);

  const invalid = await proxy(exportPath, upload(browser));
  assert.equal(invalid.status, 400);
  assert.equal(invalid.headers['access-control-allow-origin'], frontendOrigin);
  const foreign = await proxy(exportPath, upload({ Origin: 'https://other.example', 'Sec-Fetch-Site': 'cross-site' }));
  assert.equal(foreign.status, 403);
  assert.equal(foreign.headers['access-control-allow-origin'], undefined);
  assert.equal((await proxy(exportPath, upload())).status, 403);
  assert.equal((await proxy(unknownJob, { method: 'DELETE' })).status, 403);
});

test('public uploads share an IP quota, while reads and private previews stay available', async t => {
  const { local, proxy } = await createFixture(t);
  const browser = { Origin: frontendOrigin };
  for (let attempt = 1; attempt <= 3; attempt++) {
    const response = await proxy(exportPath, upload({ ...browser, 'X-Forwarded-For': `192.0.2.${attempt}` }));
    assert.equal(response.status, 400);
  }

  const limited = await proxy(exportPath, upload({ ...browser, 'X-Forwarded-For': '192.0.2.55' }));
  assert.equal(limited.status, 429);
  const retryAfter = Number(limited.headers['retry-after']);
  assert.ok(Number.isInteger(retryAfter) && retryAfter > 0 && retryAfter <= 600);
  assert.equal(limited.headers['access-control-allow-origin'], frontendOrigin);
  assert.equal((await proxy(exportPath, { headers: browser })).status, 200);
  assert.equal((await proxy(exportPath, upload({ ...browser, 'X-Recap-Client-IP': '192.0.2.13' }))).status, 400);

  for (let attempt = 0; attempt < 4; attempt++) {
    assert.equal((await local(exportPath, upload())).status, 400);
  }
});

test('a full export history makes room only for a valid new export', async t => {
  const { local } = await createFixture(t);
  const spec = JSON.stringify({
    scenes: [{ prompt: 'A memory', caption: 'A caption' }],
    look: 'original',
    effect: 'fade',
  });
  const jobPaths = [];
  for (let index = 0; index < 12; index++) {
    const response = await local(exportPath, upload({}, spec));
    assert.equal(response.status, 202);
    const jobPath = `${exportPath}/${JSON.parse(response.body).id}`;
    jobPaths.push(jobPath);

    const deadline = performance.now() + 5_000;
    let state;
    do {
      const status = await local(jobPath);
      assert.equal(status.status, 200);
      state = JSON.parse(status.body).state;
      if (state !== 'failed') await delay(10);
    } while (state !== 'failed' && performance.now() < deadline);
    assert.equal(state, 'failed');
  }

  assert.equal((await local(exportPath, upload())).status, 400);
  assert.equal((await local(jobPaths[0])).status, 200);

  assert.equal((await local(exportPath, upload({}, spec))).status, 202);
  assert.equal((await local(jobPaths[0])).status, 404);
  assert.equal((await local(jobPaths[1])).status, 200);
});

test('the upload quota resets after ten minutes', () => {
  const limiter = createExportRateLimiter();
  for (let attempt = 0; attempt < 3; attempt++) assert.equal(limiter.consume('192.0.2.12', 0), 0);
  assert.equal(limiter.consume('192.0.2.12', 599_999), 1);
  assert.equal(limiter.consume('192.0.2.12', 600_000), 0);
});
