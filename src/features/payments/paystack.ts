import type { D1Database } from '@cloudflare/workers-types';
import { minorUnitsPerMajor } from '../../money';
import { getPendingByHash, pendingToPaidOrder } from './lightning/pending';
import { checkoutTotal, storePendingCheckout } from './pendingCheckout';
import type { PaymentProvider, WebhookResult } from './provider';

const API = 'https://api.paystack.co';
const ENCODER = new TextEncoder();
const MINIMUM_AMOUNT: Readonly<Record<string, number>> = {
  GHS: 10, KES: 300, NGN: 5000, USD: 200, XOF: 100, ZAR: 100,
};

function paystackAmount(amount: number, currency: string): number {
  return amount * (100 / minorUnitsPerMajor(currency));
}

async function verifySignature(
  message: string,
  signatures: string[],
  secret: string,
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    'raw', ENCODER.encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['verify'],
  );
  for (const signature of signatures) {
    if (!/^[0-9a-f]{128}$/.test(signature)) continue;
    const bytes = Uint8Array.from(signature.match(/../g)!, (byte) => Number.parseInt(byte, 16));
    if (await crypto.subtle.verify('HMAC', key, bytes, ENCODER.encode(message))) return true;
  }
  return false;
}

async function authenticated(payload: string, headers: Headers, apiKey: string, signingSecret?: string) {
  const signature = headers.get('paystack-signature');
  if (signature === null) {
    return verifySignature(payload, [headers.get('x-paystack-signature') ?? ''], apiKey);
  }
  if (!signingSecret) return false;
  const fields = signature.split(',').map((field) => field.trim());
  const timestamps = fields.filter((field) => /^t=\d+$/.test(field));
  if (timestamps.length !== 1) return false;
  const timestamp = timestamps[0]!.slice(2);
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) return false;
  const signatures = fields.flatMap((field) => {
    const hash = /^v1=whk_[^:]+:([0-9a-f]{128})$/.exec(field)?.[1];
    return hash ? [hash] : [];
  });
  return verifySignature(`${timestamp}.${payload}`, signatures, signingSecret);
}

export function createPaystackProvider(
  db: D1Database,
  apiKey: string,
  signingSecret?: string,
): PaymentProvider {
  async function request<T>(path: string, body?: object): Promise<T> {
    const response = await fetch(`${API}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error(`Paystack request failed (${response.status}).`);
    const result = await response.json() as { status?: boolean; data?: T };
    if (result.status !== true || result.data == null) throw new Error('Paystack rejected the request.');
    return result.data;
  }

  async function verifyCheckout(reference: string): Promise<WebhookResult> {
    const pending = await getPendingByHash(db, reference);
    if (pending?.backend !== 'paystack') return { type: 'paystack.unknown' };
    const payment = await request<{
      status: string; amount: number; currency: string; reference: string;
    }>(`/transaction/verify/${encodeURIComponent(reference)}`);
    if (payment.status !== 'success') return { type: 'paystack.pending' };
    if (
      payment.reference !== reference ||
      payment.currency !== pending.currency.toUpperCase() ||
      payment.amount !== paystackAmount(pending.amount_total_cents, pending.currency)
    ) {
      throw new Error('Paystack payment does not match the pending checkout.');
    }
    return {
      type: 'paystack.paid',
      order: { ...pendingToPaidOrder(pending), providerPaymentId: reference },
    };
  }

  return {
    async createCheckout(params) {
      const publicId = params.metadata?.public_id;
      const email = params.selectedShipping?.email ?? params.email;
      const currency = params.lineItems[0]?.currency.toUpperCase();
      if (!publicId || !email || !currency) throw new Error('Paystack checkout is missing order details.');
      const amount = paystackAmount(checkoutTotal(params), currency);
      if (!(currency in MINIMUM_AMOUNT) || !Number.isSafeInteger(amount) || amount < MINIMUM_AMOUNT[currency]!) {
        throw new Error('The checkout amount or currency is unsupported by Paystack.');
      }
      const reference = publicId.replace('_', '-');
      const initialized = await request<{ authorization_url: string; reference: string }>(
        '/transaction/initialize',
        { amount: String(amount), email, currency, reference, callback_url: params.successUrl },
      );
      const checkoutUrl = new URL(initialized.authorization_url);
      if (initialized.reference !== reference || checkoutUrl.origin !== 'https://checkout.paystack.com') {
        throw new Error('Invalid Paystack checkout response.');
      }
      await storePendingCheckout(db, params, { backend: 'paystack', reference, publicId });
      return { url: checkoutUrl.href };
    },
    verifyCheckout,
    async verifyWebhook(payload, headers) {
      if (!await authenticated(payload, headers, apiKey, signingSecret)) {
        throw new Error('Invalid Paystack webhook signature.');
      }
      const event = JSON.parse(payload) as { event?: string; data?: { reference?: string } };
      if (event.event !== 'charge.success') return { type: 'paystack.ignored' };
      const reference = event.data?.reference;
      if (typeof reference !== 'string' || !/^ord-[a-z0-9]+$/i.test(reference)) {
        return { type: 'paystack.unknown' };
      }
      return verifyCheckout(reference);
    },
  };
}
