import { once } from 'node:events';
import { access, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { isIPv4 } from 'node:net';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { preview } from 'vite';
import { createBackgroundExportHost } from './background-export.mjs';

const { values } = parseArgs({
  options: {
    host: { type: 'string', default: '127.0.0.1' },
    port: { type: 'string', default: '5173' },
    lan: { type: 'string' },
    'lan-port': { type: 'string', default: '5174' },
    'lan-cert': { type: 'string' },
    'lan-key': { type: 'string' },
    'public-origin': { type: 'string' },
    'frontend-origin': { type: 'string' },
    'proxy-port': { type: 'string' },
  },
});

function isPrivateIpv4(host) {
  if (!isIPv4(host)) return false;
  const [first, second] = host.split('.').map(Number);
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
}

function isLoopback(host) {
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function parsePort(portOption) {
  const port = Number(portOption);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Choose a valid TCP port.');
  return port;
}

function address(host, portOption, https) {
  if (!isLoopback(host) && !isPrivateIpv4(host)) {
    throw new Error('Choose localhost or the computer’s private Wi-Fi address for this preview.');
  }
  const port = parsePort(portOption);
  const scheme = https ? 'https' : 'http';
  const authority = host === '::1' ? '[::1]' : host;
  return { host, port, https, origin: `${scheme}://${authority}:${port}` };
}

function httpsOrigin(value, option) {
  if (value === undefined) return undefined;
  let origin;
  try {
    origin = new URL(value);
  } catch {
    throw new Error(`Use an HTTPS site origin for ${option}.`);
  }
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error(`Use an HTTPS site origin for ${option}, without a path or credentials.`);
  }
  return origin.origin;
}

const addresses = [address(values.host, values.port)];
const publicOrigin = httpsOrigin(values['public-origin'], '--public-origin');
const frontendOrigin = httpsOrigin(values['frontend-origin'], '--frontend-origin') ?? publicOrigin;
if (!publicOrigin && (frontendOrigin || values['proxy-port'] !== undefined)) {
  throw new Error('Configure --public-origin before setting the frontend origin or proxy port.');
}
if (publicOrigin && (!isLoopback(values.host) || values.lan !== undefined)) {
  throw new Error('Public export mode keeps the renderer on loopback. Omit --lan and use a loopback --host.');
}
const proxyPort = publicOrigin ? parsePort(values['proxy-port'] ?? '5175') : undefined;
if (proxyPort === addresses[0].port) throw new Error('Choose different ports for the renderer and proxy API.');

const certPath = values['lan-cert'];
const keyPath = values['lan-key'];
const wantsLanHttps = certPath !== undefined || keyPath !== undefined;
if (wantsLanHttps && (!values.lan || !certPath || !keyPath)) {
  throw new Error('Use --lan-cert and --lan-key together with --lan.');
}
if (values.lan) {
  if (!isLoopback(values.host) || !isPrivateIpv4(values.lan)) {
    throw new Error('Use a loopback --host and a private IPv4 address for --lan.');
  }
  const https = wantsLanHttps
    ? { cert: await readFile(certPath), key: await readFile(keyPath) }
    : undefined;
  addresses.push(address(values.lan, values['lan-port'], https));
}
const root = fileURLToPath(new URL('../', import.meta.url));
try {
  await access(new URL('../dist-backend/background-renderer.html', import.meta.url));
} catch {
  console.error('Build the renderer with npm run build:backend before starting background export.');
  process.exit(1);
}

const allowedOrigins = addresses.flatMap(({ host, port, origin }) => isLoopback(host)
  ? [origin, 'http://localhost:' + port, 'http://127.0.0.1:' + port, 'http://[::1]:' + port]
  : [origin]);
const background = createBackgroundExportHost({ renderOrigin: addresses[0].origin, allowedOrigins, publicOrigin, frontendOrigin });
const closeListeners = [];

function close() {
  background.close();
  return Promise.allSettled(closeListeners.map(closeListener => closeListener()));
}

process.once('SIGINT', close);
process.once('SIGTERM', close);

try {
  for (const { host, port, https } of addresses) {
    const server = await preview({
      configFile: false,
      root,
      build: { outDir: 'dist-backend' },
      plugins: [{
        name: 'recap-background-export',
        configurePreviewServer(server) {
          server.middlewares.use(background.middleware);
        },
      }],
      preview: { host, port, https, strictPort: true },
    });
    closeListeners.push(() => server.close());
    server.printUrls();
  }
  if (proxyPort !== undefined) {
    const proxy = createServer(background.proxyHandler);
    proxy.listen(proxyPort, '127.0.0.1');
    await once(proxy, 'listening');
    closeListeners.push(() => new Promise((resolve, reject) => proxy.close(error => error ? reject(error) : resolve())));
    console.log(`Export proxy upstream http://127.0.0.1:${proxyPort} for ${publicOrigin} (frontend ${frontendOrigin}).`);
  }
} catch (error) {
  await close();
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
