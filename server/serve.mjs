import { access, readFile } from 'node:fs/promises';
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

function address(host, portOption, https) {
  const port = Number(portOption);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Choose a valid preview port.');
  if (!isLoopback(host) && !isPrivateIpv4(host)) {
    throw new Error('Choose localhost or the computer’s private Wi-Fi address for this preview.');
  }
  const scheme = https ? 'https' : 'http';
  const authority = host === '::1' ? '[::1]' : host;
  return { host, port, https, origin: `${scheme}://${authority}:${port}` };
}

const addresses = [address(values.host, values.port)];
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
  await access(new URL('../dist/background-renderer.html', import.meta.url));
} catch {
  console.error('Build the app with npm run build before starting the background preview.');
  process.exit(1);
}

const allowedOrigins = addresses.flatMap(({ host, port, origin }) => isLoopback(host)
  ? [origin, 'http://localhost:' + port, 'http://127.0.0.1:' + port, 'http://[::1]:' + port]
  : [origin]);
const background = createBackgroundExportHost({ renderOrigin: addresses[0].origin, allowedOrigins });
const servers = [];

function close() {
  background.close();
  return Promise.allSettled(servers.map(server => server.close()));
}

process.once('SIGINT', close);
process.once('SIGTERM', close);

try {
  for (const { host, port, https } of addresses) {
    const server = await preview({
      configFile: false,
      root,
      plugins: [{
        name: 'recap-background-export',
        configurePreviewServer(server) {
          server.middlewares.use(background.middleware);
        },
      }],
      preview: { host, port, https, strictPort: true },
    });
    servers.push(server);
    server.printUrls();
  }
} catch (error) {
  await close();
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
