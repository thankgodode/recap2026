import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { isIP, isIPv4, SocketAddress } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createExportRateLimiter } from './export-rate-limit.mjs';

const MAX_UPLOAD_BYTES = 128 * 1024 * 1024;
const MAX_RESULT_BYTES = 128 * 1024 * 1024;
const MAX_PENDING_JOBS = 2;
const MAX_SAVED_JOBS = 12;
const RESULT_LIFETIME = 60 * 60_000;
const RENDER_TIMEOUT = 15 * 60_000;
const TOKEN = /^[a-f0-9]{48}$/;
const PART = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const PUBLIC_EXPORT_PATH = /^\/api\/exports(?:\/([a-f0-9]{48})(?:\/(download))?)?\/?$/;
const PUBLIC_EXPORT_METHODS = ['GET', 'POST', 'DELETE'];
const demoPaths = new Set(['/demo/dusk-drive.webp', '/demo/kitchen-coffee.webp', '/demo/friends-table.webp']);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function chromeExecutable() {
  if (process.getuid?.() === 0) return undefined;
  const systemPaths = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  ];
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome.exe'];
  const candidates = process.env.RECAP_CHROME_BIN
    ? [process.env.RECAP_CHROME_BIN]
    : [...(process.env.PATH ?? '').split(delimiter).filter(Boolean).flatMap(path => names.map(name => join(path, name))), ...systemPaths];
  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK);
      return resolve(candidate);
    } catch {
      // Try the next installed browser.
    }
  }
}

