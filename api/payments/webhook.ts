import {
  getStripeClient,
  getStripeWebhookSecret,
  readRawBody,
  sendJson,
  type ServerlessRequest,
  type ServerlessResponse,
} from '../_lib/payments.ts';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(
  req: ServerlessRequest,
  res: ServerlessResponse,
): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método no permitido.' });
    return;
  }

  const stripeClient = getStripeClient();
  const webhookSecret = getStripeWebhookSecret();
  if (!stripeClient || !webhookSecret) {
    sendJson(res, 400, { error: 'Stripe webhook no configurado.' });
    return;
  }

  const sig = req.headers['stripe-signature'];
  if (typeof sig !== 'string') {
    sendJson(res, 400, { error: 'Falta firma de Stripe.' });
    return;
  }

  try {
    const rawBody = await readRawBody(req);
    const event = stripeClient.webhooks.constructEvent(
      rawBody,
      sig,
      webhookSecret,
    );
    sendJson(res, 200, { received: true, type: event.type });
  } catch (err) {
    sendJson(res, 400, {
      error:
        err instanceof Error ? err.message : 'Firma de webhook inválida.',
    });
  }
}
