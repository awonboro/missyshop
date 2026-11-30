import type { D1Database } from '@cloudflare/workers-types';
import { canPayOnDelivery, type DeliveryRegion } from './deliveryRegions';
import { storePendingCheckout } from './pendingCheckout';
import type { PaymentProvider } from './provider';

export function createPayOnDeliveryProvider(
  db: D1Database,
  deliveryRegions: DeliveryRegion[],
): PaymentProvider {
  return {
    async createCheckout(params) {
      const publicId = params.metadata?.public_id;
      const shipping = params.selectedShipping;
      if (
        !publicId || params.metadata?.reservation_id !== publicId || !shipping?.email ||
        shipping.deliveryMethod !== 'shipping' ||
        !canPayOnDelivery(deliveryRegions, shipping.address.country ?? '', shipping.address.state ?? '')
      ) {
        throw new Error('Pay on delivery is unavailable for this checkout.');
      }
      await storePendingCheckout(db, params, { backend: 'pay_on_delivery', reference: publicId, publicId });
      return { url: params.successUrl };
    },
    async verifyWebhook() {
      throw new Error('Pay on delivery is settled by store staff.');
    },
  };
}
