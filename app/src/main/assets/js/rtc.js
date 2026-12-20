'use strict';
/* WebRTC: voice calls, answering machine + voicemail, greeting, P2P file transfer.
   Everything media-related stays peer to peer. Firebase only carries signaling. */

const Settings = {
  v: { ringSeconds: 25, machine: true, recordVm: true, vmMaxSeconds: 90, turnUrl: '', turnUser: '', turnCred: '' },
  async load() { Object.assign(this.v, await DB.kvGet('settings', {})); },
  async save() { await DB.kvSet('settings', this.v); },
};

function iceConfig() {
  const servers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  const s = Settings.v;
  if (s.turnUrl) servers.push({ urls: s.turnUrl, username: s.turnUser, credential: s.turnCred });
  return { iceServers: servers };
}

async function getMic() {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
  } catch (e) {
    Native.call('requestMic');
    throw new Error('Microphone permission is needed for calls.');
  }
}

/* ------------------------------------------------------------------ greeting */
const Greeting = {
  _pending: {},
  DEFAULT_TEXT: 'The person you are calling is unavailable. Please leave a message after the tone.',

  /** Native TTS -> WAV blob (browser speechSynthesis cannot be captured into a WebRTC track). */
  tts(text) {
    return new Promise((resolve, reject) => {
      if (!Native.isNative) return reject(new Error('Text-to-speech greetings need the Android app.'));
      const id = uid();
      this._pending[id] = { resolve, reject };
      Native.call('ttsToFile', id, text);
      setTimeout(() => { if (this._pending[id]) { delete this._pending[id]; reject(new Error('Text-to-speech timed out')); } }, 20000);
    });
  },

  onTts(id, b64) {
    if (id === 'fail') { Object.values(this._pending).forEach(p => p.reject(new Error('Text-to-speech unavailable'))); this._pending = {}; return; }
    const p = this._pending[id]; if (!p) return;
    delete this._pending[id];
    if (!b64) return p.reject(new Error('Text-to-speech failed'));
    const bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    p.resolve(new Blob([bytes], { type: 'audio/wav' }));
  },

  async get() { return DB.kvGet('greeting', null); },

  async saveTts(text) {
    const blob = await this.tts(text);
    await DB.kvSet('greeting', { type: 'tts', text, blob, mime: 'audio/wav', ts: Date.now() });
  },

  async saveVoice(blob, mime) { await DB.kvSet('greeting', { type: 'voice', blob, mime, ts: Date.now() }); },
  async reset() { await DB.kvSet('greeting', null); },

  /** Decoded greeting for the answering machine; falls back to a default TTS greeting. */
  async buffer(ctx) {
    let g = await this.get();
    if (!g || !g.blob) {
      try { await this.saveTts(this.DEFAULT_TEXT); g = await this.get(); } catch (e) { return null; }
    }
    try { return await ctx.decodeAudioData(await g.blob.arrayBuffer()); } catch (e) { console.warn('greeting decode', e); return null; }
  },
};

