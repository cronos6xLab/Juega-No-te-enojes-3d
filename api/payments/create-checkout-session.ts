import crypto from 'crypto';
import { sanitizeRoomName } from '../../src/game/types.ts';
import {
  calculateOrderTotal,
  generateAccessCode,
  isValidAccessCode,
  isValidPaidPackageId,
  normalizeAccessCode,
  ROOM_PACKAGES,
} from '../../src/net/billing.ts';
import {
  getStripeClient,
  readJsonBody,
  resolveSafeBaseUrl,
  sanitizePlayerName,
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
  const packageId = body.packageId;
  if (!isValidPaidPackageId(packageId)) {
    sendJson(res, 400, { error: 'Paquete de rondas inválido.' });
    return;
  }

  const order = calculateOrderTotal(packageId, Number(body.quantity));
  const pkg = ROOM_PACKAGES[packageId];
  const requestedCode =
    typeof body.accessCode === 'string'
      ? normalizeAccessCode(body.accessCode)
      : '';
  const accessCode = isValidAccessCode(requestedCode)
    ? requestedCode
    : generateAccessCode(crypto.randomBytes(8));
  const roomName = sanitizeRoomName(
    typeof body.roomName === 'string' ? body.roomName : '',
  );
  const playerName = sanitizePlayerName(body.playerName, 'Anfitrión');

  const stripeClient = getStripeClient();
  if (!stripeClient) {
    sendJson(res, 200, {
      mode: 'unconfigured',
      stripeConfigured: false,
      accessCode,
      order,
      message:
        'Stripe aún no tiene STRIPE_SECRET_KEY configurada en las variables de entorno del servidor.',
    });
    return;
  }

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

    sendJson(res, 200, {
      mode: 'stripe',
      stripeConfigured: true,
      sessionId: session.id,
      checkoutUrl: session.url,
      accessCode,
      order,
    });
  } catch (err) {
    console.error('Stripe checkout creation error:', err);
    sendJson(res, 502, {
      error:
        err instanceof Error
          ? `Error al iniciar Stripe Checkout: ${err.message}`
          : 'No se pudo conectar con Stripe.',
    });
  }
}
