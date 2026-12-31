import crypto from 'crypto';
import {
  FREE_TRIAL_ROUNDS,
  generateAccessCode,
  isValidAccessCode,
  normalizeAccessCode,
  type DeviceHardwareSignals,
} from '../../src/net/billing.ts';
import {
  computeDeviceTrialHashes,
  readJsonBody,
  sendJson,
  signReceipt,
  type ServerlessRequest,
  type ServerlessResponse,
} from '../_lib/payments.ts';

export default async function handler(
  req: ServerlessRequest,
  res: ServerlessResponse,
): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { allowed: false, error: 'Método no permitido.' });
    return;
  }

  const body = await readJsonBody(req);
  const rawSignals =
    body.signals && typeof body.signals === 'object'
      ? (body.signals as Partial<DeviceHardwareSignals>)
      : undefined;
  const hashes = computeDeviceTrialHashes(req, rawSignals);

  const requestedCode =
    typeof body.accessCode === 'string'
      ? normalizeAccessCode(body.accessCode)
      : '';
  const accessCode = isValidAccessCode(requestedCode)
    ? requestedCode
    : generateAccessCode(crypto.randomBytes(8));

  const claimSig = signReceipt(`free:${hashes.hwHash}:${accessCode}`);

  sendJson(res, 200, {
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
}
