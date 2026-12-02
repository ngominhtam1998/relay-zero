import {
  canRunAsUser,
  exitExpandedMode,
  getWebViewMode,
  requestExpandedMode,
  showShareSheet,
  showToast,
} from '@devvit/web/client';

function isInsideRedditWebView(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isExpandedView(): boolean {
  if (!isInsideRedditWebView()) return false;
  try {
    return getWebViewMode() === 'expanded';
  } catch {
    return false;
  }
}

export function toggleExpandedView(event: MouseEvent): void {
  if (!isInsideRedditWebView()) return;
  try {
    if (getWebViewMode() === 'expanded') {
      exitExpandedMode(event);
    } else {
      requestExpandedMode(event, 'game', { title: 'RELAY ZERO' });
    }
  } catch {
    // Graceful no-op outside Reddit host
  }
}

export function notifyToast(text: string, appearance: 'neutral' | 'success' = 'neutral'): void {
  if (isInsideRedditWebView()) {
    try {
      showToast({ text, appearance });
      return;
    } catch {
      // fallback below
    }
  }
  const el = document.getElementById('local-toast');
  if (!el) return;
  el.textContent = text;
  el.dataset.tone = appearance;
  el.classList.add('show');
  window.clearTimeout(Number(el.dataset.timerId || 0));
  const timerId = window.setTimeout(() => el.classList.remove('show'), 2400);
  el.dataset.timerId = String(timerId);
}

export async function ensureUserCommentPermission(event: Event): Promise<boolean> {
  if (!isInsideRedditWebView()) return true;
  try {
    return await canRunAsUser(event);
  } catch {
    return true;
  }
}

export async function shareScorecardNative(text: string): Promise<boolean> {
  if (isInsideRedditWebView()) {
    try {
      await showShareSheet({ title: 'RELAY ZERO', text });
      return true;
    } catch {
      // fall through to clipboard
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
