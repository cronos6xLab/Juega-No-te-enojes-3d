export type PaidRoomPackageId = 'pack3' | 'pack6' | 'pack15';
export type RoomTierId = 'free' | PaidRoomPackageId;

export interface RoomPackageDef {
  id: PaidRoomPackageId;
  rounds: 3 | 6 | 15;
  priceMxn: number;
  unitAmountCents: number;
  title: string;
  subtitle: string;
  recommended?: boolean;
}

export const ROOM_PACKAGES: Record<PaidRoomPackageId, RoomPackageDef> = {
  pack3: {
    id: 'pack3',
    rounds: 3,
    priceMxn: 18,
    unitAmountCents: 1800,
    title: 'Sala 3 rondas',
    subtitle: 'Ideal para una noche rápida',
  },
  pack6: {
    id: 'pack6',
    rounds: 6,
    priceMxn: 30,
    unitAmountCents: 3000,
    title: 'Sala 6 rondas',
    subtitle: 'La favorita para jugar en familia',
    recommended: true,
  },
  pack15: {
    id: 'pack15',
    rounds: 15,
    priceMxn: 60,
    unitAmountCents: 6000,
    title: 'Sala 15 rondas',
    subtitle: 'Mejor valor · torneo completo',
  },
};

export const ROOM_PACKAGE_LIST: RoomPackageDef[] = [
  ROOM_PACKAGES.pack3,
  ROOM_PACKAGES.pack6,
  ROOM_PACKAGES.pack15,
];

export const FREE_TRIAL_ROUNDS = 1;
export const MAX_ROOMS_PER_PURCHASE = 20;

export interface RoomCredits {
  free: number;
  pack3: number;
  pack6: number;
  pack15: number;
}

export interface PurchaseReceiptRecord {
  sessionId: string;
  packageId: PaidRoomPackageId;
  roundsPerRoom: number;
  quantity: number;
  amountMxn: number;
  mode: 'stripe' | 'preview';
  purchasedAtMs: number;
}

export interface AccessPassSummary {
  accessCode: string;
  ownerName: string;
  credits: RoomCredits;
  roomCodes: string[];
  redeemedSessions: string[];
  purchases: PurchaseReceiptRecord[];
}

export interface DeviceHardwareSignals {
  screenWidth: number;
  screenHeight: number;
  colorDepth: number;
  pixelRatio: number;
  hardwareConcurrency: number;
  deviceMemory: number;
  maxTouchPoints: number;
  platform: string;
  timezone: string;
  timezoneOffset: number;
  language: string;
  webglVendor: string;
  webglRenderer: string;
  audioSampleRate: number;
  audioChannels: number;
  canvasSignature: string;
}

export const ACCESS_CODE_RE = /^NTE-[A-Z2-9]{4}-[A-Z2-9]{4}$/;
const ACCESS_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function isValidPaidPackageId(val: unknown): val is PaidRoomPackageId {
  return val === 'pack3' || val === 'pack6' || val === 'pack15';
}

export function isValidRoomTier(val: unknown): val is RoomTierId {
  return val === 'free' || isValidPaidPackageId(val);
}

export function getRoundsForTier(tier: RoomTierId): number {
  if (tier === 'free') return FREE_TRIAL_ROUNDS;
  return ROOM_PACKAGES[tier].rounds;
}

export function getTierLabel(tier: RoomTierId): string {
  if (tier === 'free') return 'Prueba gratis (1 ronda)';
  return ROOM_PACKAGES[tier].title;
}

export function clampPurchaseQuantity(raw: unknown): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(MAX_ROOMS_PER_PURCHASE, n);
}

export function calculateOrderTotal(
  packageId: PaidRoomPackageId,
  quantity: number,
): {
  quantity: number;
  unitPriceMxn: number;
  totalMxn: number;
  unitAmountCents: number;
  totalAmountCents: number;
  roundsPerRoom: number;
  totalRoundsAcrossRooms: number;
} {
  const pkg = ROOM_PACKAGES[packageId];
  const qty = clampPurchaseQuantity(quantity);
  return {
    quantity: qty,
    unitPriceMxn: pkg.priceMxn,
    totalMxn: pkg.priceMxn * qty,
    unitAmountCents: pkg.unitAmountCents,
    totalAmountCents: pkg.unitAmountCents * qty,
    roundsPerRoom: pkg.rounds,
    totalRoundsAcrossRooms: pkg.rounds * qty,
  };
}

export function formatMxn(amount: number): string {
  return `$${Math.round(amount).toLocaleString('es-MX')} MXN`;
}

export function normalizeAccessCode(raw: string | null | undefined): string {
  if (!raw) return '';
  const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const withoutPrefix = compact.startsWith('NTE') ? compact.slice(3) : compact;
  if (withoutPrefix.length < 8) {
    return raw.toUpperCase().trim();
  }
  const core = withoutPrefix.slice(0, 8);
  return `NTE-${core.slice(0, 4)}-${core.slice(4, 8)}`;
}

