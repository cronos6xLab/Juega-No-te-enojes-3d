import type { BoardArms, GameRoomTier, GameState } from '../game/types';
import { sanitizeRoomName } from '../game/types';
import { isValidAccessCode, normalizeAccessCode } from './billing';

export interface SavedHostRoom {
  roomCode: string;
  roomName?: string;
  accessCode?: string;
  roomTier?: GameRoomTier;
  totalRounds?: number;
  currentRound?: number;
  boardArms: BoardArms;
  targetPlayerCount: number;
  humanCount: number;
  status: GameState['status'];
  turnCount: number;
  createdAt: number;
  lastVisitedAt: number;
}

const STORAGE_KEY = 'nte3d_created_rooms_v1';
const PLAYER_NAME_STORAGE_KEY = 'nte3d_player_name_v1';
const ACCESS_CODE_STORAGE_KEY = 'nte3d_creator_access_code_v1';
const MAX_SAVED_ROOMS = 24;
const ROOM_CODE_RE = /^[A-Z0-9]{5}$/;

function isValidArms(val: unknown): val is BoardArms {
  return val === 3 || val === 4 || val === 5 || val === 6 || val === 8;
}

function isValidStatus(val: unknown): val is GameState['status'] {
  return val === 'lobby' || val === 'playing' || val === 'finished';
}

function isValidTier(val: unknown): val is GameRoomTier {
  return val === 'free' || val === 'pack3' || val === 'pack6' || val === 'pack15';
}

export function normalizeRoomCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
}

export function loadSavedAccessCode(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = window.localStorage.getItem(ACCESS_CODE_STORAGE_KEY);
    const normalized = normalizeAccessCode(raw);
    return isValidAccessCode(normalized) ? normalized : '';
  } catch {
    return '';
  }
}

