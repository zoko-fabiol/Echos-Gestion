import { spawn } from 'node:child_process';
import net from 'node:net';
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
    if (await isPortFree(port)) {
      return port;
    }
  }
  throw new Error(`Aucun port libre trouvé entre ${START_PORT} et ${MAX_PORT}.`);
}

function spawnProcess(command, args, options = {}) {
  const child = spawn(command, args, {
    stdio: 'inherit',
    shell: false,
    ...options
  });
  return child;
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
          reject(new Error(`Vite n'a pas démarré sur ${HOST}:${port} dans le délai attendu.`));
          return;
        }
        setTimeout(probe, 250);
      });
    };

    probe();
  });
}

const viteBinary = process.platform === 'win32' ? 'npx.cmd' : 'npx';

const viteArgs = ['vite', '--host', HOST, '--port', String(START_PORT), '--strictPort'];

let viteProcess;
let electronProcess;
let shuttingDown = false;

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  if (electronProcess && !electronProcess.killed) {
    electronProcess.kill();
  }
  if (viteProcess && !viteProcess.killed) {
    viteProcess.kill();
  }

  process.exit(exitCode);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

try {
  const freePort = await findFreePort();
  viteArgs[4] = String(freePort);

  viteProcess = spawnProcess(viteBinary, viteArgs, {
    env: {
      ...process.env,
      BROWSER: 'none'
    }
  });

  viteProcess.on('exit', (code) => {
    if (!shuttingDown) {
      shutdown(code ?? 0);
    }
  });

  await waitForPort(freePort);

  const electronCommand = process.platform === 'win32'
    ? `set ELECTRON_START_URL=http://${HOST}:${freePort}&& npx electron .`
    : `ELECTRON_START_URL=http://${HOST}:${freePort} npx electron .`;

  electronProcess = spawnProcess(process.platform === 'win32' ? 'cmd.exe' : 'sh', process.platform === 'win32' ? ['/d', '/s', '/c', electronCommand] : ['-lc', electronCommand], {
    env: {
      ...process.env,
      ELECTRON_START_URL: `http://${HOST}:${freePort}`
    }
  });

  electronProcess.on('exit', (code) => {
    shutdown(code ?? 0);
  });
} catch (err) {
  console.error('[electron-dev] Failed to start dev stack:', err);
  shutdown(1);
}
