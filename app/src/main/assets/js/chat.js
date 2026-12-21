'use strict';
/* Chat: text, emoji, replies, reactions, delivery ticks, photos / videos / GIFs / voice notes / files
   (blurred preview first, tap to download over P2P, saved to the phone's "Family Phone" folder),
   location, gallery + viewer.
   Message rows in IndexedDB:  { id, mid, peer, dir:'in'|'out', ts, kind:'text'|'media'|'loc',
     body, mk, file:{name,size,mime,w,h,dur}, thumb, blob, loc:{lat,lng,acc}, reply:{name,preview},
     reactions:{number:emoji}, status:'sending'|'sent'|'delivered'|'failed'|'remote'|'downloading'|'done',
     progress, savedAs } */

App.unknownNames = App.unknownNames || {};

const Chat = { reply: null, urls: new Map(), rec: null };
const isAppNumber = n => /^\d{10}$/.test(n);
const rid = (peer, mid) => 'r-' + peer + '-' + mid;
const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

const EMOJI = {
  '😀': '😀 😃 😄 😁 😆 😅 😂 🤣 🥲 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😙 😚 😋 😛 😝 😜 🤪 🤨 🧐 🤓 😎 🥸 🤩 🥳 😏 😒 😞 😔 😟 😕 🙁 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤬 🤯 😳 🥵 🥶 😱 😨 😰 😥 😓 🤗 🤔 🫡 🤭 🫢 🤫 🫠 🤥 😶 😐 😑 😬 🙄 😯 😦 😧 😮 😲 🥱 😴 🤤 😪 😵 🤐 🥴 🤢 🤮 🤧 😷 🤒 🤕 😈 👿 💀 👻 👽 🤖 💩 🙈 🙉 🙊',
  '👋': '👋 🤚 🖐️ ✋ 🖖 👌 🤌 🤏 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 🫶 👐 🤲 🤝 🙏 ✍️ 💅 🤳 💪 🦾 🧠 👀 👁️ 👅 👄 👶 🧒 👦 👧 🧑 👨 👩 🧓 👴 👵 💃 🕺',
  '❤️': '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❤️‍🔥 💕 💞 💓 💗 💖 💘 💝 💟 💌 💋 💯 💢 💥 💫 💦 💨 🕳️ 💬 💭 💤 🎉 🎊 🎈 🎁 🏆 🥇 ⭐ 🌟 ✨ ⚡ 🔥 🌈 ☀️ 🌙',
  '🐶': '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🐤 🦆 🦅 🦉 🦇 🐺 🐗 🐴 🦄 🐝 🐛 🦋 🐌 🐞 🐜 🐢 🐍 🦎 🐙 🦑 🦀 🐠 🐟 🐬 🐳 🦈 🐊 🐘 🦒 🦓 🐪 🐕 🐈 🌵 🌲 🌳 🌴 🌱 🌿 🍀 🍁 🍄 🌷 🌹 🌻 🌼 🌸',
  '🍔': '🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🥑 🥦 🥕 🌽 🌶️ 🥔 🍞 🥐 🧀 🥚 🍳 🥞 🥓 🥩 🍗 🍖 🌭 🍔 🍟 🍕 🥪 🌮 🌯 🥗 🍝 🍜 🍲 🍛 🍣 🍱 🥟 🍤 🍙 🍚 🍦 🍩 🍪 🎂 🍰 🧁 🍫 🍬 🍭 🍿 ☕ 🍵 🥤 🧃 🍺 🍷 🥂',
  '⚽': '⚽ 🏀 🏈 ⚾ 🎾 🏐 🏉 🎱 🏓 🏸 🥊 🥋 ⛳ 🏹 🎣 🎿 ⛸️ 🏂 🏋️ 🤸 🏊 🚴 🧘 🎮 🕹️ 🎲 🧩 🎯 🎳 🎨 🎬 🎤 🎧 🎼 🎹 🥁 🎷 🎺 🎸 🎻 📚',
  '🚗': '🚗 🚕 🚙 🚌 🚎 🏎️ 🚓 🚑 🚒 🚚 🚜 🏍️ 🚲 🛴 ✈️ 🚀 🛸 🚁 ⛵ 🚤 🚢 🚂 🚇 🏠 🏡 🏫 🏥 🏦 🏨 🏰 ⛪ 🕌 🗽 🗼 🎡 🎢 ⛺ 🌋 🏖️ 🏝️ 🌅 🌃 🌉',
  '💡': '⌚ 📱 💻 🖥️ 🖨️ 📷 📹 📺 📻 ⏰ 🔋 🔌 💡 🔦 🕯️ 💸 💵 💳 💎 🔧 🔨 🔑 🗝️ 🚪 🛏️ 🛁 🚿 🧸 🛒 🎁 📦 ✉️ 📝 📌 📎 ✂️ 🔒 🔓 ❤️‍🩹 💊 🩺 🧼 🧻',
};

