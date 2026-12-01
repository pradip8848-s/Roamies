// Pradip JARVIS — AI tool suite for controlling Microsoft Edge through the MV3 Edge Command Bridge.
// All page text is passed through redactSensitiveOutput, and high-impact actions require explicit confirmation.
import { z } from 'zod';
import { redactSensitiveOutput } from './jarvis_fastpath.mjs';

function scrubJson(value) {
  if (typeof value === 'string') return redactSensitiveOutput(value);
  if (Array.isArray(value)) return value.map(scrubJson);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrubJson(v);
    return out;
  }
  return value;
}

export function createEdgeBrowserTools({ edgeBridge, ask, isYes }) {
  if (!edgeBridge) return [];

  return [
    {
      name: 'edge_list_tabs',
      description: 'List all open Microsoft Edge windows, tabs, and tab groups across all monitors (including active tab, audio/muted state, and tab IDs). Prefer this over OS screenshots when inspecting Edge.',
      parameters: z.object({}),
      async execute() {
        const res = await edgeBridge.call('list_tabs', {});
        return JSON.stringify(scrubJson(res));
      },
    },
    {
      name: 'edge_manage_tabs',
      description: 'Control Microsoft Edge tabs and tab groups: open, switch (by tabId or title/URL query), close, reload, duplicate, pin/unpin, mute/unmute, next/prev, reopen_closed, move_to_window, group (by tabIds, query, or auto-group by domain), or ungroup.',
      parameters: z.object({
        op: z.enum(['open', 'switch', 'close', 'reload', 'duplicate', 'pin', 'unpin', 'mute', 'unmute', 'next', 'prev', 'reopen_closed', 'move_to_window', 'group', 'ungroup']),
        tabId: z.number().int().optional(),
        tabIds: z.array(z.number().int()).optional(),
        windowId: z.number().int().optional(),
        url: z.string().optional(),
        query: z.string().optional(),
        title: z.string().optional(),
        color: z.enum(['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange']).optional(),
        collapsed: z.boolean().optional(),
        active: z.boolean().optional(),
        bypassCache: z.boolean().optional(),
      }),
      async execute(args) {
        const res = await edgeBridge.call('manage_tabs', args);
        return JSON.stringify(scrubJson(res));
      },
    },
    {
      name: 'edge_read_page',
      description: 'Read clean text, headings, scroll position, media state, and numbered interactive controls ([ref] IDs) from the active Edge tab or any background tabId. Password/OTP/card inputs are automatically protected and masked.',
      parameters: z.object({
        tabId: z.number().int().optional(),
        maxChars: z.number().int().optional(),
        maxElements: z.number().int().optional(),
      }),
      async execute(args) {
        const res = await edgeBridge.call('read_page', args);
        return JSON.stringify(scrubJson(res));
      },
    },
    {
      name: 'edge_act',
      description: 'Perform a fast DOM/browser action on an Edge tab: click, double_click, hover, type, clear, select, check, press_key, scroll, wait_for, navigate, go_back, go_forward, or highlight. Call edge_read_page first to get [ref] IDs. Password fields are hard-blocked; payment/delete actions ask Pradip for confirmation.',
      parameters: z.object({
        action: z.enum(['click', 'double_click', 'hover', 'type', 'clear', 'select', 'check', 'press_key', 'scroll', 'wait_for', 'navigate', 'go_back', 'go_forward', 'highlight']),
        tabId: z.number().int().optional(),
        ref: z.number().int().optional(),
        text: z.string().optional(),
        selector: z.string().optional(),
        value: z.string().optional(),
        url: z.string().optional(),
        key: z.string().optional(),
        direction: z.enum(['up', 'down', 'top', 'bottom']).optional(),
        amount: z.number().optional(),
        checked: z.boolean().optional(),
        clear: z.boolean().optional(),
        submit: z.boolean().optional(),
        timeoutMs: z.number().int().optional(),
      }),
      async execute(args) {
        let res = await edgeBridge.call('act', args);
        if (res?.needsConfirmation) {
          if (typeof ask === 'function') {
            const answer = await ask({
              prompt: `Confirm Edge action: click "${res.label || 'high-impact control'}" on ${res.url || 'this page'}?`,
              placeholder: 'Say or type yes to confirm, or no to cancel',
            });
            const approved = typeof isYes === 'function' ? isYes(answer) : /^y(es)?$/i.test(String(answer || '').trim());
            if (!approved) {
              return JSON.stringify({ ok: false, cancelled: true, message: `Cancelled high-impact action "${res.label}".` });
            }
            res = await edgeBridge.call('act', { ...args, confirmed: true });
          } else {
            return JSON.stringify({ ok: false, needsConfirmation: true, message: res.error });
          }
        }
        return JSON.stringify(scrubJson(res));
      },
    },
    {
      name: 'edge_media',
      description: 'Control HTML5 video or audio playback inside Microsoft Edge (YouTube, Moodle lectures, Spotify Web): play, pause, toggle, seek (deltaSeconds or timeSeconds), set_speed (0.25-4.0), mute, unmute, fullscreen, captions, or status.',
      parameters: z.object({
        command: z.enum(['play', 'pause', 'toggle', 'seek', 'set_speed', 'mute', 'unmute', 'fullscreen', 'captions', 'status']),
        tabId: z.number().int().optional(),
        speed: z.number().optional(),
        deltaSeconds: z.number().optional(),
        timeSeconds: z.number().optional(),
      }),
      async execute(args) {
        const res = await edgeBridge.call('media', args);
        return JSON.stringify(scrubJson(res));
      },
    },
    {
      name: 'edge_history_bookmarks',
      description: 'Search Microsoft Edge browsing history, search/add bookmarks, or inspect recent downloads.',
      parameters: z.object({
        source: z.enum(['history', 'bookmarks', 'downloads']),
        op: z.enum(['search', 'add', 'recent']).optional(),
        query: z.string().optional(),
        title: z.string().optional(),
        url: z.string().optional(),
        tabId: z.number().int().optional(),
        days: z.number().optional(),
        maxResults: z.number().int().optional(),
      }),
      async execute(args) {
        const { source, ...rest } = args;
        const res = await edgeBridge.call(source, rest);
        return JSON.stringify(scrubJson(res));
      },
    },
    {
      name: 'edge_screenshot',
      description: 'Capture a PNG screenshot of the currently visible Microsoft Edge tab when visual layout or charts need to be inspected.',
      parameters: z.object({
        tabId: z.number().int().optional(),
      }),
      async execute(args) {
        const res = await edgeBridge.call('screenshot', args);
        return JSON.stringify({ ok: true, tabId: res.tabId, title: res.title, url: res.url, bytes: res.dataUrl?.length || 0, dataUrl: res.dataUrl });
      },
    },
  ];
}
