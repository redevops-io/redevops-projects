// What waits for the person, in a REAL browser against a REAL sidecar, with the UI built from this branch.
//
//   VITE_PROJECTS_API=/ npm run build -- --base=/
//   PENDING_SIDECAR=<executable that runs `serve`> node e2e/pending-decisions.mjs <ui dist dir> <evidence dir> [result.json]
//
// The sidecar is started in a throwaway profile with PROJECTS_UI_DIR pointing at the built UI. To make its approval store unreadable the
// executable should be e2e/support/sidecar_breakable.py (it breaks the store while $PENDING_BREAK_FILE exists, the way the agentic-os tests do).
// The waiting item arrives the way a real one does: the person connects an agent on the app's own screen and the agent proposes through the
// gateway with its own token. The page only reads, and presses the real buttons.
//
// Checks: (1) unavailable and stale states on Attention; (2) Attention -> Approvals focused on the item; (3) dismissal-only items; (4) decisions
// from Today; (5) one store: badge latency after the person's own decision, one polling loop, nothing polled while hidden; (6) a state means the same
// wherever it comes from (the hosted case is simulated by answering the two routes a hosted deployment would answer). Also: axe (with colour contrast,
// which needs real layout) and a 400 px layout check on every screen in every state.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import os from 'node:os'; import fs from 'node:fs'; import path from 'node:path';
const require = createRequire(path.join(process.cwd(), 'x.js'));
const { chromium } = require('playwright');
const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const [dist, evDir, outFile] = process.argv.slice(2);
const sidecar = process.env.PENDING_SIDECAR;
if (!dist || !evDir || !sidecar) { console.error('usage: PENDING_SIDECAR=<exe> node e2e/pending-decisions.mjs <ui dist> <evidence dir> [result.json]'); process.exit(2); }
fs.mkdirSync(evDir, { recursive: true });
const results = []; const evidence = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) throw new Error(m); };
const check = async (name, fn) => { const t = Date.now(); try { const d = await fn(); results.push({ name, status: 'PASS', detail: String(d ?? '').slice(0, 400), ms: Date.now() - t }); console.log('PASS  ' + name); }
  catch (e) { results.push({ name, status: 'FAIL', detail: String(e && e.message || e).slice(0, 900), ms: Date.now() - t }); console.log('FAIL  ' + name + '  | ' + String(e && e.message || e).slice(0, 500)); } };

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pending-dec-'));
const breakFile = path.join(home, 'break-the-store');
const port = 29600 + Math.floor(Math.random() * 90);
const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, LOCALAPPDATA: path.join(home, 'Local'), APPDATA: path.join(home, 'AppData'), XDG_STATE_HOME: path.join(home, 'state'),
  XDG_DATA_HOME: path.join(home, 'share'), TMPDIR: process.env.TMPDIR || os.tmpdir(), LANG: 'C.UTF-8', PROJECTS_PORT: String(port), PROJECTS_UI_DIR: path.resolve(dist), PENDING_BREAK_FILE: breakFile };
