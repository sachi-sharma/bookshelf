import Anthropic from '@anthropic-ai/sdk';
import {PROMPTS, CATEGORIES} from './prompts.js';
export {Ledger} from './ledger.js';

const MODEL = 'claude-opus-5-6';
const PRICE = {[MODEL]: [4, 20]}, DEARER = [10, 50]; // dollars per million tokens, in and out. A fallback model is counted at the higher price
const SAY = {
  bad_code: "That invite code doesn't work. Check it, or ask the person who invited you.",
  limit: "You've used this month's questions. They start again on the 1st.",
  closed: 'The app has reached its limit for this month. It starts again on the 1st.',
  bad_request: "That didn't go through. Please try again.",
  too_big: 'Your shelf is too big to send in one go.',
  busy: 'Claude is busy right now. Please try again in a minute.',
  refused: 'Claude declined this one. Try describing it differently.',
  failed: "Claude couldn't answer. Please try again.",
};

const S = {type: 'string'}, maybe = x => ({anyOf: [x, {type: 'null'}]});
const thing = props => ({type: 'object', properties: props, required: Object.keys(props), additionalProperties: false});
const pick = thing({book_id: S, concept: S, why_it_fits: S, try_this: S, may_not_fit: S, chapter_id: maybe(S)});
const KINDS = {
  ask: {questions: 1, max: 6000, effort: 'medium', clean: cleanAsk,
    schema: thing({use_now: maybe(pick), read_next: maybe(pick), new_book: maybe(thing({title: S, author: S, about: S, why_it_fits: S, how_to_start: S, may_not_fit: S})), message: maybe(S)})},
  daily: {questions: 0, max: 8000, effort: 'medium', clean: d => ({books: books(d.books, 10)}),
    schema: thing({ideas: {type: 'array', items: thing({book_id: S, idea: S, about: S, try_this: S})}})},
  sort: {questions: 0, max: 6000, effort: 'low', clean: d => ({books: books(d.books, 100)}),
    schema: thing({sorted: {type: 'array', items: thing({book_id: S, category: {type: 'string', enum: CATEGORIES}})}}),
    note: '\n\nReply as {"sorted": [{"book_id": string, "category": string}]}.',
    result: r => Object.fromEntries(r.sorted.map(x => [x.book_id, x.category]))},
};

// Pass on only the fields the app sends, and no more of them than it needs
const text = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
const list = (v, n) => Array.isArray(v) ? v.slice(0, n).filter(x => x && typeof x === 'object') : [];
function books(v, n) {
  return list(v, n).map(b => ({book_id: text(b.book_id, 100), title: text(b.title, 300), author: text(b.author, 200),
    ...(Number.isInteger(b.reader_rating) && {reader_rating: b.reader_rating}),
    ...(b.chapters && {chapters: list(b.chapters, 200).map(c => ({chapter_id: text(c.chapter_id, 10), title: text(c.title, 200)}))})})).filter(b => b.book_id && b.title);
}
function cleanAsk(d) {
  const s = d.shelf || {}, situation = text(d.situation, 5000).trim();
  return situation && {situation, shelf: {already_read: books(s.already_read, 2000), not_read_yet: books(s.not_read_yet, 2000),
    past_feedback: list(s.past_feedback, 200).map(f => ({book_id: text(f.book_id, 100), concept: text(f.concept, 200), helped: f.helped === true, ...(f.what_happened && {what_happened: text(f.what_happened, 1000)})})),
    owned_or_suggested: (Array.isArray(s.owned_or_suggested) ? s.owned_or_suggested : []).slice(0, 4000).map(t => text(t, 300))}};
}