/* ------------------------------------------------------------------ calls */
const Calls = {
  call: null,

  contactName(number, fallback) {
    const c = App.contacts[number];
    return (c && c.name) || fallback || '';
  },

  makePc(call) {
    const pc = new RTCPeerConnection(iceConfig());
    call.pc = pc;
    call.remote = new MediaStream();
    pc.onicecandidate = e => {
      if (e.candidate) Core.signal(call.peer, { kind: 'ice', callId: call.id, data: JSON.stringify(e.candidate) }).catch(() => {});
    };
    pc.ontrack = e => {
      call.remote = e.streams[0] || call.remote;
      if (!call.el) {
        call.el = new Audio(); call.el.autoplay = true;
        // Volume 0 (not muted) while the machine records, so Chromium keeps pulling the stream.
        call.el.volume = call.state === 'machine' ? 0 : 1;
      }
      call.el.srcObject = call.remote;
      call.el.play().catch(() => {});
    };
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === 'connected') { clearTimeout(call.dropTimer); Bus.emit('call-media', call); }
      if (s === 'disconnected') { call.dropTimer = setTimeout(() => this.end(call, 'error'), 8000); }
      if (s === 'failed') this.end(call, 'error');
    };
    return pc;
  },

  async flushIce(call) {
    call.remoteSet = true;
    for (const c of call.iceQueue || []) { try { await call.pc.addIceCandidate(c); } catch (e) {} }
    call.iceQueue = [];
  },

  // ---- outgoing ----
  async dial(number, name) {
    if (this.call) throw new Error('Already on a call');
    if (number === Core.me.number) throw new Error("You can't call yourself");
    const u = await Core.lookup(number);
    if (!u) throw new Error('That number is not registered');
    if (!u.online) throw new Error(u.name + ' is offline right now. Send a message instead.');
    name = this.contactName(number, name || u.name);

    const mic = await getMic();
    const call = { id: uid(), peer: number, name, dir: 'out', state: 'dialing', iceQueue: [], local: mic, t0: Date.now() };
    this.call = call;
    Native.call('outgoingCall', call.id, number, name);
    Bus.emit('call-update', call);

    try {
      const pc = this.makePc(call);
      mic.getTracks().forEach(t => pc.addTrack(t, mic));
      await pc.setLocalDescription(await pc.createOffer());
      await Core.signal(number, { kind: 'offer', purpose: 'call', callId: call.id, data: JSON.stringify(pc.localDescription) });
    } catch (e) {
      // Do not leave a dead call on the native screen if signaling failed.
      await this.end(call, 'error', true);
      throw new Error('Could not start the call: ' + e.message);
    }
    call.ringTimer = setTimeout(() => { if (call.state === 'dialing') this.end(call, 'missed'); }, 45000);
  },

  // ---- incoming ----
  async onOffer(s) {
    if (this.call) {
      Core.signal(s.from, { kind: 'bye', callId: s.callId, data: 'busy' }).catch(() => {});
      await Recents.add({ number: s.from, name: this.contactName(s.from, s.fromName), type: 'missed', dur: 0 });
      return;
    }
    const name = this.contactName(s.from, s.fromName);
    const call = { id: s.callId, peer: s.from, name, dir: 'in', state: 'ringing', iceQueue: [], t0: Date.now() };
    this.call = call;
    const pc = this.makePc(call);
    try {
      await pc.setRemoteDescription(JSON.parse(s.data));
      await this.flushIce(call);
    } catch (e) { console.warn('offer', e); this.cleanup(call); return; }

    Native.call('incomingCall', call.id, call.peer, name);
    Bus.emit('call-update', call);
    call.ringTimer = setTimeout(() => this.machine(call, 'timeout'), Settings.v.ringSeconds * 1000);
  },

  async accept(call) {
    if (!call || call.state !== 'ringing') return;
    clearTimeout(call.ringTimer);
    try {
      const mic = await getMic();
      call.local = mic;
      mic.getTracks().forEach(t => call.pc.addTrack(t, mic));
      await call.pc.setLocalDescription(await call.pc.createAnswer());
      await Core.signal(call.peer, { kind: 'answer', callId: call.id, data: JSON.stringify(call.pc.localDescription) });
      this.setActive(call);
    } catch (e) {
      App.toast(e.message);
      this.machine(call, 'declined');
    }
  },

  decline(call) {
    if (!call || call.state !== 'ringing') return;
    clearTimeout(call.ringTimer);
    if (Settings.v.machine) this.machine(call, 'declined');
    else this.end(call, 'rejected');
  },

  setActive(call) {
    call.state = 'active';
    call.tActive = Date.now();
    Native.call('callActive', call.id);
    Bus.emit('call-update', call);
  },

  async onAnswer(s) {
    const call = this.call;
    if (!call || call.id !== s.callId || call.dir !== 'out') return;
    clearTimeout(call.ringTimer);
    try {
      await call.pc.setRemoteDescription(JSON.parse(s.data));
      await this.flushIce(call);
      this.setActive(call);
    } catch (e) { console.warn('answer', e); this.end(call, 'error'); }
  },

  async onIce(s) {
    const call = this.call;
    if (!call || call.id !== s.callId) return;
    const c = JSON.parse(s.data);
    if (call.remoteSet) { try { await call.pc.addIceCandidate(c); } catch (e) {} }
    else (call.iceQueue = call.iceQueue || []).push(c);
  },

  onBye(s) {
    const call = this.call;
    if (!call || call.id !== s.callId) return;
    if (call.state === 'ringing') this.end(call, 'missed', true);
    else if (call.state === 'machine') this.finishMachine(call, true);
    else this.end(call, call.state === 'dialing' ? (s.data === 'busy' ? 'busy' : 'rejected') : 'remote', true);
  },

  mute(call, m) { call.local && call.local.getAudioTracks().forEach(t => { t.enabled = !m; }); call.muted = m; },

  /** Ends a normal call. `remote` = the other side already hung up (no bye needed). */
  async end(call, reason, remote) {
    if (!call || call.ended) return;
    call.ended = true;
    clearTimeout(call.ringTimer); clearTimeout(call.dropTimer);
    if (!remote) Core.signal(call.peer, { kind: 'bye', callId: call.id, data: reason }).catch(() => {});
    const dur = call.tActive ? Math.round((Date.now() - call.tActive) / 1000) : 0;
    let type;
    if (call.dir === 'out') type = 'outgoing';
    else type = call.tActive ? 'incoming' : 'missed';
    await Recents.add({ number: call.peer, name: call.name, type, dur });
    if (call.dir === 'in' && !call.tActive) Native.call('notify', 'Missed call', call.name || Util.fmt(call.peer));
    Native.call('callEnded', call.id, reason);
    this.cleanup(call);
  },

  cleanup(call) {
    try { call.local && call.local.getTracks().forEach(t => t.stop()); } catch (e) {}
    try { call.pc && call.pc.close(); } catch (e) {}
    try { if (call.el) { call.el.srcObject = null; } } catch (e) {}
    try { call.ctx && call.ctx.close(); } catch (e) {}
    if (this.call === call) this.call = null;
    Bus.emit('call-update', null);
  },

  /* -------------------- answering machine -------------------- */
  async machine(call, why) {
    if (!call || call.state !== 'ringing' || this.call !== call) return;
    if (!Settings.v.machine) return this.end(call, why === 'timeout' ? 'missed' : 'rejected');
    call.state = 'machine';
    call.machineReason = why;
    if (call.el) call.el.volume = 0; // do not play the caller's voicemail out loud
    // Dismiss the ring UI immediately (the caller keeps going; it is now talking to the machine).
    Native.call('callEnded', call.id, 'machine');
    Bus.emit('call-update', call);

    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      call.ctx = ctx;
      await ctx.resume();
      const dest = ctx.createMediaStreamDestination();
      call.dest = dest;
      const track = dest.stream.getAudioTracks()[0];
      call.pc.addTrack(track, dest.stream);
      call.greetBuf = await Greeting.buffer(ctx);
      await call.pc.setLocalDescription(await call.pc.createAnswer());
      await Core.signal(call.peer, { kind: 'answer', callId: call.id, data: JSON.stringify(call.pc.localDescription) });
    } catch (e) {
      console.warn('machine setup', e);
      return this.end(call, 'error');
    }

    call.machineGuard = setTimeout(() => { if (!call.machineStarted) this.finishMachine(call, false); }, 20000);
    const start = () => { if (call.machineStarted) return; call.machineStarted = true; clearTimeout(call.machineGuard); this.playGreeting(call); };
    if (call.pc.connectionState === 'connected') start();
    else Bus.on('call-media', c => { if (c === call) start(); });
  },

  playGreeting(call) {
    const ctx = call.ctx; if (!ctx || call.ended) return;
    const afterGreeting = () => {
      if (call.ended) return;
      this.beep(call);
      setTimeout(() => {
        if (call.ended) return;
        if (Settings.v.recordVm) this.startRecording(call);
        else this.finishMachine(call, false);
      }, 700);
    };
    if (call.greetBuf) {
      const src = ctx.createBufferSource();
      src.buffer = call.greetBuf;
      src.connect(call.dest);
      src.onended = afterGreeting;
      src.start();
    } else afterGreeting();
  },

  beep(call) {
    const ctx = call.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = 1000; g.gain.value = 0.25;
    o.connect(g); g.connect(call.dest);
    o.start(); o.stop(ctx.currentTime + 0.5);
  },

  startRecording(call) {
    try {
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find(m => MediaRecorder.isTypeSupported(m)) || '';
      const rec = new MediaRecorder(call.remote, mime ? { mimeType: mime } : undefined);
      call.rec = rec; call.recChunks = []; call.recMime = rec.mimeType || mime || 'audio/webm';
      rec.ondataavailable = e => { if (e.data && e.data.size) call.recChunks.push(e.data); };
      rec.start(1000);
      call.recStart = Date.now();
      call.recCap = setTimeout(() => this.finishMachine(call, false), Settings.v.vmMaxSeconds * 1000);
    } catch (e) { console.warn('record', e); this.finishMachine(call, false); }
  },

  /** Caller hung up (remote=true) or we hit the time limit / setup failed. */
  async finishMachine(call, remote) {
    if (!call || call.ended) return;
    call.ended = true;
    clearTimeout(call.machineGuard); clearTimeout(call.recCap); clearTimeout(call.dropTimer);
    let saved = false;
    if (call.rec && call.rec.state !== 'inactive') {
      await new Promise(res => { call.rec.onstop = res; try { call.rec.stop(); } catch (e) { res(); } });
    }
    if (call.recChunks && call.recChunks.length) {
      const dur = Math.round((Date.now() - call.recStart) / 1000);
      if (dur >= 2) {
        const blob = new Blob(call.recChunks, { type: call.recMime });
        await DB.put('voicemails', { id: uid(), from: call.peer, name: call.name, ts: Date.now(), dur, blob, mime: call.recMime, heard: false });
        saved = true;
        Native.call('notify', 'New voicemail', 'From ' + (call.name || Util.fmt(call.peer)));
        Bus.emit('voicemail');
      }
    }
    if (!remote) Core.signal(call.peer, { kind: 'bye', callId: call.id, data: 'machine-done' }).catch(() => {});
    await Recents.add({ number: call.peer, name: call.name, type: saved ? 'voicemail' : 'missed', dur: 0 });
    if (!saved) Native.call('notify', 'Missed call', call.name || Util.fmt(call.peer));
    this.cleanup(call);
  },
};

