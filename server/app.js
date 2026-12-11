const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const ipaddr = require('ipaddr.js');

const execFileAsync = promisify(execFile);
const app = express();
const ROOT = __dirname;
const WEB_DIR = path.resolve(ROOT, '../web');
const DATA_DIR = path.resolve(process.env.NEXAIR_DATA_DIR || path.join(ROOT, 'data'));
const RECORD_DIR = path.join(DATA_DIR, '.pymobiledevice3');
const PYTHON_BIN = process.env.NEXAIR_PYTHON_BIN || 'python3';
const PAIRING_BIN = process.env.NEXAIR_PYMOBILEDEVICE3_BIN || 'pymobiledevice3';
const API_TOKEN = process.env.NEXAIR_API_TOKEN || '';
const PAIRING_ENABLED = String(process.env.NEXAIR_PAIRING_ENABLED || 'false').toLowerCase() === 'true';
const PAIR_HOST_NAME = process.env.NEXAIR_PAIR_HOST_NAME || 'NexAir';
const PAIR_TIMEOUT_SECONDS = Math.min(
  1800,
  Math.max(60, Number.parseInt(process.env.NEXAIR_PAIR_TIMEOUT_SECONDS || '360', 10) || 360)
);
const VPN_CIDRS = (process.env.NEXAIR_VPN_ALLOWED_CIDRS || '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);
const ALLOWED_ORIGINS = new Set(
  (process.env.NEXAIR_ALLOWED_ORIGINS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
);

fs.mkdirSync(RECORD_DIR, { recursive: true, mode: 0o700 });
fs.mkdirSync(path.join(DATA_DIR, '.local', 'share'), { recursive: true, mode: 0o700 });
try {
  fs.chmodSync(DATA_DIR, 0o700);
  fs.chmodSync(RECORD_DIR, 0o700);
} catch (_) {
  // Windows does not support POSIX directory modes; production should run on Linux.
}

if (API_TOKEN.length < 32) {
  throw new Error('NEXAIR_API_TOKEN must be set to a random value of at least 32 characters.');
}

if (VPN_CIDRS.length === 0) {
  console.warn('[NexAir] NEXAIR_VPN_ALLOWED_CIDRS is empty. The server-initiated connection endpoint is disabled.');
}

const childEnv = {
  ...process.env,
  HOME: DATA_DIR,
  USERPROFILE: DATA_DIR,
  XDG_DATA_HOME: path.join(DATA_DIR, '.local', 'share'),
  PYTHONUNBUFFERED: '1'
};
const sessions = new Map();
const MAX_SESSIONS = 30;

app.disable('x-powered-by');
app.use(helmet({ crossOriginEmbedderPolicy: false }));
app.use(cors({
  origin(origin, callback) {
    if (!origin || ALLOWED_ORIGINS.size === 0 || ALLOWED_ORIGINS.has(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Origin is not allowed by NexAir CORS policy.'));
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Authorization', 'Content-Type']
}));
app.use(express.json({ limit: '24kb' }));
app.use('/api', rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false
}));

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function requireToken(req, res, next) {
  const header = req.get('authorization') || '';
  const supplied = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!supplied || !safeEqual(supplied, API_TOKEN)) {
    return res.status(401).json({ error: 'A valid NexAir API token is required.' });
  }
  next();
}

function stripAnsi(value) {
  return String(value).replace(/\u001b\[[0-9;]*m/g, '');
}

function safeLogLine(value) {
  let line = stripAnsi(value).trim();
  if (!line) return '';
  if (/enter this code on your device/i.test(line)) return 'Pairing code generated.';
  if (/pairing record written to/i.test(line)) return 'Pairing record saved in private storage.';
  line = line.replace(/\b[0-9a-f]{40,64}\b/gi, '[identifier]');
  return line.slice(0, 240);
}

function addLog(session, line) {
  const safe = safeLogLine(line);
  if (!safe) return;
  session.logs.push(safe);
  session.logs = session.logs.slice(-30);
}

function isInside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function parsePairOutputLine(session, value) {
  const line = stripAnsi(value);
  const codeMatch = line.match(/Enter this code on your device:\s*(\d{6})/i);
  if (codeMatch) session.code = codeMatch[1];

  const udidMatch = line.match(/^\s*udid:\s*(\S+)/i);
  if (udidMatch) {
    session.device = session.device || {};
    session.device.udid = udidMatch[1];
  }

  const nameMatch = line.match(/^\s*name:\s*(.+)$/i);
  if (nameMatch) {
    session.device = session.device || {};
    session.device.name = nameMatch[1].trim();
  }

  const modelMatch = line.match(/^\s*model:\s*(.+)$/i);
  if (modelMatch) {
    session.device = session.device || {};
    session.device.model = modelMatch[1].trim();
  }

  const recordMatch = line.match(/Pairing record written to\s+(.+)$/i);
  if (recordMatch) {
    const candidate = path.resolve(recordMatch[1].trim());
    if (!isInside(DATA_DIR, candidate)) {
      session.lastError = 'The pairing tool reported a record outside NexAir private storage. It was not exposed.';
      return;
    }
    session.recordPath = candidate;
  }

  addLog(session, line);
}

function publicSession(session, record) {
  return {
    id: session.id,
    status: session.status,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    code: session.code || null,
    device: session.device || null,
    recordAvailable: Boolean(session.recordPath && fs.existsSync(session.recordPath)),
    record: record || null,
    logs: session.logs,
    error: session.lastError || null
  };
}

function ensureSession(id) {
  const session = sessions.get(id);
  if (!session) {
    const error = new Error('Pairing session was not found. It may have expired after a server restart.');
    error.statusCode = 404;
    throw error;
  }
  return session;
}

function findRecordPathInOutput(session) {
  if (session.recordPath && fs.existsSync(session.recordPath)) return session.recordPath;
  return null;
}

async function readPairingRecord(recordPath, revealSecrets) {
  const resolved = path.resolve(recordPath);
  if (!isInside(DATA_DIR, resolved)) throw new Error('Pairing record is outside private storage.');
  const helper = path.join(ROOT, 'scripts', 'read_pairing_record.py');
  const { stdout } = await execFileAsync(
    PYTHON_BIN,
    [helper, resolved, DATA_DIR, revealSecrets ? '1' : '0'],
    {
      env: childEnv,
      timeout: 10000,
      maxBuffer: 2 * 1024 * 1024
    }
  );
  return JSON.parse(stdout);
}

async function sessionResponse(session, revealSecrets) {
  let record = null;
  const recordPath = findRecordPathInOutput(session);
  if (session.status === 'paired' && recordPath) {
    try {
      record = await readPairingRecord(recordPath, revealSecrets);
    } catch (error) {
      session.lastError = 'The pairing succeeded, but NexAir could not parse the saved plist: ' + error.message;
    }
  }
  return publicSession(session, record);
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'NexAir',
    pairingEnabled: PAIRING_ENABLED,
    vpnConnectEnabled: VPN_CIDRS.length > 0,
    pairingBackend: PAIRING_BIN
  });
});