const reply = (body, status = 200) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});
const no = (code, status = 400) => reply({error: code, text: SAY[code]}, status);
const codeOf = request => (request.headers.get('x-invite') || '').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 8);
const limits = env => ({questions: +env.QUESTIONS_PER_PERSON, micros: env.DOLLARS_PER_PERSON * 1e6, total: env.DOLLARS_TOTAL * 1e6});
const cost = m => (m.usage.iterations?.length ? m.usage.iterations : [m.usage]).reduce((sum, u) => {
  const [i, o] = PRICE[u.model || m.model] || DEARER;
  return sum + ((u.input_tokens || 0) + 1.25 * (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)) * i + (u.output_tokens || 0) * o;
}, 0);

async function answer(request, env, kind, ledger) {
  const code = codeOf(request), raw = await request.text();
  if (raw.length > 400000) return no('too_big', 413);
  let data; try { data = kind.clean(JSON.parse(raw)); } catch {}
  if (!data || (data.books && !data.books.length)) return no('bad_request');
  const prompt = PROMPTS[request.url.split('/').pop()](data) + (kind.note || '');
  const most = Math.ceil(prompt.length / 2.5 * PRICE[MODEL][0] + kind.max * PRICE[MODEL][1]), limit = limits(env);
  const held = await ledger.reserve(code, kind.questions, most, limit);
  if (held.no) return no(held.no, held.no === 'bad_code' ? 401 : 429);

  let spent = 0, question = 0, out;
  try {
    const claude = new Anthropic({apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL || undefined, maxRetries: 1, timeout: 90000});
    const m = await claude.beta.messages.create({
      model: MODEL, max_tokens: kind.max, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      output_config: {effort: kind.effort, format: {type: 'json_schema', schema: kind.schema}},
      messages: [{role: 'user', content: prompt}],
    });
    spent = Math.ceil(cost(m));
    if (m.stop_reason === 'refusal') out = no('refused', 422);
    else if (m.stop_reason !== 'end_turn') out = no('failed', 502);
    else {
      const r = JSON.parse(m.content.filter(b => b.type === 'text').map(b => b.text).join(''));
      question = kind.questions;
      out = {result: kind.result ? kind.result(r) : r};
    }
  } catch (e) {
    if (e instanceof Anthropic.APIConnectionError) spent = most; // it may still have run, so count it
    out = no(e instanceof Anthropic.RateLimitError || e?.status === 529 ? 'busy' : 'failed', 502);
  }
  await ledger.add(code, held.month, question - kind.questions, spent - most);
  return out instanceof Response ? out : reply({...out, left: Math.max(0, limit.questions - (await ledger.used(code)).questions)});
}

async function same(a, b) {
  const h = s => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  const [x, y] = (await Promise.all([h(a), h(b)])).map(v => new Uint8Array(v));
  return x.reduce((d, v, i) => d | v ^ y[i], 0) === 0;
}
async function admin(request, env, action, ledger) {
  if (!env.ADMIN_KEY || env.ADMIN_KEY.length < 20) return reply({text: 'Set ADMIN_KEY to at least 20 characters first.'}, 403);
  if (!await same(request.headers.get('x-admin') || '', env.ADMIN_KEY)) return reply({text: "That password isn't right."}, 401);
  const d = await request.json().catch(() => ({}));
  let made;
  if (action === 'create') made = await ledger.create();
  if (action === 'active') await ledger.setActive(text(d.code, 8), d.on === true);
  return reply({made, codes: await ledger.list(), limits: limits(env)});
}

export default {
  async fetch(request, env) {
    const [, , area, action] = new URL(request.url).pathname.split('/');
    if (request.method !== 'POST') return no('bad_request', 405);
    const ledger = env.LEDGER.get(env.LEDGER.idFromName('ledger'));
    if (area === 'admin') return admin(request, env, action, ledger);
    if (area === 'status') {
      const code = codeOf(request);
      return await ledger.valid(code) ? reply({left: Math.max(0, limits(env).questions - (await ledger.used(code)).questions)}) : no('bad_code', 401);
    }
    return Object.hasOwn(KINDS, area) && !action ? answer(request, env, KINDS[area], ledger) : no('bad_request', 404);
  },
};
