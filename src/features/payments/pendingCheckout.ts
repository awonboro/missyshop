import type { D1Database } from '@cloudflare/workers-types';
import { createPendingPayment } from './lightning/pending';
import type { CreateCheckoutParams } from './provider';

export function checkoutTotal(params: CreateCheckoutParams): number {
  return params.lineItems.reduce((total, item) => total + item.amountCents * item.quantity, 0) +
    (params.selectedShipping?.amountCents ?? 0);
}

export function storePendingCheckout(
  db: D1Database,
  params: CreateCheckoutParams,
  checkout: { backend: string; reference: string; publicId: string },
): Promise<void> {
  const shipping = params.selectedShipping;
  return createPendingPayment(db, {
    publicId: checkout.publicId,
    paymentHash: checkout.reference,
    backend: checkout.backend,
    bolt11: null,
    amountSat: null,
    amountTotalCents: checkoutTotal(params),
    currency: params.lineItems[0]!.currency,
    email: shipping?.email ?? params.email ?? null,
    itemsJson: params.orderItemsJson ?? null,
    shippingCents: shipping?.amountCents,
    shippingLabel: shipping?.label,
    shippingWeightGrams: shipping?.weightGrams,
    deliveryMethod: shipping?.deliveryMethod,
    shipAddressJson: shipping ? JSON.stringify(shipping.address) : null,
    reservationId: params.metadata?.reservation_id,
    expiresAt: null,
  });
}