/* ------------------------------------------------------------------ helpers */
function kindOfMime(mime) {
  mime = (mime || '').toLowerCase();
  if (mime === 'image/gif') return 'gif';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'file';
}
const MK_LABEL = { image: '📷 Photo', gif: '🎞 GIF', video: '🎥 Video', voice: '🎤 Voice message', audio: '🎵 Audio', file: '📎 File' };
const previewText = m => m.kind === 'loc' ? '📍 Location' : m.kind === 'media' ? (MK_LABEL[m.mk] || '📎 File') + (m.body ? ' ' + m.body : '') : (m.body || '');
const isEmojiOnly = t => t && t.length <= 16 && /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200d|\ufe0f|\s)+$/u.test(t) && (t.match(/\p{Extended_Pictographic}/gu) || []).length <= 3;

function blobUrl(m) {
  if (!m.blob) return null;
  let u = Chat.urls.get(m.id);
  if (!u) { u = URL.createObjectURL(m.blob); Chat.urls.set(m.id, u); }
  return u;
}
function dropUrl(id) { const u = Chat.urls.get(id); if (u) { URL.revokeObjectURL(u); Chat.urls.delete(id); } }

/** Tiny blurred preview (~1 KB) sent with the announcement so the receiver sees something right away. */
async function makeThumb(blob, mk) {
  let url = null;
  try {
    let src, w, h;
    if (mk === 'image' || mk === 'gif') {
      const bmp = await createImageBitmap(blob); w = bmp.width; h = bmp.height; src = bmp;
    } else if (mk === 'video') {
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      url = URL.createObjectURL(blob); v.src = url;
      await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = rej; setTimeout(rej, 6000); });
      try {
        v.currentTime = Math.min(0.5, (v.duration || 1) / 2);
        await new Promise(r => { v.onseeked = r; setTimeout(r, 1500); });
      } catch (e) { /* keep first frame */ }
      w = v.videoWidth; h = v.videoHeight; src = v;
    } else return null;
    if (!w || !h) return null;
    for (const target of [28, 20, 14]) {
      const sc = target / Math.max(w, h);
      const cw = Math.max(1, Math.round(w * sc)), ch = Math.max(1, Math.round(h * sc));
      const c = document.createElement('canvas'); c.width = cw; c.height = ch;
      c.getContext('2d').drawImage(src, 0, 0, cw, ch);
      const data = c.toDataURL('image/jpeg', 0.45);
      if (data.length < 2200) return { thumb: data, w, h };
    }
    return { thumb: null, w, h };
  } catch (e) { return null; }
  finally { if (url) URL.revokeObjectURL(url); }
}

async function setStatus(id, from, to) {
  const r = await DB.get('messages', id);
  if (r && from.includes(r.status)) { r.status = to; await DB.put('messages', r); Bus.emit('messages', r.peer); }
}

/* ------------------------------------------------------------------ sending */
async function deliver(peer, row, kind, meta, body) {
  await DB.put('messages', row); Bus.emit('messages', peer);
  try { await Core.sendMail(peer, body, kind, meta); await setStatus(row.id, ['sending'], 'sent'); }
  catch (e) { await setStatus(row.id, ['sending'], 'failed'); App.toast('Could not send: ' + e.message); }
}

function takeReply() {
  const r = Chat.reply; Chat.reply = null; $('#replyBar').classList.add('hidden');
  return r ? { name: String(r.name).slice(0, 30), preview: String(r.preview).slice(0, 80) } : null;
}

async function sendText(peer, text) {
  text = text.slice(0, 2000);
  const mid = uid(), reply = takeReply();
  await deliver(peer, { id: mid, mid, peer, dir: 'out', ts: Date.now(), kind: 'text', body: text, reply, status: 'sending' },
    'text', { mid, reply }, text);
}

async function sendMedia(peer, blob, name, opts) {
  opts = opts || {};
  if (blob.size > Files.MAX) throw new Error('File too large (limit 100 MB)');
  const mk = opts.mk || kindOfMime(blob.type);
  const t = (await makeThumb(blob, mk)) || {};
  const mid = uid(), reply = takeReply();
  name = String(name || 'file').slice(0, 80);
  const file = { name, size: blob.size, mime: blob.type || 'application/octet-stream', w: t.w || 0, h: t.h || 0, dur: opts.dur || 0 };
  const row = { id: mid, mid, peer, dir: 'out', ts: Date.now(), kind: 'media', mk, body: opts.caption || '', file, blob, thumb: t.thumb || null, reply, status: 'sending' };
  await deliver(peer, row, 'media', Object.assign({ mid, mk, thumb: t.thumb || null, reply }, file), row.body);
}

