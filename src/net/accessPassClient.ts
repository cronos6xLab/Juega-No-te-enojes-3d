import {
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  type DocumentData,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  addCreditsToPass,
  consumeOneCredit,
  emptyRoomCredits,
  isValidAccessCode,
  isValidPaidPackageId,
  normalizeAccessCode,
  type AccessPassSummary,
  type PaidRoomPackageId,
  type PurchaseReceiptRecord,
  type RoomCredits,
  type RoomTierId,
} from './billing';
import {
  collectDeviceHardwareSignals,
  hasLocalTrialMarker,
  persistLocalTrialMarker,
} from './deviceFingerprint';

export interface BillingConfigSnapshot {
  stripeConfigured: boolean;
  currency: 'MXN';
  freeTrialRounds: number;
}

export interface DeviceTrialEligibility {
  eligible: boolean;
  reason: string | null;
  shortDeviceId: string;
  hashes: {
    hwHash: string;
    hwIpHash: string;
    browserHash: string;
  } | null;
}

export interface CheckoutInitResult {
  mode: 'stripe' | 'preview' | 'unconfigured';
  stripeConfigured: boolean;
  sessionId?: string;
  checkoutUrl?: string | null;
  accessCode: string;
  message?: string;
}

export interface VerifiedCheckoutResult {
  pass: AccessPassSummary;
  packageId: PaidRoomPackageId;
  roundsPerRoom: number;
  quantity: number;
  amountMxn: number;
  mode: 'stripe' | 'preview';
  alreadyCredited: boolean;
  roomName: string;
}

function docToAccessPass(data: DocumentData, fallbackCode: string): AccessPassSummary {
  const rawCredits = (data.credits ?? {}) as Record<string, unknown>;
  const credits: RoomCredits = {
    free: Math.max(0, Math.min(1, Number(rawCredits.free) || 0)),
    pack3: Math.max(0, Math.min(200, Number(rawCredits.pack3) || 0)),
    pack6: Math.max(0, Math.min(200, Number(rawCredits.pack6) || 0)),
    pack15: Math.max(0, Math.min(200, Number(rawCredits.pack15) || 0)),
  };
  const roomCodes = Array.isArray(data.roomCodes)
    ? data.roomCodes.filter((c): c is string => typeof c === 'string' && /^[A-Z0-9]{5}$/.test(c))
    : [];
  const redeemedSessions = Array.isArray(data.redeemedSessions)
    ? data.redeemedSessions.filter((s): s is string => typeof s === 'string')
    : [];
  const purchases = Array.isArray(data.purchases)
    ? (data.purchases as PurchaseReceiptRecord[])
    : [];
  return {
    accessCode:
      typeof data.accessCode === 'string' && isValidAccessCode(data.accessCode)
        ? data.accessCode
        : fallbackCode,
    ownerName: typeof data.ownerName === 'string' ? data.ownerName : '',
    credits,
    roomCodes,
    redeemedSessions,
    purchases,
  };
}

function extractApiErrorMessage(raw: unknown, fallback: string): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed && trimmed !== '[object Object]') return trimmed;
    return fallback;
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return obj.message.trim();
    }
    if (typeof obj.error === 'string' && obj.error.trim()) {
      return obj.error.trim();
    }
    if (obj.error && typeof obj.error === 'object') {
      const nested = obj.error as Record<string, unknown>;
      if (typeof nested.message === 'string' && nested.message.trim()) {
        return nested.message.trim();
      }
      if (typeof nested.status === 'string' && nested.status.trim()) {
        return `${fallback} (${nested.status.trim()})`;
      }
    }
  }
  return fallback;
}

async function parseApiJson<T>(
  res: Response,
  fallbackError: string,
): Promise<T> {
  const rawText = await res.text();
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error(
      `El servidor de pagos no respondió (HTTP ${res.status}). Recarga la página o vuelve a intentarlo en unos segundos.`,
    );
  }
  if (trimmed.startsWith('<')) {
    throw new Error(
      `No se pudo conectar con el servidor de pagos (HTTP ${res.status}). Si estás en un enlace compartido, vuelve a publicar la app y recarga.`,
    );
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(fallbackError);
  }
}