/* ------------------------------------------------------------------ recents */
const Recents = {
  async add(r) {
    await DB.put('recents', Object.assign({ id: uid(), ts: Date.now() }, r));
    Bus.emit('recents');
  },
};

/* ------------------------------------------------------------------ P2P files (DataChannel only) */
const Files = {
  MAX: 100 * 1024 * 1024,
  CHUNK: 16 * 1024,
  sessions: {},

  mk(peer, id) {
    const pc = new RTCPeerConnection(iceConfig());
    const s = { id, peer, pc, iceQueue: [], remoteSet: false };
    this.sessions[id] = s;
    pc.onicecandidate = e => { if (e.candidate) Core.signal(peer, { kind: 'ice', purpose: 'file', callId: id, data: JSON.stringify(e.candidate) }).catch(() => {}); };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') this.fail(s, 'Connection failed'); };
    return s;
  },

  close(s) { clearTimeout(s.timer); try { s.dc && s.dc.close(); } catch (e) {} try { s.pc.close(); } catch (e) {} delete this.sessions[s.id]; },

  async fail(s, why) {
    if (s.done) return;
    s.done = true;
    if (s.msgId) { const m = await DB.get('messages', s.msgId); if (m) { m.status = 'failed'; m.error = why; await DB.put('messages', m); Bus.emit('messages', s.peer); } }
    App.toast(why);
    this.close(s);
  },

  /** Send a File/Blob to `peer`. Both devices must be online. */
  async send(peer, file) {
    if (file.size > this.MAX) throw new Error('File too large (limit 100 MB)');
    const u = await Core.lookup(peer);
    if (!u || !u.online) throw new Error('They are offline. Files only transfer while both phones are online.');

    const id = uid();
    const msg = { id, peer, dir: 'out', ts: Date.now(), kind: 'file', file: { name: file.name, size: file.size, mime: file.type }, blob: file, status: 'sending', progress: 0 };
    await DB.put('messages', msg); Bus.emit('messages', peer);

    const s = this.mk(peer, id); s.msgId = id;
    const dc = s.dc = s.pc.createDataChannel('file', { ordered: true });
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = 256 * 1024;
    dc.onopen = async () => {
      try {
        dc.send(JSON.stringify({ t: 'meta', name: file.name, size: file.size, mime: file.type }));
        let off = 0, last = 0;
        while (off < file.size) {
          if (dc.bufferedAmount > 1024 * 1024) await new Promise(r => dc.addEventListener('bufferedamountlow', r, { once: true }));
          const buf = await file.slice(off, off + this.CHUNK).arrayBuffer();
          dc.send(buf); off += buf.byteLength;
          const now = Date.now();
          if (now - last > 300) { last = now; Bus.emit('progress', id, off / file.size); }
        }
        dc.send(JSON.stringify({ t: 'done' }));
      } catch (e) { this.fail(s, 'Transfer interrupted'); }
    };
    dc.onmessage = async e => {
      if (typeof e.data !== 'string') return;
      const m = JSON.parse(e.data);
      if (m.t === 'ack') {
        s.done = true;
        const row = await DB.get('messages', id); row.status = 'sent'; row.progress = 1; await DB.put('messages', row);
        Bus.emit('messages', peer); this.close(s);
      } else if (m.t === 'reject') this.fail(s, m.why || 'They did not accept the file');
    };
    s.timer = setTimeout(() => { if (!s.done) this.fail(s, 'No response from ' + (u.name || peer)); }, 120000);
    await s.pc.setLocalDescription(await s.pc.createOffer());
    await Core.signal(peer, { kind: 'offer', purpose: 'file', callId: id, data: JSON.stringify(s.pc.localDescription) });
  },

  /** Incoming offer for a file transfer. Only saved contacts may send files. */
  async onOffer(sig) {
    if (!App.contacts[sig.from]) {
      Core.signal(sig.from, { kind: 'bye', purpose: 'file', callId: sig.callId, data: 'not-contact' }).catch(() => {});
      return;
    }
    const s = this.mk(sig.from, sig.callId);
    s.chunks = []; s.got = 0;
    s.timer = setTimeout(() => this.fail(s, 'Incoming transfer timed out'), 10 * 60000);
    s.pc.ondatachannel = ev => {
      const dc = s.dc = ev.channel; dc.binaryType = 'arraybuffer';
      dc.onmessage = async e => {
        if (typeof e.data === 'string') {
          const m = JSON.parse(e.data);
          if (m.t === 'meta') {
            if (m.size > this.MAX) { dc.send(JSON.stringify({ t: 'reject', why: 'File too large' })); return this.close(s); }
            s.meta = m; s.msgId = 'in-' + s.id;
            await DB.put('messages', { id: s.msgId, peer: s.peer, dir: 'in', ts: Date.now(), kind: 'file', file: { name: m.name, size: m.size, mime: m.mime }, status: 'receiving', progress: 0 });
            Bus.emit('messages', s.peer);
          } else if (m.t === 'done') {
            const blob = new Blob(s.chunks, { type: (s.meta && s.meta.mime) || 'application/octet-stream' });
            const row = await DB.get('messages', s.msgId);
            row.blob = blob; row.status = 'done'; row.progress = 1; await DB.put('messages', row);
            dc.send(JSON.stringify({ t: 'ack' }));
            s.done = true;
            Native.call('notify', App.nameOf(s.peer), 'Sent you a file: ' + s.meta.name);
            Bus.emit('messages', s.peer);
            setTimeout(() => this.close(s), 1500);
          }
        } else {
          s.chunks.push(e.data); s.got += e.data.byteLength;
          const now = Date.now();
          if (!s.last || now - s.last > 300) { s.last = now; Bus.emit('progress', s.msgId, s.got / (s.meta ? s.meta.size : 1)); }
        }
      };
    };
    await s.pc.setRemoteDescription(JSON.parse(sig.data));
    s.remoteSet = true;
    for (const c of s.iceQueue) { try { await s.pc.addIceCandidate(c); } catch (e) {} }
    s.iceQueue = [];
    await s.pc.setLocalDescription(await s.pc.createAnswer());
    await Core.signal(sig.from, { kind: 'answer', purpose: 'file', callId: sig.callId, data: JSON.stringify(s.pc.localDescription) });
  },

  async onAnswer(sig) {
    const s = this.sessions[sig.callId]; if (!s) return;
    await s.pc.setRemoteDescription(JSON.parse(sig.data));
    s.remoteSet = true;
    for (const c of s.iceQueue) { try { await s.pc.addIceCandidate(c); } catch (e) {} }
    s.iceQueue = [];
  },

  async onIce(sig) {
    const s = this.sessions[sig.callId]; if (!s) return;
    const c = JSON.parse(sig.data);
    if (s.remoteSet) { try { await s.pc.addIceCandidate(c); } catch (e) {} } else s.iceQueue.push(c);
  },

  onBye(sig) {
    const s = this.sessions[sig.callId]; if (!s) return;
    this.fail(s, sig.data === 'not-contact' ? 'They must add you as a contact before you can send files' : 'Transfer cancelled');
  },
};

