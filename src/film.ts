// The stage: a strip of film with the sound tucked behind it, one bar per moment.
// Bars slide up out of the film when they are pulled, and drop back when they aren't.

export type Mode = 'rest' | 'busy' | 'done';
export interface Parts { knob: HTMLElement; from: HTMLElement; to: HTMLElement }
export interface Calls { seek(t: number): void; pulled(): void }

const GROUND = '#2348ef', DEEP = '#1731b0', NAVY = '#0b1450', PINK = '#ffa6cb', WHITE = '#fff';
const TIP = .4; // how much of a loud bar shows while the sound is tucked away
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const calm = matchMedia('(prefers-reduced-motion: reduce)');

export class Film {
  dur = 0;
  range: [number, number] = [0, 0];
  peaks: number[] | null = null;
  thumbs: CanvasImageSource[] = [];
  mode: Mode = 'rest';
  pct = 0;
  vol = 1; fi = 0; fo = 0;
  head: number | null = null;
  live: HTMLVideoElement | null = null;

  private c: CanvasRenderingContext2D;
  private strip = document.createElement('canvas');
  private w = 0; private h = 0; private fh = 0; private ft = 0; private dpr = 1;
  private pitch = 14;
  private y = new Float32Array(0); private v = new Float32Array(0);
  private bump = { y: 0, v: 0, x: .5 };
  private pull = 0; private pullAt = .5;
  private stale = true; private last = 0; private frame = 0; private seen = true;
  private ro: ResizeObserver; private io: IntersectionObserver;

  constructor(private canvas: HTMLCanvasElement, private parts: Parts, private calls: Calls) {
    this.c = canvas.getContext('2d')!;
    this.ro = new ResizeObserver(() => this.size()); this.ro.observe(canvas);
    this.io = new IntersectionObserver(([e]) => { this.seen = e.isIntersecting; this.wake(); }); this.io.observe(canvas);
    canvas.onpointerdown = this.down; canvas.onpointermove = this.brush;
    parts.knob.onpointerdown = (e) => this.grab(e, parts.knob);
    this.size();
  }
  destroy() { this.ro.disconnect(); this.io.disconnect(); cancelAnimationFrame(this.frame); this.frame = -1; }

  /** Change anything the picture depends on. */
  set(p: Partial<Pick<Film, 'dur' | 'range' | 'peaks' | 'thumbs' | 'mode' | 'pct' | 'vol' | 'fi' | 'fo' | 'head' | 'live'>>) {
    if (p.mode && p.mode !== this.mode) { this.pull = 0; if (p.mode === 'done') this.bump.v += 260; }
    Object.assign(this, p);
    if (p.dur !== undefined || p.range || p.thumbs) this.stale = true;
    this.place(); this.wake();
  }
  timeAt(clientX: number) { const r = this.canvas.getBoundingClientRect(); return clamp((clientX - r.left - this.pad) / (r.width - 2 * this.pad)) * this.dur; }

  private get pad() { return this.w < 700 ? 14 : 0; }
  private xOf(t: number) { return this.pad + (this.dur ? t / this.dur : 0) * (this.w - 2 * this.pad); }
  private get mid() { return (this.xOf(this.range[0]) + this.xOf(this.range[1])) / 2; }

