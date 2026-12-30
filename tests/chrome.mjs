// Drives the installed Chrome/Chromium with WebGL enabled, no packages needed.
import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const findChrome = () => {
  const candidates = [
    join(homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  try {
    return execSync('which google-chrome chromium chromium-browser', { encoding: 'utf8' }).trim().split('\n')[0];
  } catch {
    return 'google-chrome';
  }
};

const S = process.argv[2] || mkdtempSync(join(tmpdir(), 'tir-test-'));
const PORT = process.argv[3] || '9377';
const dir = mkdtempSync(join(S, 'chrome-'));
const ch = spawn(
  findChrome(),
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--use-gl=angle',
    '--use-angle=swiftshader-webgl',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + dir,
    'about:blank',
  ],
  { stdio: 'ignore' }
);

const sleep = ms => new Promise(r => setTimeout(r, ms));
let tabs;
for (let i = 0; i < 60; i++) {
  try {
    tabs = await (await fetch('http://127.0.0.1:' + PORT + '/json')).json();
    if (tabs.find(t => t.type === 'page')) break;
  } catch {}
  await sleep(200);
}
const ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise(r => (ws.onopen = r));
let id = 0;
const wait = new Map();
const log = [];
let bytes = 0;

ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id) {
    wait.get(m.id)?.(m.result ?? m.error);
    wait.delete(m.id);
    return;
  }
  if (m.method === 'Runtime.exceptionThrown')
    log.push('EXC ' + m.params.exceptionDetails.text + ' ' + (m.params.exceptionDetails.exception?.description || ''));
  if (m.method === 'Log.entryAdded')
    log.push(m.params.entry.level + ' ' + m.params.entry.text + ' ' + (m.params.entry.url || ''));
  if (m.method === 'Network.loadingFinished') bytes += m.params.encodedDataLength;
  if (m.method === 'Fetch.requestPaused') handler(m.params);
};

export const send = (method, params = {}) =>
  new Promise(r => {
    wait.set(++id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
let handler = p => send('Fetch.continueRequest', { requestId: p.requestId });
export const onFetch = f => (handler = f);
for (const d of ['Page', 'Runtime', 'Network', 'Log']) await send(d + '.enable');
await send('Network.setCacheDisabled', { cacheDisabled: true });

export const size = (w, h) =>
  send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 700 });
export const reduce = on =>
  send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }] });
const TEST_PORT = process.env.TEST_PORT || '8123';
export const go = async (u, ms = 1500) => {
  bytes = 0;
  await send('Page.navigate', { url: u.startsWith('http') ? u : `http://127.0.0.1:${TEST_PORT}/` + u });
  await sleep(ms);
  return bytes;
};
export const js = async x => {
  const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
  return r.result?.value ?? r.exceptionDetails?.text;
};
export const shot = async (n, full) => {
  let clip;
  if (full) {
    const h = await js('document.documentElement.scrollHeight');
    const w = await js('innerWidth');
    clip = { x: 0, y: 0, width: w, height: h, scale: 1 };
  }
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !!full, clip });
  writeFileSync(join(S, n + '.png'), Buffer.from(r.data, 'base64'));
};
export const getBytes = () => bytes;
export { sleep, log };
export const done = () => {
  ch.kill();
  process.exit(0);
};
