/// <reference types="chrome" />

import { FEEDBACK_APPS_SCRIPT_URL, formatFeedbackTSV, recordDiagnostic, type FeedbackMeta } from '../index';
import { openOutbound } from '../outbound';
import type { CardSpec, CardHelpers } from './types';

export function sharedStyles(): string {
  return `
    :host {
      all: initial;
      position: fixed;
      bottom: 24px;
      right: 24px;
      z-index: 2147483647;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .acam-card {
      width: 320px;
      background: #ffffff;
      border: 1px solid #e5e7eb;
      border-radius: 12px;
      box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.15), 0 8px 10px -6px rgba(0, 0, 0, 0.1);
      padding: 16px;
      box-sizing: border-box;
      animation: acam-slide-up 0.3s cubic-bezier(0.16, 1, 0.3, 1);
    }
    @keyframes acam-slide-up {
      from { transform: translateY(20px); opacity: 0; }
      to { transform: translateY(0); opacity: 1; }
    }
    .acam-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 8px;
    }
    .pill-badge {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      padding: 3px 9px;
      border-radius: 999px;
    }
    .pill-badge.active-civic {
      background: #fef3c7;
      color: #92400e;
    }
    .pill-badge.passive-eco {
      background: #d1fae5;
      color: #065f46;
    }
    .dismiss-btn {
      background: transparent;
      border: none;
      color: #9ca3af;
      font-size: 18px;
      cursor: pointer;
      line-height: 1;
      padding: 2px 6px;
    }
    .dismiss-btn:hover { color: #4b5563; }
    .title {
      font-size: 14px;
      font-weight: 700;
      margin: 4px 0 6px 0;
      line-height: 1.3;
      color: #111827;
    }
    .connector {
      font-size: 11px;
      color: #9ca3af;
      font-style: italic;
      margin: 0 0 4px 0;
    }
    .description {
      font-size: 12px;
      color: #4b5563;
      line-height: 1.45;
      margin: 0 0 12px 0;
    }
    .snippet-box {
      background: #f3f4f6;
      border-left: 3px solid #10b981;
      padding: 8px 10px;
      border-radius: 4px;
      font-size: 11px;
      color: #374151;
      margin-bottom: 12px;
      font-style: italic;
    }
    .action-row {
      display: flex;
      gap: 8px;
    }
    .btn {
      cursor: pointer;
      border: none;
      padding: 9px 14px;
      border-radius: 8px;
      font-size: 12px;
      font-weight: 600;
      transition: transform 0.1s ease, background 0.15s ease;
    }
    .btn:active { transform: scale(0.98); }
    .btn-primary {
      background: #059669;
      color: #ffffff;
      flex: 1;
      box-shadow: 0 2px 6px rgba(5, 150, 105, 0.3);
    }
    .btn-primary:hover { background: #047857; }
    .success-box {
      text-align: center;
      padding: 8px 4px;
      width: 100%;
    }
    .success-title {
      font-size: 13px;
      font-weight: 700;
      color: #065f46;
      margin-bottom: 4px;
    }
    .success-sub {
      font-size: 11px;
      color: #047857;
    }
    .feedback-section {
      margin-top: 10px;
      padding-top: 10px;
      border-top: 1px solid #e5e7eb;
    }
    .feedback-label {
      font-size: 11px;
      color: #6b7280;
      margin-bottom: 6px;
    }
    .feedback-vote-row {
      display: flex;
      gap: 8px;
      margin-bottom: 8px;
    }
    .vote-btn {
      flex: 1;
      padding: 6px;
      border: 1px solid #e5e7eb;
      border-radius: 6px;
      background: #f9fafb;
      cursor: pointer;
      font-size: 14px;
      transition: all 0.15s ease;
    }
    .vote-btn:hover { background: #f3f4f6; }
    .vote-btn.selected {
      border-color: #059669;
      background: #ecfdf5;
    }
    .feedback-comment {
      width: 100%;
      box-sizing: border-box;
      padding: 6px 8px;
      border: 1px solid #e5e7eb;
      border-radius: 6px;
      font-size: 11px;
      font-family: inherit;
      resize: vertical;
      min-height: 32px;
      max-height: 80px;
      margin-bottom: 8px;
    }
    .feedback-comment::placeholder { color: #9ca3af; }
    .btn-feedback {
      width: 100%;
      padding: 7px;
      border: none;
      border-radius: 6px;
      background: #059669;
      color: white;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-feedback:hover { background: #047857; }
    .btn-feedback:disabled { background: #d1d5db; cursor: default; }
  `;
}