app.post('/api/pairing/start', requireToken, (req, res) => {
  if (!PAIRING_ENABLED) {
    return res.status(503).json({ error: 'Initial pairing is disabled. Set NEXAIR_PAIRING_ENABLED=true on the server.' });
  }

  const active = [...sessions.values()].find((item) => item.status === 'waiting');
  if (active) {
    return res.status(409).json({ error: 'A first-time pairing session is already running.', sessionId: active.id });
  }

  if (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    sessions.delete(oldest);
  }

  const session = {
    id: crypto.randomUUID(),
    status: 'waiting',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    code: null,
    device: null,
    recordPath: null,
    logs: [],
    lastError: null,
    child: null
  };

  const args = ['remote', 'pair-host', '--name', PAIR_HOST_NAME, '--timeout', String(PAIR_TIMEOUT_SECONDS)];
  const child = spawn(PAIRING_BIN, args, {
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  session.child = child;
  sessions.set(session.id, session);

  let stdoutBuffer = '';
  let stderrBuffer = '';
  child.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk.toString();
    const lines = stdoutBuffer.split(/\r?\n/);
    stdoutBuffer = lines.pop() || '';
    for (const line of lines) parsePairOutputLine(session, line);
    session.updatedAt = new Date().toISOString();
  });
  child.stderr.on('data', (chunk) => {
    stderrBuffer += chunk.toString();
    const lines = stderrBuffer.split(/\r?\n/);
    stderrBuffer = lines.pop() || '';
    for (const line of lines) addLog(session, line);
    session.updatedAt = new Date().toISOString();
  });
  child.on('error', (error) => {
    session.status = 'failed';
    session.lastError = 'Could not start pymobiledevice3: ' + error.message;
    session.updatedAt = new Date().toISOString();
    session.child = null;
  });
  child.on('close', (code, signal) => {
    if (stdoutBuffer) parsePairOutputLine(session, stdoutBuffer);
    if (stderrBuffer) addLog(session, stderrBuffer);
    session.child = null;
    session.updatedAt = new Date().toISOString();

    const recordPath = findRecordPathInOutput(session);
    if (session.status === 'cancelled') return;

    if (code === 0 && recordPath) {
      try {
        fs.chmodSync(recordPath, 0o600);
      } catch (_) {
        // File mode enforcement is best-effort on non-POSIX development systems.
      }
      session.status = 'paired';
      addLog(session, 'First-time RemotePairing completed and the record is stored privately.');
    } else {
      session.status = 'failed';
      if (!session.lastError) {
        session.lastError = signal
          ? 'Pairing process stopped by signal ' + signal + '.'
          : 'Pairing did not complete. Confirm the iPhone accepted the host and the Bonjour/TCP route works over the VPN.';
      }
    }
  });

  res.status(202).json({
    sessionId: session.id,
    status: session.status,
    message: 'NexAir started the pair-host session. The iPhone must now discover and approve it in Settings.'
  });
});