export async function fetchBillingConfig(): Promise<BillingConfigSnapshot> {
  try {
    const res = await fetch('/api/payments/config', {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error('config_error');
    const data = await parseApiJson<Partial<BillingConfigSnapshot>>(
      res,
      'No se pudo leer la configuración de pagos.',
    );
    return {
      stripeConfigured: Boolean(data.stripeConfigured),
      currency: 'MXN',
      freeTrialRounds: Number(data.freeTrialRounds) || 1,
    };
  } catch {
    return {
      stripeConfigured: true,
      currency: 'MXN',
      freeTrialRounds: 1,
    };
  }
}

/**
 * Checks whether this physical device has already used its 1 free round across:
 * 1) Local persistent storage (localStorage, IndexedDB, cookie)
 * 2) Server hardware + network IP fingerprint check
 * 3) Firestore immutable /deviceTrials/{hwHash} & /deviceTrials/{hwIpHash} registry
 */
export async function checkDeviceFreeTrialEligibility(): Promise<DeviceTrialEligibility> {
  const localUsed = await hasLocalTrialMarker();
  const signals = collectDeviceHardwareSignals();

  type TrialCheckResponse = {
    eligibleByServer?: boolean;
    hashes?: { hwHash: string; hwIpHash: string; browserHash: string };
    shortDeviceId?: string;
  };
  let serverData: TrialCheckResponse | null = null;

  try {
    const res = await fetch('/api/device/trial-check', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ signals }),
    });
    if (res.ok) {
      serverData = await parseApiJson<TrialCheckResponse>(
        res,
        'Respuesta inválida al verificar el dispositivo.',
      );
    }
  } catch {
    // Continue with Firestore/local check if offline
  }

  const hashes = serverData?.hashes ?? null;
  const shortDeviceId = serverData?.shortDeviceId ?? 'LOCAL';

  if (localUsed || serverData?.eligibleByServer === false) {
    return {
      eligible: false,
      reason:
        'Este dispositivo ya utilizó su única ronda gratis. Elige un paquete de rondas para crear nuevas salas.',
      shortDeviceId,
      hashes,
    };
  }

  if (hashes) {
    const hashList = [hashes.hwHash, hashes.hwIpHash, hashes.browserHash];
    try {
      const snaps = await Promise.all(
        hashList.map((h) => getDoc(doc(db, 'deviceTrials', h))),
      );
      if (snaps.some((s) => s.exists())) {
        await persistLocalTrialMarker('USED');
        return {
          eligible: false,
          reason:
            'Detectamos que este dispositivo ya utilizó su ronda gratis anteriormente (incluso desde otro navegador o cuenta).',
          shortDeviceId,
          hashes,
        };
      }
    } catch {
      // Transient Firestore read error; fail-open on read only if server allowed, re-checked atomically on claim
    }
  }

  return {
    eligible: true,
    reason: null,
    shortDeviceId,
    hashes,
  };
}

/**
 * Atomically claims the 1 free round for this physical device:
 * - Verifies with server `/api/device/claim-trial`
 * - Verifies none of hwHash / hwIpHash / browserHash exist in Firestore `/deviceTrials`
 * - Writes immutable `/deviceTrials/{hash}` records
 * - Credits 1 free room to the creator's `/accessPasses/{accessCode}`
 */
