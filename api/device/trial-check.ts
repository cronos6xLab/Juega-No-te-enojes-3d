import type { DeviceHardwareSignals } from '../../src/net/billing.ts';
import {
  computeDeviceTrialHashes,
  readJsonBody,
  sendJson,
  type ServerlessRequest,
  type ServerlessResponse,
} from '../_lib/payments.ts';

export default async function handler(
  req: ServerlessRequest,
  res: ServerlessResponse,
): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método no permitido.' });
    return;
  }

  const body = await readJsonBody(req);
  const rawSignals =
    body.signals && typeof body.signals === 'object'
      ? (body.signals as Partial<DeviceHardwareSignals>)
      : undefined;
  const hashes = computeDeviceTrialHashes(req, rawSignals);

  sendJson(res, 200, {
    ok: true,
    eligibleByServer: true,
    hashes: {
      hwHash: hashes.hwHash,
      hwIpHash: hashes.hwIpHash,
      browserHash: hashes.browserHash,
    },
    shortDeviceId: hashes.shortDeviceId,
  });
}
