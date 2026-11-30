import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { purgeStockProductCache } from '../../../features/cache/purge';
import { parsePublicId } from '../../../features/ids/publicId';
import { getDeliveryPayment } from '../../../features/orders/deliveryPayments';
import { getOrderByProviderSessionId } from '../../../features/orders/db';
import { recordPaidWebhookOrder } from '../../../features/orders/recordWebhook';
import { releaseInventoryReservation } from '../../../features/orders/reservations';
import { pendingToPaidOrder } from '../../../features/payments/lightning/pending';

export const POST: APIRoute = async ({ request, redirect, url, locals }) => {
  const form = await request.formData();
  const publicId = parsePublicId(form.get('public_id'), 'order');
  const action = form.get('action');
  if (!publicId || (action !== 'collect' && action !== 'cancel')) {
    return new Response('Invalid delivery payment action.', { status: 400 });
  }
  const pending = await getDeliveryPayment(env.DB, publicId);
  if (!pending || pending.reservation_id !== publicId) {
    return new Response('Delivery payment not found.', { status: 404 });
  }
  if (action === 'cancel') {
    await releaseInventoryReservation(env.DB, publicId, purgeStockProductCache);
    return redirect('/admin/orders/delivery', 303);
  }
  try {
    await recordPaidWebhookOrder(
      { type: 'pay_on_delivery.collected', order: pendingToPaidOrder(pending) },
      url.origin,
      'pay_on_delivery',
      locals.settings,
    );
  } catch (error) {
    console.error('Delivery payment could not be recorded:', error);
    return redirect('/admin/orders/delivery?error=collection', 303);
  }
  const order = await getOrderByProviderSessionId(env.DB, pending.payment_hash);
  return redirect(order ? `/admin/orders/${publicId}` : '/admin/orders/delivery?error=collection', 303);
};
