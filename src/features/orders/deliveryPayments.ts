import type { D1Database } from '@cloudflare/workers-types';
import { getPendingByPublicId, type PendingPayment } from '../payments/lightning/pending';

export async function getDeliveryPayment(db: D1Database, publicId: string): Promise<PendingPayment | null> {
  const pending = await getPendingByPublicId(db, publicId);
  return pending?.backend === 'pay_on_delivery' ? pending : null;
}

export async function listDeliveryPayments(db: D1Database): Promise<PendingPayment[]> {
  const { results } = await db.prepare(
    `SELECT payment.* FROM pending_payments AS payment
     JOIN checkout_reservations AS reservation ON reservation.public_id = payment.reservation_id
     WHERE payment.backend = 'pay_on_delivery' AND payment.status = 'pending'
       AND reservation.status IN ('active', 'payment_pending')
     ORDER BY payment.created_at ASC, payment.id ASC LIMIT 100`,
  ).all<PendingPayment>();
  return results ?? [];
}
