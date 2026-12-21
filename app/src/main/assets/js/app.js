'use strict';
/* UI layer. All user-controlled text goes through textContent (never innerHTML). */

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  kids.flat().forEach(c => { if (c != null) e.append(c.nodeType ? c : document.createTextNode(c)); });
  return e;
}

const fmtTime = ts => {
  const d = new Date(ts), now = new Date();
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return t;
  const y = new Date(now - 864e5);
  if (d.toDateString() === y.toDateString()) return 'Yesterday ' + t;
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + t;
};
const fmtDur = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const fmtSize = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const initial = n => (n || '#').trim().charAt(0).toUpperCase() || '#';

const App = {
  contacts: {},      // number -> {number, name}
  presence: {},      // number -> bool
  presenceUnsub: {},
  tab: 'keypad',
  recentFilter: 'all',
  contactMode: 'mine',
  dial: '',
  thread: null,      // peer number of the open thread
  lastRead: {},

  nameOf(n) { const c = this.contacts[n]; return (c && c.name) || Util.fmt(n); },

  toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(this._tt); this._tt = setTimeout(() => t.classList.add('hidden'), 3200);
  },

  track(numbers) {
    numbers.forEach(n => {
      if (this.presenceUnsub[n] || !Core.me) return;
      this.presenceUnsub[n] = Core.watchPresence(n, p => {
        this.presence[n] = !!(p && p.online);
        $$(`[data-dot="${n}"]`).forEach(d => d.classList.toggle('on', this.presence[n]));
      });
    });
  },

  dotFor(n) { return el('span', { class: 'dot' + (this.presence[n] ? ' on' : ''), 'data-dot': n }); },
  avatar(name, n) { return el('div', { class: 'avatar' }, initial(name), n ? this.dotFor(n) : null); },

  async loadContacts() {
    this.contacts = {};
    (await DB.all('contacts')).forEach(c => { this.contacts[c.number] = c; });
  },
};

/* ------------------------------------------------------------------ startup */
async function boot() {
  try { await DB.open(); } catch (e) { alert('Local storage failed: ' + e.message); return; }
  await Settings.load();
  App.lastRead = await DB.kvGet('lastRead', {});
  await App.loadContacts();
  try { await Core.init(); } catch (e) { console.error(e); }

  const profile = await DB.kvGet('profile', null);
  if (!profile) { showSignin(); Native.call('jsReady'); return; }
  Core.me = profile;
  enterApp();
  Native.call('jsReady');
  // Re-authenticate and go online; works the same on cold start from the background service.
  try { await Core.signIn(); await Core.claim(profile.name, profile.number); Core.start(); }
  catch (e) {
    if (e.message === 'TAKEN') { App.toast('Your number was claimed by someone else. Please sign in again.'); await signOut(false, true); }
    else { App.toast(e.message); retryOnline(); }
  }
}

function retryOnline() {
  clearTimeout(retryOnline.t);
  retryOnline.t = setTimeout(async () => {
    if (Core._started || !Core.me) return;
    try { await Core.signIn(); await Core.claim(Core.me.name, Core.me.number); Core.start(); }
    catch (e) { if (e.message !== 'TAKEN') retryOnline(); }
  }, 15000);
}

function showSignin() {
  $('#signin').classList.remove('hidden'); $('#app').classList.add('hidden');
}

$('#signinForm').addEventListener('submit', async ev => {
  ev.preventDefault();
  const name = $('#siName').value.trim();
  const number = $('#siNumber').value.replace(/\D/g, '');
  const err = $('#siError'); err.textContent = '';
  if (!name) return (err.textContent = 'Please enter your name.');
  if (!/^\d{10}$/.test(number)) return (err.textContent = 'Your number must be exactly 10 digits.');
  if (!$('#siAgree').checked) return (err.textContent = 'Please tick the box to confirm you read how Family Phone works.');
  const btn = ev.submitter; btn.disabled = true;
  try {
    await Core.claim(name, number);
    Core.start();
    Settings.v.policyAccepted = true; await Settings.save();
    $('#signin').classList.add('hidden');
    enterApp();
  } catch (e) {
    err.textContent = e.message === 'TAKEN' ? `${Util.fmt(number)} is already taken. Please choose a different number.` : e.message;
  } finally { btn.disabled = false; }
});

