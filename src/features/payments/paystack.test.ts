import { afterEach, describe, expect, it, vi } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import { createPaystackProvider } from './paystack';
import type { CreateCheckoutParams } from './provider';

const apiKey = 'paystack-test-secret';
const signingSecret = 'whsec_test';
const reference = 'ord-0123456789';
const publicId = 'ord_0123456789';
const text = new TextEncoder();

async function sign(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', text.encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'],
  );
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, text.encode(payload)));
  return [...signature].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function database() {
  const pending = {
    backend: 'paystack',
    payment_hash: reference,
    public_id: publicId,
    reservation_id: publicId,
    amount_total_cents: 4200,
    currency: 'ghs',
  };
  const insert = vi.fn().mockResolvedValue({});
  const bind = vi.fn(() => ({ first: async () => pending, run: insert }));
  const db = { prepare: vi.fn(() => ({ bind })) } as unknown as D1Database;
  return { db, bind, insert };
}

function verifyResponse(amount = 4200, currency = 'GHS') {
  return Response.json({ status: true, data: { status: 'success', reference, amount, currency } });
}

const checkout: CreateCheckoutParams = {
  lineItems: [{ name: 'Tee', amountCents: 2100, currency: 'ghs', quantity: 2 }],
  email: 'buyer@example.com',
  successUrl: 'https://shop.example/order/guest-token',
  cancelUrl: 'https://shop.example/cart',
  metadata: { public_id: publicId, reservation_id: publicId },
};

afterEach(() => vi.unstubAllGlobals());

describe('Paystack', () => {
  it('creates the hosted checkout in pesewas and saves the settlement reference', async () => {
    const { db, bind, insert } = database();
    const fetch = vi.fn().mockResolvedValue(Response.json({
      status: true, data: { authorization_url: 'https://checkout.paystack.com/test', reference },
    }));
    vi.stubGlobal('fetch', fetch);
    await expect(createPaystackProvider(db, apiKey).createCheckout(checkout)).resolves.toEqual({
      url: 'https://checkout.paystack.com/test',
    });
    const [url, request] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.paystack.co/transaction/initialize');
    expect(JSON.parse(request.body)).toEqual({
      amount: '4200', currency: 'GHS', email: checkout.email, reference, callback_url: checkout.successUrl,
    });
    expect(bind.mock.calls[0]).toEqual(expect.arrayContaining([publicId, reference, 'paystack', 4200]));
    expect(insert).toHaveBeenCalledOnce();
  });

  it('authenticates a webhook and verifies the charge against the pending order', async () => {
    const { db } = database();
    const provider = createPaystackProvider(db, apiKey, signingSecret);
    const fetch = vi.fn().mockResolvedValueOnce(verifyResponse()).mockResolvedValueOnce(verifyResponse(4300));
    vi.stubGlobal('fetch', fetch);
    const payload = JSON.stringify({ event: 'charge.success', data: { reference } });
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = await sign(signingSecret, `${timestamp}.${payload}`);
    const headers = new Headers({ 'Paystack-Signature': `t=${timestamp},v1=whk_test:${signature}` });

    await expect(provider.verifyWebhook(payload + ' ', headers)).rejects.toThrow('signature');
    expect(fetch).not.toHaveBeenCalled();
    await expect(provider.verifyWebhook(payload, headers)).resolves.toMatchObject({
      order: { publicId, amountTotalCents: 4200, settlePaymentHash: reference },
    });
    await expect(provider.verifyCheckout!(reference)).rejects.toThrow('does not match');
  });

  it('accepts the legacy HMAC header and refuses the wrong currency', async () => {
    const { db } = database();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(verifyResponse(4200, 'USD')));
    const payload = JSON.stringify({ event: 'charge.success', data: { reference } });
    const headers = new Headers({ 'x-paystack-signature': await sign(apiKey, payload) });
    await expect(createPaystackProvider(db, apiKey).verifyWebhook(payload, headers))
      .rejects.toThrow('does not match');
  });
});
