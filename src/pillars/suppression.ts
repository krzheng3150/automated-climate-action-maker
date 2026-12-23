import { OUTBOUND_PARTNERS } from '../outbound';
import { FALLBACK_PLATFORMS } from '../civic/recommend';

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
