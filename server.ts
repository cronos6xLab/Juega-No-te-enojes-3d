import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import Stripe from 'stripe';
import { WebSocketServer, WebSocket } from 'ws';
import {
  applyMoveInState,
  changeLobbySettings,
  chooseBotMove,
  createGameState,
  createMarblesForPlayers,
  findRejoinableBotSeatIndex,
  rejoinPlayerInState,
  rollDiceInState,
  syncPlayerArms,
} from './src/game/engine.ts';
import { resolveBoardArms } from './src/game/boardGeometry.ts';
import { COLOR_ORDER, sanitizeRoomName } from './src/game/types.ts';
import type { GameState, MarbleColorId } from './src/game/types.ts';
import {
  buildCanonicalHardwareProfile,
  calculateOrderTotal,
  FREE_TRIAL_ROUNDS,
  generateAccessCode,
  isValidAccessCode,
  isValidPaidPackageId,
  normalizeAccessCode,
  ROOM_PACKAGE_LIST,
  ROOM_PACKAGES,
  type DeviceHardwareSignals,
  type PaidRoomPackageId,
} from './src/net/billing.ts';
import type {
  ClientMessage,
  ServerMessage,
  VoiceRosterMember,
} from './src/net/protocol.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const STRIPE_SECRET_KEY = (process.env.STRIPE_SECRET_KEY ?? '')
  .trim()
  .replace(/^["']|["']$/g, '');
const STRIPE_WEBHOOK_SECRET = (process.env.STRIPE_WEBHOOK_SECRET ?? '')
  .trim()
  .replace(/^["']|["']$/g, '');
const stripeClient = STRIPE_SECRET_KEY
  ? new Stripe(STRIPE_SECRET_KEY)
  : null;

const BILLING_HMAC_KEY =
  (process.env.BILLING_SIGNING_SECRET ?? '').trim() ||
  crypto.randomBytes(32).toString('hex');

const DEVICE_HASH_NAMESPACE = 'nte3d_device_trial_guard_v1';

interface PreviewCheckoutSession {
  sessionId: string;
  packageId: PaidRoomPackageId;
  quantity: number;
  roundsPerRoom: number;
  amountMxn: number;
  accessCode: string;
  roomName: string;
  playerName: string;
  createdAt: number;
}

const previewCheckoutSessions = new Map<string, PreviewCheckoutSession>();
const serverVerifiedSessions = new Set<string>();
const claimedDeviceHashes = new Set<string>();

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function signReceipt(payload: string): string {
  return crypto
    .createHmac('sha256', BILLING_HMAC_KEY)
    .update(payload)
    .digest('hex')
    .slice(0, 40);
}

function extractClientIp(req: express.Request): string {
  const fwd = req.headers['x-forwarded-for'];
  let ip = '';
  if (typeof fwd === 'string' && fwd.trim()) {
    ip = fwd.split(',')[0].trim();
  } else if (Array.isArray(fwd) && fwd[0]) {
    ip = fwd[0].trim();
  } else {
    ip = req.ip || req.socket.remoteAddress || '';
  }
  const clean = ip.replace(/^::ffff:/, '').trim();
  // Normalize IPv6 to /64 prefix so dynamic privacy extensions on the same device match
  if (clean.includes(':')) {
    const parts = clean.split(':').filter(Boolean);
    return parts.slice(0, 4).join(':') || 'ipv6-local';
  }
  return clean || 'unknown-ip';
}

function computeDeviceTrialHashes(
  req: express.Request,
  rawSignals: Partial<DeviceHardwareSignals> | undefined,
): { hwHash: string; hwIpHash: string; browserHash: string; shortDeviceId: string } {
  const { crossBrowserHardware, browserSpecific } =
    buildCanonicalHardwareProfile(rawSignals);
  const ip = extractClientIp(req);
  const hwHash = sha256Hex(`${DEVICE_HASH_NAMESPACE}|hw|${crossBrowserHardware}`);
  const hwIpHash = sha256Hex(`${DEVICE_HASH_NAMESPACE}|hwip|${crossBrowserHardware}|${ip}`);
  const browserHash = sha256Hex(`${DEVICE_HASH_NAMESPACE}|br|${browserSpecific}`);
  return {
    hwHash,
    hwIpHash,
    browserHash,
    shortDeviceId: hwHash.slice(0, 12).toUpperCase(),
  };
}

function resolveSafeBaseUrl(req: express.Request): string {
  const envUrl = (process.env.APP_URL ?? '').trim();
  if (envUrl && envUrl !== 'MY_APP_URL') {
    try {
      const parsed = new URL(envUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // fall through
    }
  }
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  if (originHeader) {
    try {
      const parsed = new URL(originHeader);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // fall through
    }
  }
  const rawHost =
    req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  const firstHost = Array.isArray(rawHost)
    ? rawHost[0]
    : String(rawHost).split(',')[0].trim();
  const proto =
    (typeof req.headers['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0].trim()
      : req.protocol) || 'http';
  const safeProto = proto === 'https' ? 'https' : 'http';
  const safeHost = String(firstHost).replace(/[^a-zA-Z0-9.\-:]/g, '');
  return `${safeProto}://${safeHost || 'localhost:3000'}`;
}

interface ClientConn {
  id: string;
  send: (msg: ServerMessage) => void;
  isOpen: () => boolean;
  playerId: string | null;
  roomCode: string | null;
  lastSeen: number;
}

interface HttpSession {
  clientId: string;
  conn: ClientConn;
  sseRes: express.Response | null;
  pendingMessages: ServerMessage[];
  heartbeatTimer: ReturnType<typeof setInterval> | null;
}

interface RoomInstance {
  code: string;
  state: GameState;
  clients: Map<string, ClientConn>; // playerId -> transport-agnostic connection
  voiceMembers: Map<string, VoiceRosterMember>; // playerId -> voice status
  botTimer: ReturnType<typeof setTimeout> | null;
  lastActivity: number;
}

const rooms = new Map<string, RoomInstance>();
const httpSessions = new Map<string, HttpSession>();
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return `N${Date.now().toString(36).slice(-4).toUpperCase()}`;
}

function makePlayerId(): string {
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function makeClientId(): string {
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function sanitizeName(raw: string | undefined, fallback: string): string {
  const cleaned = (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 18);
  return cleaned.length > 0 ? cleaned : fallback;
}

function broadcastMessage(room: RoomInstance, msg: ServerMessage): void {
  room.lastActivity = Date.now();
  for (const client of room.clients.values()) {
    if (client.isOpen()) {
      client.send(msg);
    }
  }
}

function broadcastState(room: RoomInstance): void {
  broadcastMessage(room, {
    type: 'room:state',
    state: room.state,
  });
}

function broadcastVoiceRoster(room: RoomInstance): void {
  const members = Array.from(room.voiceMembers.values());
  broadcastMessage(room, {
    type: 'rtc:roster',
    members,
  });
}

function clearBotTimer(room: RoomInstance): void {
  if (room.botTimer) {
    clearTimeout(room.botTimer);
    room.botTimer = null;
  }
}

function scheduleBotIfNeeded(room: RoomInstance): void {
  clearBotTimer(room);
  if (room.state.status !== 'playing') return;
  const active = room.state.players[room.state.currentPlayerIndex];
  if (!active || !active.isBot) return;

  if (room.state.turnPhase === 'waiting_roll') {
    room.botTimer = setTimeout(() => {
      if (room.state.status !== 'playing') return;
      const cur = room.state.players[room.state.currentPlayerIndex];
      if (!cur || !cur.isBot || room.state.turnPhase !== 'waiting_roll') return;
      room.state = rollDiceInState(room.state);
      broadcastState(room);
      scheduleBotIfNeeded(room);
    }, 850);
  } else if (room.state.turnPhase === 'choosing_move') {
    room.botTimer = setTimeout(() => {
      if (room.state.status !== 'playing') return;
      const cur = room.state.players[room.state.currentPlayerIndex];
      if (!cur || !cur.isBot || room.state.turnPhase !== 'choosing_move') return;
      const chosen = chooseBotMove(room.state);
      if (chosen) {
        room.state = applyMoveInState(room.state, chosen.id);
        broadcastState(room);
        scheduleBotIfNeeded(room);
      }
    }, 950);
  }
}

function removeClientFromRoom(conn: ClientConn): void {
  if (!conn.roomCode || !conn.playerId) return;
  const room = rooms.get(conn.roomCode);
  const leavingId = conn.playerId;
  conn.roomCode = null;
  conn.playerId = null;

  if (!room) return;
  room.clients.delete(leavingId);
  const removedVoice = room.voiceMembers.delete(leavingId);

  if (room.clients.size === 0) {
    clearBotTimer(room);
    rooms.delete(room.code);
    return;
  }

  if (room.state.status === 'lobby') {
    const remaining = room.state.players.filter((p) => p.id !== leavingId);
    if (!remaining.some((p) => p.isHost && !p.isBot)) {
      const nextHuman = remaining.find((p) => !p.isBot);
      if (nextHuman) nextHuman.isHost = true;
    }
    const nextTarget = Math.max(2, room.state.targetPlayerCount);
    const nextArms = resolveBoardArms(nextTarget, room.state.boardArmsMode);
    room.state = changeLobbySettings(
      {
        ...room.state,
        players: syncPlayerArms(remaining, nextArms),
      },
      { targetPlayerCount: nextTarget },
    );
  } else {
    room.state = {
      ...room.state,
      players: room.state.players.map((p) =>
        p.id === leavingId
          ? {
              ...p,
              isBot: true,
              connected: false,
              name: p.name.includes('(Bot)') ? p.name : `${p.name} (Bot)`,
            }
          : p,
      ),
    };
    if (!room.state.players.some((p) => p.isHost && !p.isBot)) {
      const nextHuman = room.state.players.find((p) => !p.isBot);
      if (nextHuman) nextHuman.isHost = true;
    }
    scheduleBotIfNeeded(room);
  }

  if (removedVoice) broadcastVoiceRoster(room);
  broadcastState(room);
}

function getOrCreateHttpSession(requestedId?: string): HttpSession {
  const existingId =
    typeof requestedId === 'string' && requestedId.trim().length > 0
      ? requestedId.trim().slice(0, 48)
      : '';
  if (existingId && httpSessions.has(existingId)) {
    const sess = httpSessions.get(existingId)!;
    sess.conn.lastSeen = Date.now();
    return sess;
  }

  const clientId = existingId || makeClientId();
  const session: HttpSession = {
    clientId,
    sseRes: null,
    pendingMessages: [],
    heartbeatTimer: null,
    conn: {
      id: clientId,
      playerId: null,
      roomCode: null,
      lastSeen: Date.now(),
      isOpen: () => true,
      send: (msg: ServerMessage) => {
        if (session.sseRes && !session.sseRes.writableEnded) {
          try {
            session.sseRes.write(`data: ${JSON.stringify(msg)}\n\n`);
            return;
          } catch {
            // Fall through to queue if stream write fails
          }
        }
        session.pendingMessages.push(msg);
        if (session.pendingMessages.length > 100) {
          session.pendingMessages.shift();
        }
      },
    },
  };
  httpSessions.set(clientId, session);
  return session;
}

function handleClientMessage(conn: ClientConn, msg: ClientMessage): void {
  conn.lastSeen = Date.now();

  if (msg.type === 'room:create') {
    removeClientFromRoom(conn);
    const code = generateRoomCode();
    const playerId = makePlayerId();
    const name = sanitizeName(msg.playerName, 'Anfitrión');
    const targetCount = Math.max(2, Math.min(8, msg.targetPlayerCount ?? 4));
    const mode = msg.boardArmsMode ?? 'auto';
    const arms = resolveBoardArms(targetCount, mode);

    const initial = createGameState({
      roomCode: code,
      targetPlayerCount: targetCount,
      boardArmsMode: mode,
      boardFinish: msg.boardFinish ?? 'birch',
      status: 'lobby',
      players: [
        {
          id: playerId,
          name,
          color: COLOR_ORDER[0],
          armIndex: 0,
          isBot: false,
          isHost: true,
          connected: true,
          captures: 0,
          finishedCount: 0,
          finishOrder: null,
        },
      ],
    });

    const populated = changeLobbySettings(initial, {
      targetPlayerCount: targetCount,
      boardArmsMode: mode,
    });

    const room: RoomInstance = {
      code,
      state: { ...populated, boardArms: arms },
      clients: new Map([[playerId, conn]]),
      voiceMembers: new Map(),
      botTimer: null,
      lastActivity: Date.now(),
    };
    rooms.set(code, room);
    conn.playerId = playerId;
    conn.roomCode = code;

    conn.send({
      type: 'room:joined',
      playerId,
      state: room.state,
      voiceMembers: [],
    });
    return;
  }

  if (msg.type === 'room:join') {
    const code = (msg.roomCode ?? '').toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) {
      conn.send({
        type: 'room:error',
        message: `No se encontró la sala "${code}". Verifica el código.`,
      });
      return;
    }
    if (room.state.status === 'finished') {
      conn.send({
        type: 'room:error',
        message: 'Esta partida ya terminó.',
      });
      return;
    }

    if (room.state.status === 'playing') {
      removeClientFromRoom(conn);
      const playerId = makePlayerId();
      const humansCount = room.state.players.filter((p) => !p.isBot).length;
      const name = sanitizeName(msg.playerName, `Jugador ${humansCount + 1}`);
      const rejoined = rejoinPlayerInState(room.state, playerId, name);
      if (!rejoined) {
        conn.send({
          type: 'room:error',
          message: 'La sala está llena (todos los lugares están ocupados).',
        });
        return;
      }

      room.state = rejoined.state;
      room.clients.set(playerId, conn);
      conn.playerId = playerId;
      conn.roomCode = code;
      scheduleBotIfNeeded(room);

      conn.send({
        type: 'room:joined',
        playerId,
        state: room.state,
        voiceMembers: Array.from(room.voiceMembers.values()),
      });
      broadcastState(room);
      return;
    }

    const humansCount = room.state.players.filter((p) => !p.isBot).length;
    if (humansCount >= 8) {
      conn.send({
        type: 'room:error',
        message: 'La sala está llena (máximo 8 jugadores).',
      });
      return;
    }

    removeClientFromRoom(conn);
    const playerId = makePlayerId();
    const name = sanitizeName(msg.playerName, `Jugador ${humansCount + 1}`);

    const nextPlayers = room.state.players.map((p) => ({ ...p }));
    const botIdx = findRejoinableBotSeatIndex(nextPlayers, playerId);
    if (botIdx !== -1) {
      nextPlayers[botIdx] = {
        ...nextPlayers[botIdx],
        id: playerId,
        name,
        isBot: false,
        connected: true,
      };
    } else {
      const used = new Set(nextPlayers.map((p) => p.color));
      const color: MarbleColorId =
        COLOR_ORDER.find((c) => !used.has(c)) ?? COLOR_ORDER[0];
      nextPlayers.push({
        id: playerId,
        name,
        color,
        armIndex: 0,
        isBot: false,
        isHost: false,
        connected: true,
        captures: 0,
        finishedCount: 0,
        finishOrder: null,
      });
    }

    const nextTarget = Math.max(room.state.targetPlayerCount, nextPlayers.length);
    const nextArms = resolveBoardArms(nextTarget, room.state.boardArmsMode);
    const synced = syncPlayerArms(nextPlayers, nextArms);
    room.state = {
      ...room.state,
      targetPlayerCount: nextTarget,
      boardArms: nextArms,
      players: synced,
      marbles: createMarblesForPlayers(synced),
    };
    room.clients.set(playerId, conn);
    conn.playerId = playerId;
    conn.roomCode = code;

    conn.send({
      type: 'room:joined',
      playerId,
      state: room.state,
      voiceMembers: Array.from(room.voiceMembers.values()),
    });
    broadcastState(room);
    return;
  }

  if (msg.type === 'room:leave') {
    removeClientFromRoom(conn);
    return;
  }

  // Remaining actions require an active room membership
  if (!conn.roomCode || !conn.playerId) return;
  const room = rooms.get(conn.roomCode);
  if (!room) return;
  const actor = room.state.players.find((p) => p.id === conn.playerId);
  if (!actor) return;

  if (msg.type === 'room:settings') {
    if (!actor.isHost || room.state.status !== 'lobby') return;
    room.state = changeLobbySettings(room.state, {
      targetPlayerCount: msg.targetPlayerCount,
      boardArmsMode: msg.boardArmsMode,
      boardFinish: msg.boardFinish,
      rules: msg.rules,
    });
    broadcastState(room);
    return;
  }

  if (msg.type === 'room:pick_color') {
    if (room.state.status !== 'lobby') return;
    const desired = msg.color;
    if (!COLOR_ORDER.includes(desired)) return;

    const holder = room.state.players.find(
      (p) => p.color === desired && p.id !== actor.id,
    );
    if (holder && !holder.isBot) {
      conn.send({
        type: 'room:error',
        message: 'Ese color ya está elegido por otro jugador.',
      });
      return;
    }

    const oldColor = actor.color;
    room.state = {
      ...room.state,
      players: room.state.players.map((p) => {
        if (p.id === actor.id) return { ...p, color: desired };
        if (holder && p.id === holder.id) return { ...p, color: oldColor };
        return p;
      }),
    };
    broadcastState(room);
    return;
  }

  if (msg.type === 'room:start') {
    if (!actor.isHost || room.state.status !== 'lobby') return;
    const first = room.state.players[0];
    room.state = {
      ...room.state,
      status: 'playing',
      currentPlayerIndex: 0,
      turnPhase: 'waiting_roll',
      diceValue: 6,
      diceRollSeq: 0,
      consecutiveSixes: 0,
      validMoves: [],
      lastMove: null,
      winnerId: null,
      turnCount: 1,
      marbles: createMarblesForPlayers(room.state.players),
      players: room.state.players.map((p) => ({
        ...p,
        captures: 0,
        finishedCount: 0,
        finishOrder: null,
      })),
      statusMessage: `Turno de ${first?.name ?? 'Jugador 1'}`,
    };
    broadcastState(room);
    scheduleBotIfNeeded(room);
    return;
  }

  if (msg.type === 'room:restart') {
    if (!actor.isHost) return;
    clearBotTimer(room);
    const first = room.state.players[0];
    room.state = {
      ...room.state,
      status: 'playing',
      currentPlayerIndex: 0,
      turnPhase: 'waiting_roll',
      diceValue: 6,
      diceRollSeq: 0,
      consecutiveSixes: 0,
      validMoves: [],
      lastMove: null,
      winnerId: null,
      turnCount: 1,
      marbles: createMarblesForPlayers(room.state.players),
      players: room.state.players.map((p) => ({
        ...p,
        captures: 0,
        finishedCount: 0,
        finishOrder: null,
      })),
      statusMessage: `Nueva partida · Turno de ${first?.name ?? 'Jugador 1'}`,
    };
    broadcastState(room);
    scheduleBotIfNeeded(room);
    return;
  }

  if (msg.type === 'game:roll') {
    if (room.state.status !== 'playing' || room.state.turnPhase !== 'waiting_roll') {
      return;
    }
    const active = room.state.players[room.state.currentPlayerIndex];
    if (!active || active.id !== actor.id) return;

    room.state = rollDiceInState(room.state);
    broadcastState(room);
    scheduleBotIfNeeded(room);
    return;
  }

  if (msg.type === 'game:move') {
    if (room.state.status !== 'playing' || room.state.turnPhase !== 'choosing_move') {
      return;
    }
    const active = room.state.players[room.state.currentPlayerIndex];
    if (!active || active.id !== actor.id) return;

    room.state = applyMoveInState(room.state, msg.moveId);
    broadcastState(room);
    scheduleBotIfNeeded(room);
    return;
  }

  // WebRTC Peer-to-Peer Voice Chat Signaling
  if (msg.type === 'rtc:join') {
    room.voiceMembers.set(actor.id, {
      playerId: actor.id,
      name: actor.name,
      muted: false,
    });
    broadcastVoiceRoster(room);
    return;
  }

  if (msg.type === 'rtc:leave') {
    if (room.voiceMembers.delete(actor.id)) {
      broadcastVoiceRoster(room);
    }
    return;
  }

  if (msg.type === 'rtc:mute') {
    const existing = room.voiceMembers.get(actor.id);
    if (existing) {
      existing.muted = Boolean(msg.muted);
      broadcastVoiceRoster(room);
    }
    return;
  }

  if (msg.type === 'rtc:offer') {
    const targetConn = room.clients.get(msg.toPlayerId);
    if (targetConn && targetConn.isOpen()) {
      targetConn.send({
        type: 'rtc:offer',
        fromPlayerId: actor.id,
        sdp: msg.sdp,
      });
    }
    return;
  }

  if (msg.type === 'rtc:answer') {
    const targetConn = room.clients.get(msg.toPlayerId);
    if (targetConn && targetConn.isOpen()) {
      targetConn.send({
        type: 'rtc:answer',
        fromPlayerId: actor.id,
        sdp: msg.sdp,
      });
    }
    return;
  }

  if (msg.type === 'rtc:ice') {
    const targetConn = room.clients.get(msg.toPlayerId);
    if (targetConn && targetConn.isOpen()) {
      targetConn.send({
        type: 'rtc:ice',
        fromPlayerId: actor.id,
        candidate: msg.candidate,
      });
    }
    return;
  }
}

// Cleanup stale rooms & idle HTTP sessions
setInterval(() => {
  const now = Date.now();
  const httpCutoff = now - 1000 * 60;
  for (const [id, session] of httpSessions.entries()) {
    const hasLiveSse = session.sseRes != null && !session.sseRes.writableEnded;
    if (!hasLiveSse && session.conn.lastSeen < httpCutoff) {
      if (session.heartbeatTimer) clearInterval(session.heartbeatTimer);
      removeClientFromRoom(session.conn);
      httpSessions.delete(id);
    }
  }

  const roomCutoff = now - 1000 * 60 * 45;
  for (const [code, room] of rooms.entries()) {
    if (room.clients.size === 0 || room.lastActivity < roomCutoff) {
      clearBotTimer(room);
      rooms.delete(code);
    }
  }
}, 1000 * 30);

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  // Route only /ws upgrades to our game WebSocket server so Vite WS upgrades pass through untouched
  server.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    }
  });

  app.set('trust proxy', 1);

  // Stripe Webhook endpoint MUST read raw body BEFORE express.json()
  app.post(
    '/api/payments/webhook',
    express.raw({ type: 'application/json' }),
    (req, res) => {
      if (!stripeClient || !STRIPE_WEBHOOK_SECRET) {
        res.status(400).json({ error: 'Stripe webhook no configurado' });
        return;
      }
      const sig = req.headers['stripe-signature'];
      if (typeof sig !== 'string') {
        res.status(400).json({ error: 'Falta firma de Stripe' });
        return;
      }
      try {
        const event = stripeClient.webhooks.constructEvent(
          req.body as Buffer,
          sig,
          STRIPE_WEBHOOK_SECRET,
        );
        if (event.type === 'checkout.session.completed') {
          const session = event.data.object as Stripe.Checkout.Session;
          if (session.payment_status === 'paid' && session.id) {
            serverVerifiedSessions.add(session.id);
          }
        }
        res.json({ received: true });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error ? err.message : 'Firma de webhook inválida',
        });
      }
    },
  );

  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      activeRooms: rooms.size,
      stripeConfigured: Boolean(stripeClient),
    });
  });

  // --- Stripe Room Payments & Creator Access Code API ---
  app.get('/api/payments/config', (_req, res) => {
    res.json({
      stripeConfigured: Boolean(stripeClient),
      currency: 'MXN',
      freeTrialRounds: FREE_TRIAL_ROUNDS,
      packages: ROOM_PACKAGE_LIST,
    });
  });

  app.post('/api/device/trial-check', (req, res) => {
    const rawSignals =
      req.body && typeof req.body.signals === 'object'
        ? (req.body.signals as Partial<DeviceHardwareSignals>)
        : undefined;
    const hashes = computeDeviceTrialHashes(req, rawSignals);
    const usedOnServer =
      claimedDeviceHashes.has(hashes.hwHash) ||
      claimedDeviceHashes.has(hashes.hwIpHash) ||
      claimedDeviceHashes.has(hashes.browserHash);

    res.json({
      ok: true,
      eligibleByServer: !usedOnServer,
      hashes: {
        hwHash: hashes.hwHash,
        hwIpHash: hashes.hwIpHash,
        browserHash: hashes.browserHash,
      },
      shortDeviceId: hashes.shortDeviceId,
    });
  });

  app.post('/api/device/claim-trial', (req, res) => {
    const rawSignals =
      req.body && typeof req.body.signals === 'object'
        ? (req.body.signals as Partial<DeviceHardwareSignals>)
        : undefined;
    const hashes = computeDeviceTrialHashes(req, rawSignals);

    if (
      claimedDeviceHashes.has(hashes.hwHash) ||
      claimedDeviceHashes.has(hashes.hwIpHash) ||
      claimedDeviceHashes.has(hashes.browserHash)
    ) {
      res.status(409).json({
        allowed: false,
        error:
          'Este dispositivo ya utilizó su única ronda gratis. Compra un paquete de rondas para crear más salas.',
        hashes: {
          hwHash: hashes.hwHash,
          hwIpHash: hashes.hwIpHash,
          browserHash: hashes.browserHash,
        },
      });
      return;
    }

    const requestedCode =
      typeof req.body?.accessCode === 'string'
        ? normalizeAccessCode(req.body.accessCode)
        : '';
    const accessCode = isValidAccessCode(requestedCode)
      ? requestedCode
      : generateAccessCode(crypto.randomBytes(8));

    claimedDeviceHashes.add(hashes.hwHash);
    claimedDeviceHashes.add(hashes.hwIpHash);
    claimedDeviceHashes.add(hashes.browserHash);

    const claimSig = signReceipt(`free:${hashes.hwHash}:${accessCode}`);

    res.json({
      allowed: true,
      accessCode,
      rounds: FREE_TRIAL_ROUNDS,
      hashes: {
        hwHash: hashes.hwHash,
        hwIpHash: hashes.hwIpHash,
        browserHash: hashes.browserHash,
      },
      shortDeviceId: hashes.shortDeviceId,
      claimSig,
    });
  });

  app.post('/api/payments/create-checkout-session', async (req, res) => {
    const packageId = req.body?.packageId;
    if (!isValidPaidPackageId(packageId)) {
      res.status(400).json({ error: 'Paquete de rondas inválido.' });
      return;
    }

    const order = calculateOrderTotal(packageId, req.body?.quantity);
    const pkg = ROOM_PACKAGES[packageId];
    const requestedCode =
      typeof req.body?.accessCode === 'string'
        ? normalizeAccessCode(req.body.accessCode)
        : '';
    const accessCode = isValidAccessCode(requestedCode)
      ? requestedCode
      : generateAccessCode(crypto.randomBytes(8));
    const roomName = sanitizeRoomName(
      typeof req.body?.roomName === 'string' ? req.body.roomName : '',
    );
    const playerName = sanitizeName(
      typeof req.body?.playerName === 'string' ? req.body.playerName : '',
      'Anfitrión',
    );

    if (stripeClient) {
      try {
        const baseUrl = resolveSafeBaseUrl(req);
        const session = await stripeClient.checkout.sessions.create({
          mode: 'payment',
          line_items: [
            {
              quantity: order.quantity,
              price_data: {
                currency: 'mxn',
                unit_amount: order.unitAmountCents,
                product_data: {
                  name: `No te Enojes 3D — ${pkg.title}`,
                  description: `${pkg.rounds} rondas por sala · Acceso desde cualquier dispositivo con tu código ${accessCode}`,
                },
              },
            },
          ],
          metadata: {
            packageId,
            roundsPerRoom: String(order.roundsPerRoom),
            quantity: String(order.quantity),
            accessCode,
            roomName,
            playerName,
          },
          success_url: `${baseUrl}/?checkout_session_id={CHECKOUT_SESSION_ID}&access_code=${encodeURIComponent(accessCode)}`,
          cancel_url: `${baseUrl}/?checkout_canceled=1`,
        });

        res.json({
          mode: 'stripe',
          stripeConfigured: true,
          sessionId: session.id,
          checkoutUrl: session.url,
          accessCode,
          order,
        });
        return;
      } catch (err) {
        console.error('Stripe checkout creation error:', err);
        res.status(502).json({
          error:
            err instanceof Error
              ? `Error al iniciar Stripe Checkout: ${err.message}`
              : 'No se pudo conectar con Stripe.',
        });
        return;
      }
    }

    // Stripe key not yet configured in environment
    if (req.body?.confirmPreviewSandbox === true) {
      const sessionId = `cs_preview_${Date.now().toString(36)}_${crypto
        .randomBytes(6)
        .toString('hex')}`;
      previewCheckoutSessions.set(sessionId, {
        sessionId,
        packageId,
        quantity: order.quantity,
        roundsPerRoom: order.roundsPerRoom,
        amountMxn: order.totalMxn,
        accessCode,
        roomName,
        playerName,
        createdAt: Date.now(),
      });
      res.json({
        mode: 'preview',
        stripeConfigured: false,
        sessionId,
        checkoutUrl: null,
        accessCode,
        order,
      });
      return;
    }

    res.json({
      mode: 'unconfigured',
      stripeConfigured: false,
      accessCode,
      order,
      message:
        'Stripe aún no está conectado en este servidor. Verifica tus claves en Secrets y vuelve a publicar la app.',
    });
  });

  app.post('/api/payments/verify-session', async (req, res) => {
    const sessionId =
      typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
    if (!/^[a-zA-Z0-9_]{8,128}$/.test(sessionId)) {
      res.status(400).json({ verified: false, error: 'ID de sesión inválido.' });
      return;
    }

    if (sessionId.startsWith('cs_preview_')) {
      if (stripeClient) {
        res.status(403).json({
          verified: false,
          error: 'Sesiones de vista previa deshabilitadas cuando Stripe está activo.',
        });
        return;
      }
      const preview = previewCheckoutSessions.get(sessionId);
      if (!preview) {
        res.status(404).json({
          verified: false,
          error: 'No se encontró la sesión de prueba.',
        });
        return;
      }
      const alreadyRedeemed = serverVerifiedSessions.has(sessionId);
      serverVerifiedSessions.add(sessionId);
      const receiptSig = signReceipt(
        `preview:${sessionId}:${preview.accessCode}:${preview.packageId}:${preview.quantity}`,
      );
      res.json({
        verified: true,
        alreadyRedeemed,
        mode: 'preview',
        sessionId,
        packageId: preview.packageId,
        roundsPerRoom: preview.roundsPerRoom,
        quantity: preview.quantity,
        amountMxn: preview.amountMxn,
        accessCode: preview.accessCode,
        roomName: preview.roomName,
        receiptSig,
      });
      return;
    }

    if (!stripeClient) {
      res.status(503).json({
        verified: false,
        error: 'Stripe no está configurado en el servidor.',
      });
      return;
    }

    try {
      const session = await stripeClient.checkout.sessions.retrieve(sessionId);
      if (session.payment_status !== 'paid') {
        res.status(402).json({
          verified: false,
          error: 'El pago en Stripe todavía no se ha completado.',
        });
        return;
      }

      const meta = session.metadata ?? {};
      const packageId = meta.packageId;
      if (!isValidPaidPackageId(packageId)) {
        res.status(400).json({
          verified: false,
          error: 'Metadatos de paquete inválidos en la sesión de Stripe.',
        });
        return;
      }

      const order = calculateOrderTotal(packageId, Number(meta.quantity));
      const expectedTotal = order.totalAmountCents;
      if (
        (session.currency ?? '').toLowerCase() !== 'mxn' ||
        (session.amount_total ?? 0) < expectedTotal
      ) {
        res.status(400).json({
          verified: false,
          error: 'El monto o la moneda del pago no coincide con el paquete.',
        });
        return;
      }

      const normalizedCode = normalizeAccessCode(meta.accessCode);
      const accessCode = isValidAccessCode(normalizedCode)
        ? normalizedCode
        : generateAccessCode(crypto.randomBytes(8));
      const alreadyRedeemed = serverVerifiedSessions.has(session.id);
      serverVerifiedSessions.add(session.id);
      const receiptSig = signReceipt(
        `stripe:${session.id}:${accessCode}:${packageId}:${order.quantity}`,
      );

      res.json({
        verified: true,
        alreadyRedeemed,
        mode: 'stripe',
        sessionId: session.id,
        packageId,
        roundsPerRoom: order.roundsPerRoom,
        quantity: order.quantity,
        amountMxn: order.totalMxn,
        accessCode,
        roomName: sanitizeRoomName(meta.roomName ?? ''),
        receiptSig,
      });
    } catch (err) {
      console.error('Stripe verify-session error:', err);
      res.status(502).json({
        verified: false,
        error:
          err instanceof Error
            ? `Error verificando pago con Stripe: ${err.message}`
            : 'No se pudo verificar el pago con Stripe.',
      });
    }
  });

  app.get('/api/rooms/:code', (req, res) => {
    const code = String(req.params.code ?? '').toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ exists: false, message: 'Sala no encontrada' });
      return;
    }
    res.json({
      exists: true,
      roomCode: room.code,
      status: room.state.status,
      boardArms: room.state.boardArms,
      playerCount: room.state.players.length,
      humanCount: room.state.players.filter((p) => !p.isBot).length,
    });
  });

  // --- HTTP + SSE Real-Time Transport Endpoints (Automatic fallback when proxies block WebSockets) ---
  app.post('/api/rt/session', (req, res) => {
    const requestedId =
      typeof req.body?.clientId === 'string' ? req.body.clientId : undefined;
    const session = getOrCreateHttpSession(requestedId);
    res.json({ ok: true, clientId: session.clientId });
  });

  app.get('/api/rt/events', (req, res) => {
    const clientId = String(req.query.clientId ?? '').trim();
    if (!clientId) {
      res.status(400).json({ error: 'clientId requerido' });
      return;
    }
    const session = getOrCreateHttpSession(clientId);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    if (session.heartbeatTimer) {
      clearInterval(session.heartbeatTimer);
    }
    session.sseRes = res;
    session.conn.lastSeen = Date.now();
    res.write(': connected\n\n');

    // Drain any queued messages immediately
    while (session.pendingMessages.length > 0) {
      const queued = session.pendingMessages.shift()!;
      res.write(`data: ${JSON.stringify(queued)}\n\n`);
    }

    session.heartbeatTimer = setInterval(() => {
      if (!res.writableEnded) {
        session.conn.lastSeen = Date.now();
        res.write(': ping\n\n');
      }
    }, 15000);

    req.on('close', () => {
      if (session.sseRes === res) {
        session.sseRes = null;
      }
      if (session.heartbeatTimer) {
        clearInterval(session.heartbeatTimer);
        session.heartbeatTimer = null;
      }
    });
  });

  app.get('/api/rt/poll', (req, res) => {
    const clientId = String(req.query.clientId ?? '').trim();
    if (!clientId) {
      res.status(400).json({ ok: false, messages: [] });
      return;
    }
    const session = getOrCreateHttpSession(clientId);
    session.conn.lastSeen = Date.now();
    const messages = session.pendingMessages.splice(0, session.pendingMessages.length);
    res.json({ ok: true, messages });
  });

  app.post('/api/rt/send', (req, res) => {
    const clientId =
      typeof req.body?.clientId === 'string' ? req.body.clientId.trim() : '';
    const msg = req.body?.message as ClientMessage | undefined;
    if (!clientId || !msg || typeof msg.type !== 'string') {
      res.status(400).json({ ok: false, error: 'Solicitud inválida' });
      return;
    }
    const session = getOrCreateHttpSession(clientId);
    handleClientMessage(session.conn, msg);

    // If SSE is not attached, return any immediate responses synchronously for <30ms UX!
    const messages =
      session.sseRes && !session.sseRes.writableEnded
        ? []
        : session.pendingMessages.splice(0, session.pendingMessages.length);
    res.json({ ok: true, messages });
  });

  app.post('/api/rt/disconnect', (req, res) => {
    const clientId =
      typeof req.body?.clientId === 'string' ? req.body.clientId.trim() : '';
    if (clientId) {
      const session = httpSessions.get(clientId);
      if (session) {
        if (session.heartbeatTimer) clearInterval(session.heartbeatTimer);
        removeClientFromRoom(session.conn);
        httpSessions.delete(clientId);
      }
    }
    res.json({ ok: true });
  });

  // Never let unmatched /api/* requests fall through to HTML SPA fallback
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Endpoint de API no encontrado.' });
  });

  // --- Native WebSocket Real-Time Transport ---
  wss.on('connection', (ws) => {
    const conn: ClientConn = {
      id: makeClientId(),
      playerId: null,
      roomCode: null,
      lastSeen: Date.now(),
      isOpen: () => ws.readyState === WebSocket.OPEN,
      send: (msg: ServerMessage) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(msg));
        }
      },
    };

    ws.on('message', (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(String(raw)) as ClientMessage;
      } catch {
        conn.send({ type: 'room:error', message: 'Mensaje inválido' });
        return;
      }
      handleClientMessage(conn, msg);
    });

    ws.on('close', () => {
      removeClientFromRoom(conn);
    });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: {
          server,
        },
        hmr: process.env.DISABLE_HMR === 'true' ? false : true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT ?? 3000);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`No te Enojes 3D server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
