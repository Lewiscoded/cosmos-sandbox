// All sound is synthesized live with the Web Audio API — no audio files.
export class SpaceAudio {
  constructor() { this.ctx = null; this.on = true; this.last = {}; }

  // Browsers only allow audio after a user gesture, so this is called on the first click.
  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return true; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = this.on ? 0.6 : 0; this.master.connect(ctx.destination);
    // simple echo "space reverb"
    this.fxIn = ctx.createGain(); this.fxIn.gain.value = 0.5;
    const delay = ctx.createDelay(1.0); delay.delayTime.value = 0.38;
    const fb = ctx.createGain(); fb.gain.value = 0.45;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200;
    this.fxIn.connect(delay); delay.connect(lp); lp.connect(fb); fb.connect(delay); lp.connect(this.master);
    // 2 seconds of white noise to reuse
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.startAmbient();
    return true;
  }

  startAmbient() {
    const ctx = this.ctx, t = ctx.currentTime;
    const bus = ctx.createGain(); bus.gain.setValueAtTime(0, t); bus.gain.linearRampToValueAtTime(0.22, t + 5); bus.connect(this.master);
    // deep drone
    const filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 420; filt.Q.value = 2; filt.connect(bus);
    [55, 82.41, 110.3, 164.8].forEach((f, i) => {
      const o = ctx.createOscillator(); o.type = i % 2 ? 'triangle' : 'sawtooth'; o.frequency.value = f; o.detune.value = (Math.random() - 0.5) * 14;
      const g = ctx.createGain(); g.gain.value = i < 2 ? 0.22 : 0.08; o.connect(g); g.connect(filt); o.start();
    });
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.05; const lg = ctx.createGain(); lg.gain.value = 260;
    lfo.connect(lg); lg.connect(filt.frequency); lfo.start();
    // solar wind
    const n = ctx.createBufferSource(); n.buffer = this.noise; n.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 600; bp.Q.value = 0.6;
    const ng = ctx.createGain(); ng.gain.value = 0.035; n.connect(bp); bp.connect(ng); ng.connect(bus); n.start();
    const l2 = ctx.createOscillator(); l2.frequency.value = 0.031; const l2g = ctx.createGain(); l2g.gain.value = 350;
    l2.connect(l2g); l2g.connect(bp.frequency); l2.start();
    // distant twinkles
    const notes = [440, 523.25, 587.33, 659.25, 783.99, 880, 1046.5];
    setInterval(() => {
      if (!this.on || Math.random() < 0.4) return;
      this.tone(notes[Math.random() * notes.length | 0] * (Math.random() < 0.3 ? 0.5 : 1), 0.025, 2.5, 'sine', true);
    }, 1700);
  }

  limited(key, ms) {
    const now = performance.now();
    if (this.last[key] && now - this.last[key] < ms) return true;
    this.last[key] = now; return false;
  }

  tone(freq, vol, dur, type = 'sine', wet = false) {
    const ctx = this.ctx; if (!ctx || !this.on) return;
    const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master); if (wet) g.connect(this.fxIn);
    o.start(t); o.stop(t + dur + 0.05);
  }

  boom(size = 1, force = false) {
    if (!this.ctx || !this.on || (!force && this.limited('boom', 90))) return;
    const ctx = this.ctx, t = ctx.currentTime, s = Math.min(2, Math.max(0.3, size));
    const n = ctx.createBufferSource(); n.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass';
    f.frequency.setValueAtTime(900 * s, t); f.frequency.exponentialRampToValueAtTime(50, t + 1.2 * s);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.5 * s, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4 * s);
    n.connect(f); f.connect(g); g.connect(this.master); g.connect(this.fxIn); n.start(t); n.stop(t + 1.5 * s);
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(28, t + 0.8 * s);
    const og = ctx.createGain(); og.gain.setValueAtTime(0.5 * s, t); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.9 * s);
    o.connect(og); og.connect(this.master); o.start(t); o.stop(t + s);
  }

  supernova() {
    if (!this.ctx || !this.on) return;
    this.boom(2, true);
    const ctx = this.ctx, t = ctx.currentTime;
    [1, 1.5, 2.01].forEach(m => {
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(180 * m, t); o.frequency.exponentialRampToValueAtTime(1400 * m, t + 2.5);
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1200; f.Q.value = 1.5;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.06, t + 0.4); g.gain.exponentialRampToValueAtTime(0.0001, t + 3);
      o.connect(f); f.connect(g); g.connect(this.master); g.connect(this.fxIn); o.start(t); o.stop(t + 3.1);
    });
  }

  whoosh() {
    if (!this.ctx || !this.on || this.limited('whoosh', 250)) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const n = ctx.createBufferSource(); n.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 3;
    f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(3200, t + 0.6);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.15); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    n.connect(f); f.connect(g); g.connect(this.master); g.connect(this.fxIn); n.start(t); n.stop(t + 0.75);
  }

  blip(freq = 660) { if (this.ctx && !this.limited('blip', 40)) this.tone(freq, 0.07, 0.3, 'sine', true); }

  chime() { [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => setTimeout(() => this.tone(f, 0.12, 1.2, 'triangle', true), i * 120)); }

  setOn(on) { this.on = on; if (this.ctx) this.master.gain.setTargetAtTime(on ? 0.6 : 0, this.ctx.currentTime, 0.2); }
}