export async function claimDeviceFreeTrialPass(options: {
  existingAccessCode?: string;
  ownerName: string;
}): Promise<{ pass: AccessPassSummary; shortDeviceId: string }> {
  const eligibility = await checkDeviceFreeTrialEligibility();
  if (!eligibility.eligible) {
    throw new Error(
      eligibility.reason ??
        'Este dispositivo ya utilizó su ronda gratis.',
    );
  }

  const signals = collectDeviceHardwareSignals();
  const res = await fetch('/api/device/claim-trial', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      signals,
      accessCode: options.existingAccessCode ?? '',
    }),
  });
  const payload = await parseApiJson<{
    allowed?: boolean;
    error?: unknown;
    message?: unknown;
    accessCode?: string;
    hashes?: { hwHash: string; hwIpHash: string; browserHash: string };
    shortDeviceId?: string;
    claimSig?: string;
  }>(res, 'No se pudo activar la ronda gratis en el servidor.');

  if (!res.ok || !payload.allowed || !payload.accessCode || !payload.hashes) {
    throw new Error(
      extractApiErrorMessage(
        payload,
        `No se pudo activar la ronda gratis (HTTP ${res.status}).`,
      ),
    );
  }

  const accessCode = normalizeAccessCode(payload.accessCode);
  const { hwHash, hwIpHash, browserHash } = payload.hashes;
  const cleanName = options.ownerName.trim().slice(0, 24) || 'Anfitrión';
  const claimSig = (payload.claimSig ?? 'free_trial_verified').slice(0, 64);

  // Double-check Firestore deviceTrials immutably before writing
  const trialEntries: Array<{ hash: string; kind: 'hw' | 'hwip' | 'browser' }> = [
    { hash: hwHash, kind: 'hw' },
    { hash: hwIpHash, kind: 'hwip' },
    { hash: browserHash, kind: 'browser' },
  ];
  const uniqueEntries = trialEntries.filter(
    (item, idx, arr) => arr.findIndex((x) => x.hash === item.hash) === idx,
  );

  for (const item of uniqueEntries) {
    const existingSnap = await getDoc(doc(db, 'deviceTrials', item.hash));
    if (existingSnap.exists()) {
      await persistLocalTrialMarker('USED');
      throw new Error(
        'Este dispositivo ya utilizó su ronda gratis anteriormente.',
      );
    }
  }

  // Record all hardware/network hashes immutably in Firestore
  for (const item of uniqueEntries) {
    try {
      await setDoc(doc(db, 'deviceTrials', item.hash), {
        deviceHash: item.hash,
        kind: item.kind,
        used: true,
        accessCode,
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      // If another tab/browser raced and created the same hash first, block cleanly
      const check = await getDoc(doc(db, 'deviceTrials', item.hash)).catch(() => null);
      if (check?.exists()) {
        await persistLocalTrialMarker('USED');
        throw new Error('Este dispositivo ya utilizó su ronda gratis.');
      }
      handleFirestoreError(error, OperationType.CREATE, `deviceTrials/${item.hash}`);
    }
  }

  await persistLocalTrialMarker(accessCode);

  const pass = await creditAccessPassInFirestore({
    accessCode,
    ownerName: cleanName,
    tier: 'free',
    quantity: 1,
    sessionId: `free_${hwHash.slice(0, 20)}`,
    amountMxn: 0,
    mode: 'preview',
    receiptSig: claimSig,
    recordPurchase: false,
  });

  return {
    pass,
    shortDeviceId: payload.shortDeviceId ?? 'LOCAL',
  };
}

export async function createStripeCheckout(options: {
  packageId: PaidRoomPackageId;
  quantity: number;
  accessCode?: string;
  roomName?: string;
  playerName?: string;
  confirmPreviewSandbox?: boolean;
}): Promise<CheckoutInitResult> {
  const res = await fetch('/api/payments/create-checkout-session', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(options),
  });
  const data = await parseApiJson<CheckoutInitResult & { error?: unknown }>(
    res,
    'No se pudo iniciar el pago con Stripe.',
  );
  if (!res.ok) {
    throw new Error(
      extractApiErrorMessage(
        data,
        `No se pudo iniciar el pago con Stripe (HTTP ${res.status}).`,
      ),
    );
  }
  return data;
}

