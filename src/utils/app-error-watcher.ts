import { BrowserContext, Response } from 'playwright';

/**
 * Records what the application itself reported while a step ran, so a failed step shows the real reason
 * (for example "No brand assigned to your account") instead of only "timed out".
 *
 *  - UI: any alert / toast / red error box that appears on screen (captured the moment it appears, so short-lived
 *    toasts are kept even after they disappear).
 *  - API: any fetch/XHR response with status >= 400, with the message from its JSON body.
 *
 * Messages are pushed into a plain array kept on the Cucumber World, so they survive page/context restarts
 * (for example login retries).
 */

const BINDING_NAME = '__qaReportAppMessage';

// Elements the app uses to show alerts, toasts and error text.
const MESSAGE_SELECTOR = [
    '[role="alert"]',
    '[role="alertdialog"]',
    '[aria-live="assertive"]',
    '.Toastify__toast',
    '[data-sonner-toast]',
    '[class*="toast"]',
    '[class*="error-message"]',
    '[class*="bg-red-50"]',
].join(', ');

const UI_WATCH_SCRIPT = `(() => {
    if (window.__qaAppMessageWatcher) return;
    window.__qaAppMessageWatcher = true;
    const SELECTOR = ${JSON.stringify(MESSAGE_SELECTOR)};
    const lastText = new WeakMap();
    const report = (el) => {
        const text = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
        if (!text || text.length < 3 || text.length > 500 || lastText.get(el) === text) return;
        lastText.set(el, text);
        try { window.${BINDING_NAME}(text); } catch (e) { /* binding not available on this page */ }
    };
    const scan = (node) => {
        if (!node || node.nodeType !== 1) return;
        if (node.matches(SELECTOR)) report(node);
        node.querySelectorAll(SELECTOR).forEach(report);
    };
    const start = () => {
        scan(document.body);
        new MutationObserver((mutations) => {
            for (const m of mutations) {
                m.addedNodes.forEach(scan);
                const target = m.type === 'characterData' ? m.target.parentElement : m.target;
                const holder = target && target.closest ? target.closest(SELECTOR) : null;
                if (holder) report(holder);
            }
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
    };
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();`;

const timeNow = (): string => new Date().toTimeString().slice(0, 8);

const pickApiMessage = (body: any): string => {
    if (!body || typeof body !== 'object') return '';
    const candidate = body.message ?? body.error ?? body.detail ?? body.errors ?? body.msg;
    if (candidate === undefined || candidate === null) return '';
    return typeof candidate === 'string' ? candidate : JSON.stringify(candidate);
};

const describeApiError = async (response: Response): Promise<string | null> => {
    const type = response.request().resourceType();
    if (response.status() < 400 || (type !== 'fetch' && type !== 'xhr')) return null;
    const url = new URL(response.url());
    let message = '';
    const body = await response.json().catch((): null => null);
    message = pickApiMessage(body);
    if (!message) {
        message = (await response.text().catch((): string => '')).replace(/\s+/g, ' ').trim();
    }
    if (message.length > 300) message = `${message.slice(0, 300)}...`;
    return `API ${response.status()} ${response.request().method()} ${url.pathname}${message ? `: ${message}` : ''}`;
};

/** Start recording app messages for every page of this browser context. Call before the first page opens. */
export async function attachAppErrorWatcher(context: BrowserContext, sink: string[]): Promise<void> {
    await context.exposeBinding(BINDING_NAME, (_source: unknown, text: string): void => {
        sink.push(`[${timeNow()}] UI: ${text}`);
    });
    await context.addInitScript(UI_WATCH_SCRIPT);
    context.on('response', async (response: Response): Promise<void> => {
        const line = await describeApiError(response).catch((): null => null);
        if (line) sink.push(`[${timeNow()}] ${line}`);
    });
}

/** Return the recorded messages (duplicates removed) and clear the list. */
export function drainAppMessages(sink: string[] | undefined): string[] {
    if (!sink || sink.length === 0) return [];
    // Keep the first occurrence of each message (ignore the "[hh:mm:ss] " time prefix when comparing).
    const seen = new Set<string>();
    const messages = sink.filter((line: string): boolean => {
        const key = line.slice(11);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    sink.length = 0;
    return messages;
}