async function sendLocation(peer, loc) {
  const mid = uid(), reply = takeReply();
  await deliver(peer, { id: mid, mid, peer, dir: 'out', ts: Date.now(), kind: 'loc', body: '', loc, reply, status: 'sending' },
    'loc', { mid, lat: loc.lat, lng: loc.lng, acc: loc.acc, reply }, '');
}

async function reactTo(m, emoji) {
  const me = Core.me.number;
  m.reactions = m.reactions || {};
  const next = m.reactions[me] === emoji ? '' : emoji;
  if (next) m.reactions[me] = next; else delete m.reactions[me];
  await DB.put('messages', m); Bus.emit('messages', m.peer);
  Core.sendMail(m.peer, '', 'react', { mid: m.mid, emoji: next }).catch(() => {});
}

async function deleteForMe(m) { dropUrl(m.id); await DB.del('messages', m.id); Bus.emit('messages', m.peer); }
async function deleteForEveryone(m) {
  Core.sendMail(m.peer, '', 'del', { mid: m.mid }).catch(() => {});
  await deleteForMe(m);
}

/* ------------------------------------------------------------------ receiving */
Bus.onAsync('mail', async (key, m) => {
  const kind = m.kind || 'text', peer = String(m.from || '');
  if (!isAppNumber(peer)) return;
  let meta = {};
  try { meta = m.meta ? JSON.parse(m.meta) : {}; } catch (e) { meta = {}; }
  if (!App.contacts[peer] && m.fromName) App.unknownNames[peer] = String(m.fromName).slice(0, 30);

  if (kind === 'ack') {
    const r = await DB.get('messages', meta.mid);
    if (r && r.dir === 'out' && r.peer === peer && r.status !== 'delivered') { r.status = 'delivered'; await DB.put('messages', r); Bus.emit('messages', peer); }
    return;
  }
  if (kind === 'react') {
    const r = (await DB.get('messages', meta.mid)) || (await DB.get('messages', rid(peer, meta.mid)));
    if (r && r.peer === peer) {
      r.reactions = r.reactions || {};
      if (meta.emoji) r.reactions[peer] = String(meta.emoji).slice(0, 8); else delete r.reactions[peer];
      await DB.put('messages', r); Bus.emit('messages', peer);
      if (meta.emoji && r.dir === 'out') Native.call('notify', App.nameOf(peer), 'Reacted ' + meta.emoji + ' to your message');
    }
    return;
  }
  if (kind === 'del') {
    const r = await DB.get('messages', rid(peer, meta.mid));
    if (r) { dropUrl(r.id); await DB.del('messages', r.id); Bus.emit('messages', peer); }
    return;
  }

  const mid = String(meta.mid || key), id = rid(peer, mid);
  if (await DB.get('messages', id)) return; // duplicate delivery
  const row = { id, mid, peer, dir: 'in', ts: Date.now(), status: 'done', reply: null };
  if (meta.reply && typeof meta.reply === 'object') row.reply = { name: String(meta.reply.name || '').slice(0, 30), preview: String(meta.reply.preview || '').slice(0, 80) };

  if (kind === 'text') { row.kind = 'text'; row.body = String(m.body || '').slice(0, 2000); }
  else if (kind === 'media') {
    row.kind = 'media';
    row.mk = ['image', 'gif', 'video', 'voice', 'audio', 'file'].includes(meta.mk) ? meta.mk : 'file';
    row.body = String(m.body || '').slice(0, 500);
    row.file = { name: String(meta.name || 'file').slice(0, 80), size: Math.max(0, +meta.size || 0), mime: String(meta.mime || '').slice(0, 80), w: +meta.w || 0, h: +meta.h || 0, dur: +meta.dur || 0 };
    row.thumb = (typeof meta.thumb === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(meta.thumb)) ? meta.thumb : null;
    row.status = 'remote';
  } else if (kind === 'loc') {
    const lat = +meta.lat, lng = +meta.lng;
    if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
    row.kind = 'loc'; row.loc = { lat, lng, acc: +meta.acc || 0 };
  } else return;

  await DB.put('messages', row);
  Core.sendMail(peer, '', 'ack', { mid }).catch(() => {});
  const visible = App.thread === peer && document.visibilityState === 'visible';
  if (!visible) Native.call('notify', (App.contacts[peer] || {}).name || App.unknownNames[peer] || Util.fmt(peer), previewText(row).slice(0, 120));
  Bus.emit('messages', peer);
  if (row.kind === 'media' && row.mk === 'voice' && Settings.v.autoVoice) Files.fetch(row).catch(() => {});
});

