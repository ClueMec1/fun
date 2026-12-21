'use strict';
/* Native shim, Firebase identity/presence, ephemeral mailbox and ephemeral signaling.
   Firebase holds ONLY: the number directory + presence, undelivered messages, and WebRTC
   signaling. Messages/signals are deleted the moment they are consumed. */

const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCm9MwkXtDAT2CUDGrrMIwEUOwwj3DJ6A0",
  authDomain: "web-rtc-4482c.firebaseapp.com",
  databaseURL: "https://web-rtc-4482c-default-rtdb.firebaseio.com",
  projectId: "web-rtc-4482c",
  storageBucket: "web-rtc-4482c.firebasestorage.app",
  messagingSenderId: "105275895768",
  appId: "1:105275895768:web:305740d12e262d57a5ccad",
  measurementId: "G-9DYKGT2MEJ"
};

const STALE_MS = 30 * 24 * 3600 * 1000; // an unused number can be re-claimed after 30 days offline

const Native = {
  isNative: typeof NativeBridge !== 'undefined',
  call(fn, ...args) {
    if (!this.isNative) return undefined;
    try { return NativeBridge[fn](...args); } catch (e) { console.warn('native', fn, e); }
  },
  info() { try { return JSON.parse(this.call('info') || '{}'); } catch (e) { return {}; } },
};

const Bus = (() => {
  const h = {};
  return {
    on(e, f) { (h[e] = h[e] || []).push(f); },
    emit(e, ...a) { (h[e] || []).forEach(f => { try { f(...a); } catch (x) { console.error(e, x); } }); },
  };
})();

