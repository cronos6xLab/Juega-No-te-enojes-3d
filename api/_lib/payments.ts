import crypto from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import Stripe from 'stripe';
import {
  buildCanonicalHardwareProfile,
  type DeviceHardwareSignals,
} from '../../src/net/billing.ts';

export interface ServerlessRequest extends IncomingMessage {
  body?: unknown;
  query?: Record<string, string | string[]>;
}

export interface ServerlessResponse extends ServerResponse {
  status?: (code: number) => ServerlessResponse;
  json?: (body: unknown) => void;
}

const DEVICE_HASH_NAMESPACE = 'nte3d_device_trial_guard_v1';

export function cleanEnvSecret(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^["']|["']$/g, '');
}

export function getStripeSecretKey(): string {
  return cleanEnvSecret(process.env.STRIPE_SECRET_KEY);
}

export function getStripeWebhookSecret(): string {
  return cleanEnvSecret(process.env.STRIPE_WEBHOOK_SECRET);
}

let cachedStripe: { key: string; client: Stripe } | null = null;

export function getStripeClient(): Stripe | null {
  const key = getStripeSecretKey();
  if (!key) return null;
  if (cachedStripe && cachedStripe.key === key) {
    return cachedStripe.client;
  }
  const client = new Stripe(key);
  cachedStripe = { key, client };
  return client;
}

function getBillingHmacKey(): string {
  const fromEnv = cleanEnvSecret(process.env.BILLING_SIGNING_SECRET);
  if (fromEnv) return fromEnv;
  const stripeKey = getStripeSecretKey();
  if (stripeKey) {
    return crypto
      .createHash('sha256')
      .update(`nte3d_hmac_fallback|${stripeKey}`)
      .digest('hex');
  }
  return 'nte3d_ephemeral_receipt_signing_key_v1';
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function signReceipt(payload: string): string {
  return crypto
    .createHmac('sha256', getBillingHmacKey())
    .update(payload)
    .digest('hex')
    .slice(0, 40);
}

export function sendJson(
  res: ServerlessResponse,
  statusCode: number,
  body: unknown,
): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export async function readRawBody(req: ServerlessRequest): Promise<Buffer> {
  if (Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === 'string') {
    return Buffer.from(req.body, 'utf8');
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function readJsonBody(
  req: ServerlessRequest,
): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    try {
      const parsed = JSON.parse(req.body);
      if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  try {
    const raw = (await readRawBody(req)).toString('utf8').trim();
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return {};
  }
  return {};
}

export function extractClientIp(req: ServerlessRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  let ip = '';
  if (typeof fwd === 'string' && fwd.trim()) {
    ip = fwd.split(',')[0].trim();
  } else if (Array.isArray(fwd) && fwd[0]) {
    ip = fwd[0].trim();
  } else {
    ip = req.socket?.remoteAddress || '';
  }
  const clean = ip.replace(/^::ffff:/, '').trim();
  if (clean.includes(':')) {
    const parts = clean.split(':').filter(Boolean);
    return parts.slice(0, 4).join(':') || 'ipv6-local';
  }
  return clean || 'unknown-ip';
}

export function computeDeviceTrialHashes(
  req: ServerlessRequest,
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

export function resolveSafeBaseUrl(req: ServerlessRequest): string {
  const originHeader =
    typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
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
    req.headers['x-forwarded-host'] || req.headers.host || '';
  const firstHost = Array.isArray(rawHost)
    ? rawHost[0]
    : String(rawHost).split(',')[0].trim();
  if (firstHost) {
    const rawProto = req.headers['x-forwarded-proto'];
    const proto =
      typeof rawProto === 'string'
        ? rawProto.split(',')[0].trim()
        : Array.isArray(rawProto)
          ? rawProto[0]
          : 'https';
    const safeProto = proto === 'http' ? 'http' : 'https';
    const safeHost = String(firstHost).replace(/[^a-zA-Z0-9.\-:]/g, '');
    if (safeHost) {
      return `${safeProto}://${safeHost}`;
    }
  }

  const envUrl = cleanEnvSecret(process.env.APP_URL);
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

  const vercelUrl = cleanEnvSecret(process.env.VERCEL_URL);
  if (vercelUrl) {
    return vercelUrl.startsWith('http') ? vercelUrl : `https://${vercelUrl}`;
  }

  return 'http://localhost:3000';
}

export function sanitizePlayerName(raw: unknown, fallback: string): string {
  const cleaned =
    typeof raw === 'string'
      ? raw.replace(/\s+/g, ' ').trim().slice(0, 18)
      : '';
  return cleaned.length > 0 ? cleaned : fallback;
}