Bus.on('media-downloaded', async row => {
  if (!Settings.v.autoSaveMedia || row.mk === 'voice' || !row.blob) return;
  const label = await saveBlob(row.blob, row.file.name, row.file.mime, true);
  if (label) {
    const r = await DB.get('messages', row.id);
    if (r) { r.savedAs = label; await DB.put('messages', r); Bus.emit('messages', r.peer); }
  }
});

Bus.on('messages', peer => {
  if (App.thread === peer) { renderThreadMsgs(); if (document.visibilityState === 'visible') markRead(peer); }
  if (App.tab === 'chat') renderChatList();
  refreshBadges();
});
Bus.on('progress', (id, frac) => {
  const b = document.querySelector(`[data-prog="${CSS.escape(id)}"]`); if (b) b.style.width = Math.round(frac * 100) + '%';
});

/* ------------------------------------------------------------------ chat list / unread */
async function unreadTotal() {
  const all = await DB.all('messages'); let n = 0;
  all.forEach(m => { if (m.dir === 'in' && m.ts > (App.lastRead[m.peer] || 0)) n++; });
  return n;
}
async function markRead(peer) { App.lastRead[peer] = Date.now(); await DB.kvSet('lastRead', App.lastRead); refreshBadges(); }

async function renderChatList() {
  const list = $('#chatList'); list.replaceChildren();
  const all = await DB.all('messages'), by = {};
  all.forEach(m => { if (!by[m.peer] || m.ts > by[m.peer].ts) by[m.peer] = m; });
  Object.keys(App.contacts).filter(isAppNumber).forEach(n => { if (!by[n]) by[n] = null; });
  const rows = Object.entries(by).sort((a, b) => ((b[1] && b[1].ts) || 0) - ((a[1] && a[1].ts) || 0)).slice(0, 200);
  App.track(rows.slice(0, 40).map(r => r[0]));
  if (!rows.length) return list.append(el('div', { class: 'empty', text: 'No conversations yet. Add a Family Phone contact to start chatting.' }));
  rows.forEach(([peer, last]) => {
    const name = App.contacts[peer] ? App.contacts[peer].name : (App.unknownNames[peer] || Util.fmt(peer));
    const unread = last && last.dir === 'in' && last.ts > (App.lastRead[peer] || 0);
    list.append(el('div', { class: 'row-item', onclick: () => openThread(peer) },
      App.avatar(name, peer),
      el('div', { class: 'grow' }, el('b', { text: (unread ? '● ' : '') + name }),
        el('span', { text: last ? (last.dir === 'out' ? 'You: ' : '') + previewText(last) : 'Say hello' })),
      last ? el('span', { class: 'hint', text: fmtTime(last.ts) }) : null));
  });
}

/* ------------------------------------------------------------------ thread */
function openThread(peer) {
  if (!isAppNumber(peer)) return App.toast('Chat only works with Family Phone numbers (10 digits).');
  App.thread = peer; Chat.reply = null;
  $('#replyBar').classList.add('hidden'); $('#emojiPanel').classList.add('hidden'); $('#attachMenu').classList.add('hidden');
  $('#threadName').textContent = App.nameOf(peer);
  const d = $('#threadDot'); d.dataset.dot = peer; d.classList.toggle('on', !!App.presence[peer]);
  App.track([peer]);
  $('#thread').classList.remove('hidden');
  updateSendMic();
  renderThreadMsgs(true); markRead(peer);
}
function closeThread() {
  App.thread = null; $('#thread').classList.add('hidden');
  if (Chat.rec) stopVoice(false);
  if (App.tab === 'chat') renderChatList();
}
$('#threadBack').addEventListener('click', closeThread);
$('#threadCall').addEventListener('click', () => placeCall(App.thread, App.nameOf(App.thread)));
$('#threadMedia').addEventListener('click', () => openGallery(App.thread));

