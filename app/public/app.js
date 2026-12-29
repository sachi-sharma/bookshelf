// The hosted version: keeps everything in this browser, and asks Claude through the server.
{
const KEY = 'shelf:', make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const read = c => { try { return JSON.parse(localStorage.getItem(KEY + c)) || {}; } catch { return {}; } };
const watching = {};
const tell = c => (watching[c] || []).forEach(f => { const all = read(c); f({docs: Object.entries(all).map(([id, d]) => ({id, data: () => d})), empty: !Object.keys(all).length, metadata: {fromCache: false}}); });
const write = (c, change) => {
  const all = read(c); change(all);
  try { localStorage.setItem(KEY + c, JSON.stringify(all)); } catch (e) { throw {code: e.name === 'QuotaExceededError' ? 'quota_exceeded' : 'failed'}; }
  tell(c);
};
const db = {
  doc: path => { const [c, id] = path.split('/'); return {
    set: async d => write(c, all => { all[id] = d; }),
    update: async d => write(c, all => { all[id] = {...all[id], ...d}; }),
    delete: async () => write(c, all => { delete all[id]; }),
  }; },
  collection: c => ({onSnapshot: f => { (watching[c] ??= []).push(f); setTimeout(() => tell(c)); return () => { watching[c] = watching[c].filter(x => x !== f); }; }}),
};
addEventListener('storage', e => { if (e.key?.startsWith(KEY)) tell(e.key.slice(KEY.length)); });

let code = ''; try { code = localStorage.getItem('invite') || ''; } catch {}
let left;
async function post(path, body = {}, signal, invite = code) {
  let r;
  try { r = await fetch('/api/' + path, {method: 'POST', headers: {'x-invite': invite, 'content-type': 'application/json'}, body: JSON.stringify(body), signal}); }
  catch (e) { throw e.name === 'AbortError' ? {code: 'cancelled'} : {code: 'offline', text: "You're offline, or the app can't be reached. Your books are still on this device."}; }
  const d = await r.json().catch(() => ({}));
  if (typeof d.left === 'number') { left = d.left; showLeft(); }
  if (!r.ok) throw {code: d.error || 'failed', text: d.text || "That didn't work. Please try again."};
  return d;
}
const sample = {ask: async (kind, data, signal) => {
  if (kind !== 'sort') return (await post(kind, data, signal)).result;
  const all = {};
  for (let i = 0; i < data.books.length; i += 100) Object.assign(all, (await post(kind, {books: data.books.slice(i, i + 100)}, signal)).result);
  return all;
}};
window.claude = {use: async name => ({db, sample})[name] ?? null};
const showLeft = () => { const e = document.getElementById('left'); if (e) e.textContent = typeof left === 'number' ? `${left} questions left this month.` : ''; };

const pretty = c => c.length > 4 ? c.slice(0, 4) + '-' + c.slice(4) : c;
const plain = c => c.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 8);
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const iPhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const btn = (text, onclick, className = 'b') => make('button', {type: 'button', className, textContent: text, onclick});

