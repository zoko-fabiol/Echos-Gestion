import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import process from 'node:process';

const HOST = '127.0.0.1';
const START_PORT = 5173;
const MAX_PORT = 5183;

function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => resolve(false));
    server.listen({ host: HOST, port }, () => {
      server.close(() => resolve(true));
    });
  });
}

async function findFreePort() {
  for (let port = START_PORT; port <= MAX_PORT; port++) {
    if (await isPortFree(port)) return port;
  }
  throw new Error(`Aucun port libre trouvé entre ${START_PORT} et ${MAX_PORT}.`);
}

function waitForPort(port, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const probe = () => {
      const socket = net.connect({ host: HOST, port }, () => {
        socket.end();
        resolve();
      });
      socket.on('error', () => {
        socket.destroy();
        if (Date.now() - startedAt >= timeoutMs) {
          reject(new Error(`Vite n'a pas démarré sur ${HOST}:${port} à temps.`));
          return;
        }
        setTimeout(probe, 250);
      });
    };
    probe();
  });
}

const exePath = path.resolve('native-cpp', 'bin', 'Echo Gestion.exe');
if (!fs.existsSync(exePath)) {
  console.error(`[cpp:dev] Exécutable introuvable : ${exePath}. Exécutez d'abord "npm run cpp:build".`);
  process.exit(1);
}

const viteBinary = process.platform === 'win32' ? 'npx.cmd' : 'npx';
let viteProcess;
let cppProcess;
let shuttingDown = false;

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (cppProcess && !cppProcess.killed) cppProcess.kill();
  if (viteProcess && !viteProcess.killed) viteProcess.kill();
  process.exit(exitCode);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

try {
  const freePort = await findFreePort();
  viteProcess = spawn(viteBinary, ['vite', '--host', HOST, '--port', String(freePort), '--strictPort'], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, BROWSER: 'none' }
  });

  viteProcess.on('exit', (code) => {
    if (!shuttingDown) shutdown(code ?? 0);
  });

  await waitForPort(freePort);

  cppProcess = spawn(exePath, [`--url=http://${HOST}:${freePort}/`], {
    stdio: 'inherit',
    shell: false
  });

  cppProcess.on('exit', (code) => {
    if (!shuttingDown) shutdown(code ?? 0);
  });
} catch (err) {
  console.error('[cpp:dev]', err);
  shutdown(1);
}