export function saveAccessCode(code: string): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized = normalizeAccessCode(code);
    if (isValidAccessCode(normalized)) {
      window.localStorage.setItem(ACCESS_CODE_STORAGE_KEY, normalized);
    } else {
      window.localStorage.removeItem(ACCESS_CODE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadSavedPlayerName(fallback = 'Jugador 1'): string {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(PLAYER_NAME_STORAGE_KEY);
    if (typeof raw !== 'string') return fallback;
    const clean = raw.trim().slice(0, 18);
    return clean.length > 0 ? clean : fallback;
  } catch {
    return fallback;
  }
}

export function savePlayerName(name: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = name.trim().slice(0, 18);
    if (trimmed.length > 0) {
      window.localStorage.setItem(PLAYER_NAME_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(PLAYER_NAME_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function upsertHostRoom(
  list: SavedHostRoom[],
  entry: SavedHostRoom,
  maxRooms = MAX_SAVED_ROOMS,
): SavedHostRoom[] {
  const code = normalizeRoomCode(entry.roomCode);
  if (!ROOM_CODE_RE.test(code)) return list;

  const existing = list.find((r) => r.roomCode === code);
  const resolvedName =
    entry.roomName !== undefined
      ? sanitizeRoomName(entry.roomName)
      : sanitizeRoomName(existing?.roomName);
  const merged: SavedHostRoom = {
    ...existing,
    ...entry,
    roomCode: code,
    roomName: resolvedName,
    createdAt: existing ? Math.min(existing.createdAt, entry.createdAt) : entry.createdAt,
  };

  const next = [merged, ...list.filter((r) => r.roomCode !== code)];
  next.sort((a, b) => b.lastVisitedAt - a.lastVisitedAt || b.createdAt - a.createdAt);
  return next.slice(0, maxRooms);
}

export function removeHostRoom(list: SavedHostRoom[], roomCode: string): SavedHostRoom[] {
  const code = normalizeRoomCode(roomCode);
  return list.filter((r) => r.roomCode !== code);
}

export function syncHostRoomFromState(
  list: SavedHostRoom[],
  state: GameState,
  hostSeatId: string,
  now = Date.now(),
): SavedHostRoom[] {
  if (!ROOM_CODE_RE.test(state.roomCode)) return list;
  const isHost = state.players.some((p) => p.id === hostSeatId && p.isHost);
  if (!isHost) return list;

  const humanCount = state.players.filter((p) => !p.isBot).length;
  return upsertHostRoom(list, {
    roomCode: state.roomCode,
    roomName: sanitizeRoomName(state.roomName),
    accessCode: state.accessCode ?? '',
    roomTier: state.roomTier ?? 'free',
    totalRounds: state.totalRounds ?? 1,
    currentRound: state.currentRound ?? 1,
    boardArms: state.boardArms,
    targetPlayerCount: state.targetPlayerCount,
    humanCount,
    status: state.status,
    turnCount: state.turnCount,
    createdAt: now,
    lastVisitedAt: now,
  });
}

export interface HydratedRoomSnapshot {
  state: GameState;
  hostUid: string;
}

/**
 * Reconciles saved host rooms against live Firestore room lookups.
 * Keeps rooms owned by either this browser's `hostSeatId` OR matching `activeAccessCode`.
 */
export function reconcileHydratedRooms(
  list: SavedHostRoom[],
  liveByCode: Record<string, HydratedRoomSnapshot | null | undefined>,
  hostSeatId: string,
  activeAccessCode = '',
): SavedHostRoom[] {
  const result: SavedHostRoom[] = [];
  const seen = new Set<string>();

  for (const item of list) {
    seen.add(item.roomCode);
    if (!(item.roomCode in liveByCode)) {
      result.push(item);
      continue;
    }
    const live = liveByCode[item.roomCode];
    if (!live) {
      continue;
    }
    const matchesPass =
      Boolean(activeAccessCode) && live.state.accessCode === activeAccessCode;
    if (live.hostUid !== hostSeatId && !matchesPass) {
      continue;
    }
    const humanCount = live.state.players.filter((p) => !p.isBot).length;
    result.push({
      ...item,
      roomName: sanitizeRoomName(live.state.roomName),
      accessCode: live.state.accessCode ?? item.accessCode ?? '',
      roomTier: live.state.roomTier ?? item.roomTier ?? 'free',
      totalRounds: live.state.totalRounds ?? item.totalRounds ?? 1,
      currentRound: live.state.currentRound ?? item.currentRound ?? 1,
      boardArms: live.state.boardArms,
      targetPlayerCount: live.state.targetPlayerCount,
      humanCount,
      status: live.state.status,
      turnCount: live.state.turnCount,
    });
  }

  // Also include rooms discovered from the creator's cross-device AccessPass!
  if (activeAccessCode) {
    const now = Date.now();
    for (const [code, live] of Object.entries(liveByCode)) {
      if (!live || seen.has(code)) continue;
      if (live.state.accessCode !== activeAccessCode) continue;
      const humanCount = live.state.players.filter((p) => !p.isBot).length;
      result.push({
        roomCode: code,
        roomName: sanitizeRoomName(live.state.roomName),
        accessCode: live.state.accessCode ?? activeAccessCode,
        roomTier: live.state.roomTier ?? 'free',
        totalRounds: live.state.totalRounds ?? 1,
        currentRound: live.state.currentRound ?? 1,
        boardArms: live.state.boardArms,
        targetPlayerCount: live.state.targetPlayerCount,
        humanCount,
        status: live.state.status,
        turnCount: live.state.turnCount,
        createdAt: now,
        lastVisitedAt: now,
      });
    }
  }

  result.sort((a, b) => b.lastVisitedAt - a.lastVisitedAt || b.createdAt - a.createdAt);
  return result.slice(0, MAX_SAVED_ROOMS);
}

export function loadSavedHostRooms(): SavedHostRoom[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cleaned: SavedHostRoom[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const code = typeof obj.roomCode === 'string' ? normalizeRoomCode(obj.roomCode) : '';
      if (!ROOM_CODE_RE.test(code)) continue;
      if (!isValidArms(obj.boardArms) || !isValidStatus(obj.status)) continue;
      const targetPlayerCount = Number(obj.targetPlayerCount);
      const humanCount = Number(obj.humanCount);
      const turnCount = Number(obj.turnCount);
      const createdAt = Number(obj.createdAt);
      const lastVisitedAt = Number(obj.lastVisitedAt);
      if (
        !Number.isFinite(targetPlayerCount) ||
        !Number.isFinite(humanCount) ||
        !Number.isFinite(turnCount)
      ) {
        continue;
      }
      const totalRounds = Number(obj.totalRounds);
      const currentRound = Number(obj.currentRound);
      cleaned.push({
        roomCode: code,
        roomName:
          typeof obj.roomName === 'string' ? sanitizeRoomName(obj.roomName) : '',
        accessCode:
          typeof obj.accessCode === 'string' ? normalizeAccessCode(obj.accessCode) : '',
        roomTier: isValidTier(obj.roomTier) ? obj.roomTier : 'free',
        totalRounds: [1, 3, 6, 15].includes(totalRounds) ? totalRounds : 1,
        currentRound:
          Number.isFinite(currentRound) && currentRound >= 1
            ? Math.round(currentRound)
            : 1,
        boardArms: obj.boardArms,
        targetPlayerCount: Math.max(2, Math.min(8, Math.round(targetPlayerCount))),
        humanCount: Math.max(1, Math.min(8, Math.round(humanCount))),
        status: obj.status,
        turnCount: Math.max(1, Math.round(turnCount)),
        createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
        lastVisitedAt: Number.isFinite(lastVisitedAt) ? lastVisitedAt : Date.now(),
      });
    }
    cleaned.sort((a, b) => b.lastVisitedAt - a.lastVisitedAt || b.createdAt - a.createdAt);
    return cleaned.slice(0, MAX_SAVED_ROOMS);
  } catch {
    return [];
  }
}

export function saveHostRooms(list: SavedHostRoom[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(list.slice(0, MAX_SAVED_ROOMS)),
    );
  } catch {
    // Ignore storage quota errors
  }
}