/* a random number that nobody has claimed yet */
$('#siRandom').addEventListener('click', async ev => {
  const btn = ev.currentTarget, err = $('#siError'); err.textContent = '';
  btn.disabled = true;
  try {
    let n = '';
    let online = true;
    try { await Core.signIn(); } catch (e) { online = false; }
    for (let i = 0; i < 10; i++) {
      n = String(2 + Math.floor(Math.random() * 8));
      for (let k = 0; k < 9; k++) n += Math.floor(Math.random() * 10);
      if (!online) break;
      try { if (!(await Core.lookup(n))) break; } catch (e) { break; }
    }
    $('#siNumber').value = n;
  } finally { btn.disabled = false; }
});
$('#siPolicy').addEventListener('click', e => { e.preventDefault(); openPolicySheet(); });

function enterApp() {
  $('#signin').classList.add('hidden'); $('#app').classList.remove('hidden');
  Native.call('setListening', true);
  setTab(App.tab);
  refreshBadges();
  if (Native.isNative && !Native.info().isDefaultDialer && !localStorage.getItem('askedDialer')) {
    localStorage.setItem('askedDialer', '1');
    setTimeout(openPhoneSheet, 600);
  }
}

/* ------------------------------------------------------------------ tabs */
const TITLES = { keypad: 'Keypad', recents: 'Recents', contacts: 'Contacts', chat: 'Chat' };
function setTab(t) {
  App.tab = t;
  $$('.tab').forEach(x => x.classList.add('hidden'));
  $('#tab-' + t).classList.remove('hidden');
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  $('#tabTitle').textContent = TITLES[t];
  if (t === 'recents') renderRecents();
  if (t === 'contacts') renderContacts();
  if (t === 'chat') renderChatList();
}
$$('#tabs button').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
Bus.on('conn', on => $('#connDot').classList.toggle('on', on));