export async function verifyAndRedeemCheckoutSession(
  sessionId: string,
  ownerName: string,
): Promise<VerifiedCheckoutResult> {
  const res = await fetch('/api/payments/verify-session', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ sessionId }),
  });
  const data = await parseApiJson<{
    verified?: boolean;
    error?: unknown;
    message?: unknown;
    mode?: 'stripe' | 'preview';
    sessionId?: string;
    packageId?: string;
    roundsPerRoom?: number;
    quantity?: number;
    amountMxn?: number;
    accessCode?: string;
    roomName?: string;
    receiptSig?: string;
  }>(res, 'No se pudo verificar el pago.');

  if (
    !res.ok ||
    !data.verified ||
    !data.accessCode ||
    !isValidPaidPackageId(data.packageId)
  ) {
    throw new Error(
      extractApiErrorMessage(
        data,
        `No se pudo verificar el pago con Stripe (HTTP ${res.status}).`,
      ),
    );
  }

  const accessCode = normalizeAccessCode(data.accessCode);
  const quantity = Math.max(1, Number(data.quantity) || 1);
  const roundsPerRoom = Number(data.roundsPerRoom) || 3;
  const amountMxn = Number(data.amountMxn) || 0;
  const mode = data.mode === 'stripe' ? 'stripe' : 'preview';

  const { pass, alreadyCredited } = await creditAccessPassIdempotent({
    accessCode,
    ownerName: ownerName.trim().slice(0, 24) || 'Anfitrión',
    tier: data.packageId,
    quantity,
    sessionId: data.sessionId ?? sessionId,
    roundsPerRoom,
    amountMxn,
    mode,
    receiptSig: (data.receiptSig ?? 'stripe_verified_receipt').slice(0, 64),
  });

  return {
    pass,
    packageId: data.packageId,
    roundsPerRoom,
    quantity,
    amountMxn,
    mode,
    alreadyCredited,
    roomName: data.roomName ?? '',
  };
}

async function creditAccessPassInFirestore(opts: {
  accessCode: string;
  ownerName: string;
  tier: RoomTierId;
  quantity: number;
  sessionId: string;
  amountMxn: number;
  mode: 'stripe' | 'preview';
  receiptSig: string;
  recordPurchase: boolean;
}): Promise<AccessPassSummary> {
  const { pass } = await creditAccessPassIdempotent({
    ...opts,
    roundsPerRoom: opts.tier === 'free' ? 1 : opts.tier === 'pack3' ? 3 : opts.tier === 'pack6' ? 6 : 15,
  });
  return pass;
}

async function creditAccessPassIdempotent(opts: {
  accessCode: string;
  ownerName: string;
  tier: RoomTierId;
  quantity: number;
  sessionId: string;
  roundsPerRoom: number;
  amountMxn: number;
  mode: 'stripe' | 'preview';
  receiptSig: string;
  recordPurchase?: boolean;
}): Promise<{ pass: AccessPassSummary; alreadyCredited: boolean }> {
  const code = normalizeAccessCode(opts.accessCode);
  if (!isValidAccessCode(code)) {
    throw new Error('Código de acceso inválido.');
  }

  const passRef = doc(db, 'accessPasses', code);
  const passPath = `accessPasses/${code}`;
  let alreadyCredited = false;

  try {
    const updated = await runTransaction(db, async (tx) => {
      const snap = await tx.get(passRef);
      const cleanName = opts.ownerName.trim().slice(0, 24) || 'Anfitrión';
      const sig = (opts.receiptSig || 'verified_receipt_sig_0001').padEnd(16, '0').slice(0, 64);

      if (!snap.exists()) {
        const nextCredits = addCreditsToPass(emptyRoomCredits(), opts.tier, opts.quantity);
        const purchases: PurchaseReceiptRecord[] =
          opts.recordPurchase !== false && isValidPaidPackageId(opts.tier)
            ? [
                {
                  sessionId: opts.sessionId,
                  packageId: opts.tier,
                  roundsPerRoom: opts.roundsPerRoom,
                  quantity: opts.quantity,
                  amountMxn: opts.amountMxn,
                  mode: opts.mode,
                  purchasedAtMs: Date.now(),
                },
              ]
            : [];
        const redeemedSessions = [opts.sessionId];
        tx.set(passRef, {
          accessCode: code,
          ownerName: cleanName,
          credits: nextCredits,
          roomCodes: [],
          redeemedSessions,
          purchases,
          lastReceiptSig: sig,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return {
          accessCode: code,
          ownerName: cleanName,
          credits: nextCredits,
          roomCodes: [],
          redeemedSessions,
          purchases,
        };
      }

      const current = docToAccessPass(snap.data(), code);
      if (current.redeemedSessions.includes(opts.sessionId)) {
        alreadyCredited = true;
        return current;
      }

      const nextCredits = addCreditsToPass(current.credits, opts.tier, opts.quantity);
      const nextSessions = [...current.redeemedSessions, opts.sessionId].slice(-50);
      const nextPurchases =
        opts.recordPurchase !== false && isValidPaidPackageId(opts.tier)
          ? [
              ...current.purchases,
              {
                sessionId: opts.sessionId,
                packageId: opts.tier,
                roundsPerRoom: opts.roundsPerRoom,
                quantity: opts.quantity,
                amountMxn: opts.amountMxn,
                mode: opts.mode,
                purchasedAtMs: Date.now(),
              },
            ].slice(-50)
          : current.purchases;

      tx.update(passRef, {
        ownerName: cleanName || current.ownerName,
        credits: nextCredits,
        redeemedSessions: nextSessions,
        purchases: nextPurchases,
        lastReceiptSig: sig,
        updatedAt: serverTimestamp(),
      });

      return {
        ...current,
        ownerName: cleanName || current.ownerName,
        credits: nextCredits,
        redeemedSessions: nextSessions,
        purchases: nextPurchases,
      };
    });

    return { pass: updated, alreadyCredited };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, passPath);
  }
}

export async function fetchAccessPass(
  rawCode: string,
): Promise<AccessPassSummary | null> {
  const code = normalizeAccessCode(rawCode);
  if (!isValidAccessCode(code)) {
    return null;
  }
  const passPath = `accessPasses/${code}`;
  try {
    const snap = await getDoc(doc(db, 'accessPasses', code));
    if (!snap.exists()) return null;
    return docToAccessPass(snap.data(), code);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, passPath);
  }
}

