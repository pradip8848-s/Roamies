// JARVIS Sub-Second Local Fast-Path (~0.1s, $0, works offline) + Sensitive Output Redaction.
// Handles instant time/date (Australia/Sydney), app/web launches, and Windows media/volume controls
// without spending LLM latency or tokens, and scrubs secrets/OTPs/cards before cloud LLM calls.

const SYDNEY_TZ = 'Australia/Sydney';

const QUICK_OPENS = {
  edge: { target: 'msedge', label: 'Microsoft Edge' },
  'ms edge': { target: 'msedge', label: 'Microsoft Edge' },
  'microsoft edge': { target: 'msedge', label: 'Microsoft Edge' },
  'edge browser': { target: 'msedge', label: 'Microsoft Edge' },
  browser: { target: 'msedge', label: 'Microsoft Edge' },
  chrome: { target: 'chrome', label: 'Google Chrome' },
  'google chrome': { target: 'chrome', label: 'Google Chrome' },
  word: { target: 'winword', label: 'Microsoft Word' },
  'microsoft word': { target: 'winword', label: 'Microsoft Word' },
  excel: { target: 'excel', label: 'Microsoft Excel' },
  'microsoft excel': { target: 'excel', label: 'Microsoft Excel' },
  powerpoint: { target: 'powerpnt', label: 'Microsoft PowerPoint' },
  'microsoft powerpoint': { target: 'powerpnt', label: 'Microsoft PowerPoint' },
  notepad: { target: 'notepad', label: 'Notepad' },
  calculator: { target: 'calc', label: 'Calculator' },
  calc: { target: 'calc', label: 'Calculator' },
  paint: { target: 'mspaint', label: 'Paint' },
  'snipping tool': { target: 'ms-screenclip:', label: 'Snipping Tool' },
  'task manager': { target: 'taskmgr', label: 'Task Manager' },
  explorer: { target: 'explorer', label: 'File Explorer' },
  'file explorer': { target: 'explorer', label: 'File Explorer' },
  files: { target: 'explorer', label: 'File Explorer' },
  'this pc': { target: 'explorer', label: 'File Explorer' },
  settings: { target: 'ms-settings:', label: 'Windows Settings' },
  'windows settings': { target: 'ms-settings:', label: 'Windows Settings' },
  terminal: { target: 'wt', label: 'Windows Terminal' },
  powershell: { target: 'powershell', label: 'PowerShell' },
  moodle: { target: 'https://moodle.koi.edu.au', label: 'KOI Moodle' },
  'koi moodle': { target: 'https://moodle.koi.edu.au', label: 'KOI Moodle' },
  gmail: { target: 'https://mail.google.com', label: 'Gmail' },
  outlook: { target: 'https://outlook.office.com/mail/', label: 'Microsoft Outlook' },
  'google drive': { target: 'https://drive.google.com', label: 'Google Drive' },
  drive: { target: 'https://drive.google.com', label: 'Google Drive' },
  'google calendar': { target: 'https://calendar.google.com', label: 'Google Calendar' },
  calendar: { target: 'https://calendar.google.com', label: 'Google Calendar' },
  youtube: { target: 'https://www.youtube.com', label: 'YouTube' },
  yt: { target: 'https://www.youtube.com', label: 'YouTube' },
  'youtube music': { target: 'https://music.youtube.com', label: 'YouTube Music' },
  github: { target: 'https://github.com', label: 'GitHub' },
  chatgpt: { target: 'https://chatgpt.com', label: 'ChatGPT' },
  claude: { target: 'https://claude.ai', label: 'Claude' },
  google: { target: 'https://www.google.com', label: 'Google' },
  whatsapp: { target: 'https://web.whatsapp.com', label: 'WhatsApp Web' },
  'whatsapp web': { target: 'https://web.whatsapp.com', label: 'WhatsApp Web' },
  telegram: { target: 'https://web.telegram.org', label: 'Telegram Web' },
  instagram: { target: 'https://www.instagram.com', label: 'Instagram' },
  spotify: { target: 'https://open.spotify.com', label: 'Spotify' },
  netflix: { target: 'https://www.netflix.com', label: 'Netflix' },
  canva: { target: 'https://www.canva.com', label: 'Canva' },
  linkedin: { target: 'https://www.linkedin.com', label: 'LinkedIn' },
  discord: { target: 'https://discord.com/app', label: 'Discord' },
  notion: { target: 'https://www.notion.so', label: 'Notion' },
  teams: { target: 'https://teams.microsoft.com', label: 'Microsoft Teams' },
  'vs code': { target: 'code', label: 'VS Code' },
  vscode: { target: 'code', label: 'VS Code' },
  cursor: { target: 'cursor', label: 'Cursor' },
  vlc: { target: 'vlc', label: 'VLC Media Player' },
  obs: { target: 'obs64', label: 'OBS Studio' },
  steam: { target: 'steam', label: 'Steam' },
  // Windows 11 quick folders & built-in utilities
  downloads: { target: '%USERPROFILE%\\Downloads', label: 'Downloads' },
  desktop: { target: '%USERPROFILE%\\Desktop', label: 'Desktop' },
  documents: { target: '%USERPROFILE%\\Documents', label: 'Documents' },
  'device manager': { target: 'devmgmt.msc', label: 'Device Manager' },
  'control panel': { target: 'control', label: 'Control Panel' },
  'sound settings': { target: 'ms-settings:sound', label: 'Sound Settings' },
  'display settings': { target: 'ms-settings:display', label: 'Display Settings' },
  'wifi settings': { target: 'ms-settings:network-wifi', label: 'Wi-Fi Settings' },
  'bluetooth settings': { target: 'ms-settings:bluetooth', label: 'Bluetooth Settings' },
  'windows update': { target: 'ms-settings:windowsupdate', label: 'Windows Update' },
  'storage settings': { target: 'ms-settings:storagesense', label: 'Storage Settings' },
  'power settings': { target: 'ms-settings:powersleep', label: 'Power & Battery Settings' },
  clock: { target: 'ms-clock:', label: 'Windows Clock' },
  store: { target: 'ms-windows-store:', label: 'Microsoft Store' },
  'microsoft store': { target: 'ms-windows-store:', label: 'Microsoft Store' },
  'koi portal': { target: 'https://koi.edu.au', label: 'KOI Portal' },
  'google docs': { target: 'https://docs.google.com', label: 'Google Docs' },
  'google sheets': { target: 'https://sheets.google.com', label: 'Google Sheets' },
  'google maps': { target: 'https://maps.google.com', label: 'Google Maps' },
  gemini: { target: 'https://gemini.google.com', label: 'Google Gemini' },
};

