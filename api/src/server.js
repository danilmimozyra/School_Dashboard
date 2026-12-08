import http from 'node:http';
import { loadConfig } from './config.js';
import { API_PREFIX, createApp } from './app.js';

const config = loadConfig();
const { app, close } = createApp(config);

// HOST=localhost (default) listens on both loopback addresses, so http://localhost:3000
// works whether the browser resolves "localhost" to 127.0.0.1 or ::1.
// Set HOST=0.0.0.0 only when the API must be reachable from other machines.
const hosts = config.host === 'localhost' ? ['127.0.0.1', '::1'] : [config.host];
const servers = [];

function listen(host) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.requestTimeout = 30_000;
    server.once('error', reject);
    server.listen(config.port, host, () => {
      servers.push(server);
      resolve(server);
    });
  });
}

let started = 0;
for (const host of hosts) {
  try {
    await listen(host);
    started += 1;
  } catch (err) {
    if (host === '::1' && (err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT')) continue; // no IPv6
    console.error(`Nelze spustit server na ${host}:${config.port}: ${err.message}`);
    process.exit(1);
  }
}
if (!started) process.exit(1);

const shownHost = config.host === 'localhost' ? 'localhost' : config.host;
console.log(`Školní závady API běží na http://${shownHost}:${config.port}${API_PREFIX}`);
console.log(`  SQLite:       ${config.dbPath}`);
console.log(`  Fotografie:   ${config.photoDir}`);
console.log(`  CORS origins: ${config.corsOrigins.join(', ')}`);
console.log(`  Session TTL:  ${config.sessionTtlMinutes} min`);

function shutdown() {
  let pending = servers.length;
  for (const s of servers) {
    s.close(() => {
      pending -= 1;
      if (pending === 0) {
        close();
        process.exit(0);
      }
    });
    s.closeAllConnections?.();
  }
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
