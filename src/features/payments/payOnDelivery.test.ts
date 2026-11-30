import { describe, expect, it, vi } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import { parseDeliveryRegions } from './deliveryRegions';
import { createPayOnDeliveryProvider } from './payOnDelivery';
import type { CreateCheckoutParams } from './provider';

const checkout: CreateCheckoutParams = {
  lineItems: [{ name: 'Tee', amountCents: 2500, currency: 'ghs', quantity: 2 }],
  selectedShipping: {
    label: 'Delivery',
    amountCents: 700,
    weightGrams: null,
    deliveryMethod: 'shipping',
    address: {
      name: 'Test Buyer', line1: 'Test Street', line2: null, city: 'Accra',
      state: ' greater  ACCRA ', postal: null, country: 'GH',
    },
    email: 'buyer@example.com',
  },
  successUrl: 'https://shop.example/order/guest-token',
  cancelUrl: 'https://shop.example/cart',
  metadata: { public_id: 'ord_0123456789', reservation_id: 'ord_0123456789' },
};

describe('Pay on delivery', () => {
  it('holds an eligible delivery as a pending payment with the quoted total', async () => {
    const run = vi.fn().mockResolvedValue({});
    const bind = vi.fn(() => ({ run }));
    const prepare = vi.fn(() => ({ bind }));
    const provider = createPayOnDeliveryProvider(
      { prepare } as unknown as D1Database, parseDeliveryRegions('GH:Greater Accra')!,
    );
    await expect(provider.createCheckout(checkout)).resolves.toEqual({ url: checkout.successUrl });
    expect(prepare.mock.calls[0]).toEqual([expect.stringContaining('INSERT INTO pending_payments')]);
    expect(bind.mock.calls[0]).toEqual(expect.arrayContaining(['pay_on_delivery', 5700, 'shipping']));
  });

  it('rejects a different region, country, or pickup before writing', async () => {
    const prepare = vi.fn();
    const provider = createPayOnDeliveryProvider(
      { prepare } as unknown as D1Database, parseDeliveryRegions('GH:Greater Accra')!,
    );
    const shipping = checkout.selectedShipping!;
    for (const selectedShipping of [
      { ...shipping, address: { ...shipping.address, state: 'Ashanti' } },
      { ...shipping, address: { ...shipping.address, country: 'US' } },
      { ...shipping, deliveryMethod: 'pickup' as const },
      undefined,
    ]) {
      await expect(provider.createCheckout({ ...checkout, selectedShipping })).rejects.toThrow('unavailable');
    }
    expect(prepare).not.toHaveBeenCalled();
  });
});