// Sacred Rule 4: Fast-path never opens banking, ATO/myGov, or password-vault URLs on automation's behalf.
const FASTPATH_BLOCKED_HOSTS = [
  'commbank.com.au', 'netbank.com.au', 'anz.com', 'anz.com.au', 'westpac.com.au', 'nab.com.au',
  'macquarie.com.au', 'ing.com.au', 'up.com.au', 'stgeorge.com.au', 'bankwest.com.au',
  'bendigobank.com.au', 'suncorp.com.au', 'ubank.com.au', 'boq.com.au', 'hsbc.com.au',
  'my.gov.au', 'ato.gov.au', 'paypal.com', 'wise.com', 'stripe.com',
  '1password.com', 'bitwarden.com', 'dashlane.com', 'lastpass.com', 'proton.me',
];

export function isFastpathUrlBlocked(target) {
  try {
    const u = new URL(String(target || ''));
    const h = u.hostname.toLowerCase();
    return FASTPATH_BLOCKED_HOSTS.some((d) => h === d || h.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

// Windows virtual-key codes for media/volume control (no external deps).
export const MEDIA_VK = {
  volume_up: 0xAF,
  volume_down: 0xAE,
  volume_mute: 0xAD,
  media_play_pause: 0xB3,
  media_next: 0xB0,
  media_prev: 0xB1,
};

const clean = (t) => String(t ?? '')
  .toLowerCase()
  .replace(/[’']/g, "'")
  .replace(/[^\p{L}\p{N}'.\- ]+/gu, ' ')
  .replace(/\s+/g, ' ')
  .replace(/[.!?]+$/g, '')
  .trim();

export function formatSydneyTime(now = new Date()) {
  return new Intl.DateTimeFormat('en-AU', {
    timeZone: SYDNEY_TZ,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(now);
}

export function formatSydneyDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-AU', {
    timeZone: SYDNEY_TZ,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);
}

/**
 * Matches obvious sub-second local voice commands (110+ $0 offline intents).
 * Returns null for anything complex so the full AI agent handles it normally.
 */
export function matchFastCommand(rawText, now = new Date()) {
  const t = clean(rawText)
    .replace(/^(?:(?:hey|hi|ok|okay|yo)\s+)?(?:jarvis|jervis|jarviss|jarvas|jarviz|charvis|javis|jaris)\s+/, '')
    .replace(/^(?:please\s+|can you\s+|could you\s+)+/, '')
    .replace(/(?:\s+(?:for me|please|right now|now|jarvis|thanks|thank you))+$/, '')
    .trim();
  if (!t || t.length > 96) return null;

  if (/^(?:stop|cancel|abort|never\s*mind|shut up|stop talking|be quiet|hold on|wait)$/.test(t)) {
    return { kind: 'stop', reply: 'Stopped.' };
  }

  if (/^(?:what(?:'s| is) the time|what time is it|current time|tell me the time)(?: in sydney| now)?$/.test(t)) {
    return { kind: 'reply', reply: `It's ${formatSydneyTime(now)} in Sydney.` };
  }
  if (/^(?:what(?:'s| is) (?:the |today'?s )?date|what day is (?:it|today)|today'?s date)$/.test(t)) {
    return { kind: 'reply', reply: `Today is ${formatSydneyDate(now)}.` };
  }

  // Instant screen drawing cleanup, Control Center, monitor layout, budget, lock screen & fresh chat
  if (/^(?:clear|erase|wipe|hide|remove)\s+(?:all\s+)?(?:the\s+)?(?:drawing|drawings|ink|screen marks|annotations|blackboard|board)$/.test(t)) {
    return { kind: 'clear_ink', reply: 'Wiped the board clean.' };
  }
  if (/^(?:open|show)\s+(?:the\s+)?(?:jarvis\s+)?(?:control\s*center|settings\s*panel|jarvis\s*panel|panel|jarvis\s*settings)$/.test(t)) {
    return { kind: 'panel', action: 'open', reply: 'Opening the JARVIS Control Center.' };
  }
  if (/^(?:open|show|toggle)\s+(?:the\s+)?(?:command\s*palette|quick\s*launcher|launcher|action\s*wheel)$/.test(t)) {
    return { kind: 'palette', action: 'toggle', reply: 'Opening Command Palette.' };
  }
  if (/^(?:check|show|list)\s+(?:my\s+)?(?:monitors|displays|screens)$/.test(t)) {
    return { kind: 'monitors', reply: 'Checking your display setup.' };
  }
  if (/^(?:check|show|what(?:'s| is))\s+(?:my\s+)?(?:token\s*(?:usage|budget|cost)|daily\s*(?:cost|budget)|api\s*spend|token\s*inspector)$/.test(t)) {
    return { kind: 'budget', reply: 'Pulling up today’s token telemetry.' };
  }
  if (/^(?:lock\s+(?:my\s+|the\s+)?(?:pc|computer|screen|workstation))$/.test(t)) {
    return { kind: 'lock', reply: 'Locking your workstation now.' };
  }
  if (/^(?:new\s+(?:chat|conversation|session)|fresh\s+start|clear\s+(?:this\s+)?chat)$/.test(t)) {
    return { kind: 'new_chat', reply: 'Fresh slate ready, sir. What are we tackling?' };
  }

  // Build #9 Voice Barge-In & Low-RAM instant toggles
  if (/^(?:set\s+)?barge\s*in\s+(?:to\s+)?wake(?:\s+only|\s+word)?$/.test(t) || /^wake\s+word\s+barge\s*in$/.test(t)) {
    return { kind: 'barge_in_mode', mode: 'wake', reply: 'Barge-in locked to wake word only.' };
  }
  if (/^(?:set\s+)?barge\s*in\s+(?:to\s+)?(?:voice|any\s+voice)$/.test(t)) {
    return { kind: 'barge_in_mode', mode: 'voice', reply: 'Barge-in set to voice activity.' };
  }
  if (/^(?:turn\s+off|disable)\s+barge\s*in$/.test(t) || /^(?:set\s+)?barge\s*in\s+(?:to\s+)?off$/.test(t)) {
    return { kind: 'barge_in_mode', mode: 'off', reply: 'Barge-in disabled while speaking.' };
  }
  if (/^(?:enable|turn\s+on)\s+low\s*ram(?:\s+mode)?$/.test(t)) {
    return { kind: 'low_ram', enabled: true, reply: 'Enabling Low-RAM mode while keeping wake word active.' };
  }
  if (/^(?:disable|turn\s+off)\s+low\s*ram(?:\s+mode)?$/.test(t) || /^(?:full\s*power|performance)\s+mode$/.test(t)) {
    return { kind: 'low_ram', enabled: false, reply: 'Switching back to Full Power mode.' };
  }

  // Workplace HUD commands ("setup my workplace", "open workplace HUD on monitor 2", "close workplace HUD")
  const wpOpen = /^(?:set\s*up|setup|open|launch|start|show)\s+(?:my\s+)?(?:(?:work\s*place|workspace)(?:\s+hud)?|jarvis\s+hud|command\s+center|hud)(?:\s+(?:on\s+)?(?:monitor|screen|display)\s*(\d))?$/.exec(t);
  if (wpOpen) {
    const mon = wpOpen[1] ? Math.max(0, Number(wpOpen[1]) - 1) : null;
    return { kind: 'workplace', action: 'open', monitor: mon, reply: mon != null ? `Setting up your JARVIS workplace on monitor ${mon + 1}.` : 'Setting up your JARVIS workplace now.' };
  }
  const wpMove = /^(?:move|put|pin)\s+(?:my\s+)?(?:(?:work\s*place|workspace)(?:\s+hud)?|jarvis\s+hud|hud)\s+(?:to|on)\s+(?:monitor|screen|display)\s*(\d)$/.exec(t);
  if (wpMove) {
    const mon = Math.max(0, Number(wpMove[1]) - 1);
    return { kind: 'workplace', action: 'move', monitor: mon, reply: `Moving your JARVIS workplace to monitor ${mon + 1}.` };
  }
  if (/^(?:close|hide|exit|shut down|turn off)\s+(?:my\s+)?(?:(?:work\s*place|workspace)(?:\s+hud)?|jarvis\s+hud|command\s+center|hud)$/.test(t)) {
    return { kind: 'workplace', action: 'close', monitor: null, reply: 'Closing your workplace HUD.' };
  }
  if (/^(?:switch|toggle)\s+(?:hud|centerpiece|jarvis)\s+(?:mode|core|bust|view)$/.test(t)) {
    return { kind: 'workplace', action: 'toggle_center', monitor: null, reply: 'Switching HUD centerpiece view.' };
  }

  // Build #9 Native Windows 11 3-Monitor Window Management ($0, <20ms via hands-win --daemon)
  const snapPosMatch = /^(?:snap|tile|dock|put)\s+(?:(?:this|the|current)\s+window\s+|(.+?)\s+)?(?:to\s+)?(?:the\s+)?(left|right|top|bottom|top\s*left|top\s*right|bottom\s*left|bottom\s*right|left\s*third|center\s*third|right\s*third|left\s*two\s*thirds|right\s*two\s*thirds|center|centre)$/.exec(t);
  if (snapPosMatch) {
    const winName = snapPosMatch[1]?.trim() || 'front';
    const pos = snapPosMatch[2].replace(/\s+/g, '_');
    return { kind: 'wm', params: { action: 'snap', window: winName, position: pos }, reply: `Snapped ${winName === 'front' ? 'window' : winName} ${pos.replace(/_/g, ' ')}.` };
  }
  const moveMonMatch = /^(?:move|send|throw|put)\s+(?:(?:this|the|current)\s+window|(.+?))\s+(?:to|on)\s+(?:monitor|screen|display)\s*(\d)$/.exec(t);
  if (moveMonMatch) {
    const winName = moveMonMatch[1]?.trim() || 'front';
    const mon = Number(moveMonMatch[2]);
    return { kind: 'wm', params: { action: 'move_to_monitor', window: winName, monitor: mon, position: 'max' }, reply: `Moved ${winName === 'front' ? 'window' : winName} to monitor ${mon}.` };
  }
  if (/^(?:maximize|maximise|full\s*size)\s+(?:this\s+|the\s+|current\s+)?window$/.test(t)) {
    return { kind: 'wm', params: { action: 'maximize', window: 'front' }, reply: 'Maximized.' };
  }
  if (/^(?:minimize|minimise)\s+(?:this\s+|the\s+|current\s+)?window$/.test(t)) {
    return { kind: 'wm', params: { action: 'minimize', window: 'front' }, reply: 'Minimized.' };
  }
  if (/^(?:restore|unmaximize|unmaximise)\s+(?:this\s+|the\s+|current\s+)?window$/.test(t)) {
    return { kind: 'wm', params: { action: 'restore', window: 'front' }, reply: 'Restored.' };
  }
  if (/^(?:center|centre)\s+(?:this\s+|the\s+|current\s+)?window$/.test(t)) {
    return { kind: 'wm', params: { action: 'center', window: 'front' }, reply: 'Centered window.' };
  }
  if (/^close\s+(?:this\s+|the\s+|current\s+)?window$/.test(t)) {
    return { kind: 'wm', params: { action: 'close', window: 'front' }, reply: 'Closed window.' };
  }
  const focusAppMatch = /^(?:focus|switch\s+to|bring\s+up)\s+([a-z0-9 .+-]{2,32})$/.exec(t);
  if (focusAppMatch && !/\b(?:tab|desktop|mode|model|voice|claude|gemini|gpt|ollama|local|cloud|notes|settings|hybrid)\b/.test(focusAppMatch[1])) {
    const app = focusAppMatch[1].trim();
    return { kind: 'wm', params: { action: 'focus', window: app }, reply: `Focusing ${app}.` };
  }

  // Windows 11 Virtual Desktops & Shell Shortcuts
  if (/^(?:next\s+(?:virtual\s+)?desktop|switch\s+desktop\s+right|desktop\s+right)$/.test(t)) {
    return { kind: 'wm', params: { action: 'virtual_desktop', desktop_op: 'next' }, reply: 'Next desktop.' };
  }
  if (/^(?:prev(?:ious)?\s+(?:virtual\s+)?desktop|switch\s+desktop\s+left|desktop\s+left)$/.test(t)) {
    return { kind: 'wm', params: { action: 'virtual_desktop', desktop_op: 'prev' }, reply: 'Previous desktop.' };
  }
  if (/^(?:new|create)\s+(?:virtual\s+)?desktop$/.test(t)) {
    return { kind: 'wm', params: { action: 'virtual_desktop', desktop_op: 'new' }, reply: 'Created a new desktop.' };
  }
  if (/^close\s+(?:this\s+|current\s+)?(?:virtual\s+)?desktop$/.test(t)) {
    return { kind: 'wm', params: { action: 'virtual_desktop', desktop_op: 'close' }, reply: 'Closed desktop.' };
  }
  if (/^(?:show|toggle)\s+desktop$/.test(t) || /^minimize\s+all(?:\s+windows)?$/.test(t)) {
    return { kind: 'wm', params: { action: 'show_desktop' }, reply: 'Showing desktop.' };
  }
  if (/^(?:open|show)\s+task\s*view$/.test(t)) {
    return { kind: 'wm', params: { action: 'task_view' }, reply: 'Opening Task View.' };
  }
  if (/^(?:open|show)\s+clipboard(?:\s+history)?$/.test(t)) {
    return { kind: 'wm', params: { action: 'clipboard_history' }, reply: 'Opening Clipboard History.' };
  }

  // One-Command Workspace Presets (KOI Study / Coding / Cleaning Ops)
  if (/^(?:start|launch|open|activate)\s+(?:my\s+)?(?:koi\s+)?study\s*(?:mode|workspace|preset)$/.test(t)) {
    return { kind: 'preset', preset: 'koi_study', reply: 'Launching your KOI Study workspace.' };
  }
  if (/^(?:start|launch|open|activate)\s+(?:my\s+)?(?:coding|dev|developer)\s*(?:mode|workspace|preset)$/.test(t)) {
    return { kind: 'preset', preset: 'coding', reply: 'Launching your Coding workspace.' };
  }
  if (/^(?:start|launch|open|activate)\s+(?:my\s+)?cleaning\s*(?:ops|business|company)?\s*(?:mode|workspace|preset)$/.test(t)) {
    return { kind: 'preset', preset: 'cleaning_ops', reply: 'Launching your Sydney Cleaning Ops workspace.' };
  }

  // $0 Proactive Morning Briefing, Cached Recipes & Local KOI RAG Quick Search
  if (/^(?:morning\s+briefing|daily\s+briefing|give\s+me\s+(?:my\s+)?briefing|brief\s+me)$/.test(t)) {
    return { kind: 'briefing', reply: 'Compiling your local briefing.' };
  }
  const ragQuick = /^(?:search|find\s+in)\s+(?:my\s+)?(?:koi|lecture|study)\s+(?:notes|slides|docs|pdfs?)\s+(?:for\s+)?(.+)$/.exec(t);
  if (ragQuick && ragQuick[1]?.trim()) {
    return { kind: 'rag_search', query: ragQuick[1].trim(), reply: `Searching your local KOI notes for ${ragQuick[1].trim()}.` };
  }

  // Instant "play <query> on youtube" (Edge extension 1-click play or instant YouTube search in MS Edge)
  const ytPlay = /^(?:play|put on|watch)\s+(.+?)\s+(?:on|in)\s+(?:youtube|yt)$/.exec(t);
  if (ytPlay && ytPlay[1]?.trim() && !/^(?:the\s+)?(?:next|previous|last|this|that)?\s*video$/.test(ytPlay[1].trim())) {
    const q = ytPlay[1].trim();
    return {
      kind: 'youtube_play',
      query: q,
      target: `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
      label: `YouTube: ${q}`,
      reply: `Playing ${q} on YouTube.`,
    };
  }

  // "open <site> in ms edge / edge"
  const openInEdge = /^(?:open|launch|start|go to)\s+(.+?)\s+(?:in|on|with)\s+(?:ms\s+edge|microsoft\s+edge|edge(?:\s+browser)?)$/.exec(t);
  if (openInEdge) {
    const key = openInEdge[1].replace(/^the\s+/, '').trim();
    const item = QUICK_OPENS[key];
    if (item && !isFastpathUrlBlocked(item.target)) {
      return { kind: 'open', target: item.target, app: 'msedge', label: `${item.label} in Microsoft Edge`, reply: `Opening ${item.label} in Microsoft Edge.` };
    }
    const domain = key.replace(/\s+dot\s+/g, '.').replace(/\s+/g, '');
    if (/^(?:[a-z0-9-]+\.)+(?:com|org|net|edu|gov|io|ai|dev|app|co|au|uk|gg|tv|me)(?:\.[a-z]{2})?$/i.test(domain)) {
      const url = `https://${domain}`;
      if (!isFastpathUrlBlocked(url)) {
        return { kind: 'open', target: url, app: 'msedge', label: domain, reply: `Opening ${domain} in Microsoft Edge.` };
      }
    }
  }

  const openMatch = /^(?:open|launch|start|go to)\s+(.+)$/.exec(t);
  if (openMatch) {
    const key = openMatch[1].replace(/^the\s+/, '').trim();
    const item = QUICK_OPENS[key];
    if (item && !isFastpathUrlBlocked(item.target)) {
      return { kind: 'open', target: item.target, label: item.label, reply: `Opening ${item.label}.` };
    }
    const domain = key.replace(/\s+dot\s+/g, '.').replace(/\s+/g, '');
    if (/^(?:[a-z0-9-]+\.)+(?:com|org|net|edu|gov|io|ai|dev|app|co|au|uk|gg|tv|me)(?:\.[a-z]{2})?$/i.test(domain)) {
      const url = `https://${domain}`;
      if (!isFastpathUrlBlocked(url)) {
        return { kind: 'open', target: url, label: domain, reply: `Opening ${domain}.` };
      }
    }
  }

  if (/^(?:volume up|turn (?:the )?volume up|louder)$/.test(t)) {
    return { kind: 'media', action: 'volume_up', repeat: 4, reply: 'Turning the volume up.' };
  }
  if (/^(?:volume down|turn (?:the )?volume down|quieter|softer)$/.test(t)) {
    return { kind: 'media', action: 'volume_down', repeat: 4, reply: 'Turning the volume down.' };
  }
  if (/^(?:mute|unmute|mute (?:audio|sound|volume)|unmute (?:audio|sound|volume))$/.test(t)) {
    return { kind: 'media', action: 'volume_mute', repeat: 1, reply: 'Toggled mute.' };
  }
  if (/^(?:pause|resume|play|pause music|play music|resume music)$/.test(t)) {
    return { kind: 'media', action: 'media_play_pause', repeat: 1, reply: 'Done.' };
  }
  if (/^(?:next track|next song|skip track|skip song)$/.test(t)) {
    return { kind: 'media', action: 'media_next', repeat: 1, reply: 'Next track.' };
  }
  if (/^(?:previous track|previous song|last song)$/.test(t)) {
    return { kind: 'media', action: 'media_prev', repeat: 1, reply: 'Previous track.' };
  }

  // Microsoft Edge Extension fast-path commands (~0.1s, zero LLM tokens)
  if (/^(?:open (?:a )?)?new tab$/.test(t)) {
    return { kind: 'edge', method: 'manage_tabs', params: { op: 'open' }, reply: 'Opening a new tab.' };
  }
  if (/^close (?:this |current |the )?tab$/.test(t)) {
    return { kind: 'edge', method: 'manage_tabs', params: { op: 'close' }, reply: 'Closing this tab.' };
  }
  if (/^duplicate (?:this |current |the )?tab$/.test(t)) {
    return { kind: 'edge', method: 'manage_tabs', params: { op: 'duplicate' }, reply: 'Duplicated that tab.' };
  }
  if (/^(?:reopen|restore) (?:the )?(?:last |closed )?tab$/.test(t)) {
    return { kind: 'edge', method: 'manage_tabs', params: { op: 'reopen_closed' }, reply: 'Reopening your last closed tab.' };
  }
  if (/^(?:next tab|switch to next tab)$/.test(t)) {
    return { kind: 'edge', method: 'manage_tabs', params: { op: 'next' }, reply: 'Next tab.' };
  }
  if (/^(?:previous tab|prev tab|last tab|switch to previous tab)$/.test(t)) {
    return { kind: 'edge', method: 'manage_tabs', params: { op: 'prev' }, reply: 'Previous tab.' };
  }
  if (/^(?:mute|silence) (?:this |current |the )?tab$/.test(t)) {
    return { kind: 'edge', method: 'manage_tabs', params: { op: 'mute' }, reply: 'Tab muted.' };
  }
  if (/^unmute (?:this |current |the )?tab$/.test(t)) {
    return { kind: 'edge', method: 'manage_tabs', params: { op: 'unmute' }, reply: 'Tab unmuted.' };
  }
  if (/^pin (?:this |current |the )?tab$/.test(t)) {
    return { kind: 'edge', method: 'manage_tabs', params: { op: 'pin' }, reply: 'Tab pinned.' };
  }
  if (/^unpin (?:this |current |the )?tab$/.test(t)) {
    return { kind: 'edge', method: 'manage_tabs', params: { op: 'unpin' }, reply: 'Tab unpinned.' };
  }
  if (/^(?:refresh|reload)(?: (?:this |the )?(?:page|tab))?$/.test(t)) {
    return { kind: 'edge', method: 'manage_tabs', params: { op: 'reload' }, reply: 'Refreshing page.' };
  }
  if (/^(?:go back|browser back|previous page)$/.test(t)) {
    return { kind: 'edge', method: 'act', params: { action: 'go_back' }, reply: 'Going back.' };
  }
  if (/^(?:go forward|browser forward|next page)$/.test(t)) {
    return { kind: 'edge', method: 'act', params: { action: 'go_forward' }, reply: 'Going forward.' };
  }
  if (/^scroll (?:down|up)$/.test(t)) {
    const dir = t.endsWith('up') ? 'up' : 'down';
    return { kind: 'edge', method: 'act', params: { action: 'scroll', direction: dir }, reply: `Scrolling ${dir}.` };
  }
  if (/^scroll (?:to )?(?:the )?(top|bottom)$/.test(t)) {
    const dir = t.endsWith('top') ? 'top' : 'bottom';
    return { kind: 'edge', method: 'act', params: { action: 'scroll', direction: dir }, reply: `Scrolling to the ${dir}.` };
  }
  const switchTab = /^(?:switch|go)\s+to\s+(?:my\s+|the\s+)?(.+?)\s+tab$/.exec(t);
  if (switchTab && switchTab[1]) {
    const q = switchTab[1].trim();
    return { kind: 'edge', method: 'manage_tabs', params: { op: 'switch', query: q }, reply: `Switching to ${q}.` };
  }
  if (/^(?:auto\s*)?group (?:my |all )?tabs$/.test(t)) {
    return { kind: 'edge', method: 'manage_tabs', params: { op: 'group' }, reply: 'Grouping your Edge tabs.' };
  }
  if (/^(?:pause|stop) (?:the )?video$/.test(t)) {
    return { kind: 'edge', method: 'media', params: { command: 'pause' }, reply: 'Video paused.' };
  }
  if (/^(?:play|resume) (?:the )?video$/.test(t)) {
    return { kind: 'edge', method: 'media', params: { command: 'play' }, reply: 'Playing video.' };
  }
  if (/^(?:toggle|turn on|turn off)\s+(?:video\s+)?(?:captions|subtitles)$/.test(t)) {
    return { kind: 'edge', method: 'media', params: { command: 'captions' }, reply: 'Toggled captions.' };
  }
  if (/^(?:full\s*screen|exit full\s*screen)\s+(?:the\s+)?video$/.test(t)) {
    return { kind: 'edge', method: 'media', params: { command: 'fullscreen' }, reply: 'Toggled fullscreen.' };
  }
  if (/^(?:skip|jump)\s+(?:forward|ahead)(?:\s+(\d+)\s*seconds?)?$/.test(t)) {
    const m = /(\d+)/.exec(t);
    const sec = m ? Math.min(300, Math.max(5, Number(m[1]))) : 15;
    return { kind: 'edge', method: 'media', params: { command: 'seek', deltaSeconds: sec }, reply: `Skipped ahead ${sec} seconds.` };
  }
  if (/^(?:rewind|go back|skip back)(?:\s+(\d+)\s*seconds?)?$/.test(t)) {
    const m = /(\d+)/.exec(t);
    const sec = m ? Math.min(300, Math.max(5, Number(m[1]))) : 15;
    return { kind: 'edge', method: 'media', params: { command: 'seek', deltaSeconds: -sec }, reply: `Rewound ${sec} seconds.` };
  }
  if (/^(?:normal|regular)\s+(?:video\s+)?speed$/.test(t)) {
    return { kind: 'edge', method: 'media', params: { command: 'set_speed', speed: 1 }, reply: 'Video speed set to 1x.' };
  }
  const speedMatch = /^(?:set\s+)?(?:video\s+|playback\s+)?speed(?:\s+to)?\s+(\d)(?:(?:\.|\s+|\s+point\s+)(\d{1,2}))?\s*x?$/.exec(t);
  if (speedMatch) {
    const speed = speedMatch[2] ? Number(`${speedMatch[1]}.${speedMatch[2]}`) : Number(speedMatch[1]);
    if (speed >= 0.25 && speed <= 4) {
      return { kind: 'edge', method: 'media', params: { command: 'set_speed', speed }, reply: `Video speed set to ${speed}x.` };
    }
  }

  // Zero-token instant Google & YouTube searches
  const ytSearch = /^(?:search\s+youtube(?:\s+for)?|youtube\s+search(?:\s+for)?)\s+(.+)$/.exec(t);
  if (ytSearch && ytSearch[1]?.trim()) {
    const q = ytSearch[1].trim();
    return { kind: 'open', target: `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`, label: `YouTube: ${q}`, reply: `Searching YouTube for ${q}.` };
  }
  const gSearch = /^(?:search\s+(?:google|the web)(?:\s+for)?|google(?:\s+search)?(?:\s+for)?)\s+(.+)$/.exec(t);
  if (gSearch && gSearch[1]?.trim()) {
    const q = gSearch[1].trim();
    return { kind: 'open', target: `https://www.google.com/search?q=${encodeURIComponent(q)}`, label: `Google: ${q}`, reply: `Searching Google for ${q}.` };
  }

  // Zero-token local PC health / telemetry queries
  if (/^(?:(?:check|what(?:'s| is))\s+)?(?:my\s+|the\s+)?battery(?:\s+(?:level|percentage|status))?$/.test(t)) {
    return { kind: 'sysinfo', metric: 'battery', reply: 'Checking battery.' };
  }
  if (/^(?:(?:check|what(?:'s| is))\s+)?(?:my\s+|the\s+)?(?:ram|memory|free\s+ram)(?:\s+usage)?$/.test(t)) {
    return { kind: 'sysinfo', metric: 'ram', reply: 'Checking memory.' };
  }
  if (/^(?:(?:check|what(?:'s| is))\s+)?(?:my\s+|the\s+)?(?:cpu|processor)(?:\s+usage)?$/.test(t)) {
    return { kind: 'sysinfo', metric: 'cpu', reply: 'Checking CPU.' };
  }
  if (/^(?:(?:check|what(?:'s| is))\s+)?(?:my\s+|the\s+)?(?:disk|storage|drive)(?:\s+(?:space|usage))?$/.test(t)) {
    return { kind: 'sysinfo', metric: 'disk', reply: 'Checking disk space.' };
  }
  if (/^(?:(?:check|what(?:'s| is))\s+)?(?:my\s+|the\s+)?uptime$/.test(t)) {
    return { kind: 'sysinfo', metric: 'uptime', reply: 'Checking uptime.' };
  }
  if (/^(?:(?:check|what(?:'s| is))\s+)?(?:my\s+|the\s+)?(?:system|pc)\s+status$/.test(t)) {
    return { kind: 'sysinfo', metric: 'all', reply: 'Checking system status.' };
  }

  return null;
}

/**
 * Redacts API keys, bearer/JWT tokens, OTP verification codes, and 16-digit card numbers
 * before tool results or text are sent to a cloud AI model.
 */
export function redactSensitiveOutput(text) {
  let s = String(text ?? '');
  // Provider keys & JWTs
  s = s.replace(/\b(?:sk-[a-zA-Z0-9_-]{20,}|sk-ant-[a-zA-Z0-9_-]{20,}|sk-or-[a-zA-Z0-9_-]{20,}|nvapi-[a-zA-Z0-9_-]{20,}|ghp_[a-zA-Z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|ya29\.[0-9A-Za-z_-]{20,})\b/g, '[REDACTED_KEY]');
  s = s.replace(/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]');
  s = s.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]');
  // OTP / verification / security codes (4-8 digits, plain, hyphenated like 482-910, or spaced like 4 8 2 9 1 0)
  s = s.replace(/(\b(?:otp|one[- ]time(?: pass)?code|verification code|security code|passcode|pin)\b[^\n\d]{0,24})(?:\b\d{4,8}\b|\b\d{3}[ -]\d{3}\b|\b(?:\d[ -]){3,7}\d\b)/gi, '$1[REDACTED_OTP]');
  // Explicit password / secret / CVV assignments
  s = s.replace(/(\b(?:password|passwd|secret|cvv|cvc)\b\s*(?:is|:|=)\s*)([^\s,;."']{3,})/gi, '$1[REDACTED_SECRET]');
  // 16-digit payment card numbers (spaced or dashed)
  s = s.replace(/\b(?:\d{4}[ -]?){3}\d{4}\b/g, '[REDACTED_CARD]');
  return s;
}
