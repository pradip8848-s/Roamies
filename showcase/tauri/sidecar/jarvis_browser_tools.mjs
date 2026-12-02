// Pradip JARVIS — AI tool suite for controlling Microsoft Edge through the MV3 Edge Command Bridge.
// v2 Upgrades:
// - Concise provider-safe schemas (cuts token overhead on every turn).
// - Visible Smooth Cursor-Head Glide before clicking/typing in Edge so Pradip sees JARVIS fly over and act.
// - All page text scrubbed through redactSensitiveOutput + confirmation gate for high-impact clicks.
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

const VISIBLE_ACTIONS = new Set(['click', 'double_click', 'hover', 'type', 'select', 'check', 'highlight']);

export function createEdgeBrowserTools({ edgeBridge, ask, isYes, onVisibleTarget = null }) {
  if (!edgeBridge) return [];

  return [
    {
      name: 'edge_list_tabs',
      description: 'List all Microsoft Edge windows, tabs, and tab groups across all monitors. Prefer this over OS screenshots for Edge.',
      parameters: z.object({}),
      async execute() {
        const res = await edgeBridge.call('list_tabs', {});
        return JSON.stringify(scrubJson(res));
      },
    },
    {
      name: 'edge_manage_tabs',
      description: 'Control Edge tabs & groups: open, switch (tabId or query), close, reload, duplicate, pin/unpin, mute/unmute, next/prev, reopen_closed, move_to_window, group, ungroup.',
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
      description: 'Read clean text, headings, media state, and numbered controls ([ref]) from any Edge tab. Password/OTP fields are masked.',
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
      description: 'Act on an Edge tab: click, double_click, hover, type, clear, select, check, press_key, scroll, wait_for, navigate, go_back, go_forward, highlight. Use edge_read_page first for [ref]. Password fields are blocked; logins stop cleanly for Pradip.',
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
        // Visible Iron Man cursor-head glide: locate element coordinates and visibly fly there before clicking!
        if (typeof onVisibleTarget === 'function' && VISIBLE_ACTIONS.has(args.action) && (args.ref != null || args.text || args.selector)) {
          try {
            const loc = await edgeBridge.call('act', {
              action: 'locate',
              tabId: args.tabId,
              ref: args.ref,
              text: args.text,
              selector: args.selector,
            }, { timeoutMs: 2500 });
            if (loc?.ok && loc.screenCenter && Number.isFinite(loc.screenCenter.x) && Number.isFinite(loc.screenCenter.y)) {
              onVisibleTarget({
                x: loc.screenCenter.x,
                y: loc.screenCenter.y,
                ripple: args.action === 'click' || args.action === 'double_click' || args.action === 'check',
              });
              await new Promise((r) => setTimeout(r, 230));
            }
          } catch {}
        }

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
      description: 'Control HTML5 video/audio in Edge (YouTube, Moodle lectures, Spotify Web): play, pause, toggle, seek, set_speed, mute, unmute, fullscreen, captions, status.',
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
      description: 'Search Edge history, search/add bookmarks, or list recent downloads.',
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
      description: 'Capture a PNG screenshot of the visible Edge tab when visual inspection is needed.',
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
