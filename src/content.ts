/// <reference types="chrome" />

import { recordDiagnostic, type ExtensionMessage } from './index';
import { resolvePillar } from './pillars/registry';
import { renderCard } from './pillars/card-shell';
import type { PageContext, Pillar, CardSpec } from './pillars/types';

function buildPageContext(): PageContext {
  const url = new URL(window.location.href.toLowerCase());
  const href = url.href;
  const hostname = url.hostname;
  const pathname = url.pathname;

  let forced: string | undefined;
  const acamParam = url.searchParams.get('acam_scenario') || url.searchParams.get('scenario');
  if (acamParam) forced = acamParam;
  if (!forced && href.includes('acam_scenario=')) {
    const m = href.match(/acam_scenario=([a-z])/);
    if (m) forced = m[1];
  }
  if (!forced && href.includes('scenario=')) {
    const m = href.match(/scenario=([a-z])/);
    if (m) forced = m[1];
  }

  return { url, hostname, pathname, href, document, forced };
}

function registerMessageListeners(): void {
  chrome.runtime.onMessage.addListener(
    (
      message: ExtensionMessage,
      _sender: chrome.runtime.MessageSender,
      sendResponse: (response?: any) => void,
    ) => {
      if (message.type === 'GET_STATUS') {
        sendResponse({ status: 'active', url: window.location.href });
      }
      return true;
    },
  );
}

let container: HTMLDivElement | null = null;

function removePrompt(): void {
  if (container?.parentNode) {
    recordDiagnostic({
      source: 'content',
      level: 'info',
      event: 'INTERVENTION_DISMISSED',
      details: 'Intervention prompt removed from host DOM',
    });
    container.remove();
    container = null;
  }
}

function mountCard(spec: CardSpec, extraStyles: string): void {
  if (document.getElementById('acam-overlay-host')) return;

  container = document.createElement('div');
  container.id = 'acam-overlay-host';
  const shadowRoot = container.attachShadow({ mode: 'open' });

  renderCard(spec, shadowRoot, extraStyles, removePrompt);
  document.body.appendChild(container);
}

function armTrigger(
  pillar: Pillar,
  matchData: Record<string, unknown>,
  ctx: PageContext,
): void {
  const trigger = pillar.trigger;

  const fire = async () => {
    const spec = await pillar.prepare(matchData, ctx);
    if (!spec) return;
    mountCard(spec, pillar.extraStyles ?? '');
  };

  if (trigger.type === 'scroll-or-timeout') {
    let fired = false;
    const once = () => {
      if (fired) return;
      fired = true;
      fire();
    };
    const onScroll = () => {
      if (window.scrollY > trigger.scrollPx) {
        window.removeEventListener('scroll', onScroll);
        once();
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    setTimeout(() => {
      window.removeEventListener('scroll', onScroll);
      once();
    }, trigger.timeoutMs);
  } else {
    setTimeout(fire, trigger.delayMs);
  }
}

(function init() {
  registerMessageListeners();

  const ctx = buildPageContext();
  recordDiagnostic({
    source: 'content',
    level: 'info',
    event: 'CONTENT_MOUNTED',
    details: `Initialized on ${ctx.hostname || 'page'}`,
  });

  const match = resolvePillar(ctx);
  if (!match) return;

  recordDiagnostic({
    source: 'content',
    level: 'info',
    event: 'TARGET_PAGE_DETECTED',
    details: `Armed ${match.pillar.id} on ${ctx.hostname}`,
  });
  armTrigger(match.pillar, match.matchData, ctx);
})();
