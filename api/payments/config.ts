import {
  FREE_TRIAL_ROUNDS,
  ROOM_PACKAGE_LIST,
} from '../../src/net/billing.ts';
import {
  getStripeClient,
  sendJson,
  type ServerlessRequest,
  type ServerlessResponse,
} from '../_lib/payments.ts';

export default function handler(
  req: ServerlessRequest,
  res: ServerlessResponse,
): void {
  if (req.method && req.method !== 'GET') {
    sendJson(res, 405, { error: 'Método no permitido.' });
    return;
  }
  sendJson(res, 200, {
    stripeConfigured: Boolean(getStripeClient()),
    currency: 'MXN',
    freeTrialRounds: FREE_TRIAL_ROUNDS,
    packages: ROOM_PACKAGE_LIST,
  });
}