export async function consumePassCreditForRoom(options: {
  accessCode: string;
  tier: RoomTierId;
  roomCode: string;
  ownerName?: string;
}): Promise<AccessPassSummary> {
  const code = normalizeAccessCode(options.accessCode);
  if (!isValidAccessCode(code)) {
    throw new Error('Código de acceso inválido.');
  }
  const passRef = doc(db, 'accessPasses', code);
  const passPath = `accessPasses/${code}`;
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(passRef);
      if (!snap.exists()) {
        throw new Error('No se encontró el código de acceso.');
      }
      const current = docToAccessPass(snap.data(), code);
      const nextCredits = consumeOneCredit(current.credits, options.tier);
      if (!nextCredits) {
        throw new Error('No tienes salas disponibles de este paquete.');
      }
      const cleanRoom = options.roomCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
      const nextRoomCodes = [
        cleanRoom,
        ...current.roomCodes.filter((c) => c !== cleanRoom),
      ].slice(0, 50);
      const ownerName =
        (options.ownerName ?? '').trim().slice(0, 24) || current.ownerName;

      tx.update(passRef, {
        ownerName,
        credits: nextCredits,
        roomCodes: nextRoomCodes,
        updatedAt: serverTimestamp(),
      });

      return {
        ...current,
        ownerName,
        credits: nextCredits,
        roomCodes: nextRoomCodes,
      };
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permission')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, passPath);
  }
}

export async function unlinkRoomFromAccessPass(
  accessCode: string,
  roomCode: string,
): Promise<AccessPassSummary | null> {
  const code = normalizeAccessCode(accessCode);
  if (!isValidAccessCode(code)) return null;
  const passRef = doc(db, 'accessPasses', code);
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(passRef);
      if (!snap.exists()) return null;
      const current = docToAccessPass(snap.data(), code);
      const cleanRoom = roomCode.toUpperCase().trim();
      const nextRoomCodes = current.roomCodes.filter((c) => c !== cleanRoom);
      if (nextRoomCodes.length === current.roomCodes.length) {
        return current;
      }
      tx.update(passRef, {
        ownerName: current.ownerName,
        roomCodes: nextRoomCodes,
        updatedAt: serverTimestamp(),
      });
      return {
        ...current,
        roomCodes: nextRoomCodes,
      };
    });
  } catch {
    return null;
  }
}
