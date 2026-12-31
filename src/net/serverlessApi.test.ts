import assert from 'node:assert/strict';
import test from 'node:test';
import type { ServerlessRequest, ServerlessResponse } from '../../api/_lib/payments.ts';
import healthHandler from '../../api/health.ts';
import configHandler from '../../api/payments/config.ts';
import createCheckoutHandler from '../../api/payments/create-checkout-session.ts';
import verifySessionHandler from '../../api/payments/verify-session.ts';
import webhookHandler from '../../api/payments/webhook.ts';
import trialCheckHandler from '../../api/device/trial-check.ts';
import claimTrialHandler from '../../api/device/claim-trial.ts';

function makeMockReqRes(options: {
  method: string;
  body?: unknown;
  headers?: Record<string, string>;
}): {
  req: ServerlessRequest;
  res: ServerlessResponse;
  getResult: () => { status: number; json: Record<string, unknown> };
} {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(options.headers ?? {})) {
    headers[k.toLowerCase()] = v;
  }
  const req = {
    method: options.method,
    headers,
    body: options.body,
    socket: { remoteAddress: '203.0.113.42' },
    async *[Symbol.asyncIterator]() {
      if (typeof options.body === 'string') {
        yield Buffer.from(options.body, 'utf8');
      }
    },
  } as unknown as ServerlessRequest;

  let statusCode = 200;
  let rawOutput = '';
  const resHeaders = new Map<string, string>();
  const res = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(code: number) {
      statusCode = code;
    },
    setHeader(name: string, val: string) {
      resHeaders.set(name.toLowerCase(), String(val));
    },
    end(chunk?: string | Buffer) {
      if (chunk) rawOutput += chunk.toString();
    },
  } as unknown as ServerlessResponse;

  return {
    req,
    res,
    getResult: () => ({
      status: statusCode,
      json: rawOutput ? (JSON.parse(rawOutput) as Record<string, unknown>) : {},
    }),
  };
}

test('serverless /api/health and /api/payments/config return valid MXN JSON config', () => {
  const h = makeMockReqRes({ method: 'GET' });
  healthHandler(h.req, h.res);
  assert.equal(h.getResult().status, 200);
  assert.equal(h.getResult().json.ok, true);

  const c = makeMockReqRes({ method: 'GET' });
  configHandler(c.req, c.res);
  const cfg = c.getResult();
  assert.equal(cfg.status, 200);
  assert.equal(cfg.json.currency, 'MXN');
  assert.equal(cfg.json.freeTrialRounds, 1);
  assert.equal(Array.isArray(cfg.json.packages), true);
});

test('serverless /api/device/trial-check and /api/device/claim-trial compute consistent SHA-256 hardware hashes', async () => {
  const signals = {
    screenWidth: 390,
    screenHeight: 844,
    pixelRatio: 3,
    hardwareConcurrency: 6,
    webglRenderer: 'Apple GPU',
    timezone: 'America/Mexico_City',
  };

  const t1 = makeMockReqRes({
    method: 'POST',
    body: { signals },
    headers: { 'x-forwarded-for': '198.51.100.20' },
  });
  await trialCheckHandler(t1.req, t1.res);
  const checkRes = t1.getResult();
  assert.equal(checkRes.status, 200);
  assert.equal(checkRes.json.ok, true);
  assert.match(String(checkRes.json.shortDeviceId), /^[0-9A-F]{12}$/);

  const t2 = makeMockReqRes({
    method: 'POST',
    body: { signals },
    headers: { 'x-forwarded-for': '198.51.100.20' },
  });
  await claimTrialHandler(t2.req, t2.res);
  const claimRes = t2.getResult();
  assert.equal(claimRes.status, 200);
  assert.equal(claimRes.json.allowed, true);
  assert.match(String(claimRes.json.accessCode), /^NTE-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.equal(claimRes.json.shortDeviceId, checkRes.json.shortDeviceId);
});

test('serverless payment endpoints validate inputs and reject bad payloads cleanly', async () => {
  const badPkg = makeMockReqRes({
    method: 'POST',
    body: { packageId: 'invalid', quantity: 1 },
  });
  await createCheckoutHandler(badPkg.req, badPkg.res);
  assert.equal(badPkg.getResult().status, 400);
  assert.equal(typeof badPkg.getResult().json.error, 'string');

  const badSession = makeMockReqRes({
    method: 'POST',
    body: { sessionId: 'bad!' },
  });
  await verifySessionHandler(badSession.req, badSession.res);
  assert.equal(badSession.getResult().status, 400);
  assert.equal(badSession.getResult().json.verified, false);

  const badWebhook = makeMockReqRes({
    method: 'POST',
    body: '{}',
  });
  await webhookHandler(badWebhook.req, badWebhook.res);
  assert.equal(badWebhook.getResult().status, 400);
  assert.equal(typeof badWebhook.getResult().json.error, 'string');
});