function buildFeedbackSection(
  feedback: CardSpec['feedback'],
  shownAt: number,
): HTMLElement {
  const section = document.createElement('div');
  section.className = 'feedback-section';

  const label = document.createElement('div');
  label.className = 'feedback-label';
  label.textContent = 'Was this helpful?';

  const voteRow = document.createElement('div');
  voteRow.className = 'feedback-vote-row';

  const upBtn = document.createElement('button');
  upBtn.className = 'vote-btn';
  upBtn.textContent = '\u{1F44D} Yes';

  const downBtn = document.createElement('button');
  downBtn.className = 'vote-btn';
  downBtn.textContent = '\u{1F44E} No';

  let selectedVote: 'up' | 'down' | null = null;

  const onVote = (vote: 'up' | 'down') => {
    selectedVote = vote;
    upBtn.className = vote === 'up' ? 'vote-btn selected' : 'vote-btn';
    downBtn.className = vote === 'down' ? 'vote-btn selected' : 'vote-btn';
    submitBtn.disabled = false;
  };

  upBtn.addEventListener('click', () => onVote('up'));
  downBtn.addEventListener('click', () => onVote('down'));
  voteRow.append(upBtn, downBtn);

  const commentInput = document.createElement('textarea');
  commentInput.className = 'feedback-comment';
  commentInput.placeholder = 'Tell us why (optional)';
  commentInput.rows = 1;

  const submitBtn = document.createElement('button');
  submitBtn.className = 'btn-feedback';
  submitBtn.textContent = 'Share with developer';
  submitBtn.disabled = true;

  submitBtn.addEventListener('click', () => {
    if (!selectedVote) return;
    if (feedback.onVote) feedback.onVote(selectedVote);
    submitBtn.disabled = true;
    submitBtn.textContent = 'Sending...';
    const comment = commentInput.value.trim();
    const fullMeta: FeedbackMeta = {
      ...feedback.meta,
      cardVisibleMs: shownAt ? Date.now() - shownAt : undefined,
    };
    chrome.runtime.sendMessage(
      {
        type: 'RECORD_FEEDBACK',
        payload: {
          recId: feedback.recId,
          recTitle: feedback.recTitle,
          vote: selectedVote,
          comment,
          meta: fullMeta,
        },
      },
      () => {
        if (FEEDBACK_APPS_SCRIPT_URL) {
          const entry = {
            recId: feedback.recId,
            recTitle: feedback.recTitle,
            vote: selectedVote!,
            comment,
            timestamp: Date.now(),
            meta: fullMeta,
          };
          const tsv = formatFeedbackTSV([entry]);
          const encoded = encodeURIComponent(tsv.slice(0, 1800));
          openOutbound(`${FEEDBACK_APPS_SCRIPT_URL}?feedback=${encoded}`, {
            source: 'content',
            placement: 'share-feedback',
          });
        }
        submitBtn.textContent = '✓ Thanks!';
      },
    );
  });

  section.append(label, voteRow, commentInput, submitBtn);
  return section;
}

function showSuccessInContainer(container: Element, title: string, sub: string): void {
  const box = document.createElement('div');
  box.className = 'success-box';

  const titleEl = document.createElement('div');
  titleEl.className = 'success-title';
  titleEl.textContent = title;

  const subEl = document.createElement('div');
  subEl.className = 'success-sub';
  subEl.textContent = sub;

  box.append(titleEl, subEl);
  container.replaceChildren(box);
}

export interface RenderResult {
  card: HTMLElement;
  shownAt: number;
}

export function renderCard(
  spec: CardSpec,
  shadowRoot: ShadowRoot,
  extraStyles: string,
  onRemove: () => void,
): RenderResult {
  const style = document.createElement('style');
  style.textContent = sharedStyles() + extraStyles;

  const card = document.createElement('div');
  card.className = 'acam-card';
  if (spec.startHidden) card.style.display = 'none';

  // Header: badge + close button
  const header = document.createElement('div');
  header.className = 'acam-header';

  const badge = document.createElement('span');
  badge.className = `pill-badge ${spec.badge.style}`;
  badge.textContent = spec.badge.text;

  const closeBtn = document.createElement('button');
  closeBtn.id = 'close-btn';
  closeBtn.className = 'dismiss-btn';
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => {
    spec.onDismiss?.();
    onRemove();
  });

  header.append(badge, closeBtn);
  card.appendChild(header);

  // Title
  const titleEl = document.createElement('div');
  titleEl.className = 'title';
  titleEl.textContent = spec.title;
  card.appendChild(titleEl);

  // Optional connector (page-relevance hint)
  if (spec.connector) {
    const connEl = document.createElement('div');
    connEl.className = 'connector';
    connEl.textContent = spec.connector;
    card.appendChild(connEl);
  }

  // Description
  const descEl = document.createElement('p');
  descEl.className = 'description';
  descEl.textContent = spec.description;
  card.appendChild(descEl);

  // Optional snippet
  if (spec.snippet) {
    const snippetEl = document.createElement('div');
    snippetEl.className = 'snippet-box';
    snippetEl.textContent = spec.snippet;
    card.appendChild(snippetEl);
  }

  // Action container — pillar fills this
  const actionContainer = document.createElement('div');
  actionContainer.id = 'action-container';
  actionContainer.className = 'action-row';

  const shownAt = Date.now();
  const helpers: CardHelpers = {
    showSuccess: (t, s) => showSuccessInContainer(actionContainer, t, s),
    removeCard: onRemove,
    cardShownAt: () => shownAt,
  };

  card.appendChild(actionContainer);
  spec.buildActions(actionContainer, helpers);

  // Pillar extras (e.g., frequency dial)
  spec.buildExtras?.(card);

  // Feedback section
  card.appendChild(buildFeedbackSection(spec.feedback, shownAt));

  shadowRoot.append(style, card);

  recordDiagnostic({
    source: 'content',
    level: 'info',
    event: 'INTERVENTION_MOUNTED',
    details: `Shadow DOM card mounted via card-shell`,
  });

  return { card, shownAt };
}