async function readBody(request, limit) {
  if (Number(request.headers['content-length']) > limit) {
    throw new RequestError(413, 'This export is too large for the background renderer.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw new RequestError(413, 'This export is too large for the background renderer.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function readJson(request) {
  const body = await readBody(request, 4_096);
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw new RequestError(400, 'Invalid export status update.');
  }
}

function selectPart(form, uploads, part, kind) {
  if (typeof part !== 'string' || !PART.test(part)) throw new RequestError(400, 'Invalid media field.');
  const parts = form.getAll(part);
  const file = parts[0];
  if (parts.length !== 1 || !(file instanceof File) || !file.size) {
    throw new RequestError(400, 'The export is missing a media file.');
  }
  const expected = kind === 'video' ? 'video/' : kind === 'audio' ? 'audio/' : 'image/';
  const generic = !file.type || file.type === 'application/octet-stream';
  if ((!generic && !file.type.startsWith(expected) && !(kind === 'audio' && file.type === 'video/mp4')) ||
      file.type === 'image/svg+xml') {
    throw new RequestError(400, 'The export contains an unsupported media type.');
  }
  uploads.set(part, file);
  return part;
}

function readSpec(form) {
  let spec;
  try {
    const raw = form.get('spec');
    if (typeof raw !== 'string' || raw.length > 128 * 1024) throw new Error();
    spec = JSON.parse(raw);
  } catch {
    throw new RequestError(400, 'Invalid recap export.');
  }
  if (!Array.isArray(spec?.scenes) || !spec.scenes.length || spec.scenes.length > 120 ||
      !['original', 'warm', 'mono'].includes(spec.look) ||
      !['highlight-reel', 'fade', 'zoom', 'light-leak'].includes(spec.effect)) {
    throw new RequestError(400, 'Invalid recap export.');
  }
  const uploads = new Map();
  const scenes = spec.scenes.map(scene => {
    if (typeof scene?.prompt !== 'string' || typeof scene?.caption !== 'string' ||
        scene.prompt.length > 240 || scene.caption.length > 240) {
      throw new RequestError(400, 'Invalid text in a recap memory.');
    }
    const result = { prompt: scene.prompt, caption: scene.caption };
    if (scene.media !== undefined) {
      const kind = scene.media?.kind;
      if (!['image', 'screenshot', 'video'].includes(kind)) throw new RequestError(400, 'Invalid memory media.');
      if (kind === 'image' && demoPaths.has(scene.media.src) && scene.media.part === undefined) {
        result.media = { kind, src: scene.media.src };
      } else {
        result.media = { kind, part: selectPart(form, uploads, scene.media.part, kind) };
      }
    }
    return result;
  });
  const music = spec.music === undefined ? undefined : selectPart(form, uploads, spec.music, 'audio');
  const loopMusic = Boolean(music) && spec.loopMusic === true;
  return { specification: { scenes, look: spec.look, effect: spec.effect, music, loopMusic }, uploads };
}

function sendJson(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

function jobStatus({ id, state, progress, error }) {
  return { id, state, progress, error };
}

function proxyClientIp(header) {
  if (typeof header !== 'string' || header.includes('%')) return undefined;
  const family = isIP(header);
  if (family === 4) return header;
  if (family !== 6) return undefined;
  const { address } = new SocketAddress({ address: header, family: 'ipv6' });
  const mapped = address.startsWith('::ffff:') ? address.slice(7) : '';
  return isIPv4(mapped) ? mapped : address;
}

function setExportHeaders(response, proxied) {
  response.setHeader('Cache-Control', 'no-store');
  if (!proxied) response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
}

function answerPreflight(request, response) {
  const method = request.headers['access-control-request-method'];
  const headers = request.headers['access-control-request-headers'];
  if (!PUBLIC_EXPORT_METHODS.includes(method) || (headers !== undefined &&
      (typeof headers !== 'string' || headers.split(',').some(header => header.trim().toLowerCase() !== 'content-type')))) {
    throw new RequestError(403, 'That export request is not allowed.');
  }
  response.writeHead(204, {
    'Access-Control-Allow-Methods': PUBLIC_EXPORT_METHODS.join(', '),
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '600',
  });
  response.end();
}

export function createBackgroundExportHost({ renderOrigin, allowedOrigins, publicOrigin, frontendOrigin = publicOrigin }) {
  const chrome = chromeExecutable();
  const origins = new Set(allowedOrigins.map(origin => new URL(origin).origin));
  const publicHost = publicOrigin ? new URL(publicOrigin).host : undefined;
  const approvedFrontend = frontendOrigin ? new URL(frontendOrigin).origin : undefined;
  const publicRateLimit = createExportRateLimiter();
  const jobs = new Map();
  const renderers = new Map();
  let currentJob;
  let readingUploads = 0;
  let closing = false;

  function forgetExpiredJobs() {
    const now = Date.now();
    for (const [id, job] of jobs) {
      if (job.expiresAt <= now) jobs.delete(id);
    }
  }

  function makeRoomForJob() {
    forgetExpiredJobs();
    if (jobs.size < MAX_SAVED_JOBS) return;

    const history = [...jobs.values()];
    const oldest = history.find(job => job.state === 'failed') ?? history.find(job => job.state === 'ready');
    if (oldest) jobs.delete(oldest.id);
  }

  const expiryTimer = setInterval(() => {
    forgetExpiredJobs();
    publicRateLimit.prune();
  }, 60_000);
  expiryTimer.unref();

  function signalBrowser(job, signal) {
    const child = job.browser;
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
    try {
      if (process.platform === 'win32') child.kill(signal);
      else process.kill(-child.pid, signal);
    } catch {
      // The renderer may have exited before this signal arrived.
    }
  }

  function stopBrowser(job) {
    if (!job.browser || job.stopTimer) return;
    signalBrowser(job, 'SIGTERM');
    job.stopTimer = setTimeout(() => signalBrowser(job, 'SIGKILL'), 3_000);
    job.stopTimer.unref();
  }

  function stopBrowserAfterResponse(job, response) {
    if (response.destroyed) stopBrowser(job);
    else response.once('close', () => stopBrowser(job));
  }

  function finishJob(job, state, error) {
    if (job.state !== 'rendering' && job.state !== 'queued') return;
    job.state = state;
    job.error = error;
    job.expiresAt = Date.now() + RESULT_LIFETIME;
    job.uploads.clear();
    job.specification = undefined;
    if (job.token) renderers.delete(job.token);
    clearTimeout(job.renderTimer);
  }

  async function releaseBrowser(job) {
    clearTimeout(job.stopTimer);
    job.browser = undefined;
    if (job.profile) {
      const profile = job.profile;
      job.profile = undefined;
      await rm(profile, { recursive: true, force: true }).catch(() => undefined);
    }
    if (currentJob === job) currentJob = undefined;
    startNextJob();
  }

  async function launch(job) {
    try {
      job.profile = await mkdtemp(join(tmpdir(), 'recap-render-'));
      if (job.state !== 'rendering' || closing) {
        await releaseBrowser(job);
        return;
      }
      const url = new URL('/background-renderer.html', renderOrigin);
      url.hash = job.token;
      const child = spawn(chrome, [
        '--headless', '--disable-background-networking', '--disable-component-update',
        '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check',
        '--disable-extensions', '--disable-sync', '--no-pings', '--no-proxy-server',
        '--user-data-dir=' + job.profile, url.href,
      ], {
        cwd: dirname(chrome),
        detached: process.platform !== 'win32',
        stdio: 'ignore',
        windowsHide: true,
      });
      job.browser = child;
      child.once('error', error => {
        if (job.state === 'rendering') console.warn('Could not start Chrome for a recap export.', { code: error.code });
        finishJob(job, 'failed', 'The background renderer could not start Chrome.');
      });
      child.once('close', (code, signal) => {
        if (job.state === 'rendering') console.warn('Chrome exited before the recap export finished.', { code, signal });
        finishJob(job, 'failed', 'The background renderer closed before the export was ready.');
        void releaseBrowser(job);
      });
      job.renderTimer = setTimeout(() => {
        finishJob(job, 'failed', 'The background export took too long. Try a shorter recap.');
        stopBrowser(job);
      }, RENDER_TIMEOUT);
      job.renderTimer.unref();
    } catch {
      finishJob(job, 'failed', 'The background renderer could not start.');
      await releaseBrowser(job);
    }
  }

  function startNextJob() {
    if (closing || currentJob) return;
    const job = [...jobs.values()].find(candidate => candidate.state === 'queued');
    if (!job) return;
    currentJob = job;
    job.state = 'rendering';
    job.token = randomBytes(24).toString('hex');
    renderers.set(job.token, job);
    void launch(job);
  }

  async function receiveJob(request, response, clientIp) {
    if (!chrome) throw new RequestError(503, 'The computer hosting the app needs Chrome for background export.');
    const pending = [...jobs.values()].filter(job => job.state === 'queued' || job.state === 'rendering').length;
    if (pending + readingUploads >= MAX_PENDING_JOBS) {
      throw new RequestError(429, 'The background renderer is busy. Try again shortly.');
    }
    const contentType = request.headers['content-type'];
    if (typeof contentType !== 'string' || !contentType.startsWith('multipart/form-data;')) {
      throw new RequestError(400, 'The export upload is missing its media form.');
    }
    if (clientIp) {
      if (Number(request.headers['content-length']) > MAX_UPLOAD_BYTES) {
        throw new RequestError(413, 'This export is too large for the background renderer.');
      }
      const retryAfter = publicRateLimit.consume(clientIp);
      if (retryAfter) {
        response.setHeader('Retry-After', String(retryAfter));
        throw new RequestError(429, 'Export limit reached. Try again in a few minutes.');
      }
    }

    readingUploads++;
    let data;
    try {
      const body = await readBody(request, MAX_UPLOAD_BYTES);
      let form;
      try {
        form = await new Request(renderOrigin, { method: 'POST', headers: {'Content-Type': contentType}, body }).formData();
      } catch {
        throw new RequestError(400, 'The recap upload was incomplete.');
      }
      data = readSpec(form);
    } finally {
      readingUploads--;
    }
    if (closing) throw new RequestError(503, 'The background renderer is shutting down.');
    const job = { id: randomBytes(24).toString('hex'), state: 'queued', progress: 0, ...data };
    makeRoomForJob();
    jobs.set(job.id, job);
    sendJson(response, 202, jobStatus(job));
    startNextJob();
  }

  async function handleClient(request, response, segments, clientIp) {
    const [id, action, extra] = segments;
    const { method } = request;
    if (!id && method === 'GET') return sendJson(response, 200, { available: !!chrome && !closing });
    if (!id && method === 'POST') return receiveJob(request, response, clientIp);
    if (!id || !TOKEN.test(id) || extra) throw new RequestError(404, 'Export not found.');
    const job = jobs.get(id);
    if (!job || job.expiresAt <= Date.now()) throw new RequestError(404, 'This background export is no longer available.');
    if (!action && method === 'GET') return sendJson(response, 200, jobStatus(job));
    if (!action && method === 'DELETE') {
      if (job.state === 'ready' || job.state === 'failed') {
        job.result = undefined;
        job.state = 'cancelled';
        job.error = undefined;
      } else {
        finishJob(job, 'cancelled');
        stopBrowser(job);
      }
      jobs.delete(id);
      return sendJson(response, 200, jobStatus(job));
    }
    if (action === 'download' && method === 'GET') {
      if (job.state !== 'ready') throw new RequestError(409, 'This export is still being prepared.');
      response.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': job.result.length,
        'Content-Disposition': 'attachment; filename="my-2026-recap.mp4"',
      });
      response.end(job.result);
      return;
    }
    throw new RequestError(404, 'Export not found.');
  }

  async function handleRenderer(request, response, segments) {
    const [token, action, part, extra] = segments;
    const job = TOKEN.test(token ?? '') && renderers.get(token);
    if (!job || job.state !== 'rendering' || extra) throw new RequestError(404, 'Renderer job not found.');
    const { method } = request;
    if (!action && method === 'GET') return sendJson(response, 200, job.specification);
    if (action === 'media' && method === 'GET' && PART.test(part ?? '')) {
      const file = job.uploads.get(part);
      if (!file) throw new RequestError(404, 'Renderer media not found.');
      response.writeHead(200, { 'Content-Type': file.type || 'application/octet-stream', 'Content-Length': file.size });
      return pipeline(Readable.fromWeb(file.stream()), response);
    }
    if (part || method !== 'POST') throw new RequestError(404, 'Renderer operation not found.');
    if (action === 'progress') {
      const body = await readJson(request);
      if (typeof body?.progress !== 'number' || !Number.isFinite(body.progress)) throw new RequestError(400, 'Invalid progress.');
      if (job.state === 'rendering') job.progress = Math.max(job.progress, Math.min(0.99, body.progress));
      return sendJson(response, 200, { ok: true });
    }
    if (action === 'complete') {
      const bytes = await readBody(request, MAX_RESULT_BYTES);
      if (job.state !== 'rendering') throw new RequestError(409, 'This export was cancelled.');
      if (bytes.length < 12 || bytes.toString('ascii', 4, 8) !== 'ftyp') throw new RequestError(400, 'Invalid video output.');
      job.result = bytes;
      job.progress = 1;
      finishJob(job, 'ready');
      stopBrowserAfterResponse(job, response);
      return sendJson(response, 200, { ok: true });
    }
    if (action === 'fail') {
      const body = await readJson(request);
      const error = typeof body?.error === 'string' ? body.error.slice(0, 240) : 'The background renderer could not finish this recap.';
      finishJob(job, 'failed', error);
      stopBrowserAfterResponse(job, response);
      return sendJson(response, 200, { ok: true });
    }
    throw new RequestError(404, 'Renderer operation not found.');
  }

  async function handle(request, response) {
    const scheme = request.socket.encrypted ? 'https' : 'http';
    const authority = request.headers[':authority'] ?? request.headers.host;
    const requestOrigin = `${scheme}://${authority}`;
    if (!origins.has(requestOrigin) || (request.headers.origin && request.headers.origin !== requestOrigin) ||
        request.headers['sec-fetch-site'] === 'cross-site') {
      throw new RequestError(403, 'Open the recap from its local preview address.');
    }
    const segments = new URL(request.url, renderOrigin).pathname.split('/').filter(Boolean);
    if (segments[1] === 'exports') return handleClient(request, response, segments.slice(2));
    return handleRenderer(request, response, segments.slice(2));
  }

  async function handleProxy(request, response) {
    const { method, url } = request;
    const origin = request.headers.origin;
    const isPreflight = method === 'OPTIONS';
    response.setHeader('Vary', isPreflight ? 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers' : 'Origin');
    const trustedProxy = publicHost && request.headers.host === publicHost &&
      (request.socket.remoteAddress === '127.0.0.1' || request.socket.remoteAddress === '::ffff:127.0.0.1');
    const approved = trustedProxy && origin && origin === approvedFrontend;
    if (approved) {
      response.setHeader('Access-Control-Allow-Origin', approvedFrontend);
      response.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Retry-After');
    }

    // Match the original request target before any URL normalization. This listener has no renderer routes.
    const route = PUBLIC_EXPORT_PATH.exec(url?.split('?', 1)[0] ?? '');
    if (!route) throw new RequestError(404, 'Export not found.');
    const clientIp = trustedProxy && proxyClientIp(request.headers['x-recap-client-ip']);
    if (!clientIp || ((origin !== undefined || method !== 'GET') && !approved)) {
      throw new RequestError(403, 'Open the recap from its configured site.');
    }
    if (isPreflight) return answerPreflight(request, response);
    return handleClient(request, response, route.slice(1), clientIp);
  }

  function respond(request, response, handler, proxied = false) {
    setExportHeaders(response, proxied);
    void handler(request, response).catch(error => {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      const tooLarge = error instanceof RequestError && error.status === 413;
      if (request.httpVersionMajor === 1 && (tooLarge || (proxied && !request.complete))) {
        response.setHeader('Connection', 'close');
      }
      if (error instanceof RequestError) {
        sendJson(response, error.status, { error: error.message });
      } else {
        sendJson(response, 500, { error: 'The background export service could not complete the request.' });
      }
      if (!request.complete) request.resume();
    });
  }

  return {
    middleware(request, response, next) {
      if (!/^\/api\/(exports|renderer)(?:[/?]|$)/.test(request.url ?? '')) return next();
      respond(request, response, handle);
    },
    proxyHandler(request, response) {
      respond(request, response, handleProxy, true);
    },
    close() {
      closing = true;
      clearInterval(expiryTimer);
      publicRateLimit.clear();
      for (const job of jobs.values()) {
        finishJob(job, 'cancelled');
        stopBrowser(job);
      }
      jobs.clear();
    },
  };
}