function welcome(skipInstall) {
  document.documentElement.classList.add('locked');
  document.getElementById('welcome')?.remove();
  const invite = plain(location.hash.slice(1)), box = make('div'), page = make('div', {id: 'welcome'}, box);
  box.append(make('h1', {textContent: 'Smart Bookshelf'}), make('p', {textContent: "Tell it what's going on, and it points you to an idea from a book you've read."}));
  if (iPhone && !installed() && !skipInstall) {
    // An app on the iPhone's home screen keeps its own storage, apart from Safari's. So add it first, then enter the code there.
    const said = make('span', {role: 'status'});
    box.append(make('h2', {textContent: 'Add it to your home screen first'}), make('ol', {},
      make('li', {textContent: 'Tap the Share button in Safari.'}), make('li', {textContent: 'Choose "Add to Home Screen", then Add.'}),
      make('li', {textContent: 'Open Bookshelf from your home screen' + (invite ? ' and enter your invite code.' : '.')})));
    if (invite) box.append(make('p', {}, 'Your invite code: ', make('strong', {textContent: pretty(invite)})), make('div', {className: 'row'}, btn('Copy code', async () => { try { await navigator.clipboard.writeText(pretty(invite)); said.textContent = 'Copied'; } catch { said.textContent = 'Write it down instead'; } }), said));
    box.append(make('p', {textContent: "Books you add in Safari don't move to the home screen app, and Safari can delete them after a week without a visit."}), btn('Use it in Safari anyway', () => welcome(true), 'b plain'));
  } else {
    const input = make('input', {id: 'invite', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, value: pretty(invite), maxLength: 12}), said = make('p', {});
    said.setAttribute('role', 'status');
    const form = make('form', {}, make('label', {htmlFor: 'invite', textContent: 'Your invite code'}), input, make('div', {className: 'row'}, make('button', {className: 'b', textContent: 'Start'})), said);
    form.onsubmit = async e => {
      e.preventDefault(); const go = form.querySelector('button'), c = plain(input.value);
      if (c.length < 8) { said.textContent = 'The code has 8 letters and numbers.'; return; }
      go.disabled = true; said.textContent = 'Checking…';
      try {
        await post('status', {}, undefined, c);
        try { localStorage.setItem('invite', c); } catch { throw {text: "This browser won't save anything, so your books would be lost. Turn off private browsing and try again."}; }
        code = c; history.replaceState(null, '', location.pathname);
        navigator.storage?.persist?.().catch(() => {});
        page.remove(); document.documentElement.classList.remove('locked');
      } catch (err) { said.textContent = err.text || "That didn't work. Please try again."; }
      go.disabled = false;
    };
    box.append(form, make('h2', {textContent: 'What stays private'}),
      make('p', {textContent: 'Your books, ratings and notes are kept on this device, not on a server.'}),
      make('p', {textContent: 'When you ask something, your question, your book list, and how past ideas went are sent to Claude, an AI made by Anthropic, to write the answer. This app does not keep them. Anthropic may keep them for a limited time.'}),
      make('p', {textContent: 'Answers can be wrong, and they are not medical, legal or financial advice.'}));
  }
  document.body.append(page);
}

const PARTS = ['books', 'labels', 'feedback'];
function menu() {
  const said = make('p', {}); said.setAttribute('role', 'status');
  const file = make('input', {type: 'file', accept: '.json,application/json', hidden: true});
  const save = async () => {
    const name = `bookshelf-backup-${new Date().toLocaleDateString('en-CA')}.json`;
    const f = new File([JSON.stringify({app: 'smart-bookshelf', version: 1, ...Object.fromEntries(PARTS.map(c => [c, read(c)]))})], name, {type: 'application/json'});
    if (iPhone && navigator.canShare?.({files: [f]})) { try { await navigator.share({files: [f]}); said.textContent = 'Backup ready.'; } catch (e) { if (e.name !== 'AbortError') said.textContent = "That didn't work. Please try again."; } return; }
    const a = make('a', {href: URL.createObjectURL(f), download: name}); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    said.textContent = 'Backup saved to your downloads.';
  };
  file.onchange = async () => {
    try {
      const d = JSON.parse(await file.files[0].text()), good = v => v && typeof v === 'object' && !Array.isArray(v);
      if (d.app !== 'smart-bookshelf' || !PARTS.every(c => good(d[c]) && Object.values(d[c]).every(good)) || !Object.values(d.books).every(b => typeof b.title === 'string' && typeof b.author === 'string')) throw 0;
      for (const c of PARTS) write(c, all => {
        if (c !== 'labels') Object.assign(all, d[c]);
        else { all.categories = {...all.categories, ...d.labels.categories}; if (Array.isArray(d.labels.ideas?.items)) all.ideas = d.labels.ideas; }
      });
      said.textContent = `Restored ${Object.keys(d.books).length} books.`;
    } catch (e) { said.textContent = e?.code === 'quota_exceeded' ? "There isn't enough room on this device." : "That file isn't a Bookshelf backup."; }
    file.value = '';
  };
  let sure = false;
  const erase = btn('Erase this device', () => {
    if (!sure) { sure = true; erase.textContent = 'Tap again to erase your books here'; return; }
    PARTS.forEach(c => localStorage.removeItem(KEY + c)); localStorage.removeItem('invite'); location.reload();
  });
  document.getElementById('appmenu').append(make('p', {id: 'left', className: 'soft'}), make('details', {}, make('summary', {textContent: 'Back up your books'}),
    make('p', {textContent: 'Your books are only on this device. Save a backup now and then, and use it to move to a new phone.'}),
    make('div', {className: 'row'}, btn('Save a backup', save), btn('Restore a backup', () => file.click()), erase), file, said));
}
document.addEventListener('DOMContentLoaded', () => { menu(); if (code) post('status').catch(e => { if (e.code === 'bad_code') welcome(true); }); });
if (!code) { document.documentElement.classList.add('locked'); document.addEventListener('DOMContentLoaded', () => welcome()); }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}
