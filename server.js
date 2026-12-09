import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createDefaultState } from './js/store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_DATA_FILE = path.join(__dirname, 'data', 'rooms.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const DOM_ALLOWED_KEYS = new Set([
  'points',
  'quests',
  'rewards',
  'gachaPool',
  'history',
  'rules',
  'ruleLogs',
  'activePing',
  'penalties',
  'activePenalty',
  'reflectionTask',
]);

const SUB_DIRECT_KEYS = new Set([
  'points',
  'history',
  'moodStatus',
  'moodNote',
  'moodUpdatedAt',
  'reports',
  'reflections',
]);

function generateCode(existingRooms) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    let code = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i += 1) {
      code += CODE_CHARS[bytes[i] % CODE_CHARS.length];
    }
    if (!existingRooms[code]) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function sanitizeRoomState(raw = {}) {
  const defaults = createDefaultState();
  const merged = { ...defaults, ...(raw && typeof raw === 'object' ? raw : {}) };
  delete merged.passcode;
  return merged;
}

export function applyRolePatch(currentState, role, patch = {}) {
  if (!patch || typeof patch !== 'object') {
    return { ok: true, state: currentState };
  }

  const next = structuredClone(currentState);

  if (role === 'dom') {
    if (currentState.moodStatus === 'red' && patch.activePenalty) {
      return { ok: false, status: 409, error: 'mood_red' };
    }
    for (const key of DOM_ALLOWED_KEYS) {
      if (key in patch) {
        next[key] = structuredClone(patch[key]);
      }
    }
    if (patch.signatures && typeof patch.signatures === 'object' && 'a' in patch.signatures) {
      next.signatures = {
        ...(next.signatures || { a: null, b: null }),
        a: patch.signatures.a,
      };
    }
    return { ok: true, state: next };
  }

  if (role === 'sub') {
    for (const key of SUB_DIRECT_KEYS) {
      if (key in patch) {
        next[key] = structuredClone(patch[key]);
      }
    }

    if (patch.signatures && typeof patch.signatures === 'object' && 'b' in patch.signatures) {
      next.signatures = {
        ...(next.signatures || { a: null, b: null }),
        b: patch.signatures.b,
      };
    }

    if (Array.isArray(patch.quests) && Array.isArray(next.quests)) {
      const byId = new Map(patch.quests.map((q) => [q.id, q]));
      next.quests = next.quests.map((existing) => {
        const incoming = byId.get(existing.id);
        if (!incoming) return existing;
        return {
          ...existing,
          done: Boolean(incoming.done),
          lastDoneAt: incoming.lastDoneAt ?? existing.lastDoneAt,
        };
      });
    }

    if ('activePing' in patch && currentState.activePing) {
      if (patch.activePing === null) {
        next.activePing = null;
      } else if (
        patch.activePing
        && typeof patch.activePing === 'object'
        && patch.activePing.status === 'expired'
      ) {
        next.activePing = { ...currentState.activePing, status: 'expired' };
      }
    }

    if ('activePenalty' in patch && currentState.activePenalty) {
      const incoming = patch.activePenalty;
      if (incoming && typeof incoming === 'object' && incoming.status === 'done') {
        next.activePenalty = {
          ...currentState.activePenalty,
          status: 'done',
          completedAt: incoming.completedAt || new Date().toISOString(),
        };
      }
    }

    return { ok: true, state: next };
  }

  return { ok: false, status: 400, error: 'invalid_role' };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error('payload_too_large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('invalid_json'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

export function createAppServer({ dataFile = DEFAULT_DATA_FILE, rootDir = __dirname } = {}) {
  let rooms = {};
  const sseClients = new Map();

  function loadRoomsFromDisk() {
    try {
      if (fs.existsSync(dataFile)) {
        const parsed = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
        if (parsed && typeof parsed === 'object') rooms = parsed;
      }
    } catch {
      rooms = {};
    }
  }

  function saveRoomsToDisk() {
    fs.mkdirSync(path.dirname(dataFile), { recursive: true });
    fs.writeFileSync(dataFile, JSON.stringify(rooms, null, 2), 'utf8');
  }

  function broadcastRoom(code, state) {
    const clients = sseClients.get(code);
    if (!clients || clients.size === 0) return;
    const payload = `data: ${JSON.stringify(state)}\n\n`;
    for (const res of clients) {
      try {
        res.write(payload);
      } catch {
        clients.delete(res);
      }
    }
  }

  loadRoomsFromDisk();

  const heartbeat = setInterval(() => {
    for (const clients of sseClients.values()) {
      for (const res of clients) {
        try {
          res.write(': ping\n\n');
        } catch {
          clients.delete(res);
        }
      }
    }
  }, 25000);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    // API: Create room
    if (req.method === 'POST' && pathname === '/api/rooms') {
      try {
        const body = await readJsonBody(req);
        const domPin = String(body.domPin || '').replace(/[^0-9]/g, '') || '1107';
        const code = generateCode(rooms);
        const state = sanitizeRoomState(body.initialState);
        rooms[code] = {
          code,
          domPin,
          state,
          updatedAt: new Date().toISOString(),
        };
        saveRoomsToDisk();
        sendJson(res, 201, { code, state });
      } catch (err) {
        sendJson(res, 400, { error: err.message || 'bad_request' });
      }
      return;
    }

    // API: Room routes /api/rooms/:code/...
    const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)\/(join|state|sync|events)$/);
    if (roomMatch) {
      const code = roomMatch[1].toUpperCase();
      const action = roomMatch[2];
      const room = rooms[code];
      if (!room) {
        sendJson(res, 404, { error: 'room_not_found' });
        return;
      }

      if (action === 'state' && req.method === 'GET') {
        sendJson(res, 200, { code, state: room.state });
        return;
      }

      if (action === 'join' && req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          const role = body.role;
          if (!['dom', 'sub'].includes(role)) {
            sendJson(res, 400, { error: 'invalid_role' });
            return;
          }
          if (role === 'dom' && String(body.domPin || '') !== room.domPin) {
            sendJson(res, 403, { error: 'invalid_dom_pin' });
            return;
          }
          sendJson(res, 200, { code, role, state: room.state });
        } catch (err) {
          sendJson(res, 400, { error: err.message || 'bad_request' });
        }
        return;
      }

      if (action === 'sync' && req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          const role = body.role;
          if (!['dom', 'sub'].includes(role)) {
            sendJson(res, 400, { error: 'invalid_role' });
            return;
          }
          if (role === 'dom' && String(body.domPin || '') !== room.domPin) {
            sendJson(res, 403, { error: 'invalid_dom_pin' });
            return;
          }
          const result = applyRolePatch(room.state, role, body.patch);
          if (!result.ok) {
            sendJson(res, result.status || 400, { error: result.error });
            return;
          }
          room.state = result.state;
          room.updatedAt = new Date().toISOString();
          saveRoomsToDisk();
          broadcastRoom(code, room.state);
          sendJson(res, 200, { ok: true, state: room.state });
        } catch (err) {
          sendJson(res, 400, { error: err.message || 'bad_request' });
        }
        return;
      }

      if (action === 'events' && req.method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        });
        res.write(`data: ${JSON.stringify(room.state)}\n\n`);

        if (!sseClients.has(code)) sseClients.set(code, new Set());
        sseClients.get(code).add(res);

        req.on('close', () => {
          const set = sseClients.get(code);
          if (set) {
            set.delete(res);
            if (set.size === 0) sseClients.delete(code);
          }
        });
        return;
      }
    }

    if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }

    // Static file serving
    const relPath = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
    if (
      relPath.startsWith('data/')
      || relPath.startsWith('.planning/')
      || relPath === 'server.js'
    ) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    const fullPath = path.resolve(rootDir, relPath);
    if (!fullPath.startsWith(path.resolve(rootDir))) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.readFile(fullPath, (err, content) => {
      if (err) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(content);
    });
  });

  server.on('close', () => {
    clearInterval(heartbeat);
    for (const clients of sseClients.values()) {
      for (const res of clients) res.end();
    }
    sseClients.clear();
  });

  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = parseInt(process.env.PORT || '8080', 10);
  const server = createAppServer();
  server.listen(port, () => {
    console.log(`The Protocol Server running at http://localhost:${port}`);
  });
}