/* ------------------------------------------------------------------ keypad */
const KEYS = [['1', ''], ['2', 'ABC'], ['3', 'DEF'], ['4', 'GHI'], ['5', 'JKL'], ['6', 'MNO'], ['7', 'PQRS'], ['8', 'TUV'], ['9', 'WXYZ'], ['*', ''], ['0', '+'], ['#', '']];
KEYS.forEach(([k, sub]) => {
  const b = el('button', { class: 'key', onclick: () => { App.dial += k; renderDial(); if (navigator.vibrate) navigator.vibrate(8); } }, k, el('small', { text: sub }));
  $('#keypad').append(b);
});
(function longZero() {
  const zero = $$('.key')[10]; let t;
  zero.addEventListener('touchstart', () => { t = setTimeout(() => { App.dial = App.dial.slice(0, -1) + '+'; renderDial(); }, 600); }, { passive: true });
  zero.addEventListener('touchend', () => clearTimeout(t));
})();
function renderDial() {
  const d = App.dial;
  $('#dialNum').textContent = /^\d{10}$/.test(d) ? Util.fmt(d) : d;
  const c = App.contacts[d];
  $('#dialHint').textContent = c ? c.name : '';
  $('#delBtn').style.visibility = d ? 'visible' : 'hidden';
  clearTimeout(renderDial.t);
  if (/^\d{10}$/.test(d) && Core.me && Core.db) {
    renderDial.t = setTimeout(async () => {
      try {
        const u = await Core.lookup(d);
        if (App.dial !== d) return;
        const sim = Native.info().hasSim;
        $('#dialHint').textContent = u
          ? `${c ? c.name + ' · ' : ''}Family Phone: ${u.name} · ${u.online ? 'online' : 'offline'}`
          : (c ? c.name + ' · ' : '') + (sim ? 'Not a Family Phone number · will use SIM' : 'Not a Family Phone number');
      } catch (e) { /* offline: keep the plain hint */ }
    }, 400);
  }
}
$('#delBtn').addEventListener('click', () => { App.dial = App.dial.slice(0, -1); renderDial(); });
$('#delBtn').addEventListener('contextmenu', e => { e.preventDefault(); App.dial = ''; renderDial(); });
$('#callBtn').addEventListener('click', () => { if (App.dial) placeCall(App.dial); });
Bus.on('dial-intent', n => { App.dial = String(n || '').replace(/[^\d+*#]/g, ''); renderDial(); setTab('keypad'); });
renderDial();

async function placeCall(number, name) {
  number = number.replace(/[^\d+*#]/g, '');
  try {
    if (/^\d{10}$/.test(number)) {
      try { await Calls.dial(number, name); return; }
      catch (e) {
        // Not a family number? Fall back to the carrier only if this device really has a SIM.
        if (/not registered/.test(e.message) && Native.info().hasSim) { if (Native.call('placeCarrierCall', number)) return; }
        throw e;
      }
    }
    if (Native.info().hasSim) { if (!Native.call('placeCarrierCall', number)) App.toast('Allow the phone permission and try again'); }
    else App.toast('This device has no SIM. Family numbers are 10 digits.');
  } catch (e) { App.toast(e.message); }
}

/* ------------------------------------------------------------------ recents + voicemail */
$$('#recentFilter .chip').forEach(c => c.addEventListener('click', () => {
  App.recentFilter = c.dataset.f;
  $$('#recentFilter .chip').forEach(x => x.classList.toggle('on', x === c));
  renderRecents();
}));
Bus.on('recents', () => { if (App.tab === 'recents') renderRecents(); refreshBadges(); });
Bus.on('voicemail', () => { if (App.tab === 'recents') renderRecents(); refreshBadges(); });

const REC_ICON = { incoming: '↙', outgoing: '↗', missed: '↙', voicemail: '✉' };
async function renderRecents() {
  const list = $('#recentList'); list.replaceChildren();
  if (App.recentFilter === 'voicemail') return renderVoicemails(list);
  let rows = (await DB.all('recents')).sort((a, b) => b.ts - a.ts);
  if (App.recentFilter === 'missed') rows = rows.filter(r => r.type === 'missed' || r.type === 'voicemail');
  if (!rows.length) return list.append(el('div', { class: 'empty', text: 'No calls yet' }));
  rows.slice(0, 200).forEach(r => {
    const name = App.contacts[r.number] ? App.contacts[r.number].name : (r.name || Util.fmt(r.number));
    const sub = `${REC_ICON[r.type]} ${r.type === 'voicemail' ? 'Voicemail' : r.type[0].toUpperCase() + r.type.slice(1)} · ${fmtTime(r.ts)}${r.dur ? ' · ' + fmtDur(r.dur) : ''}`;
    list.append(el('div', { class: 'row-item ' + (r.type === 'missed' ? 'missed' : ''), onclick: () => placeCall(r.number, name) },
      App.avatar(name, App.contacts[r.number] ? r.number : null),
      el('div', { class: 'grow' }, el('b', { text: name }), el('span', { text: sub })),
      el('button', { class: 'act', 'aria-label': 'Message', onclick: e => { e.stopPropagation(); openThread(r.number); } }, '💬')));
  });
}

async function renderVoicemails(list) {
  const vms = (await DB.all('voicemails')).sort((a, b) => b.ts - a.ts);
  if (!vms.length) return list.append(el('div', { class: 'empty', text: 'No voicemail' }));
  vms.forEach(v => {
    const name = App.contacts[v.from] ? App.contacts[v.from].name : (v.name || Util.fmt(v.from));
    const url = URL.createObjectURL(v.blob);
    const audio = el('audio', { controls: true, src: url, preload: 'none' });
    audio.addEventListener('play', async () => { if (!v.heard) { v.heard = true; await DB.put('voicemails', v); refreshBadges(); } });
    list.append(el('div', { class: 'row-item', style: 'align-items:flex-start' },
      App.avatar(name),
      el('div', { class: 'grow' },
        el('b', { text: (v.heard ? '' : '● ') + name }),
        el('span', { text: `${fmtTime(v.ts)} · ${fmtDur(v.dur)}` }), audio,
        el('div', { class: 'stack', style: 'flex-direction:row;margin:8px 0 0' },
          el('button', { class: 'secondary', onclick: () => placeCall(v.from, name) }, 'Call back'),
          el('button', { class: 'secondary', onclick: () => saveBlob(v.blob, `voicemail-${name}-${v.ts}.webm`, v.mime) }, 'Save'),
          el('button', { class: 'danger', onclick: async () => { await DB.del('voicemails', v.id); renderRecents(); refreshBadges(); } }, 'Delete')))));
  });
}

async function refreshBadges() {
  const vms = (await DB.all('voicemails')).filter(v => !v.heard).length;
  const vb = $('#vmBadge'); vb.textContent = vms; vb.classList.toggle('hidden', !vms);
  const rb = $('#recBadge'); rb.textContent = vms; rb.classList.toggle('hidden', !vms);
  const unread = await unreadTotal();
  const cb = $('#chatBadge'); cb.textContent = unread; cb.classList.toggle('hidden', !unread);
}

/* ------------------------------------------------------------------ contacts + discover */
$$('#contactMode .chip').forEach(c => c.addEventListener('click', () => {
  App.contactMode = c.dataset.m;
  $$('#contactMode .chip').forEach(x => x.classList.toggle('on', x === c));
  $('#addContactBtn').classList.toggle('hidden', App.contactMode !== 'mine');
  $('#contactSearch').value = '';
  renderContacts();
}));
let searchT;
$('#contactSearch').addEventListener('input', () => { clearTimeout(searchT); searchT = setTimeout(renderContacts, 300); });
$('#addContactBtn').addEventListener('click', () => openContactSheet());

async function renderContacts() {
  const list = $('#contactList'), q = $('#contactSearch').value.trim().toLowerCase();
  list.replaceChildren();
  if (App.contactMode === 'discover') {
    if (!q) return list.append(el('div', { class: 'empty', text: 'Search for family by name or 10-digit number' }));
    list.append(el('div', { class: 'empty', text: 'Searching…' }));
    try {
      const res = (await Core.search(q)).filter(r => r.number !== Core.me.number);
      list.replaceChildren();
      if (!res.length) return list.append(el('div', { class: 'empty', text: 'No one found' }));
      res.forEach(r => {
        App.presence[r.number] = r.online;
        const have = !!App.contacts[r.number];
        list.append(el('div', { class: 'row-item' },
          el('div', { class: 'avatar' }, initial(r.name), el('span', { class: 'dot' + (r.online ? ' on' : '') })),
          el('div', { class: 'grow' }, el('b', { text: r.name }), el('span', { text: Util.fmt(r.number) + (r.online ? ' · online' : ' · offline') })),
          have ? el('button', { class: 'act', onclick: () => placeCall(r.number, r.name) }, '✆')
               : el('button', { class: 'act', onclick: async () => { await saveContact(r.number, r.name); App.toast('Added ' + r.name); renderContacts(); } }, '＋')));
      });
    } catch (e) { list.replaceChildren(el('div', { class: 'empty', text: 'Search failed: ' + e.message })); }
    return;
  }
  const all = Object.values(App.contacts).filter(c => !q || c.name.toLowerCase().includes(q) || c.number.includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!all.length) {
    const box = el('div', { class: 'empty' }, el('p', { text: q ? 'No matches.' : 'No contacts yet. Tap ＋, use Discover, or import the contacts already on this phone.' }));
    if (!q && Native.isNative) box.append(el('button', { class: 'primary', onclick: () => importFromPhone(true) }, 'Import from this phone'));
    return list.append(box);
  }
  const rows = all.slice(0, 300);
  App.track(rows.map(c => c.number).filter(n => /^\d{10}$/.test(n)).slice(0, 60));
  if (all.length > rows.length) list.append(el('p', { class: 'hint', style: 'padding:4px 20px', text: `Showing ${rows.length} of ${all.length}. Search to narrow down.` }));
  rows.forEach(c => list.append(el('div', { class: 'row-item', onclick: () => openContactActions(c) },
    App.avatar(c.name, /^\d{10}$/.test(c.number) ? c.number : null),
    el('div', { class: 'grow' }, el('b', { text: c.name }), el('span', { text: Util.fmt(c.number) })),
    el('button', { class: 'act', 'aria-label': 'Call', onclick: e => { e.stopPropagation(); placeCall(c.number, c.name); } }, '✆'))));
}

async function saveContact(number, name) {
  const c = { number, name };
  await DB.put('contacts', c); App.contacts[number] = c; App.track([number]);
  // keep recents/call-screen names fresh
}

function openContactSheet(prefill) {
  const name = el('input', { placeholder: 'Name', maxlength: 30, value: (prefill && prefill.name) || '' });
  const num = el('input', { placeholder: '10-digit number', inputmode: 'numeric', maxlength: 10, value: (prefill && prefill.number) || '' });
  const err = el('p', { class: 'error' });
  openSheet('Add contact', el('div', { class: 'stack' }, name, num, err,
    el('button', { class: 'primary', onclick: async () => {
      const n = num.value.replace(/\D/g, ''), nm = name.value.trim();
      if (!nm) return (err.textContent = 'Enter a name');
      if (!/^\d{10}$/.test(n)) return (err.textContent = 'Number must be 10 digits');
      await saveContact(n, nm); closeSheet(); renderContacts();
    } }, 'Save')));
}

function openContactActions(c) {
  openSheet(c.name, el('div', { class: 'stack' },
    el('p', { text: Util.fmt(c.number) }),
    el('button', { class: 'primary', onclick: () => { closeSheet(); placeCall(c.number, c.name); } }, 'Call'),
    /^\d{10}$/.test(c.number) ? el('button', { class: 'secondary', onclick: () => { closeSheet(); openThread(c.number); } }, 'Message') : null,
    el('button', { class: 'danger', onclick: async () => { await DB.del('contacts', c.number); delete App.contacts[c.number]; closeSheet(); renderContacts(); } }, 'Delete contact')));
}

/* Save a Blob to the phone: photos/videos -> Pictures|Movies/Family Phone, everything else ->
   Downloads/Family Phone (native). In a plain browser it triggers a normal download.
   Returns the saved path (or '' on failure). quiet=true skips toasts and the browser download. */
async function saveBlob(blob, name, mime, quiet) {
  if (!Native.isNative) {
    if (quiet) return '';
    const a = el('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove();
    return 'Downloads/' + name;
  }
  const tok = Native.call('saveBegin', name, mime || blob.type || 'application/octet-stream');
  if (!tok) { if (!quiet) App.toast('Could not create the file'); return ''; }
  const CH = 512 * 1024;
  for (let off = 0; off < blob.size; off += CH) {
    const buf = new Uint8Array(await blob.slice(off, off + CH).arrayBuffer());
    let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    if (!Native.call('saveChunk', tok, btoa(bin))) { if (!quiet) App.toast('Save failed'); return ''; }
  }
  const where = Native.call('saveEnd', tok) || '';
  if (!quiet) App.toast(where ? 'Saved to ' + where : 'Save failed');
  return where;
}

/* ------------------------------------------------------------------ sheets + menu */
function openSheet(title, content) {
  $('#sheetTitle').textContent = title;
  $('#sheetContent').replaceChildren(content);
  $('#sheet').classList.remove('hidden');
}
function closeSheet() { $('#sheet').classList.add('hidden'); $('#sheetContent').replaceChildren(); stopGreetingPreview(); }
$('#sheetClose').addEventListener('click', closeSheet);
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });

$('#menuBtn').addEventListener('click', e => { e.stopPropagation(); $('#menu').classList.toggle('hidden'); });
document.addEventListener('click', () => $('#menu').classList.add('hidden'));
$$('#menu button').forEach(b => b.addEventListener('click', () => {
  $('#menu').classList.add('hidden');
  ({ media: () => openGallery(null), voicemail: () => { setTab('recents'); $$('#recentFilter .chip')[2].click(); }, import: () => importFromPhone(true), greeting: openGreetingSheet, phone: openPhoneSheet, settings: openSettingsSheet, policy: openPolicySheet, about: openAboutSheet })[b.dataset.act]();
}));

function toggle(label, checked, onchange) {
  const i = el('input', { type: 'checkbox' }); i.checked = checked;
  i.addEventListener('change', () => onchange(i.checked));
  return el('label', { class: 'switch' }, el('span', { text: label }), i);
}

/* ---- greeting + answering machine */
let previewAudio, recStream, recorder;
function stopGreetingPreview() { try { previewAudio && previewAudio.pause(); } catch (e) {} stopRec(true); }
function stopRec(discard) {
  try { if (recorder && recorder.state !== 'inactive') { recorder._discard = discard; recorder.stop(); } } catch (e) {}
  try { recStream && recStream.getTracks().forEach(t => t.stop()); } catch (e) {}
}

async function openGreetingSheet() {
  const g = await Greeting.get();
  const box = el('div', { class: 'stack' });
  const status = el('p', { text: g ? (g.type === 'tts' ? `Current greeting: text-to-speech — “${g.text}”` : 'Current greeting: your recording') : 'No greeting saved yet. A default text-to-speech greeting is used.' });
  box.append(
    toggle('Answering machine', Settings.v.machine, async v => { Settings.v.machine = v; await Settings.save(); }),
    toggle('Record voicemail after the beep', Settings.v.recordVm, async v => { Settings.v.recordVm = v; await Settings.save(); }),
  );
  const ring = el('select', {}, ...[10, 15, 20, 25, 30, 45, 60].map(s => el('option', { value: s, text: `Answer after ${s} seconds` })));
  ring.value = String(Settings.v.ringSeconds);
  ring.addEventListener('change', async () => { Settings.v.ringSeconds = +ring.value; await Settings.save(); });
  box.append(ring, el('h3', { text: 'Greeting' }), status);
  if (g && g.blob) {
    previewAudio = el('audio', { controls: true, src: URL.createObjectURL(g.blob) });
    box.append(previewAudio);
  }
  const recBtn = el('button', { class: 'primary' }, '● Record my voice');
  recBtn.addEventListener('click', async () => {
    if (recorder && recorder.state === 'recording') return stopRec(false);
    try {
      recStream = await getMic();
      const chunks = [];
      recorder = new MediaRecorder(recStream);
      recorder.ondataavailable = e => e.data.size && chunks.push(e.data);
      recorder.onstop = async () => {
        recStream.getTracks().forEach(t => t.stop());
        recBtn.textContent = '● Record my voice';
        if (recorder._discard || !chunks.length) return;
        await Greeting.saveVoice(new Blob(chunks, { type: recorder.mimeType }), recorder.mimeType);
        App.toast('Greeting saved'); openGreetingSheet();
      };
      recorder.start(); recBtn.textContent = '■ Stop (max 30 s)';
      setTimeout(() => { if (recorder.state === 'recording') stopRec(false); }, 30000);
    } catch (e) { App.toast(e.message); }
  });
  const text = el('textarea', { rows: 3, maxlength: 300, placeholder: 'Type what callers should hear…' });
  text.value = (g && g.type === 'tts' && g.text) || Greeting.DEFAULT_TEXT;
  const ttsBtn = el('button', { class: 'secondary', onclick: async () => {
    ttsBtn.disabled = true; ttsBtn.textContent = 'Generating…';
    try { await Greeting.saveTts(text.value.trim() || Greeting.DEFAULT_TEXT); App.toast('Greeting saved'); openGreetingSheet(); }
    catch (e) { App.toast(e.message); ttsBtn.disabled = false; ttsBtn.textContent = 'Use text-to-speech'; }
  } }, 'Use text-to-speech');
  box.append(recBtn, text, ttsBtn,
    el('button', { class: 'danger', onclick: async () => { await Greeting.reset(); openGreetingSheet(); } }, 'Reset to default'),
    el('p', { text: 'When nobody answers (or you decline), the app answers the call and plays this greeting to the caller over the same Wi-Fi call. Voicemail is recorded and stored only on this phone.' }));
  openSheet('Greeting & answering machine', box);
}

/* ---- default phone app + background reliability */
function openPhoneSheet() {
  const i = Native.info();
  const box = el('div', { class: 'stack' });
  if (!Native.isNative) { box.append(el('p', { text: 'These options exist only in the Android app.' })); return openSheet('Phone app', box); }
  const kv = (k, v) => el('div', { class: 'kv' }, el('span', { text: k }), el('span', { text: v }));
  box.append(
    kv('Default phone app', i.isDefaultDialer ? 'Yes' : 'No'),
    kv('Background listener', i.listening ? (i.serviceRunning ? 'Running' : 'Starting…') : 'Off'),
    kv('Battery optimisation', i.batteryExempt ? 'Exempt (best)' : 'Not exempt'),
    kv('Microphone', i.micGranted ? 'Allowed' : 'Not allowed'),
    kv('Full-screen incoming calls', i.fullScreenOk ? 'Allowed' : 'Not allowed'),
    kv('SIM card', i.hasSim ? 'Present' : 'None (Wi-Fi only)'));
  if (!i.isDefaultDialer) box.append(el('button', { class: 'primary', onclick: () => Native.call('requestDefaultDialer') }, 'Make Family Phone the default phone app'));
  if (!i.micGranted) box.append(el('button', { class: 'secondary', onclick: () => Native.call('requestMic') }, 'Allow microphone'));
  if (!i.batteryExempt) box.append(el('button', { class: 'secondary', onclick: () => Native.call('requestBatteryExemption') }, 'Allow unrestricted battery use'));
  if (!i.fullScreenOk) box.append(el('button', { class: 'secondary', onclick: () => Native.call('requestFullScreenIntent') }, 'Allow full-screen call screen'));
  box.append(
    toggle('Keep listening in the background', i.listening, v => { Native.call('setListening', v); setTimeout(openPhoneSheet, 300); }),
    toggle('Max reliability (wake lock + Wi-Fi lock, uses more battery)', i.reliable, v => Native.call('setReliable', v)),
    el('button', { class: 'secondary', onclick: () => Native.call('openAppSettings') }, 'Open Android app settings'),
    el('p', { text: 'Wi-Fi calls to family numbers ring on a native call screen. Carrier (SIM) calls only work on phones with a SIM; this app cannot place carrier calls on a Wi-Fi-only device. On some phones (Xiaomi, Huawei, Samsung "sleeping apps") you must also turn off battery restrictions for this app, or Android may stop it after a while.' }));
  openSheet('Default phone app & background', box);
}
Bus.on('dialer-role', () => {
  if (!$('#sheet').classList.contains('hidden')) openPhoneSheet();
  // Just became the default phone app: offer to bring this phone's contacts and call history along.
  if (Native.isNative && Native.info().isDefaultDialer && !Settings.v.lastSync) {
    setTimeout(() => {
      if (confirm('Import the contacts and call history already on this phone into Family Phone? They stay on this device.')) importFromPhone(true);
      else { Settings.v.lastSync = 1; Settings.save(); }
    }, 400);
  }
});
Bus.on('resume', () => {
  if (App.tab === 'recents') renderRecents();
  refreshBadges();
  const i = Native.isNative ? Native.info() : {};
  if (Settings.v.autoSync && i.isDefaultDialer && i.contactsGranted && Date.now() - (Settings.v.lastSync || 0) > 15 * 60000) importFromPhone(false);
});
Bus.on('perm', () => {
  if (App.pendingImport !== undefined && App.pendingImport !== null) { const m = App.pendingImport; App.pendingImport = null; importFromPhone(m, true); }
});

/* ---- import this phone's contacts + call history (read-only copy into the app's own storage) */
async function importFromPhone(manual, isRetry) {
  if (!Native.isNative) return manual && App.toast('Import works in the Android app.');
  if (importFromPhone.busy) return;
  const raw = Native.call('importContacts');
  if (raw === 'NEED_PERMISSION') {
    if (isRetry) {
      App.toast('Contacts access was not allowed. You can turn it on in Android settings.');
      if (confirm('Open Android settings to allow Contacts and Call log?')) Native.call('openAppSettings');
    } else App.pendingImport = !!manual; // Android shows its prompt; the 'perm' event brings us back
    return;
  }
  importFromPhone.busy = true;
  try {
    const fresh = [];
    for (const p of JSON.parse(raw || '[]')) {
      if (!App.contacts[p.number]) { const c = { number: p.number, name: String(p.name || p.number).slice(0, 60) }; App.contacts[p.number] = c; fresh.push(c); }
    }
    if (fresh.length) await DB.putMany('contacts', fresh);

    let calls = 0;
    const log = Native.call('importCallLog', 500);
    if (log && log !== 'NEED_PERMISSION') {
      const have = new Set((await DB.all('recents')).map(r => r.id));
      const rows = [];
      for (const r of JSON.parse(log)) {
        const id = 'cl-' + r.id;
        if (!have.has(id)) rows.push({ id, number: r.number, name: r.name || '', type: r.type, ts: r.ts, dur: r.dur || 0, imported: true });
      }
      if (rows.length) await DB.putMany('recents', rows);
      calls = rows.length;
    }
    Settings.v.lastSync = Date.now(); await Settings.save();
    if (manual || fresh.length || calls) App.toast(`Imported ${fresh.length} contact${fresh.length === 1 ? '' : 's'} and ${calls} call${calls === 1 ? '' : 's'}`);
    Bus.emit('recents');
    if (App.tab === 'contacts') renderContacts();
  } catch (e) { console.warn('import', e); if (manual) App.toast('Import failed: ' + e.message); }
  finally { importFromPhone.busy = false; }
}

/* ---- how it works & privacy (text lives in assets/policy.json, same text as POLICY.md) */
async function openPolicySheet() {
  const box = el('div', { class: 'policy' });
  try {
    const sections = await (await fetch('policy.json')).json();
    sections.forEach(sec => {
      box.append(el('h3', { text: sec.h }));
      if (sec.sos) box.append(el('div', { class: 'sos', text: sec.sos }));
      (sec.p || []).forEach(t => box.append(el('p', { text: t })));
      if (sec.ul) box.append(el('ul', {}, sec.ul.map(t => el('li', { text: t }))));
    });
  } catch (e) { box.append(el('p', { text: 'Could not load the policy text.' })); }
  openSheet('How it works & privacy', box);
}

/* ---- settings + about */
function openSettingsSheet() {
  const s = Settings.v;
  const vm = el('select', {}, ...[30, 60, 90, 120, 180].map(x => el('option', { value: x, text: `Voicemail up to ${x} seconds` })));
  vm.value = String(s.vmMaxSeconds);
  const gk = el('input', { placeholder: 'GIPHY API key (optional)', value: s.giphyKey });
  const url = el('input', { placeholder: 'turn:turn.example.com:3478', value: s.turnUrl });
  const usr = el('input', { placeholder: 'TURN username', value: s.turnUser });
  const crd = el('input', { placeholder: 'TURN password', type: 'password', value: s.turnCred });
  openSheet('Settings', el('div', { class: 'stack' }, vm,
    toggle('Save downloaded photos & videos to my phone (Family Phone folder)', s.autoSaveMedia, async v => { s.autoSaveMedia = v; await Settings.save(); }),
    toggle('Download voice messages automatically', s.autoVoice, async v => { s.autoVoice = v; await Settings.save(); }),
    toggle('Keep contacts & call history in sync with this phone', s.autoSync, async v => { s.autoSync = v; await Settings.save(); }),
    el('h3', { text: 'GIF search' }),
    el('p', { text: 'Free key from developers.giphy.com. Stored on this phone only.' }), gk,
    el('h3', { text: 'Optional TURN relay' }),
    el('p', { text: 'Calls use free Google STUN servers. If calls fail between two different networks (strict NAT / mobile hotspots) add a TURN server you control. Stored on this phone only.' }),
    url, usr, crd,
    el('button', { class: 'primary', onclick: async () => {
      s.vmMaxSeconds = +vm.value; s.giphyKey = gk.value.trim(); s.turnUrl = url.value.trim(); s.turnUser = usr.value.trim(); s.turnCred = crd.value;
      await Settings.save(); closeSheet(); App.toast('Saved');
    } }, 'Save')));
}

function openAboutSheet() {
  const kv = (k, v) => el('div', { class: 'kv' }, el('span', { text: k }), el('span', { text: v }));
  openSheet('Account', el('div', { class: 'stack' },
    kv('Name', Core.me.name), kv('Number', Util.fmt(Core.me.number)),
    kv('Status', Core.connected ? 'Online' : 'Offline'),
    el('p', { text: 'Sign out keeps your contacts, chats and voicemail on this phone but stops incoming calls. "Release number" also frees your number for someone else and erases everything stored here.' }),
    el('button', { class: 'secondary', onclick: () => signOut(false, false) }, 'Sign out'),
    el('button', { class: 'danger', onclick: () => { if (confirm('Release your number and erase all local data?')) signOut(true, true); } }, 'Release number & erase data')));
}

async function signOut(release, wipe) {
  try { await Core.stop(release); } catch (e) {}
  Native.call('setListening', false);
  await DB.kvSet('profile', null);
  if (wipe) await DB.wipeAll();
  location.reload();
}
Bus.on('lost-number', () => { App.toast('Your number was taken over. Please sign in again.'); signOut(false, true); });

/* ------------------------------------------------------------------ browser-only call overlay */
Bus.on('call-update', call => {
  if (Native.isNative) return;
  const o = $('#webcall');
  if (!call) return o.classList.add('hidden');
  o.classList.remove('hidden');
  $('#wcName').textContent = call.name || Util.fmt(call.peer);
  $('#wcStatus').textContent = ({ ringing: 'Incoming call…', dialing: 'Calling…', active: 'Connected', machine: 'Answering machine' })[call.state] || '';
  $('#wcAnswer').classList.toggle('hidden', call.state !== 'ringing');
  $('#wcDecline').textContent = call.state === 'ringing' ? '✕' : '■';
});
$('#wcAnswer').addEventListener('click', () => Calls.accept(Calls.call));
$('#wcDecline').addEventListener('click', () => {
  const c = Calls.call; if (!c) return;
  if (c.state === 'ringing') Calls.decline(c); else if (c.state === 'machine') Calls.finishMachine(c, false); else Calls.end(c, 'local');
});