/* ------------------------------------------------------------------ signal router */
Bus.on('signal', s => {
  const file = s.purpose === 'file' || Files.sessions[s.callId];
  switch (s.kind) {
    case 'offer': return file ? Files.onOffer(s) : Calls.onOffer(s);
    case 'answer': return file ? Files.onAnswer(s) : Calls.onAnswer(s);
    case 'ice': return file ? Files.onIce(s) : Calls.onIce(s);
    case 'bye': return file ? Files.onBye(s) : Calls.onBye(s);
  }
});

const Util = {
  fmt(n) { return /^\d{10}$/.test(n) ? `(${n.slice(0, 3)}) ${n.slice(3, 6)}-${n.slice(6)}` : n; },
};

/* ------------------------------------------------------------------ native -> JS */
window.FP = {
  onNative(ev) {
    const call = Calls.call;
    switch (ev.type) {
      case 'answer': return Calls.accept(call && call.id === ev.id ? call : null);
      case 'reject': return Calls.decline(call && call.id === ev.id ? call : null);
      case 'hangup': if (call && call.id === ev.id) { if (call.state === 'machine') Calls.finishMachine(call, false); else Calls.end(call, 'local'); } return;
      case 'mute': if (call && call.id === ev.id) Calls.mute(call, !!ev.value); return;
      case 'dial': return Bus.emit('dial-intent', ev.value);
      case 'resume': return Bus.emit('resume');
      case 'dialerRole': return Bus.emit('dialer-role');
    }
  },
  onTts(id, b64) { Greeting.onTts(id, b64); },
};
