import { OUTBOUND_PARTNERS } from '../outbound';
import { FALLBACK_PLATFORMS } from '../civic/recommend';

const CHECKOUT_HOSTS = new Set([
  'shop.app',
  'shop.pay',
  'checkout.shopify.com',
  'pay.google.com',
  'pay.amazon.com',
  'afterpay.com',
  'klarna.com',
  'affirm.com',
  'sezzle.com',
  'zip.co',
  'checkout.stripe.com',
  'paypal.com',
  'venmo.com',
  'quadpay.com',
  'clearpay.co.uk',
  'paybright.com',
  'splitit.com',
]);

function extractHost(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./, '');
  } catch {
    return raw.replace(/^www\./, '');
  }
}

function buildSuppressionSet(): Set<string> {
  const hosts = new Set<string>();
  for (const p of OUTBOUND_PARTNERS) {
    for (const h of p.hosts) hosts.add(h);
  }
  for (const platforms of Object.values(FALLBACK_PLATFORMS)) {
    for (const p of platforms) hosts.add(extractHost(p.url));
  }
  for (const h of CHECKOUT_HOSTS) {
    hosts.add(h);
  }
  return hosts;
}

const SUPPRESSED_HOSTS = buildSuppressionSet();

export function isSuppressed(hostname: string): boolean {
  const bare = hostname.replace(/^www\./, '');
  if (SUPPRESSED_HOSTS.has(bare)) return true;
  for (const h of SUPPRESSED_HOSTS) {
    if (bare.endsWith(`.${h}`)) return true;
  }
  return false;
}