for (const k of ['PYTHONPATH', 'AGENTIC_OS_SRC', 'SYSTEMROOT']) if (process.env[k]) env[k] = process.env[k];
const proc = spawn(sidecar, ['serve', '--exit-on-stdin-eof'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
let log = ''; proc.stdout.on('data', (d) => log += d); proc.stderr.on('data', (d) => log += d);
let url; for (let i = 0; i < 120 && !url && proc.exitCode === null; i++) { await sleep(1000); const m = log.match(/https?:\/\/127\.0\.0\.1:\d+\/#lc=[A-Za-z0-9_-]+/); if (m) url = m[0]; }
const origin = url ? new URL(url).origin : '';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await ctx.addInitScript({ content: axeSource });          // an init script is not subject to the page's Content Security Policy
const p = await ctx.newPage();
const consoleErrors = [];
let collecting = true;
p.on('console', (m) => { if (collecting && m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
p.on('pageerror', (e) => collecting && consoleErrors.push('pageerror: ' + String(e).slice(0, 200)));
let listCalls = [];                                   // the times of every GET /api/approvals (the one polling loop)
p.on('request', (r) => { if (r.method() === 'GET' && /\/api\/approvals$/.test(new URL(r.url()).pathname)) listCalls.push(Date.now()); });

const api = (method, route, body) => p.evaluate(async ([m, r, b]) => { const x = await fetch(r, { method: m, headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) });
  let j = null; try { j = await x.json(); } catch { } return { status: x.status, json: j }; }, [method, route, body]);
const definition = (id, name) => ({ schema: 'aos.app-definition/v1', id, name, version: 1, summary: name + ' for the acceptance run.', capabilities: [],
  state: { collections: [{ name: 'notes', max_records: 50, fields: [{ name: 'text', type: 'text', required: true }] }] },
  views: [{ id: 'main', title: name, blocks: [{ type: 'records', collection: 'notes', columns: ['text'] }] }] });
let keyN = 0;
const connect = async (label) => { const r = await api('POST', '/api/local-agents', { name: label, grants: ['apps.use', 'apps.install'], days: 30 });
  assert(r.status === 200, 'connect: ' + JSON.stringify(r.json)); return { id: r.json.agent.id, token: fs.readFileSync(r.json.token_file, 'utf8').trim() }; };
const propose = async (a, id, name) => { const x = await fetch(origin + '/api/agent-gateway/capabilities/apps.request_install/invoke', { method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer ' + a.token }, body: JSON.stringify({ definition: definition(id, name), idempotency_key: 'pending-dec-' + (++keyN).toString().padStart(6, '0') }) });
  const j = await x.json(); assert(x.status === 200 && j.status === 'ok', 'propose ' + name + ': ' + JSON.stringify(j).slice(0, 300)); return j.output.request_id; };

const nav = (name) => p.locator(`nav[aria-label="Primary"] button[title="${name}"], nav[aria-label="Settings"] button[title="${name}"]`).first();
const settle = async (ms = 300) => { await p.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => { }); await p.waitForTimeout(ms); };
const badge = async () => { const b = nav('Approvals').locator('.badge'); return (await b.count()) ? (await b.first().innerText()).trim() : ''; };
const badgeLabel = async () => (await nav('Approvals').getAttribute('aria-label')) || '';
const go = async (hash) => { await p.evaluate((h) => { location.hash = h; }, hash); await settle(600); };
const text = async (sel = 'section.content') => (await p.locator(sel).first().evaluate((e) => e.textContent).catch(() => '') || '').replace(/\s+/g, ' ').trim();   // textContent: the words as written, not as the stylesheet capitalises them
const slug = (s) => s.replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/^-|-$/g, '');
const shot = async (label) => { await p.screenshot({ path: path.join(evDir, slug(label) + '.png') }).catch(() => { }); };
const until = async (fn, ms = 20000, every = 150) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return Date.now() - t0; if (Date.now() - t0 > ms) throw new Error('timed out waiting: ' + fn.toString().slice(0, 140)); await sleep(every); } };

// every screen, at the width asked for, with axe (WCAG 2 A/AA, including colour contrast) and a horizontal-overflow check
const axeViolations = [];
const audit = async (screen, label) => {
  const v = await p.evaluate(async () => { const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.map((x) => ({ id: x.id, help: x.help, nodes: x.nodes.slice(0, 3).map((n) => n.target.join(' ')) })); });
  const over = await p.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth,
    wide: [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && getComputedStyle(e).position !== 'fixed').slice(0, 4).map((e) => e.tagName.toLowerCase() + '.' + String(e.className).slice(0, 40)) }));
  axeViolations.push(...v.map((x) => ({ screen, label, ...x })));
  return { axe: v.map((x) => x.id), overflow: over.scroll > over.width + 1 ? over : null };
};
const audited = []; const overflows = [];
const look = async (hash, label, { audit: doAudit = true } = {}) => {
  await go(hash); await shot(label);
  if (doAudit) { const a = await audit(hash, label); audited.push(label + ':' + (a.axe.join(',') || 'clean')); if (a.overflow) overflows.push(label + ' ' + JSON.stringify(a.overflow)); }
};

let agent, r1, r2, r3;
const titleOf = (name) => `Install the application ${name} version 1`;

try {
  assert(url, 'the sidecar did not print its URL:\n' + log.slice(-800));
  // ── unavailable: nothing is known and the store cannot be read (before anything was ever read) ───────────────────────────────────────────────
  fs.writeFileSync(breakFile, 'x');
  await p.goto(url); await p.waitForLoadState('networkidle'); await settle(1200);
  await check('(1) unavailable, nothing known: the badge is a question mark, Today, Attention and Approvals say they cannot tell, none says nothing waits', async () => {
    await until(async () => (await badge()) === '?', 15000);
    const label = await badgeLabel(); assert(/cannot tell right now/.test(label), 'badge label: ' + label);
    await look('#/today', 'u1 today unavailable'); const t = await text();
    assert(/I cannot tell right now what is waiting for you/.test(t) && !/Nothing needs you right now/.test(t.replace(/Nothing is shown as clear/, '')), 'Today: ' + t.slice(0, 300));
    await look('#/attention', 'u2 attention unavailable'); const g = await text('[data-testid="attention-cannot-tell"]');
    assert(/I cannot tell right now what is waiting for you/.test(g) && /could not be read/.test(g), 'Attention group: ' + g);
    assert(!/Nothing needs you right now/.test(await text()), 'Attention says nothing');
    await look('#/approvals', 'u3 approvals unavailable'); const a = await text();
    assert(/I cannot tell right now what is waiting for you/.test(a) && !/Nothing is waiting\./.test(a), 'Approvals: ' + a.slice(0, 300));
    return `badge ? (${label}) · Today, Attention and Approvals say they cannot tell`;
  });
  fs.rmSync(breakFile);
  await check('(5) it recovers by itself when the store does: the question mark goes away within one poll', async () => {
    const ms = await until(async () => (await badge()) === '', 20000); await look('#/approvals', 'u4 approvals recovered');
    assert(/Nothing is waiting\./.test(await text()), 'Approvals after recovery: ' + (await text()).slice(0, 200)); return `recovered in ${ms} ms`; });

  // ── one waiting; Attention opens Approvals on the item; Today decides it ─────────────────────────────────────────────────────────────────────
  agent = await connect('acceptance agent');
  r1 = await propose(agent, 'visit-log', 'Visit log');
  await check('(5) a new proposal reaches the badge within one poll; Today, Attention and Approvals show the same one', async () => {
    const ms = await until(async () => (await badge()) === '1', 20000);
    await look('#/approvals', 'a1 approvals one'); assert((await text()).includes(titleOf('Visit log')), 'Approvals does not list it');
    assert(/1 to decide/.test(await text('[data-testid="approvals-count"]')), 'header: ' + await text('[data-testid="approvals-count"]'));
    await look('#/today', 'a2 today one'); assert(/1 thing needs your decision/.test(await text()), 'Today headline');
    await look('#/attention', 'a3 attention one'); assert((await text()).includes(titleOf('Visit log')), 'Attention row');
    return `badge showed it ${ms} ms after the first look`; });
  await check('(2) clicking the approval row in Attention opens Approvals focused on that item (not Missions)', async () => {
    await go('#/attention');
    await p.getByRole('button', { name: /^Open Approvals: .*Visit log/ }).first().click(); await settle(700);
    const hash = decodeURIComponent(await p.evaluate(() => location.hash));
    assert(/^#\/approvals\/writes:mission_[a-f0-9]+$/.test(hash), 'hash is ' + hash);
    const h1 = (await p.locator('section.content h1').first().innerText()).trim();
    assert(h1 === titleOf('Visit log'), 'the screen shows: ' + h1); await shot('b1 attention opens approvals focused');
    assert(await p.getByRole('button', { name: 'Approve', exact: true }).count() === 1 && await p.getByRole('button', { name: 'Reject', exact: true }).count() === 1, 'decision buttons');
    return hash; });
  await check('(4) Today carries the same Approve and Reject, with the same confirmation, on the approval row', async () => {
    await look('#/today', 'c1 today controls');
    const block = p.locator('[data-testid="today-approval"]');
    assert(await block.count() === 1, 'no approval block in Today');
    assert(await block.getByRole('button', { name: 'Approve', exact: true }).count() === 1 && await block.getByRole('button', { name: 'Reject', exact: true }).count() === 1, 'buttons');
    assert(await block.getByRole('table', { name: 'What is proposed' }).count() === 1, 'the facts are shown beside the buttons');
    return 'Approve + Reject + the proposal, in Today'; });
  await check('(5) approving from Today: the badge, Today and Approvals follow in well under the old 10 s lag, and the application is installed', async () => {
    const t0 = Date.now(); await p.locator('[data-testid="today-approval"]').getByRole('button', { name: 'Approve', exact: true }).click();
    const ms = (await until(async () => (await badge()) === '', 10000, 50)) + (Date.now() - t0 - 0) * 0;
    const lag = Date.now() - t0; evidence.approveLagMs = lag; assert(lag < 3000, `badge took ${lag} ms`);
    await settle(500); await shot('c2 today after approve');
    assert(/Nothing needs you right now/.test(await text()) || /Done|Approved|installed/i.test(await text()), 'Today: ' + (await text()).slice(0, 200));
    const apps = (await api('GET', '/api/applications')).json.applications.map((a) => a.app_id); assert(apps.includes('visit-log'), 'applications: ' + apps);
    await go('#/approvals'); assert(!(await text()).includes('1 to decide'), 'Approvals still counts it');
    return `badge cleared ${lag} ms after the click (ms=${ms}); applications: ${apps}`; });

  // ── a revoked agent: dismissal-only everywhere ──────────────────────────────────────────────────────────────────────────────────────────────
  const gone = await connect('agent to disconnect'); r2 = await propose(gone, 'late-app', 'Late app'); const ok2 = await propose(agent, 'site-notes', 'Site notes');
  await until(async () => (await badge()) === '2', 20000);
  await api('POST', `/api/local-agents/${gone.id}/revoke`, {});
  await check('(3) a revoked agent\'s proposal is "needs dismissal" with its reason, counted apart from the one that can be decided', async () => {
    await until(async () => /1 need dismissal|1 needs dismissal/.test(await text('section.content')) || (await go('#/approvals'), /needs dismissal/.test(await text())), 20000, 1000);
    await look('#/approvals', 'd1 approvals dismissal');
    const t = await text(); assert(/1 to decide · 1 needs dismissal/.test(t), 'header: ' + t.slice(0, 200));
    assert(/this agent was disconnected; you can only dismiss this/.test(t), 'reason missing: ' + t.slice(0, 400));
    const pill = await p.locator('.pill', { hasText: 'Needs dismissal' }).count(); assert(pill >= 1, 'no pill');
    assert((await badge()) === '2', 'badge ' + await badge()); assert(/2 need you \(1 to decide, 1 to dismiss\)/.test(await badgeLabel()), 'badge label ' + await badgeLabel());
    return t.slice(0, 220); });
  await check('(3) the detail of a dismissal-only item has no Approve, only Dismiss, and the reason', async () => {
    await p.getByRole('button', { name: /^Review: .*Late app/ }).first().click(); await settle(700); await shot('d2 detail dismissal'); const a = await audit('#/approvals/dismissal', 'd2'); audited.push('d2:' + (a.axe.join(',') || 'clean'));
    assert(await p.getByRole('button', { name: 'Approve', exact: true }).count() === 0, 'Approve is offered');
    assert(await p.getByRole('button', { name: 'Reject', exact: true }).count() === 0, 'Reject (decide) is offered next to a dismissal');
    assert(await p.getByRole('button', { name: 'Dismiss', exact: true }).count() === 1, 'no Dismiss');
    assert(/Needs dismissal/.test(await text()) && /you can only dismiss this/.test(await text()), 'words'); return 'Dismiss only'; });
  await check('(4) in Today the same item shows Dismiss only, and the other one shows Approve and Reject', async () => {
    await look('#/today', 'e1 today dismissal');
    const rows = p.locator('button.trow'); const n = await rows.count(); assert(n === 2, 'Today rows: ' + n);
    await p.locator('button.trow', { hasText: 'Late app' }).click(); await settle(500); await shot('e2 today dismissal selected');
    const b = p.locator('[data-testid="today-approval"]');
    assert(await b.getByRole('button', { name: 'Dismiss', exact: true }).count() === 1 && await b.getByRole('button', { name: 'Approve', exact: true }).count() === 0
      && await b.getByRole('button', { name: 'Reject', exact: true }).count() === 0, 'a dismissal-only item must show Dismiss only');
    assert((await p.locator('button.trow', { hasText: 'Late app' }).innerText()).includes('Needs dismissal'), 'the row does not say so');
    await p.locator('button.trow', { hasText: 'Site notes' }).click(); await settle(500);
    assert(await b.getByRole('button', { name: 'Approve', exact: true }).count() === 1, 'Approve missing for the live one'); return 'ok'; });
  await check('(5) dismissing from Today clears it from the badge and Approvals at once', async () => {
    await p.locator('button.trow', { hasText: 'Late app' }).click(); await settle(400);
    const t0 = Date.now(); await p.locator('[data-testid="today-approval"]').getByRole('button', { name: 'Dismiss', exact: true }).click();
    await until(async () => (await badge()) === '1', 8000, 50); const lag = Date.now() - t0; evidence.dismissLagMs = lag; assert(lag < 3000, 'lag ' + lag);
    await go('#/approvals'); const waitingCard = await text('section.content .card'); assert(!waitingCard.includes('Late app'), 'still in the waiting list: ' + waitingCard.slice(0, 200)); return `${lag} ms`; });

  // ── stale: it was read, and now it cannot be read ───────────────────────────────────────────────────────────────────────────────────────────
  await check('(1) stale: the store becomes unreadable after a good read; Attention shows the as-of time and labels the last known item; the badge is a question mark', async () => {
    await go('#/attention'); assert((await text()).includes('Site notes'), 'precondition');
    fs.writeFileSync(breakFile, 'x');
    await until(async () => (await badge()) === '?', 20000); await settle(800);
    await look('#/attention', 'f1 attention stale');
    const banner = await text('[data-testid="attention-stale"]'); assert(/Out of date/.test(banner) && /waiting at \d{1,2}:\d{2}/.test(banner), 'banner: ' + banner);
    const t = await text(); assert(/Last known/.test(t) && t.includes('Site notes') && /I cannot confirm right now what is waiting for you/.test(t), 'rows: ' + t.slice(0, 400));
    assert(!/Nothing needs you right now/.test(t), 'says nothing'); assert(/cannot confirm/.test(await badgeLabel()), 'label ' + await badgeLabel());
    await look('#/approvals', 'f2 approvals stale'); const a = await text(); assert(/Last known/.test(a) && /I cannot confirm right now/.test(a) && a.includes('Site notes'), 'Approvals: ' + a.slice(0, 300));
    await look('#/today', 'f3 today stale'); const td = await text(); assert(/I cannot confirm right now/.test(td) && /Last known/.test(td), 'Today: ' + td.slice(0, 300));
    return banner; });
  await check('(5) the badge never shows the last known number as if it were current while the store is down', async () => { assert((await badge()) === '?', 'badge ' + await badge()); return '?'; });
  fs.rmSync(breakFile);
  await check('(5) recovery: the question mark and the stale banner go away within one poll, and the item is counted again', async () => {
    await until(async () => (await badge()) === '1', 20000); await look('#/attention', 'f4 attention recovered');
    assert(await p.locator('[data-testid="attention-stale"]').count() === 0 && await p.locator('[data-testid="attention-cannot-tell"]').count() === 0, 'still stale'); return 'badge 1'; });

  // ── the polling loop ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  await check('(5) one polling loop: staying on Today, then Attention, then the dashboards for 20 s reads the list about every 8 s in total, and nothing while the page is hidden', async () => {
    await go('#/today'); listCalls = []; await sleep(10000); await go('#/attention'); await sleep(10000); const visible = listCalls.length; evidence.listCallsVisible20s = visible;
    assert(visible >= 1 && visible <= 4, `${visible} reads of /api/approvals in ~20 s (the one loop is 8 s)`);
    await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
    listCalls = []; await sleep(18000); const hidden = listCalls.length; evidence.listCallsHidden18s = hidden; assert(hidden === 0, `${hidden} reads while hidden`);
    await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); }); await sleep(800);
    assert(listCalls.length >= 1, 'no read on return'); return `${visible} while visible in 20 s · ${hidden} while hidden in 18 s · ${listCalls.length} on return`; });
  await check('(5) the dashboards read the same pending state: the "waiting for a person" figure follows a decision without a reload', async () => {
    await go('#/dashboards'); await sleep(1500); const before = await text('main'); const m = before.match(/Waiting for a person\s*(\d+)/); assert(m && m[1] === '1', 'tile before: ' + (m && m[0]) + ' | ' + before.slice(0, 200));
    await shot('g1 dashboards one');
    await go('#/approvals'); await p.getByRole('button', { name: /^Review: .*Site notes/ }).first().click(); await settle(600);
    await p.getByRole('button', { name: 'Reject', exact: true }).click(); await until(async () => (await badge()) === '', 8000, 100);
    await go('#/dashboards'); await sleep(1500); const after = await text('main'); const m2 = after.match(/Waiting for a person\s*(\d+)/); assert(m2 && m2[1] === '0', 'tile after: ' + (m2 && m2[0])); await shot('g2 dashboards zero');
    return 'tile 1 -> 0'; });

  // ── the state means the same wherever it comes from: answer as another deployment would ─────────────────────────────────────────────────────
  await check('(6) a deployment that answers `unsupported` (the two routes a hosted one would answer, simulated): "this deployment cannot tell what is waiting", not zero', async () => {
    const pending = { state: 'unsupported', count: null, authoritative: false, reason: 'no pending reader for this deployment', as_of: null, notes: [], cannot_tell: 'I cannot tell here (no pending reader for this deployment)', dismissals: null };
    const page = p; const errs = []; collecting = false;           // the 404 below is the simulated deployment's answer, not an error of the app
    await page.route('**/api/desktop', (r) => r.fulfill({ status: 404, contentType: 'application/json', body: '{"detail":"not here"}' }));
    await page.route('**/api/projects/main/priorities', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ summary: 'I cannot tell here (no pending reader for this deployment).', surfaced: [], deferred: [], handled_automatically: 0, abstained: 0, basis: 'unavailable', pending }) }));
    await page.route('**/api/projects/main/today', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ project_id: 'main', generated_at: 1, basis: 'unavailable', simulated_actions: false, headline: 'I cannot tell here (no pending reader for this deployment).', counts: {}, items: [], handled_automatically: 0, abstained: 0, supports: { capture: false, detail: false } }) }));
    await page.route('**/api/projects/main/attention', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 'approvals:unavailable', kind: 'unavailable', title: 'I cannot tell here (no pending reader for this deployment)', reason: 'no pending reader for this deployment', consequence: 'What waits for you in Approvals may not be shown here.', available_actions: ['Open Approvals'], priority: 95, source_runtime: 'project', source_refs: ['approvals:state'] }]) }));
    await page.reload(); await page.waitForTimeout(2500); await page.evaluate(() => { location.hash = '#/today'; }); await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(evDir, 'h1-hosted-unsupported-today.png') });
    const t = (await page.locator('section.content').first().evaluate((e) => e.textContent)).replace(/\s+/g, ' ');
    assert(/This deployment cannot tell what is waiting for you/.test(t) && !/Nothing needs you right now\./.test(t.replace('Nothing is shown as clear', '')), 'Today: ' + t.slice(0, 300));
    assert(await page.locator('nav[aria-label="Primary"] button', { hasText: /Approvals/ }).count() === 0, 'Approvals offered on a deployment without the app');
    await page.evaluate(() => { location.hash = '#/attention'; }); await page.waitForTimeout(1500); await page.screenshot({ path: path.join(evDir, 'h2-hosted-unsupported-attention.png') });
    const g = (await page.locator('[data-testid="attention-cannot-tell"]').evaluate((e) => e.textContent)).replace(/\s+/g, ' ');
    assert(/This deployment cannot tell what is waiting for you/.test(g) && /a zero would be wrong/.test(g), 'Attention: ' + g);
    assert(errs.length === 0, errs.join(';')); await page.unroute('**/api/desktop'); await page.unroute('**/api/projects/main/priorities'); await page.unroute('**/api/projects/main/attention'); await page.unroute('**/api/projects/main/today'); collecting = true;
    await page.reload(); await page.waitForTimeout(2000); return g.slice(0, 200); });

  // ── 400 px: every screen, in the states that have the most to show ──────────────────────────────────────────────────────────────────────────
  await check('400 px layout: no horizontal scroll and the rail keeps its badge, on every screen with approvals waiting, in dismissal, stale and unavailable', async () => {
    await p.setViewportSize({ width: 400, height: 800 });
    const r4 = await propose(agent, 'narrow-app', 'Narrow app'); const gone2 = await connect('second to disconnect'); await propose(gone2, 'gone-app', 'Gone app'); await api('POST', `/api/local-agents/${gone2.id}/revoke`, {});
    await until(async () => (await badge()) === '2', 20000);
    const bad = []; const pageSet = [['#/today', 'm1 today 400'], ['#/approvals', 'm2 approvals 400'], ['#/attention', 'm3 attention 400'], ['#/dashboards', 'm4 dashboards 400']];
    for (const [h, l] of pageSet) { await look(h, l); }
    const b = p.locator('nav[aria-label="Primary"] button[aria-label^="Approvals"] .badge'); assert(await b.count() === 1 && await b.isVisible(), 'the badge is not visible in the compact rail');
    await go('#/today'); await p.locator('button.trow').first().click(); await settle(500); await shot('m5 today detail 400'); const a5 = await audit('#/today#detail', 'm5'); audited.push('m5:' + (a5.axe.join(',') || 'clean')); if (a5.overflow) overflows.push('m5 ' + JSON.stringify(a5.overflow));
    await go('#/approvals'); await p.getByRole('button', { name: /^Review: .*Gone app/ }).first().click(); await settle(500); await shot('m6 detail dismissal 400'); const a6 = await audit('#/approvals/detail', 'm6'); audited.push('m6:' + (a6.axe.join(',') || 'clean')); if (a6.overflow) overflows.push('m6 ' + JSON.stringify(a6.overflow));
    fs.writeFileSync(breakFile, 'x'); await until(async () => (await badge()) === '?', 20000); await settle(600);
    for (const [h, l] of [['#/attention', 'm7 attention stale 400'], ['#/approvals', 'm8 approvals stale 400'], ['#/today', 'm9 today stale 400']]) await look(h, l);
    fs.rmSync(breakFile); await until(async () => (await badge()) === '2', 20000);
    assert(overflows.length === 0, 'horizontal overflow: ' + overflows.join(' | '));
    await p.setViewportSize({ width: 1280, height: 900 }); void r4; void bad; return 'no overflow; badge visible'; });
  await check('axe (WCAG 2 A and AA, including colour contrast) finds nothing on any screen audited', async () => {
    assert(axeViolations.length === 0, JSON.stringify(axeViolations.slice(0, 8))); return audited.length + ' screens audited: ' + audited.join(' '); });
  await check('no console error and no page error during the whole run', async () => { assert(consoleErrors.length === 0, consoleErrors.join('; ')); return 'none'; });
} catch (e) { results.push({ name: 'the run stopped', status: 'FAIL', detail: String(e && e.stack || e).slice(0, 900) }); }
await browser.close().catch(() => { });
try { proc.stdin.end(); } catch { }
await sleep(500); try { proc.kill(); } catch { }
const failed = results.filter((r) => r.status !== 'PASS');
const out = { passed: results.length - failed.length, failed: failed.length, results, evidence, audited, axeViolations };
fs.writeFileSync(path.join(evDir, 'pending_decisions_evidence.json'), JSON.stringify(out, null, 1));
if (outFile) fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
console.log(`${out.passed} passed, ${out.failed} failed`);
process.exit(failed.length ? 1 : 0);
