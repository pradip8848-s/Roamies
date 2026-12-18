import assert from 'node:assert/strict';
import { captureScope, checkSelection, inspectScreen, monitorFor, screenSummary } from '../tools.mjs';
import { createEdgeBrowserTools, edgeSnapshot, screenText, SCREEN_BLOCK } from '../jarvis_browser_tools.mjs';

const monitors = [-3840, -1920, 0].map((x, i) => ({
  id: i + 1, scale: [1.5, 1.25, 1][i], boundsPx: [x, 0, 1920, 1080],
}));
const app = { id: 44, app: 'Editor', title: 'Build output', bounds: [-2500, 20, 800, 600], boundsPx: [-3750, 30, 1200, 900] };
const other = { ...app, id: 45, title: 'New window', boundsPx: [-2050, 0, 1200, 900] };
assert.equal(monitorFor(app, monitors).id, 1);
assert.equal(monitorFor(other, monitors).id, 2);
assert.equal(monitorFor({ ...app, boundsPx: [0, 20, 300, 400] }, monitors).id, 3);
assert.equal(monitorFor({ bounds: app.bounds }, monitors), null);

const controls = [
  { id: 1, role: 'button', label: 'Retry', bounds: [-2440, 320, 80, 40] },
  { id: 2, role: 'tab', label: 'Output', bounds: [-2490, 25, 80, 30] },
  { id: 3, role: 'input', label: 'API key', value: 'hidden-value', bounds: [-2200, 450, 120, 20] },
];
const lines = [{ x: 0.1, y: 0.2, text: 'Missing source file' }, { x: 0.1, y: 0.5, text: 'RETRY' }];
const summary = screenSummary(app, monitors[0], { controls, texts: ['retry', 'Missing source file', 'OTP: 493720'] }, lines);
assert.match(summary, /monitor 1 \(1.5x\).*bounds \[-2500,20,800,600\].*boundsPx \[-3750,30,1200,900\]/);
assert.match(summary, /2 tab "Output"[\s\S]*Missing source file[\s\S]*1 button "Retry"/);
assert.equal(summary.match(/retry/gi).length, 1);
assert.equal(summary.match(/Missing source file/g).length, 1);
assert.doesNotMatch(summary, /493720|hidden-value/);
assert.doesNotMatch(screenText('API_KEY=abcdefghi OTP 123-987 4111 1111 1111 1111 https://a.test/path?token=leak'), /abcdefghi|123-987|4111|leak/);

let current = app, calls = [], descriptions = 0;
const hands = async (cmd, target) => {
  calls.push([cmd, target]);
  if (cmd === 'front') return current;
  if (cmd === 'windows') return { windows: [current] };
  if (cmd === 'monitors') return { monitors };
  if (cmd === 'locate' && target.startsWith('screen:')) return { monitorId: 1, boundsPx: monitors[0].boundsPx };
  return { window: current, controls, texts: [] };
};
const capture = async target => {
  calls.push(['capture', target]);
  return { lines, describe: async () => { descriptions++; return 'Chart with red bars'; } };
};
const inspect = opts => inspectScreen({ hands, capture, target: 'front', question: '', ...opts });
const visual = await inspect({ question: 'Describe this chart' });
assert.equal(descriptions, 1);
assert.match(visual.text, /Chart with red bars/);
assert.deepEqual(calls.filter(c => c[0] === 'capture'), [['capture', 'window:44']]);
assert.equal((await captureScope(hands, 'screen:all')).spec, 'screen:1');
assert.equal((await captureScope(hands, 'front')).spec, 'window:44');

const blockedAbove = async (cmd, target) => cmd === 'windows'
  ? { windows: [{ ...app, id: 99, title: 'Bitwarden' }, app] } : hands(cmd, target);
