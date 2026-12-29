// Runs the real server locally with a stand-in for Claude. No key or cost. Needs Playwright for the page part.
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {readFileSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {build} from '../build.mjs';

const at = p => new URL('../' + p, import.meta.url);
for (const [f, t] of Object.entries(build())) assert.equal(readFileSync(at(f), 'utf8'), t, f + ' is out of date: run npm run build');

const ADMIN = 'test-admin-password-123', seen = [];
let mode = 'ok';
const fake = createServer(async (q, r) => {
  let raw = ''; for await (const c of q) raw += c;
  const b = JSON.parse(raw); seen.push({b, h: q.headers});
  if (mode === 'down') { r.writeHead(400, {'content-type': 'application/json'}); return r.end('{"type":"error","error":{"type":"invalid_request_error","message":"no"}}'); }
  const p = b.messages[0].content, props = b.output_config.format.schema.properties;
  const last = JSON.parse(p.includes("The reader's shelf:\n") ? p.split("The reader's shelf:\n")[1].split('\n\nTheir situation')[0] : p.split('\n').find(l => l.startsWith('[{')));
  const out = props.sorted ? {sorted: last.map(x => ({book_id: x.book_id, category: 'Work'}))}
    : props.ideas ? {ideas: last.map(x => ({book_id: x.book_id, idea: 'Idea from ' + x.title, about: 'About', try_this: 'Try'}))}
    : {use_now: {book_id: last.already_read[0].book_id, concept: 'Ask open questions', why_it_fits: 'It fits.', try_this: 'Ask one.', may_not_fit: 'Sometimes.', chapter_id: null}, read_next: null, new_book: null, message: null};
  r.writeHead(200, {'content-type': 'application/json'});
  r.end(JSON.stringify({id: 'm', type: 'message', role: 'assistant', model: b.model, stop_reason: mode === 'refusal' ? 'refusal' : 'end_turn', content: mode === 'refusal' ? [] : [{type: 'thinking', thinking: '', signature: 'x'}, {type: 'text', text: JSON.stringify(out)}], usage: {input_tokens: 5000, output_tokens: 1000}}));
}).listen(0);
await new Promise(r => fake.once('listening', r));
const dir = mkdtempSync(tmpdir() + '/shelf-'), port = 8900 + Math.floor(Math.random() * 90), base = `http://localhost:${port}`;
const w = spawn('node_modules/.bin/wrangler', ['dev', '--port', port, '--persist-to', dir, '--show-interactive-dev-session=false', '--var', 'ANTHROPIC_API_KEY:test', `ADMIN_KEY:${ADMIN}`, `ANTHROPIC_BASE_URL:http://localhost:${fake.address().port}`, 'QUESTIONS_PER_PERSON:5', 'DOLLARS_PER_PERSON:1', 'DOLLARS_TOTAL:1.6'], {cwd: at(''), env: {...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1'}, detached: true});
let log = ''; w.stdout.on('data', d => log += d); w.stderr.on('data', d => log += d);
let browser;
try {
  for (let i = 0; ; i++) { try { await fetch(base); break; } catch { if (i > 60) throw new Error('server did not start\n' + log); await new Promise(r => setTimeout(r, 300)); } }
  const post = async (p, body = {}, headers = {}) => { const r = await fetch(`${base}/api/${p}`, {method: 'POST', headers, body: JSON.stringify(body)}); return {status: r.status, ...await r.json()}; };
  const admin = (p, b) => post('admin/' + p, b, {'x-admin': ADMIN});
  const shelf = {already_read: [{book_id: 'quit', title: 'Quit', author: 'Annie Duke', secret: 'drop me'}], not_read_yet: [], past_feedback: [], owned_or_suggested: ['Quit']};
  const ask = (code, situation = 'my situation') => post('ask', {shelf, situation}, {'x-invite': code});

  assert.equal((await post('admin/list', {}, {'x-admin': 'wrong'})).status, 401);
  const a = (await admin('create')).made, b = (await admin('create')).made;
  assert.match(a, /^[2-9A-Z]{8}$/);
  assert.equal((await ask('NOPE2345')).status, 401); assert.equal(seen.length, 0);
  assert.equal((await post('ask', {shelf, situation: ' '}, {'x-invite': a})).status, 400);
  const ok = await ask(a.toLowerCase().replace(/(.{4})/, '$1-'));
  assert.equal(ok.result.use_now.book_id, 'quit'); assert.equal(ok.left, 4);
  assert.equal(seen[0].b.fallbacks, 'default'); assert.match(seen[0].h['anthropic-beta'], /server-side-fallback/);
  assert(!JSON.stringify(seen[0].b).includes('drop me'));
  let row = (await admin('list')).codes.find(c => c.code === a);
  assert.deepEqual([row.questions, row.micros], [1, 5000 * 4 + 1000 * 20]);
  mode = 'refusal'; assert.equal((await ask(a)).status, 422); mode = 'down'; assert.equal((await ask(a)).status, 502); mode = 'ok';
  assert.equal((await admin('list')).codes.find(c => c.code === a).questions, 1, 'a failed question is not counted');
  const burst = await Promise.all(Array.from({length: 9}, () => ask(a)));
  assert(burst.filter(x => x.status === 200).length <= 4);
  while ((await ask(a)).status === 200);
  assert.equal((await ask(a)).error, 'limit'); assert.equal((await admin('list')).codes.find(c => c.code === a).questions, 5);
  await admin('active', {code: b, on: false}); assert.equal((await ask(b)).status, 401); await admin('active', {code: b, on: true});
  assert(!JSON.stringify(await admin('list')).includes('situation'));
  const c = (await admin('create')).made;
  console.log('server: ok');

  const {chromium, devices} = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
  browser = await chromium.launch();
  const errors = [], open = async (opts, url) => { const x = await browser.newContext(opts); await x.route('https://fonts.*/**', r => r.abort()); const p = await x.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', e => errors.push('' + e)); p.on('console', m => m.type() === 'error' && /Content Security/.test(m.text()) && errors.push(m.text())); await p.goto(url); return p; };
  const shots = process.env.SHOTS, shot = async (p, n) => shots && p.screenshot({path: `${shots}/${n}.png`});

  const i = await open({...devices['iPhone 13']}, `${base}/#${c}`);
  await i.getByText('Add it to your home screen first').waitFor(); await i.getByText(c.slice(0, 4) + '-' + c.slice(4)).waitFor(); await shot(i, 'iphone');

  const p = await open({viewport: {width: 390, height: 844}, acceptDownloads: true}, `${base}/#${c}`);
  assert.equal(await p.locator('#shelf').isVisible(), false); await shot(p, 'welcome');
  await p.locator('#invite').fill('ZZZZ-ZZZZ'); await p.getByRole('button', {name: 'Start'}).click(); await p.getByText("doesn't work").waitFor();
  await p.locator('#invite').fill(c); await p.getByRole('button', {name: 'Start'}).click();
  await p.locator('#list').fill('Quit, Annie Duke ★3\nCirce, Madeline Miller'); await shot(p, 'empty');
  await p.getByRole('button', {name: 'Add these books'}).click(); await p.getByText('2 added').waitFor();
  await p.locator('#cats button', {hasText: 'Work'}).waitFor();
  await p.getByRole('button', {name: 'Write daily ideas from my books'}).click(); await p.getByText('2 ideas added').waitFor(); assert(await p.locator('#daily').isVisible());
  await p.locator('#situation').fill('PRIVATE-SITUATION'); await p.getByRole('button', {name: 'Find an idea'}).click(); await p.getByText('Use this now').waitFor();
  await p.locator('#answer').getByRole('button', {name: "I'll try this"}).click(); await p.getByText('in 3 days').waitFor(); await shot(p, 'answer');
  await p.getByText('4 questions left').waitFor();
  assert(!(await p.evaluate(() => JSON.stringify(localStorage))).includes('PRIVATE'));
  await p.reload(); await p.locator('#shelf button').nth(1).waitFor(); assert.equal(await p.locator('#welcome').count(), 0);
  await p.locator('#count').click(); await p.getByText('Back up your books').click(); await shot(p, 'backup');
  const [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', {name: 'Save a backup'}).click()]), file = await d.path(), saved = readFileSync(file, 'utf8');
  await p.evaluate(() => navigator.serviceWorker.ready); await p.reload(); await p.waitForTimeout(400);
  await p.context().setOffline(true); await p.reload(); await p.locator('#shelf button').nth(1).waitFor();
  await p.locator('#situation').fill('x'); await p.getByRole('button', {name: 'Find an idea'}).click(); await p.getByText("You're offline").waitFor(); await p.context().setOffline(false);
  await p.locator('#count').click(); await p.getByText('Back up your books').click();
  await p.getByRole('button', {name: 'Erase this device'}).click(); await p.getByRole('button', {name: 'Tap again'}).click(); await p.locator('#invite').waitFor();
  await p.locator('#invite').fill(c); await p.getByRole('button', {name: 'Start'}).click(); await p.locator('#list').waitFor();
  assert.equal(await p.locator('#shelf button').count(), 0);
  await p.getByText('Back up your books').click(); await p.locator('input[type=file]').setInputFiles({name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{}')}); await p.getByText("isn't a Bookshelf backup").waitFor();
  await p.locator('input[type=file]').setInputFiles({name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(saved)}); await p.getByText('Restored 2 books').waitFor(); assert.equal(await p.locator('#shelf button').count(), 2);
  await admin('active', {code: c, on: false}); await p.reload(); await p.locator('#invite').waitFor();

  const m = await open({viewport: {width: 390, height: 844}}, base + '/admin.html');
  await m.locator('#key').fill(ADMIN); await m.getByRole('button', {name: 'Open'}).click(); await m.getByText('Copy invite').first().waitFor();
  await m.getByRole('button', {name: 'New invite'}).click(); await m.getByText('New code').waitFor(); await shot(m, 'admin');
  assert.deepEqual(errors, []);
  console.log('pages: ok');
} catch (e) { console.error(e); console.error(log.slice(-1500)); process.exitCode = 1; }
finally { await browser?.close(); try { process.kill(-w.pid); } catch {} fake.close(); fake.closeAllConnections(); rmSync(dir, {recursive: true, force: true}); }
