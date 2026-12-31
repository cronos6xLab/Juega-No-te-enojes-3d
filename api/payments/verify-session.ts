import crypto from 'crypto';
import { sanitizeRoomName } from '../../src/game/types.ts';
import {
  calculateOrderTotal,
  generateAccessCode,
  isValidAccessCode,
  isValidPaidPackageId,
  normalizeAccessCode,
} from '../../src/net/billing.ts';
import {
  getStripeClient,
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
    sendJson(res, 405, { verified: false, error: 'Método no permitido.' });
    return;
  }

  const body = await readJsonBody(req);
  const sessionId =
    typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  if (!/^[a-zA-Z0-9_]{8,128}$/.test(sessionId)) {
    sendJson(res, 400, { verified: false, error: 'ID de sesión inválido.' });
    return;
  }

  const stripeClient = getStripeClient();
  if (!stripeClient) {
    sendJson(res, 503, {
      verified: false,
      error: 'Stripe no está configurado en el servidor.',
    });
    return;
  }

  try {
    const session = await stripeClient.checkout.sessions.retrieve(sessionId);
    if (session.payment_status !== 'paid') {
      sendJson(res, 402, {
        verified: false,
        error: 'El pago en Stripe todavía no se ha completado.',
      });
      return;
    }

    const meta = session.metadata ?? {};
    const packageId = meta.packageId;
    if (!isValidPaidPackageId(packageId)) {
      sendJson(res, 400, {
        verified: false,
        error: 'Metadatos de paquete inválidos en la sesión de Stripe.',
      });
      return;
    }

    const order = calculateOrderTotal(packageId, Number(meta.quantity));
    const expectedTotal = order.totalAmountCents;
    if (
      (session.currency ?? '').toLowerCase() !== 'mxn' ||
      (session.amount_total ?? 0) < expectedTotal
    ) {
      sendJson(res, 400, {
        verified: false,
        error: 'El monto o la moneda del pago no coincide con el paquete.',
      });
      return;
    }

    const normalizedCode = normalizeAccessCode(meta.accessCode);
    const accessCode = isValidAccessCode(normalizedCode)
      ? normalizedCode
      : generateAccessCode(crypto.randomBytes(8));
    const receiptSig = signReceipt(
      `stripe:${session.id}:${accessCode}:${packageId}:${order.quantity}`,
    );

    sendJson(res, 200, {
      verified: true,
      alreadyRedeemed: false,
      mode: 'stripe',
      sessionId: session.id,
      packageId,
      roundsPerRoom: order.roundsPerRoom,
      quantity: order.quantity,
      amountMxn: order.totalMxn,
      accessCode,
      roomName: sanitizeRoomName(meta.roomName ?? ''),
      receiptSig,
    });
  } catch (err) {
    console.error('Stripe verify-session error:', err);
    sendJson(res, 502, {
      verified: false,
      error:
        err instanceof Error
          ? `Error verificando pago con Stripe: ${err.message}`
          : 'No se pudo verificar el pago con Stripe.',
    });
  }
}