app.get('/api/pairing/:id', requireToken, async (req, res, next) => {
  try {
    const session = ensureSession(req.params.id);
    const revealSecrets = req.query.revealSecrets === '1';
    res.json(await sessionResponse(session, revealSecrets));
  } catch (error) {
    next(error);
  }
});

app.post('/api/pairing/:id/cancel', requireToken, (req, res, next) => {
  try {
    const session = ensureSession(req.params.id);
    if (session.child && session.status === 'waiting') {
      session.status = 'cancelled';
      session.updatedAt = new Date().toISOString();
      session.child.kill('SIGTERM');
    }
    res.json(publicSession(session, null));
  } catch (error) {
    next(error);
  }
});

function isAllowedVpnAddress(address) {
  if (net.isIP(address) !== 4 || VPN_CIDRS.length === 0) return false;
  try {
    const parsed = ipaddr.parse(address);
    return VPN_CIDRS.some((cidr) => parsed.match(ipaddr.parseCIDR(cidr)));
  } catch (_) {
    return false;
  }
}

app.post('/api/pairing/connect', requireToken, async (req, res) => {
  const address = String(req.body.vpnAddress || '').trim();
  const port = Number.parseInt(req.body.port || '49152', 10);
  const udid = String(req.body.udid || '').trim();

  if (!isAllowedVpnAddress(address)) {
    return res.status(400).json({
      error: 'The device address must be an IPv4 address inside NEXAIR_VPN_ALLOWED_CIDRS.'
    });
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return res.status(400).json({ error: 'Port must be between 1 and 65535.' });
  }
  if (!/^[a-zA-Z0-9-]{8,128}$/.test(udid)) {
    return res.status(400).json({ error: 'Enter the UDID returned by the first pairing session.' });
  }

  const host = address + ':' + port;
  const args = ['remote', 'rsd-info', '--remotepairing-host', host, '--udid', udid];

  try {
    await execFileAsync(PAIRING_BIN, args, {
      env: childEnv,
      timeout: 30000,
      maxBuffer: 1024 * 1024
    });
    res.json({
      ok: true,
      address,
      port,
      udid,
      message: 'The server reached the device RemotePairing service through the configured VPN address.'
    });
  } catch (error) {
    const timedOut = error.killed || error.signal === 'SIGTERM';
    res.status(502).json({
      ok: false,
      error: timedOut
        ? 'The RemotePairing connection timed out.'
        : 'The server could not establish an authenticated RemotePairing connection.',
      details: 'Check that the iPhone is connected to IKEv2, the VPN address is correct, the pairing record exists on this server, and the RemotePairing port is reachable.'
    });
  }
});

app.use(express.static(WEB_DIR, { extensions: ['html'] }));

app.use((error, _req, res, _next) => {
  const status = Number(error.statusCode) || 500;
  if (status >= 500) console.error('[NexAir]', error.message);
  res.status(status).json({ error: status === 500 ? 'NexAir encountered an internal error.' : error.message });
});

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number.parseInt(process.env.PORT || '8787', 10);
app.listen(PORT, HOST, () => {
  console.log('[NexAir] Listening on http://' + HOST + ':' + PORT);
  console.log('[NexAir] Pairing enabled: ' + PAIRING_ENABLED);
  console.log('[NexAir] VPN connection test enabled: ' + (VPN_CIDRS.length > 0));
  console.log('[NexAir] Pairing records: ' + RECORD_DIR);
});