const Core = {
  me: null,          // { name, number }
  uid: null,
  connected: false,
  offset: 0,         // server clock offset
  _started: false,
  _unsubs: [],

  serverNow() { return Date.now() + this.offset; },

  async init() {
    firebase.initializeApp(FIREBASE_CONFIG);
    this.auth = firebase.auth();
    this.db = firebase.database();
    this.TS = firebase.database.ServerValue.TIMESTAMP;
    this.db.ref('.info/serverTimeOffset').on('value', s => { this.offset = s.val() || 0; });
  },

  /** Anonymous auth gives every install a stable uid used by the security rules. */
  async signIn() {
    if (this.auth.currentUser) { this.uid = this.auth.currentUser.uid; return; }
    try {
      const cred = await this.auth.signInAnonymously();
      this.uid = cred.user.uid;
    } catch (e) {
      if (e.code === 'auth/operation-not-allowed' || e.code === 'auth/admin-restricted-operation') {
        throw new Error('Enable Anonymous sign-in in the Firebase console (Authentication > Sign-in method).');
      }
      throw new Error('Could not reach Firebase. Check Wi-Fi and try again.');
    }
  },

  /** Claim a 10-digit virtual number. The first claimant wins; a newer claimant is refused. */
  async claim(name, number) {
    await this.signIn();
    const ref = this.db.ref('users/' + number);
    const now = this.serverNow();
    const me = this.uid;
    let res;
    try {
      res = await ref.transaction(cur => {
        const fresh = { uid: me, name, nameLower: name.toLowerCase(), online: true, lastSeen: this.TS };
        if (cur === null) return fresh;
        if (cur.uid === me) return fresh;
        if (cur.lastSeen && now - cur.lastSeen > STALE_MS) return fresh;
        return undefined; // abort: somebody else owns it
      }, undefined, false);
    } catch (e) {
      if (e.code === 'PERMISSION_DENIED' || /permission/i.test(e.message || '')) throw new Error('TAKEN');
      throw e;
    }
    if (!res.committed) throw new Error('TAKEN');
    this.me = { name, number };
    await DB.kvSet('profile', this.me);
  },

  /** Start presence, mailbox and signaling listeners for the signed-in user. */
  start() {
    if (this._started || !this.me) return;
    this._started = true;
    const n = this.me.number, db = this.db, TS = this.TS;
    const meRef = db.ref('users/' + n);

    const conn = db.ref('.info/connected');
    conn.on('value', async s => {
      this.connected = !!s.val();
      Bus.emit('conn', this.connected);
      if (!this.connected) return;
      try {
        await meRef.onDisconnect().update({ online: false, lastSeen: TS });
        await meRef.update({ online: true, lastSeen: TS });
      } catch (e) { console.warn('presence', e); }
    });
    this._unsubs.push(() => conn.off());

    // If someone else took over our number (we were offline > 30 days) we must sign out.
    const owner = db.ref('users/' + n + '/uid');
    owner.on('value', s => { if (s.exists() && s.val() !== this.uid) Bus.emit('lost-number'); });
    this._unsubs.push(() => owner.off());

    // Offline mailbox: save locally FIRST, then delete from Firebase.
    const mail = db.ref('mailbox/' + n);
    mail.on('child_added', async snap => {
      const m = snap.val() || {};
      try {
        await Bus.emit_async('mail', snap.key, m);
        await snap.ref.remove();
      } catch (e) { console.warn('mail not consumed, will retry on restart', e); }
    });
    this._unsubs.push(() => mail.off());

    // WebRTC signaling: delete immediately after consumption.
    const sig = db.ref('signals/' + n);
    sig.on('child_added', snap => {
      const s = snap.val() || {};
      snap.ref.remove().catch(() => {});
      if (this.serverNow() - (s.ts || 0) > 90000 && s.kind === 'offer') return; // stale offer
      Bus.emit('signal', s);
    });
    this._unsubs.push(() => sig.off());
  },

  async stop(release) {
    this._unsubs.forEach(f => { try { f(); } catch (e) {} });
    this._unsubs = [];
    this._started = false;
    if (this.me && this.db) {
      const ref = this.db.ref('users/' + this.me.number);
      try {
        await ref.onDisconnect().cancel();
        if (release) await ref.remove(); else await ref.update({ online: false, lastSeen: this.TS });
      } catch (e) { console.warn(e); }
    }
  },

  // ---- sending -------------------------------------------------------------------------

  /** kind: text | media | loc | react | ack | del.  meta: small JSON object (previews, ids, coordinates). */
  sendMail(to, body, kind, meta) {
    const m = { from: this.me.number, fromName: this.me.name, ts: this.TS, body: body || '', kind: kind || 'text' };
    if (meta) m.meta = JSON.stringify(meta);
    return this.db.ref('mailbox/' + to).push(m);
  },

  signal(to, payload) {
    return this.db.ref('signals/' + to).push(Object.assign({ from: this.me.number, fromName: this.me.name, ts: this.TS }, payload));
  },

  // ---- directory ------------------------------------------------------------------------

  async lookup(number) {
    const s = await this.db.ref('users/' + number).once('value');
    return s.exists() ? s.val() : null;
  },

  async search(q) {
    q = q.trim().toLowerCase();
    if (!q) return [];
    if (/^\d{10}$/.test(q)) {
      const u = await this.lookup(q);
      return u ? [{ number: q, name: u.name, online: !!u.online, lastSeen: u.lastSeen }] : [];
    }
    const s = await this.db.ref('users').orderByChild('nameLower').startAt(q).endAt(q + '\uf8ff').limitToFirst(25).once('value');
    const out = [];
    s.forEach(c => { const v = c.val(); out.push({ number: c.key, name: v.name, online: !!v.online, lastSeen: v.lastSeen }); });
    return out;
  },

  watchPresence(number, cb) {
    const ref = this.db.ref('users/' + number);
    const f = ref.on('value', s => cb(s.exists() ? { online: !!s.val().online, name: s.val().name, lastSeen: s.val().lastSeen } : null));
    return () => ref.off('value', f);
  },
};

// Async-aware emit so the mailbox handler can finish saving before Firebase deletes the item.
Bus.emit_async = async (e, ...a) => { for (const f of (Bus._async && Bus._async[e]) || []) await f(...a); };
Bus.onAsync = (e, f) => { Bus._async = Bus._async || {}; (Bus._async[e] = Bus._async[e] || []).push(f); };
