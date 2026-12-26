import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const IS_WIN = process.platform === 'win32';
const NPM_BIN = IS_WIN ? 'npm.cmd' : 'npm';
const PLACEHOLDER_SESSION_SECRET = 'replace-with-at-least-32-random-bytes';

/**
 * Purpose: Parse key=value pairs from a dotenv file if it exists.
 * Inputs: fullPath absolute path to the .env file.
 * Outputs: Plain object containing parsed string keys and values.
 * Side Effects: Reads file from disk if present.
 */
function parseEnvFile(fullPath) {
  const envMap = {};
  if (!fs.existsSync(fullPath)) return envMap;
  const lines = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    envMap[key] = value;
  }
  return envMap;
}

/**
 * Purpose: Check whether a SESSION_SECRET value satisfies local API startup validation.
 * Inputs: value string or undefined.
 * Outputs: Boolean true when valid (>= 32 bytes and not the placeholder).
 * Side Effects: None.
 */
function isValidSessionSecret(value) {
  return Boolean(value && Buffer.byteLength(value) >= 32 && value !== PLACEHOLDER_SESSION_SECRET);
}

/**
 * Purpose: Ensure a valid local .env file exists by copying .env.example and generating a random SESSION_SECRET when missing or placeholder.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Creates or updates root .env (gitignored) only when needed for local development; never prints secret values.
 */
function ensureEnvFile() {
  const rootEnvPath = path.join(ROOT_DIR, '.env');
  const apiEnvPath = path.join(ROOT_DIR, 'apps', 'api', '.env');
  const exampleEnvPath = path.join(ROOT_DIR, '.env.example');

  const apiEnv = parseEnvFile(apiEnvPath);
  if (!fs.existsSync(rootEnvPath) && apiEnv.MONGODB_URI && isValidSessionSecret(apiEnv.SESSION_SECRET)) {
    return;
  }

  if (!fs.existsSync(rootEnvPath)) {
    const generatedSecret = randomBytes(32).toString('hex');
    let content;
    if (fs.existsSync(exampleEnvPath)) {
      content = fs.readFileSync(exampleEnvPath, 'utf8');
      if (/^\s*SESSION_SECRET\s*=.*$/m.test(content)) {
        content = content.replace(/^\s*SESSION_SECRET\s*=.*$/m, `SESSION_SECRET=${generatedSecret}`);
      } else {
        content = `${content.trimEnd()}\nSESSION_SECRET=${generatedSecret}\n`;
      }
    } else {
      content = [
        'NODE_ENV=development',
        'PORT=3000',
        'MONGODB_URI=mongodb://127.0.0.1:27017/college_erp',
        `SESSION_SECRET=${generatedSecret}`,
        'WEB_ORIGIN=http://localhost:5173',
        '',
      ].join('\n');
    }
    fs.writeFileSync(rootEnvPath, content, 'utf8');
    console.log('[ENV] Created .env with a randomly generated SESSION_SECRET.');
    return;
  }

  const rootEnv = parseEnvFile(rootEnvPath);
  const nodeEnv = process.env.NODE_ENV ?? rootEnv.NODE_ENV ?? 'development';
  if (nodeEnv === 'production') return;

  const secretMissingOrPlaceholder = !rootEnv.SESSION_SECRET || rootEnv.SESSION_SECRET === PLACEHOLDER_SESSION_SECRET;
  if (!secretMissingOrPlaceholder) return;

  const generatedSecret = randomBytes(32).toString('hex');
  const existing = fs.readFileSync(rootEnvPath, 'utf8');
  const updated = /^\s*SESSION_SECRET\s*=.*$/m.test(existing)
    ? existing.replace(/^\s*SESSION_SECRET\s*=.*$/m, `SESSION_SECRET=${generatedSecret}`)
    : `${existing.trimEnd()}\nSESSION_SECRET=${generatedSecret}\n`;
  fs.writeFileSync(rootEnvPath, updated, 'utf8');
  console.log('[ENV] Replaced missing/placeholder SESSION_SECRET in .env with a random local secret.');
}

