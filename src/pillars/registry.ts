import type { Pillar, PageContext } from './types';
import { civicPillar, circularPillar, foodPillar } from './definitions';
import { isSuppressed } from './suppression';

const PILLARS: Pillar[] = [
  civicPillar,
  circularPillar,
  foodPillar,
].sort((a, b) => a.priority - b.priority);

export interface MatchResult {
  pillar: Pillar;
  matchData: Record<string, unknown>;
}

export function resolvePillar(ctx: PageContext): MatchResult | null {
  if (isSuppressed(ctx.hostname)) return null;

  if (ctx.forced) {
    for (const p of PILLARS) {
      if (p.forceKey === ctx.forced) {
        return { pillar: p, matchData: { forced: true } };
      }
    }
  }

  for (const p of PILLARS) {
    const data = p.match(ctx);
    if (data) return { pillar: p, matchData: data };
  }

  return null;
}

export { PILLARS };
