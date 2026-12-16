// Pradip JARVIS Edge Extension — Hardcoded Password & Sensitive-Page Firewall.
// Single source of truth shared by background.js (importScripts), content.js (content_scripts),
// sidepanel.js, and Node.js unit tests. Cannot be overridden by AI prompts.
(function initJarvisEdgeSafety(root) {
  const BLOCKED_URL_PREFIXES = [
    'edge://',
    'chrome://',
    'chrome-extension://',
    'extension://',
    'about:',
    'devtools://',
    'view-source:',
  ];

  // Password managers & credential vaults are always off-limits.
  const BLOCKED_HOST_PATTERNS = [
    /(?:^|\.)bitwarden\.com$/i,
    /(?:^|\.)1password\.com$/i,
    /(?:^|\.)lastpass\.com$/i,
    /(?:^|\.)dashlane\.com$/i,
    /(?:^|\.)keepersecurity\.com$/i,
    /(?:^|\.)nordpass\.com$/i,
    /(?:^|\.)roboform\.com$/i,
  ];

  // Sacred Rule 4 — Australian banks, government identity/tax portals & payment vaults are permanently off-limits.
  const BLOCKED_BANKING_HOSTS = [
    /(?:^|\.)commbank\.com\.au$/i,
    /(?:^|\.)netbank\.com\.au$/i,
    /(?:^|\.)anz\.com(?:\.au)?$/i,
    /(?:^|\.)westpac\.com\.au$/i,
    /(?:^|\.)nab\.com\.au$/i,
    /(?:^|\.)macquarie\.com(?:\.au)?$/i,
    /(?:^|\.)ing\.com\.au$/i,
    /(?:^|\.)up\.com\.au$/i,
    /(?:^|\.)stgeorge\.com\.au$/i,
    /(?:^|\.)bankwest\.com\.au$/i,
    /(?:^|\.)bendigobank\.com\.au$/i,
    /(?:^|\.)suncorp\.com\.au$/i,
    /(?:^|\.)ubank\.com\.au$/i,
    /(?:^|\.)boq\.com\.au$/i,
    /(?:^|\.)hsbc\.com\.au$/i,
    /(?:^|\.)my\.gov\.au$/i,
    /(?:^|\.)ato\.gov\.au$/i,
    /(?:^|\.)paypal\.com$/i,
    /(?:^|\.)wise\.com$/i,
    /(?:^|\.)stripe\.com$/i,
  ];

  // Password, OTP, and payment card input signals (hard-blocked from reading AND typing).
  const PROTECTED_AUTOCOMPLETE = new Set([
    'current-password',
    'new-password',
    'password',
    'one-time-code',
    'cc-number',
    'cc-csc',
    'cc-exp',
    'cc-exp-month',
    'cc-exp-year',
  ]);

  const PROTECTED_FIELD_RE = /\b(pass(?:word|code|phrase)?|passwd|pwd|pin\s*code|cvv|cvc|security\s*code|card\s*number|secret\s*key|api\s*key|private\s*key|seed\s*phrase|recovery\s*phrase|otp|2fa|verification\s*code|mfa\s*code)\b/i;

  // High-impact financial/destructive actions require explicit confirmation before clicking.
  const HIGH_IMPACT_LABEL_RE = /\b(pay\s*now|complete\s*purchase|place\s*order|confirm\s*(?:order|payment|transfer)|checkout|buy\s*now|wire\s*money|send\s*money|transfer\s*funds|delete\s*(?:account|permanently|repository)|close\s*account|remove\s*account|authorize\s*payment)\b/i;

  function checkUrlAccess(url, siteRules = {}) {
    if (!url || typeof url !== 'string') return { allowed: false, mode: 'blocked', reason: 'Empty URL' };
    const lower = url.toLowerCase();
    for (const prefix of BLOCKED_URL_PREFIXES) {
      if (lower.startsWith(prefix)) {
        return { allowed: false, mode: 'blocked', reason: `Browser internal page (${prefix}) is protected.` };
      }
    }
    let parsed;
    try { parsed = new URL(url); } catch {
      return { allowed: false, mode: 'blocked', reason: 'Invalid URL' };
    }
    const host = parsed.hostname.toLowerCase();
    for (const re of BLOCKED_HOST_PATTERNS) {
      if (re.test(host)) {
        return { allowed: false, mode: 'blocked', reason: 'Password vault is permanently blocked (Sacred Rule 4).' };
      }
    }
    for (const re of BLOCKED_BANKING_HOSTS) {
      if (re.test(host)) {
        return { allowed: false, mode: 'blocked', reason: 'Banking/government portal is permanently blocked (Sacred Rule 4).' };
      }
    }
    if (host === 'account.proton.me' || (host.endsWith('.proton.me') && parsed.pathname.toLowerCase().startsWith('/pass'))) {
      return { allowed: false, mode: 'blocked', reason: 'Proton Pass vault is permanently blocked.' };
    }
    const userRule = siteRules[host];
    if (userRule === 'block') return { allowed: false, mode: 'blocked', reason: `Blocked by user site shield (${host}).` };
    if (userRule === 'readonly') return { allowed: true, mode: 'readonly', reason: `Read-only mode enabled for ${host}.` };
    return { allowed: true, mode: 'full', reason: '' };
  }

  /**
   * Determine whether a DOM input/control is a password, OTP, or payment secret field.
   * Accepts a plain metadata object so it works in both browser DOM and Node unit tests.
   */
  function isProtectedField(meta = {}) {
    if (!meta || typeof meta !== 'object') return false;
    const type = String(meta.type || '').toLowerCase().trim();
    if (type === 'password') return true;

    const ac = String(meta.autocomplete || '').toLowerCase().trim();
    if (ac) {
      for (const token of ac.split(/\s+/)) {
        if (PROTECTED_AUTOCOMPLETE.has(token) || token.includes('password') || token.startsWith('cc-')) {
          return true;
        }
      }
    }

    const hints = [meta.name, meta.id, meta.placeholder, meta.ariaLabel, meta.label]
      .filter(Boolean)
      .join(' ')
      .replace(/[_-]+/g, ' ');
    if (hints && PROTECTED_FIELD_RE.test(hints)) return true;

    return false;
  }

  /** Check if clicking a control with the given visible label/text requires user confirmation. */
  function isHighImpactAction(label = '', url = '') {
    const text = String(label || '').trim();
    if (!text) return false;
    if (HIGH_IMPACT_LABEL_RE.test(text)) return true;
    // Extra guard on checkout / billing URLs for generic "Confirm" / "Submit Payment" buttons
    if (/checkout|billing|payment|bank/i.test(String(url || '')) && /\b(confirm|submit|pay|transfer)\b/i.test(text)) {
      return true;
    }
    return false;
  }

  root.__jarvisEdgeSafety = {
    BLOCKED_URL_PREFIXES,
    checkUrlAccess,
    isProtectedField,
    isHighImpactAction,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