const dayLabel = ts => {
  const d = new Date(ts), n = new Date();
  if (d.toDateString() === n.toDateString()) return 'Today';
  if (d.toDateString() === new Date(n - 864e5).toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
};

async function renderThreadMsgs(forceBottom) {
  const box = $('#msgs'), peer = App.thread; if (!peer) return;
  const msgs = (await DB.byPeer(peer)).sort((a, b) => a.ts - b.ts);
  if (App.thread !== peer) return;
  const stick = forceBottom || box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  const keep = box.scrollTop;
  box.replaceChildren();
  if (!App.contacts[peer]) {
    box.append(el('button', { class: 'secondary', onclick: () => openContactSheet({ number: peer, name: App.unknownNames[peer] || '' }) }, 'Add ' + Util.fmt(peer) + ' to contacts'));
  }
  let lastDay = '';
  msgs.forEach(m => {
    const day = dayLabel(m.ts);
    if (day !== lastDay) { box.append(el('div', { class: 'daysep' }, el('span', { text: day }))); lastDay = day; }
    box.append(bubble(m));
  });
  box.scrollTop = stick ? box.scrollHeight : keep;
}

function ticks(m) {
  if (m.dir !== 'out') return '';
  return { sending: ' ⏳', sent: ' ✓', delivered: ' ✓✓', failed: ' ⚠ failed' }[m.status] || '';
}

function bubble(m) {
  const big = m.kind === 'text' && isEmojiOnly(m.body);
  const b = el('div', { class: 'bubble ' + m.dir + (big ? ' bigemoji' : '') + (m.kind === 'media' ? ' hasmedia' : ''), 'data-id': m.id });
  if (m.reply) b.append(el('div', { class: 'quote' }, el('b', { text: m.reply.name }), el('span', { text: m.reply.preview })));
  if (m.kind === 'media') b.append(mediaNode(m));
  else if (m.kind === 'loc') b.append(locNode(m));
  if (m.body) b.append(el('div', { class: 'txt', text: m.body }));
  b.append(el('small', { text: fmtTime(m.ts) + ticks(m) }));
  const rs = Object.values(m.reactions || {});
  if (rs.length) b.append(el('div', { class: 'reacts' }, rs.join(' ')));

  let t;
  const start = () => { t = setTimeout(() => openMessageActions(m), 450); };
  const cancel = () => clearTimeout(t);
  b.addEventListener('touchstart', start, { passive: true });
  ['touchend', 'touchmove', 'touchcancel'].forEach(ev => b.addEventListener(ev, cancel, { passive: true }));
  b.addEventListener('contextmenu', e => { e.preventDefault(); openMessageActions(m); });
  return b;
}

function mediaNode(m) {
  const f = m.file, mk = m.mk, have = !!m.blob;
  const wrap = el('div', { class: 'mediawrap' });

  if (mk === 'image' || mk === 'gif' || mk === 'video') {
    const w = Math.min(240, f.w >= f.h ? 240 : Math.max(120, Math.round(240 * f.w / (f.h || 1))));
    const box = el('div', { class: 'media', style: `width:${w}px;aspect-ratio:${f.w || 4}/${f.h || 3}` });
    if (have && mk === 'video') {
      box.append(el('video', { src: blobUrl(m), controls: true, playsinline: true, preload: 'metadata', poster: m.thumb || null }));
    } else if (have) {
      const img = el('img', { src: blobUrl(m), alt: f.name });
      img.addEventListener('click', () => openLightboxFor(m));
      box.append(img);
    } else {
      if (m.thumb) box.append(el('img', { class: 'blurry', src: m.thumb, alt: '' }));
      else box.classList.add('nothumb');
      box.append(downloadOverlay(m));
    }
    wrap.append(box);
  } else if (mk === 'voice' || mk === 'audio') {
    const row = el('div', { class: 'voice' });
    if (have) row.append(el('audio', { src: blobUrl(m), controls: true, preload: 'metadata' }));
    else row.append(el('span', { text: (mk === 'voice' ? '🎤 ' : '🎵 ') + (f.dur ? fmtDur(Math.round(f.dur)) : fmtSize(f.size)) }), downloadOverlay(m, true));
    wrap.append(row);
  } else {
    const row = el('div', { class: 'filecard' },
      el('div', { class: 'ficon', text: '📄' }),
      el('div', { class: 'grow' }, el('b', { text: f.name }), el('span', { text: fmtSize(f.size) })));
    if (have) row.append(el('button', { class: 'filebtn', onclick: async () => { const l = await saveBlob(m.blob, f.name, f.mime); if (l) { m.savedAs = l; await DB.put('messages', m); } } }, 'Save'));
    else row.append(downloadOverlay(m, true));
    wrap.append(row);
  }
  if (m.dir === 'in' && m.savedAs) wrap.append(el('div', { class: 'saved', text: '✓ Saved to ' + m.savedAs }));
  return wrap;
}

function downloadOverlay(m, inline) {
  const o = el('div', { class: inline ? 'dl inline' : 'dl' });
  if (m.dir !== 'in') return o;
  if (m.status === 'downloading') {
    o.append(el('div', { class: 'spin', text: '⏳' }), el('div', { class: 'bar' }, el('i', { 'data-prog': m.id })));
  } else {
    o.append(el('button', { class: 'dlbtn', 'aria-label': 'Download', onclick: e => {
      e.stopPropagation();
      Files.fetch(m).catch(err => App.toast(err.message));
    } }, '⬇ ' + fmtSize(m.file.size)));
  }
  return o;
}

function locNode(m) {
  const { lat, lng, acc } = m.loc;
  return el('div', { class: 'loccard' },
    el('div', { class: 'pin', text: '📍' }),
    el('div', { class: 'grow' },
      el('b', { text: m.dir === 'out' ? 'Location you shared' : 'Shared location' }),
      el('span', { text: `${lat.toFixed(5)}, ${lng.toFixed(5)}${acc ? ' · ±' + Math.round(acc) + ' m' : ''}` })),
    el('button', { class: 'filebtn', onclick: () => {
      if (Native.isNative) Native.call('openMap', lat, lng, App.nameOf(m.peer));
      else window.open(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`, '_blank');
    } }, 'Open in Maps'));
}

/* ---- long-press menu */
function openMessageActions(m) {
  if (navigator.vibrate) navigator.vibrate(10);
  const box = el('div', { class: 'stack' });
  box.append(el('div', { class: 'quickreacts' }, QUICK_REACTIONS.map(e =>
    el('button', { onclick: () => { closeSheet(); reactTo(m, e); } }, e))));
  const act = (label, fn, cls) => box.append(el('button', { class: cls || 'secondary', onclick: () => { closeSheet(); fn(); } }, label));
  act('↩ Reply', () => {
    Chat.reply = { name: m.dir === 'out' ? 'You' : App.nameOf(m.peer), preview: previewText(m) };
    $('#rbName').textContent = Chat.reply.name; $('#rbText').textContent = Chat.reply.preview;
    $('#replyBar').classList.remove('hidden'); $('#msgInput').focus();
  });
  if (m.body) act('⧉ Copy text', () => copyText(m.body));
  if (m.kind === 'media' && m.blob) act('⬇ Save to phone', async () => { const l = await saveBlob(m.blob, m.file.name, m.file.mime); if (l) { m.savedAs = l; await DB.put('messages', m); Bus.emit('messages', m.peer); } });
  if (m.kind === 'media' && m.dir === 'in' && m.blob) act('↺ Free up space (remove from app)', async () => {
    dropUrl(m.id); m.blob = null; m.status = 'remote'; await DB.put('messages', m); Bus.emit('messages', m.peer);
  });
  act('Delete for me', () => deleteForMe(m), 'danger');
  if (m.dir === 'out') act('Delete for everyone', () => deleteForEveryone(m), 'danger');
  openSheet('Message', box);
}
function copyText(t) {
  const done = () => App.toast('Copied');
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, () => legacyCopy(t, done));
  else legacyCopy(t, done);
}
function legacyCopy(t, done) {
  const ta = el('textarea', { style: 'position:fixed;opacity:0' }); ta.value = t; document.body.append(ta); ta.select();
  try { document.execCommand('copy'); done(); } catch (e) { App.toast('Could not copy'); } ta.remove();
}

/* ------------------------------------------------------------------ composer */
const input = $('#msgInput');
function updateSendMic() {
  const has = input.value.trim().length > 0;
  $('#sendBtn').classList.toggle('hidden', !has);
  $('#micBtn').classList.toggle('hidden', has);
}
input.addEventListener('input', updateSendMic);
$('#composer').addEventListener('submit', async ev => {
  ev.preventDefault();
  const text = input.value.trim(), peer = App.thread;
  if (!text || !peer) return;
  input.value = ''; updateSendMic();
  await sendText(peer, text);
});
$('#rbClose').addEventListener('click', () => { Chat.reply = null; $('#replyBar').classList.add('hidden'); });

/* emoji */
(function buildEmojiPanel() {
  const panel = $('#emojiPanel');
  const tabs = el('div', { class: 'etabs' }), grid = el('div', { class: 'egrid' });
  const show = cat => {
    [...tabs.children].forEach(t => t.classList.toggle('on', t.dataset.c === cat));
    grid.replaceChildren(...EMOJI[cat].split(' ').map(e => el('button', { type: 'button', onclick: () => insertEmoji(e) }, e)));
    grid.scrollTop = 0;
  };
  Object.keys(EMOJI).forEach(c => tabs.append(el('button', { type: 'button', 'data-c': c, onclick: () => show(c) }, c)));
  panel.append(tabs, grid); show('😀');
})();
function insertEmoji(e) {
  const s = input.selectionStart == null ? input.value.length : input.selectionStart;
  const t = input.selectionEnd == null ? s : input.selectionEnd;
  input.value = input.value.slice(0, s) + e + input.value.slice(t);
  input.selectionStart = input.selectionEnd = s + e.length;
  updateSendMic();
}
$('#emojiBtn').addEventListener('click', () => {
  $('#attachMenu').classList.add('hidden');
  $('#emojiPanel').classList.toggle('hidden');
});
input.addEventListener('focus', () => $('#emojiPanel').classList.add('hidden'));

/* attach menu */
$('#attachBtn').addEventListener('click', () => {
  $('#emojiPanel').classList.add('hidden');
  $('#attachMenu').classList.toggle('hidden');
});
$$('#attachMenu button').forEach(b => b.addEventListener('click', () => {
  $('#attachMenu').classList.add('hidden');
  ({
    media: () => $('#pickMedia').click(),
    file: () => $('#pickFile').click(),
    gif: () => openGifSheet(App.thread),
    loc: () => openLocationSheet(App.thread),
  })[b.dataset.a]();
}));
['#pickMedia', '#pickFile'].forEach(sel => $(sel).addEventListener('change', async ev => {
  const files = [...ev.target.files]; ev.target.value = '';
  const peer = App.thread; if (!peer) return;
  for (const f of files.slice(0, 10)) {
    try { await sendMedia(peer, f, f.name); } catch (e) { App.toast(e.message); }
  }
}));

/* voice notes */
$('#micBtn').addEventListener('click', startVoice);
async function startVoice() {
  if (Chat.rec) return;
  let stream;
  try { stream = await getMic(); } catch (e) { return App.toast(e.message); }
  const chunks = [], rec = new MediaRecorder(stream);
  rec.ondataavailable = e => e.data && e.data.size && chunks.push(e.data);
  Chat.rec = { rec, stream, chunks, t0: Date.now(), peer: App.thread };
  rec.start(250);
  $('#recBar').classList.remove('hidden'); $('#composer').classList.add('hidden');
  const tick = () => {
    if (!Chat.rec) return;
    const s = Math.floor((Date.now() - Chat.rec.t0) / 1000);
    $('#recTime').textContent = fmtDur(s);
    if (s >= 300) return stopVoice(true);
    Chat.rec.timer = setTimeout(tick, 250);
  };
  tick();
}
function stopVoice(send) {
  const r = Chat.rec; if (!r) return;
  Chat.rec = null; clearTimeout(r.timer);
  const dur = (Date.now() - r.t0) / 1000;
  $('#recBar').classList.add('hidden'); $('#composer').classList.remove('hidden');
  r.rec.onstop = async () => {
    r.stream.getTracks().forEach(t => t.stop());
    if (!send || dur < 1 || !r.chunks.length) return;
    try { await sendMedia(r.peer, new Blob(r.chunks, { type: r.rec.mimeType || 'audio/webm' }), `voice-${Date.now()}.webm`, { mk: 'voice', dur }); }
    catch (e) { App.toast(e.message); }
  };
  try { r.rec.stop(); } catch (e) { r.stream.getTracks().forEach(t => t.stop()); }
}
$('#recSend').addEventListener('click', () => stopVoice(true));
$('#recCancel').addEventListener('click', () => stopVoice(false));

/* location (always asks first) */
async function openLocationSheet(peer) {
  const status = el('p', { text: 'Finding your location…' });
  const send = el('button', { class: 'primary', disabled: true }, 'Send this location');
  openSheet('Share location', el('div', { class: 'stack' }, status, send,
    el('p', { text: 'Only your current position is sent, once, to this person. It is not tracked or updated afterwards.' })));
  if (!navigator.geolocation) return (status.textContent = 'Location is not available on this device.');
  navigator.geolocation.getCurrentPosition(pos => {
    const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy || 0 };
    status.textContent = `📍 ${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)} (±${Math.round(loc.acc)} m)`;
    send.disabled = false;
    send.onclick = async () => { closeSheet(); await sendLocation(peer, loc); };
  }, err => {
    if (err.code === 1) { Native.call('requestLocation'); status.textContent = 'Allow location access when Android asks, then tap Location again.'; }
    else status.textContent = 'Could not get your location. Move near a window and try again.';
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
}

/* GIFs (GIPHY: free API key from developers.giphy.com, pasted in Settings) */
function openGifSheet(peer) {
  const key = Settings.v.giphyKey;
  if (!key) {
    const k = el('input', { placeholder: 'Paste your GIPHY API key' });
    return openSheet('GIFs', el('div', { class: 'stack' },
      el('p', { text: 'GIF search uses GIPHY. Get a free API key at developers.giphy.com (create an app, choose API), paste it here once, and GIF search works. You can also attach any GIF file with the 📎 button.' }),
      k, el('button', { class: 'primary', onclick: async () => {
        Settings.v.giphyKey = k.value.trim(); await Settings.save(); closeSheet(); if (Settings.v.giphyKey) openGifSheet(peer);
      } }, 'Save key')));
  }
  const q = el('input', { type: 'search', placeholder: 'Search GIFs' });
  const grid = el('div', { class: 'gifgrid' });
  const load = async () => {
    grid.replaceChildren(el('p', { text: 'Loading…' }));
    try {
      const term = q.value.trim();
      const url = term
        ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(key)}&q=${encodeURIComponent(term)}&limit=24&rating=pg-13`
        : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(key)}&limit=24&rating=pg-13`;
      const r = await fetch(url);
      if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'GIPHY rejected the API key' : 'GIPHY error ' + r.status);
      const data = (await r.json()).data || [];
      grid.replaceChildren(...data.map(d => {
        const prev = d.images.fixed_height_small || d.images.fixed_height;
        const full = d.images.downsized_medium || d.images.downsized || d.images.original;
        return el('img', { src: prev.url, alt: d.title || 'GIF', onclick: async () => {
          try {
            App.toast('Sending GIF…');
            const blob = await (await fetch(full.url)).blob();
            closeSheet();
            await sendMedia(peer, new Blob([blob], { type: 'image/gif' }), 'giphy.gif', { mk: 'gif' });
          } catch (e) { App.toast('Could not load that GIF'); }
        } });
      }));
      if (!data.length) grid.replaceChildren(el('p', { text: 'No GIFs found' }));
    } catch (e) { grid.replaceChildren(el('p', { class: 'error', text: e.message })); }
  };
  let tt; q.addEventListener('input', () => { clearTimeout(tt); tt = setTimeout(load, 450); });
  openSheet('GIFs', el('div', {}, q, grid, el('p', { class: 'hint', text: 'Powered by GIPHY' })));
  load();
}

/* ------------------------------------------------------------------ gallery + viewer */
let lb = { list: [], i: 0 };

async function mediaList(peer) {
  const all = peer ? await DB.byPeer(peer) : await DB.all('messages');
  return all.filter(m => m.kind === 'media' && ['image', 'gif', 'video'].includes(m.mk) && m.blob).sort((a, b) => b.ts - a.ts);
}

async function openGallery(peer) {
  const list = await mediaList(peer);
  const box = el('div', {});
  box.append(el('p', { text: list.length
    ? `${list.length} photo${list.length === 1 ? '' : 's'} & videos` + (peer ? ' with ' + App.nameOf(peer) : '') + '. Downloaded items are also saved on your phone in the "Family Phone" folder.'
    : 'Nothing downloaded yet. Tap a blurred photo in a chat to download it and it will appear here.' }));
  const grid = el('div', { class: 'gallery' });
  list.forEach((m, i) => {
    const cell = el('div', { class: 'gcell', onclick: () => openLightbox(list, i) });
    if (m.mk === 'video') cell.append(el('video', { src: blobUrl(m), preload: 'metadata', muted: true, playsinline: true }), el('span', { class: 'play', text: '▶' }));
    else cell.append(el('img', { src: blobUrl(m), alt: '' }));
    grid.append(cell);
  });
  box.append(grid);
  openSheet(peer ? 'Photos & videos' : 'All photos & videos', box);
}

async function openLightboxFor(m) {
  const list = (await mediaList(m.peer)).reverse(); // oldest first in a chat
  openLightbox(list, Math.max(0, list.findIndex(x => x.id === m.id)));
}

function openLightbox(list, i) {
  lb = { list, i };
  $('#lightbox').classList.remove('hidden');
  showLightbox();
}
function showLightbox() {
  const m = lb.list[lb.i]; if (!m) return closeLightbox();
  const stage = $('#lbStage'); stage.replaceChildren();
  stage.append(m.mk === 'video'
    ? el('video', { src: blobUrl(m), controls: true, autoplay: true, playsinline: true })
    : el('img', { src: blobUrl(m), alt: m.file.name }));
  $('#lbTitle').textContent = `${App.nameOf(m.peer)} · ${fmtTime(m.ts)}`;
  $('#lbPrev').classList.toggle('hidden', lb.i <= 0);
  $('#lbNext').classList.toggle('hidden', lb.i >= lb.list.length - 1);
}
function closeLightbox() { $('#lightbox').classList.add('hidden'); $('#lbStage').replaceChildren(); }
$('#lbClose').addEventListener('click', closeLightbox);
$('#lbPrev').addEventListener('click', () => { if (lb.i > 0) { lb.i--; showLightbox(); } });
$('#lbNext').addEventListener('click', () => { if (lb.i < lb.list.length - 1) { lb.i++; showLightbox(); } });
$('#lbSave').addEventListener('click', async () => {
  const m = lb.list[lb.i]; if (!m) return;
  const l = await saveBlob(m.blob, m.file.name, m.file.mime);
  if (l) { m.savedAs = l; await DB.put('messages', m); }
});
$('#lbDel').addEventListener('click', async () => {
  const m = lb.list[lb.i]; if (!m || !confirm('Delete this from the app?')) return;
  await deleteForMe(m); lb.list.splice(lb.i, 1);
  if (!lb.list.length) closeLightbox(); else { lb.i = Math.min(lb.i, lb.list.length - 1); showLightbox(); }
});
(function swipe() {
  let x0 = null; const st = $('#lbStage');
  st.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
  st.addEventListener('touchend', e => {
    if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (dx < -60) $('#lbNext').click(); else if (dx > 60) $('#lbPrev').click();
  }, { passive: true });
})();