export function isValidAccessCode(code: string | null | undefined): boolean {
  if (!code) return false;
  return ACCESS_CODE_RE.test(code);
}

export function generateAccessCode(randomBytes?: Uint8Array): string {
  let bytes: Uint8Array;
  if (randomBytes && randomBytes.length >= 8) {
    bytes = randomBytes;
  } else {
    const buf = new Uint8Array(new ArrayBuffer(8));
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
      globalThis.crypto.getRandomValues(buf);
    } else {
      for (let i = 0; i < 8; i++) {
        buf[i] = Math.floor(Math.random() * 256);
      }
    }
    bytes = buf;
  }
  let part1 = '';
  let part2 = '';
  for (let i = 0; i < 4; i++) {
    part1 += ACCESS_CODE_ALPHABET[bytes[i] % ACCESS_CODE_ALPHABET.length];
  }
  for (let i = 4; i < 8; i++) {
    part2 += ACCESS_CODE_ALPHABET[bytes[i] % ACCESS_CODE_ALPHABET.length];
  }
  return `NTE-${part1}-${part2}`;
}

export function emptyRoomCredits(): RoomCredits {
  return { free: 0, pack3: 0, pack6: 0, pack15: 0 };
}

export function getTotalAvailableCredits(credits: RoomCredits): number {
  return (
    Math.max(0, credits.free) +
    Math.max(0, credits.pack3) +
    Math.max(0, credits.pack6) +
    Math.max(0, credits.pack15)
  );
}

export function addCreditsToPass(
  credits: RoomCredits,
  tier: RoomTierId,
  quantity: number,
): RoomCredits {
  const safeQty = Math.max(1, Math.min(MAX_ROOMS_PER_PURCHASE, Math.floor(quantity)));
  return {
    ...credits,
    [tier]: Math.min(200, Math.max(0, credits[tier] ?? 0) + safeQty),
  };
}

export function consumeOneCredit(
  credits: RoomCredits,
  tier: RoomTierId,
): RoomCredits | null {
  const current = credits[tier] ?? 0;
  if (current < 1) return null;
  return {
    ...credits,
    [tier]: current - 1,
  };
}

/**
 * Normalizes untrusted client hardware signals into a canonical string
 * whose hardware portion stays stable across different browsers & incognito
 * windows on the same physical computer or phone.
 */
export function buildCanonicalHardwareProfile(
  raw: Partial<DeviceHardwareSignals> | null | undefined,
): {
  crossBrowserHardware: string;
  browserSpecific: string;
} {
  const clampNum = (v: unknown, min: number, max: number, fallback = 0): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
  };
  const clampStr = (v: unknown, maxLen: number): string => {
    if (typeof v !== 'string') return '';
    return v.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, maxLen);
  };

  // Screen physical resolution (normalize orientation so portrait/landscape match)
  const sw = clampNum(raw?.screenWidth, 0, 16384);
  const sh = clampNum(raw?.screenHeight, 0, 16384);
  const dpr = clampNum(raw?.pixelRatio, 0.5, 8, 1);
  const physA = Math.round(Math.max(sw, sh) * dpr);
  const physB = Math.round(Math.min(sw, sh) * dpr);
  const colorDepth = clampNum(raw?.colorDepth, 0, 64);
  const cores = clampNum(raw?.hardwareConcurrency, 0, 256);
  const touch = clampNum(raw?.maxTouchPoints, 0, 64);
  const tz = clampStr(raw?.timezone, 64);
  const tzOff = clampNum(raw?.timezoneOffset, -900, 900);
  const sampleRate = clampNum(raw?.audioSampleRate, 0, 384000);
  const audioCh = clampNum(raw?.audioChannels, 0, 32);

  // Clean GPU renderer string so minor browser wrapper differences (e.g. ANGLE prefix) still match
  const rawRenderer = clampStr(raw?.webglRenderer, 140)
    .replace(/^angle\s*\(/, '')
    .replace(/\)$/, '')
    .replace(/direct3d\d+\s*vs_\d+_\d+\s*ps_\d+_\d+/g, '')
    .replace(/opengl\s*\d+(\.\d+)?/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const gpuCore = rawRenderer.slice(0, 72);

  const crossBrowserHardware = [
    `res:${physA}x${physB}`,
    `cd:${colorDepth}`,
    `cpu:${cores}`,
    `tp:${touch > 0 ? 1 : 0}`,
    `tz:${tz || tzOff}`,
    `aud:${sampleRate}:${audioCh}`,
    `gpu:${gpuCore}`,
  ].join('|');

  const browserSpecific = [
    crossBrowserHardware,
    `plat:${clampStr(raw?.platform, 48)}`,
    `mem:${clampNum(raw?.deviceMemory, 0, 512)}`,
    `lang:${clampStr(raw?.language, 24)}`,
    `vend:${clampStr(raw?.webglVendor, 64)}`,
    `cnv:${clampStr(raw?.canvasSignature, 80)}`,
  ].join('|');

  return { crossBrowserHardware, browserSpecific };
}