await assert.rejects(captureScope(blockedAbove, 'front'), { message: SCREEN_BLOCK });
await assert.rejects(checkSelection(blockedAbove), { message: SCREEN_BLOCK });
await checkSelection(hands);
const dense = await inspect({ hands: async (...args) => ({
  ...await hands(...args), texts: ['A full accessibility tree already explains why this operation failed.'],
}), capture: async () => assert.fail('dense UIA should avoid capture') });
assert.match(dense.text, /full accessibility tree/);
const readable = await inspect({ capture: async () => ({
  lines: [{ text: 'Enough text from local OCR to explain the missing project file without vision.', x: 0, y: 0 }],
  describe: () => assert.fail('OCR already supplied enough text'),
}) });
assert.match(readable.text, /missing project file/);
assert.equal(descriptions, 1);

const tab = { id: 6, title: 'Documentation', url: 'https://example.org/guide?key=hidden' };
const edge = { ...app, app: 'Microsoft Edge', title: tab.title, url: tab.url };
const bridge = {
  status: () => ({ connected: true, activeTab: tab }),
  call: async (cmd, args) => {
    calls.push([cmd, args.tabId]);
    return { tabId: tab.id, url: tab.url, text: 'Page summary containing enough information to avoid any image. OTP 123456',
      elements: [{ ref: 19, tag: 'button', label: 'Download' }] };
  },
};
calls = [];
current = edge;
const rich = await inspect({ bridge });
assert.match(rich.text, /Page summary/);
assert.match(rich.text, /\[19\] button Download/);
assert.doesNotMatch(rich.text, /hidden|123456/);
assert.deepEqual(calls.filter(c => ['capture', 'read_page'].includes(c[0])), [['read_page', 6]]);

let visionCalls = 0;
const shotTool = createEdgeBrowserTools({
  edgeBridge: { ...bridge, call: async () => ({ tabId: tab.id, url: tab.url, dataUrl: 'data:image/jpeg;base64,YWJj' }) },
  visionBridge: {
    inspect: () => assert.fail('screen pixels must never use the general vision router'),
    inspectScreen: async () => { visionCalls++; return 'Chart OCR verification code 334455'; },
  },
}).find(t => t.name === 'edge_screenshot');
const shot = await shotTool.execute({});
assert.equal(visionCalls, 1);
assert.match(shot, /Chart OCR/);
assert.doesNotMatch(shot, /334455|YWJj/);

// A focus switch replaces all layers, including control ids, before returning a snapshot.
current = app;
const refreshed = await inspect({ hands: async (cmd, target) => {
  const res = await hands(cmd, target);
  if (cmd === 'ui' && current === app) current = other;
  return res;
}, capture: async () => ({ lines, describe: async () => '' }) });
assert.equal(refreshed.win.id, 45);
assert.equal(refreshed.monitorId, 2);
assert.doesNotMatch(refreshed.text, /Build output/);

for (const title of ['CommBank', 'NetBank', 'ANZ', 'Westpac', 'NAB', 'myGov', 'ATO', 'Bitwarden', '1Password']) {
  current = { ...app, title };
  calls = [];
  await assert.rejects(inspect({}), { message: SCREEN_BLOCK });
  await assert.rejects(captureScope(hands, 'screen:1'), { message: SCREEN_BLOCK });
  assert.ok(!calls.some(([cmd]) => ['ui', 'read_page', 'capture'].includes(cmd)));
}
current = edge;
for (const url of ['https://www.commbank.com.au./', 'https://my.gov.au', 'https://ato.gov.au', 'https://vault.bitwarden.com']) {
  calls = [];
  const denied = { ...bridge, status: () => ({ connected: true, activeTab: { ...tab, url } }) };
  await assert.rejects(inspect({ bridge: denied }), { message: SCREEN_BLOCK });
  for (const tool of createEdgeBrowserTools({ edgeBridge: denied }).filter(t => ['edge_read_page', 'edge_screenshot'].includes(t.name))) {
    await assert.rejects(tool.execute({}), { message: SCREEN_BLOCK });
  }
  assert.ok(!calls.some(([cmd]) => ['ui', 'read_page', 'capture', 'screenshot'].includes(cmd)));
}
await assert.rejects(edgeSnapshot({ ...bridge, call: async () => ({ url: 'https://my.gov.au', text: 'protected' }) }, tab.url), { message: SCREEN_BLOCK });
console.log('Build 12 screen inspection, mixed DPI, OCR fusion, Edge, focus and privacy tests: passed');