  private size() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.w = w; this.h = h; this.dpr = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.round(w * this.dpr); this.canvas.height = Math.round(h * this.dpr);
    this.fh = Math.round(clamp(h * .37, 116, 230)); this.ft = h - this.fh - 8;
    this.pitch = w < 700 ? 9 : 14;
    const n = Math.floor(w / this.pitch);
    if (n !== this.y.length) { this.y = new Float32Array(n); this.v = new Float32Array(n); if (this.mode === 'done') this.y.fill(1); }
    this.stale = true; this.place(); this.draw(); this.wake();
  }

  /* Where the controls that sit on the picture go */
  private place() {
    if (!this.w) return;
    const { knob, from, to } = this.parts, a = this.xOf(this.range[0]), b = this.xOf(this.range[1]);
    const s = this.canvas.parentElement!.style;
    s.setProperty('--film', `${this.ft}px`); s.setProperty('--film-h', `${this.fh}px`);
    from.style.transform = `translateX(${Math.max(a, 0)}px)`; to.style.transform = `translateX(${Math.min(b, this.w) - 34}px)`;
    const tight = b - a < 236;
    from.classList.toggle('out', tight && a > 96); to.classList.toggle('out', tight && b < this.w - 96);
    // The handle sits on top of the bars nearest to it, tucked away or lifted
    const x = clamp(this.mid, 44, this.w - 44), up = this.mode === 'done' ? 1 - this.pull : this.pull;
    let top = 0;
    for (let i = Math.floor((x - 40) / this.pitch); i <= (x + 40) / this.pitch; i++) top = Math.max(top, this.level(i));
    const low = this.ft - 98 - top * this.ft * TIP, high = Math.max(this.w < 700 ? 8 : -34, this.ft * (.47 - top * .42) - 82);
    knob.style.transform = `translate(${x - 32}px,${low + (high - low) * up}px)`;
  }

  /** One tug on the middle of the sound, to show that it moves. */
  tease() {
    if (calm.matches) return;
    const t0 = performance.now(); this.pullAt = .5;
    const go = (now: number) => {
      const k = (now - t0) / 1100;
      if (this.mode !== 'rest' || this.canvas.classList.contains('held') || this.parts.knob.classList.contains('held')) return;
      this.pull = k < 1 ? .42 * Math.sin(Math.PI * Math.min(1, k * 1.25) / 2) * (k > .8 ? 0 : 1) : 0;
      this.place(); this.wake();
      if (k < 1) requestAnimationFrame(go);
    };
    requestAnimationFrame(go);
  }

  /* Pulling */
  private grab = (e: PointerEvent, el: HTMLElement) => {
    if (this.mode === 'busy' || e.button) return;
    e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add('held');
    const from = e.clientY, dir = this.mode === 'done' ? -1 : 1, reach = this.ft * .52;
    const r = this.canvas.getBoundingClientRect(), mode = this.mode;
    this.pullAt = clamp((e.clientX - r.left) / this.w);
    const move = (m: PointerEvent) => { this.pull = clamp((from - m.clientY) * dir / reach); this.place(); this.wake(); };
    const end = () => {
      el.classList.remove('held');
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end);
      const far = this.pull > .5;
      if (!far || this.mode !== mode) this.pull = 0;
      this.place(); this.wake();
      if (far && this.mode === mode) { this.calls.pulled(); this.pull = 0; this.place(); }
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  };
  private down = (e: PointerEvent) => {
    const r = this.canvas.getBoundingClientRect(), y = e.clientY - r.top;
    if (y > this.ft || this.mode === 'done') { if (e.button) return; this.canvas.setPointerCapture(e.pointerId); this.calls.seek(this.timeAt(e.clientX)); }
    else if (e.pointerType !== 'touch') this.grab(e, this.canvas);
  };
  private brush = (e: PointerEvent) => {
    const r = this.canvas.getBoundingClientRect(), y = e.clientY - r.top;
    this.canvas.style.cursor = y > this.ft || this.mode === 'done' ? 'pointer' : this.mode === 'busy' ? 'default' : 'grab';
    if (e.buttons && this.canvas.hasPointerCapture(e.pointerId) && !this.canvas.classList.contains('held')) this.calls.seek(this.timeAt(e.clientX));
    // Brushing past the bars sets them swinging.
    if (calm.matches || y > this.ft + 10 || this.canvas.classList.contains('held')) return;
    const i = Math.floor((e.clientX - r.left) / this.pitch), kick = clamp(Math.abs(e.movementX) + Math.abs(e.movementY), 0, 24) * .09;
    for (let k = -2; k <= 2; k++) if (this.v[i + k] !== undefined) this.v[i + k] += kick * (1 - Math.abs(k) / 3) * (this.mode === 'done' ? -1 : 1);
    this.wake();
  };

  /* Motion */
  wake() { if (!this.frame) { this.last = 0; this.frame = requestAnimationFrame(this.tick); } }
  private tick = (now: number) => {
    if (this.frame < 0) return;
    this.frame = 0;
    const dt = Math.min(.032, this.last ? (now - this.last) / 1000 : .016); this.last = now;
    const busy = this.step(dt, now);
    this.draw();
    if (this.seen && (busy || (this.live && !this.live.paused))) this.frame = requestAnimationFrame(this.tick);
  };
  private target(i: number, now: number) {
    const x = (i + .5) * this.pitch, a = this.xOf(this.range[0]), b = this.xOf(this.range[1]);
    if (x < a || x > b) return 0;
    const d = Math.abs(x / this.w - this.pullAt), hold = this.pull * Math.exp(-((d / (.07 + this.pull * 1.25)) ** 2));
    if (this.mode === 'done') return 1 - hold;
    if (this.mode === 'busy') return (x - a) / (b - a) <= this.pct ? 1 : .2 + (calm.matches ? 0 : .07 * Math.sin(now / 130 + i * .7));
    return !this.peaks && !calm.matches ? .05 + .05 * Math.sin(now / 260 + i * .35) : hold;
  }
  private step(dt: number, now: number) {
    let busy = this.mode === 'busy' || this.pull > 0 || !this.peaks;
    for (let i = 0; i < this.y.length; i++) {
      const to = this.target(i, now);
      if (calm.matches) { this.y[i] = to; continue; }
      this.v[i] += ((to - this.y[i]) * 210 - this.v[i] * 15) * dt; this.y[i] += this.v[i] * dt;
      if (Math.abs(this.v[i]) > .004 || Math.abs(to - this.y[i]) > .002) busy = true;
    }
    const b = this.bump, a = this.xOf(this.range[0]) / this.w, z = this.xOf(this.range[1]) / this.w;
    const to = calm.matches ? 0 : this.mode === 'busy' ? 9 : this.mode === 'rest' ? this.pull * 30 : -this.pull * 14;
    b.x = this.mode === 'busy' ? b.x + (a + (z - a) * this.pct - b.x) * .2 : this.pull ? this.pullAt : b.x;
    b.v += ((to - b.y) * 320 - b.v * 13) * dt; b.y += b.v * dt;
    if (Math.abs(b.v) > .5 || Math.abs(to - b.y) > .1) busy = true;
    return busy;
  }
  private rise(x: number) { const d = (x / this.w - this.bump.x) * this.w / 210; return this.bump.y * Math.exp(-d * d); }

  /* Drawing */
  private level(i: number) {
    const x = (i + .5) * this.pitch, t = (x - this.pad) / (this.w - 2 * this.pad);
    if (t < 0 || t > 1) return 0;
    if (!this.peaks) return .3 + .18 * Math.sin(i * .9) + .1 * Math.sin(i * 2.3);
    const n = this.peaks.length, half = this.pitch / (this.w - 2 * this.pad) / 2;
    let top = 0;
    for (let k = Math.floor((t - half) * n); k <= (t + half) * n; k++) top = Math.max(top, this.peaks[k] ?? 0);
    const at = t * this.dur, [a, b] = this.range;
    let g = 1;
    if (at >= a && at <= b) { g = this.vol; if (this.fi) g *= clamp((at - a) / this.fi); if (this.fo) g *= clamp((b - at) / this.fo); }
    return Math.min(1, top * .7 * g);
  }
  private paintStrip() {
    this.stale = false;
    const { strip, w, fh, dpr } = this, c = strip.getContext('2d')!;
    strip.width = Math.round(w * dpr); strip.height = Math.round(fh * dpr); c.scale(dpr, dpr);
    c.fillStyle = NAVY; c.fillRect(0, 0, w, fh);
    const edge = Math.round(fh * .135), ph = fh - edge * 2, n = Math.max(3, Math.round((w - 2 * this.pad) / (ph * 1.5))), cw = (w - 2 * this.pad) / n;
    for (let i = 0; i < n; i++) {
      const x = this.pad + i * cw, pic = this.thumbs[Math.min(this.thumbs.length - 1, Math.floor((i + .5) / n * this.thumbs.length))];
      c.save(); c.beginPath(); c.roundRect(x + 3, edge, cw - 6, ph, 5); c.clip();
      c.fillStyle = '#1a2a86'; c.fillRect(x, edge, cw, ph);
      if (pic) cover(c, pic, x + 3, edge, cw - 6, ph);
      c.restore();
    }
    const hole = edge * .46, step = hole * 2.7;
    c.fillStyle = GROUND;
    for (let x = step * .35; x < w; x += step) for (const y of [edge * .27, fh - edge * .27 - hole]) { c.beginPath(); c.roundRect(x, y, hole * 1.35, hole, hole * .3); c.fill(); }
    const a = this.xOf(this.range[0]), b = this.xOf(this.range[1]);
    c.fillStyle = 'rgba(11,20,80,.78)'; if (a > 0) c.fillRect(0, 0, a, fh); if (b < w) c.fillRect(b, 0, w - b, fh);
  }
  private draw() {
    if (!this.w) return;
    if (this.stale) this.paintStrip();
    const { c, w, h, ft, fh, pitch, dpr } = this, moved = Math.abs(this.bump.y) > .2, slice = 6;
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
    const edge = (off: number) => { if (!moved) { c.lineTo(0, ft + off); c.lineTo(w, ft + off); } else for (let x = 0; x <= w + slice; x += slice) c.lineTo(x, ft + off - this.rise(x)); };
    // The far lip of the pocket, and the dark inside it
    c.fillStyle = '#5b78ff'; c.beginPath(); c.moveTo(0, h); edge(-15); c.lineTo(w, h); c.fill();
    c.fillStyle = DEEP; c.beginPath(); c.moveTo(0, h); edge(-10); c.lineTo(w, h); c.fill();
    // The sound
    const bw = pitch * .6, a = this.xOf(this.range[0]), b = this.xOf(this.range[1]), cy = ft * .47, headX = this.head === null ? -1 : this.xOf(this.head);
    for (let i = 0; i < this.y.length; i++) {
      const x = (i + .5) * pitch, p = this.level(i); if (x < this.pad || x > w - this.pad) continue;
      const len = Math.max(bw, p * ft * .84), low = ft - 6 - p * ft * TIP, y = low + (cy - len / 2 - low) * this.y[i], stop = ft + 8;
      if (y >= stop) continue;
      const mine = x >= a && x <= b;
      c.fillStyle = !mine ? '#4a67f5' : x < headX ? WHITE : PINK;
      c.beginPath(); c.roundRect(x - bw / 2, y - this.rise(x), bw, Math.min(len, stop - y + bw), bw / 2); c.fill();
    }
    // The film in front
    if (!moved) c.drawImage(this.strip, 0, ft, w, fh);
    else for (let x = 0; x < w; x += slice) c.drawImage(this.strip, x * dpr, 0, slice * dpr, fh * dpr, x, ft - this.rise(x + slice / 2), slice + .5, fh);
    if (headX >= 0) {
      const v = this.live, up = this.rise(headX);
      if (v && v.readyState > 1 && v.videoWidth) {
        const ph = fh * .92, pw = Math.min(ph * clamp(v.videoWidth / v.videoHeight, .56, 1.8), w * .7), x = clamp(headX - pw / 2, 6, w - pw - 6), y = ft + (fh - ph) / 2 - up;
        c.fillStyle = WHITE; c.beginPath(); c.roundRect(x - 4, y - 4, pw + 8, ph + 8, 12); c.fill();
        c.save(); c.beginPath(); c.roundRect(x, y, pw, ph, 8); c.clip(); cover(c, v, x, y, pw, ph); c.restore();
        c.fillStyle = WHITE; c.beginPath(); c.moveTo(headX - 9, y - 3); c.lineTo(headX, y - 14); c.lineTo(headX + 9, y - 3); c.fill();
      } else { c.fillStyle = WHITE; c.beginPath(); c.roundRect(headX - 2, this.mode === 'done' ? 6 : ft - 14 - up, 4, h - (this.mode === 'done' ? 14 : ft - 6 - up), 2); c.fill(); }
    }
  }
}

function cover(c: CanvasRenderingContext2D, pic: CanvasImageSource, x: number, y: number, w: number, h: number) {
  const p = pic as HTMLVideoElement & HTMLCanvasElement, pw = p.videoWidth || p.width, ph = p.videoHeight || p.height;
  if (!pw || !ph) return;
  const s = Math.max(w / pw, h / ph), sw = w / s, sh = h / s;
  c.drawImage(pic, (pw - sw) / 2, (ph - sh) / 2, sw, sh, x, y, w, h);
}