/**
 * Purpose: Check whether a workspace CLI binary (e.g. tsx, vite) is installed locally.
 * Inputs: binName string and workspaceRelDir optional relative workspace path.
 * Outputs: Boolean true if the binary exists in root or workspace node_modules/.bin.
 * Side Effects: Checks filesystem paths synchronously.
 */
function hasLocalBin(binName, workspaceRelDir) {
  const fileName = IS_WIN ? `${binName}.cmd` : binName;
  const candidates = [path.join(ROOT_DIR, 'node_modules', '.bin', fileName)];
  if (workspaceRelDir) {
    candidates.push(path.join(ROOT_DIR, workspaceRelDir, 'node_modules', '.bin', fileName));
  }
  return candidates.some((candidate) => fs.existsSync(candidate));
}

/**
 * Purpose: Install root workspace dependencies automatically on a fresh clone before starting API/Web servers.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Runs `npm install` in ROOT_DIR when required local binaries are missing.
 */
function ensureDependenciesInstalled() {
  const hasApiBins = hasLocalBin('tsx', path.join('apps', 'api'));
  const hasWebBins = hasLocalBin('vite', path.join('apps', 'web'));
  if (hasApiBins && hasWebBins) return;

  console.log('[SETUP] Dependencies missing. Running npm install (one-time setup)...');
  const result = IS_WIN
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', `${NPM_BIN} install`], {
        cwd: ROOT_DIR,
        stdio: 'inherit',
      })
    : spawnSync(NPM_BIN, ['install'], {
        cwd: ROOT_DIR,
        stdio: 'inherit',
      });

  if (result.error) {
    throw new Error(`Failed to execute npm install: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`npm install exited with status ${result.status ?? 'unknown'}.`);
  }
  console.log('[SETUP] Dependencies installed successfully.');
}

/**
 * Purpose: Read non-secret connection settings (PORT, MONGODB_URI) from .env or apps/api/.env files.
 * Inputs: None.
 * Outputs: Plain object with resolved port number and mongoUri string.
 * Side Effects: Reads .env files from disk if present.
 */
function loadConnectionConfig() {
  const envMap = {
    ...parseEnvFile(path.join(ROOT_DIR, '.env')),
    ...parseEnvFile(path.join(ROOT_DIR, 'apps', 'api', '.env')),
  };

  const port = Number(process.env.PORT ?? envMap.PORT ?? 3000) || 3000;
  const mongoUri = process.env.MONGODB_URI ?? envMap.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/college_erp';
  return { port, mongoUri };
}

/**
 * Purpose: Parse host, port, and locality from a MongoDB connection URI.
 * Inputs: mongoUri string.
 * Outputs: Object with host, port, and isLocal boolean.
 * Side Effects: None.
 */
function parseMongoTarget(mongoUri) {
  if (mongoUri.startsWith('mongodb+srv://')) {
    return { host: 'atlas', port: 27017, isLocal: false };
  }
  const withoutScheme = mongoUri.replace(/^mongodb:\/\//i, '');
  const hostPart = withoutScheme.split('/')[0].split('@').pop() ?? '127.0.0.1:27017';
  const primary = hostPart.split(',')[0].trim();
  const [rawHost, rawPort] = primary.split(':');
  const host = rawHost || '127.0.0.1';
  const port = Number(rawPort) || 27017;
  const isLocal = ['127.0.0.1', 'localhost', '::1'].includes(host.toLowerCase());
  return { host, port, isLocal };
}

/**
 * Purpose: Check whether a TCP port is currently accepting connections.
 * Inputs: host string, port number, timeoutMs number.
 * Outputs: Promise resolving to true when reachable, otherwise false.
 * Side Effects: Opens and closes a short-lived TCP socket.
 */
function isTcpOpen(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

/**
 * Purpose: Locate a local mongod executable on Windows or POSIX systems.
 * Inputs: None.
 * Outputs: Absolute path or command string if found, otherwise null.
 * Side Effects: Scans PATH or standard Program Files MongoDB installation directories.
 */
function findMongodBinary() {
  const probe = spawnSync(IS_WIN ? 'where' : 'which', ['mongod'], { encoding: 'utf8' });
  if (probe.status === 0 && probe.stdout.trim()) {
    return probe.stdout.trim().split(/\r?\n/)[0].trim();
  }
  if (IS_WIN) {
    const baseDir = 'C:\\Program Files\\MongoDB\\Server';
    if (fs.existsSync(baseDir)) {
      const versions = fs.readdirSync(baseDir).sort().reverse();
      for (const ver of versions) {
        const candidate = path.join(baseDir, ver, 'bin', 'mongod.exe');
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return null;
}

/**
 * Purpose: Stream child process stdout and stderr lines with a uniform module prefix.
 * Inputs: child ChildProcess instance and tag prefix string (e.g. "API", "WEB", "DB").
 * Outputs: None.
 * Side Effects: Pipes formatted lines to process.stdout and process.stderr.
 */
function attachPrefixedLogs(child, tag) {
  if (child.stdout) {
    const rlOut = readline.createInterface({ input: child.stdout });
    rlOut.on('line', (line) => console.log(`[${tag}] ${line}`));
  }
  if (child.stderr) {
    const rlErr = readline.createInterface({ input: child.stderr });
    rlErr.on('line', (line) => console.error(`[${tag}] ${line}`));
  }
}

/**
 * Purpose: Spawn an npm script reliably across Windows and POSIX in the workspace root.
 * Inputs: scriptName npm script name and log tag string.
 * Outputs: Spawned ChildProcess instance.
 * Side Effects: Starts a child process in ROOT_DIR.
 */
function spawnNpmScript(scriptName, tag) {
  const child = IS_WIN
    ? spawn('cmd.exe', ['/d', '/s', '/c', `${NPM_BIN} run ${scriptName}`], {
        cwd: ROOT_DIR,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
    : spawn(NPM_BIN, ['run', scriptName], {
        cwd: ROOT_DIR,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
      });
  attachPrefixedLogs(child, tag);
  return child;
}

/**
 * Purpose: Terminate a spawned child process and its descendant tree cleanly.
 * Inputs: child ChildProcess instance or null.
 * Outputs: None.
 * Side Effects: Kills process tree via taskkill on Windows or process group signal on POSIX.
 */
function killProcessTree(child) {
  if (!child || child.pid === undefined || child.killed) return;
  if (IS_WIN) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
  }
}

/**
 * Purpose: Poll an HTTP health endpoint until it responds with status 200 or the timeout expires.
 * Inputs: url string and timeoutMs number.
 * Outputs: Promise resolving to true when healthy, false on timeout.
 * Side Effects: Performs periodic local HTTP GET checks.
 */
async function waitForHttpOk(url, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await new Promise((resolve) => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      });
      req.setTimeout(1500, () => {
        req.destroy();
        resolve(false);
      });
      req.on('error', () => resolve(false));
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

/**
 * Purpose: Ensure MongoDB is running before starting API and Web servers, starting local service or mongod if needed.
 * Inputs: mongoUri connection string.
 * Outputs: ChildProcess handle if mongod was spawned directly by this script, otherwise null.
 * Side Effects: May start the MongoDB Windows service or launch a local mongod process.
 */
async function ensureDatabase(mongoUri) {
  const target = parseMongoTarget(mongoUri);
  if (!target.isLocal) {
    console.log(`[DB] Using remote MongoDB target (${target.host}).`);
    return null;
  }

  if (await isTcpOpen(target.host, target.port)) {
    console.log(`[DB] MongoDB is already running on ${target.host}:${target.port}`);
    return null;
  }

  if (IS_WIN) {
    console.log('[DB] MongoDB not listening yet. Attempting to start Windows service "MongoDB"...');
    spawnSync('net', ['start', 'MongoDB'], { stdio: 'ignore' });
    for (let i = 0; i < 10; i++) {
      if (await isTcpOpen(target.host, target.port)) {
        console.log(`[DB] MongoDB service started on ${target.host}:${target.port}`);
        return null;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  const mongodBin = findMongodBinary();
  if (!mongodBin) {
    throw new Error(
      `MongoDB is not running on ${target.host}:${target.port} and no local mongod binary was found. Start MongoDB first.`,
    );
  }

  const dbPath = path.join(os.tmpdir(), 'college-erp-mongodb');
  fs.mkdirSync(dbPath, { recursive: true });
  console.log(`[DB] Launching local mongod on ${target.host}:${target.port} (data: ${dbPath})...`);
  const mongodProc = spawn(
    mongodBin,
    ['--dbpath', dbPath, '--bind_ip', '127.0.0.1', '--port', String(target.port)],
    { cwd: ROOT_DIR, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );
  attachPrefixedLogs(mongodProc, 'DB');

  for (let i = 0; i < 30; i++) {
    if (await isTcpOpen(target.host, target.port)) {
      console.log(`[DB] Local mongod ready on ${target.host}:${target.port}`);
      return mongodProc;
    }
    await new Promise((r) => setTimeout(r, 500));
  }

  killProcessTree(mongodProc);
  throw new Error(`Timed out waiting for local mongod on ${target.host}:${target.port}.`);
}

/**
 * Purpose: Orchestrate Database, Backend API, and Frontend Web servers from one command in a single terminal.
 * Inputs: None (reads environment and workspace package scripts).
 * Outputs: Promise<void>.
 * Side Effects: Manages child processes and registers SIGINT/SIGTERM cleanup handlers.
 */
async function main() {
  let mongodProc = null;
  let apiProc = null;
  let webProc = null;
  let shuttingDown = false;

  const cleanupProcesses = () => {
    killProcessTree(webProc);
    killProcessTree(apiProc);
    killProcessTree(mongodProc);
  };

  const shutdown = (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\n[ERP] Shutting down Web, API, and managed DB processes...');
    cleanupProcesses();
    process.exit(exitCode);
  };

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));
  process.on('SIGHUP', () => shutdown(0));
  process.on('SIGBREAK', () => shutdown(0));
  process.on('exit', cleanupProcesses);

  try {
    ensureEnvFile();
    ensureDependenciesInstalled();

    const { port, mongoUri } = loadConnectionConfig();

    if (await isTcpOpen('127.0.0.1', port, 400)) {
      throw new Error(`Port ${port} is already in use. Stop the existing API server before running npm run dev.`);
    }
    if (await isTcpOpen('127.0.0.1', 5173, 400)) {
      throw new Error('Port 5173 is already in use. Stop the existing Vite web server before running npm run dev.');
    }

    mongodProc = await ensureDatabase(mongoUri);

    console.log(`[API] Starting Express API server on http://127.0.0.1:${port}...`);
    apiProc = spawnNpmScript('dev:api', 'API');
    apiProc.on('exit', (code) => {
      if (!shuttingDown) {
        console.error(`[API] Process exited unexpectedly with code ${code ?? 'unknown'}.`);
        shutdown(code ?? 1);
      }
    });

    const apiReady = await waitForHttpOk(`http://127.0.0.1:${port}/api/health`, 25000);
    if (!apiReady) {
      throw new Error(`Backend API did not become healthy on http://127.0.0.1:${port}/api/health within 25s.`);
    }

    console.log('[WEB] Starting Vite Frontend dev server...');
    webProc = spawnNpmScript('dev:web', 'WEB');
    webProc.on('exit', (code) => {
      if (!shuttingDown) {
        console.error(`[WEB] Process exited unexpectedly with code ${code ?? 'unknown'}.`);
        shutdown(code ?? 1);
      }
    });

    const webReady = await waitForHttpOk('http://127.0.0.1:5173/', 20000);
    if (webReady) {
      console.log('');
      console.log('============================================================');
      console.log(' CampusOS College ERP — Unified Stack Ready (Single Terminal)');
      console.log('------------------------------------------------------------');
      console.log(' College Website : http://127.0.0.1:5173/');
      console.log(' Unified ERP     : http://127.0.0.1:5173/erp');
      console.log(' Direct Portals  : /admin | /student | /library | /exam | /finance');
      console.log(` API Health      : http://127.0.0.1:${port}/api/health`);
      console.log(' Press Ctrl+C to stop cleanly.');
      console.log('============================================================');
      console.log('');
    }
  } catch (error) {
    console.error(`[ERP] Startup failed: ${error instanceof Error ? error.message : String(error)}`);
    shutdown(1);
  }
}

void main();
