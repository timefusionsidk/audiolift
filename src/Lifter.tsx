import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { FORMATS, bitrate, cancelJob, extract, listen, stills, type Fmt, type Opts } from './engine';
import { Film } from './film';
import { AdSlot } from './AdSlot';
import { bytes, clock, frames, seconds } from './util';

const EXTS = ['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v', 'mpeg', 'mpg'];
const ACCEPT = 'video/*,.mkv,.avi,.mpeg,.mpg,.m4v';
const ext = (n: string) => n.split('.').pop()?.toLowerCase() ?? '';
const STILLS = 12;
const PROBLEM: Record<string, string> = {
  noaudio: 'This video has no sound in it, so there is nothing to lift out.',
  oom: 'Your browser ran out of memory on this video. Close some tabs, use a computer, or pick a smaller video.',
  engine: 'The converter didn’t load. Check your connection and try again.',
  fail: 'That didn’t work. Try another format, or a smaller video.',
};
const supported = typeof WebAssembly !== 'undefined' && typeof Worker !== 'undefined';
const base = import.meta.env.BASE_URL;

interface Clip { file: File; url: string; sample?: boolean }
interface Result { url: string; size: number; name: string; dur: number; from: number }
const defaults: Opts = { fmt: 'mp3', br: 192, ch: 0, sr: 0, vol: 1, fi: 0, fo: 0 };
const choices: { [K in keyof Opts]: readonly Opts[K][] } = {
  fmt: Object.keys(FORMATS) as Fmt[], br: [96, 128, 192, 256, 320], ch: [0, 1, 2], sr: [0, 44100, 48000], vol: [.5, .75, 1, 1.25, 1.5], fi: [0, 1, 2, 3], fo: [0, 1, 2, 3],
};
// Settings are remembered on this device. Trimming and fades belong to one video, so they aren't.
function remembered(): Opts {
  try {
    const old = JSON.parse(localStorage.getItem('audiolift') ?? '{}'), o = { ...defaults };
    for (const k of ['fmt', 'br', 'ch', 'sr'] as const) if ((choices[k] as readonly unknown[]).includes(old[k])) (o as Record<string, unknown>)[k] = old[k];
    return o;
  } catch { return defaults; }
}
const sizeOf = (fmt: Fmt, o: Opts, dur: number) => (FORMATS[fmt].lossy ? bitrate({ ...o, fmt }) * 125 : (o.sr || 44100) * 2 * (o.ch || 2) / (fmt === 'flac' ? 1.7 : 1)) * dur;

export function Lifter() {
  const [clip, setClip] = useState<Clip | null>(null);
  const [dur, setDur] = useState(0);
  const [frame, setFrame] = useState('');
  const [track, setTrack] = useState('');
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [mute, setMute] = useState(false); // the browser can't show this video by itself
  const [o, setO] = useState<Opts>(remembered);
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const [load, setLoad] = useState<[number, number] | null>(null);
  const [spent, setSpent] = useState(0);
  const [err, setErr] = useState('');
  const [retry, setRetry] = useState<'listen' | 'lift' | null>(null);
  const [res, setRes] = useState<Result | null>(null);
  const [over, setOver] = useState(false);
  const [playing, setPlaying] = useState(false);

  const canvas = useRef<HTMLCanvasElement>(null), knob = useRef<HTMLDivElement>(null), from = useRef<HTMLDivElement>(null), to = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null), audio = useRef<HTMLAudioElement>(null), input = useRef<HTMLInputElement>(null);
  const film = useRef<Film | null>(null), current = useRef<Clip | null>(null), thumbs = useRef<HTMLCanvasElement[]>([]);
  const len = range[1] - range[0];
  // Handlers given to the film once, always looking at the latest state
  const now = { dur, range, res, busy, len, lift, seek, putBack };
  const live = useRef(now); live.current = now;

  /* The picture */
  useEffect(() => {
    const f = film.current = new Film(canvas.current!, { knob: knob.current!, from: from.current!, to: to.current! }, {
      seek: (t) => live.current.seek(t),
      pulled: () => (live.current.res ? live.current.putBack() : live.current.lift()),
    });
    return () => f.destroy();
  }, []);
  useEffect(() => { film.current!.set({ dur, range, peaks, vol: o.vol, fi: o.fi, fo: o.fo }); }, [dur, range, peaks, o]);
  useEffect(() => { film.current!.set({ mode: busy ? 'busy' : res ? 'done' : 'rest', head: null, live: null }); }, [busy, res]);
  useEffect(() => { film.current!.set({ pct }); }, [pct]);

  /* A video to play with from the start, so there is something to pull on */
  useEffect(() => {
    let on = true;
    (async () => {
      const type = document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"') ? 'mp4' : 'webm';
      const [blob, shape] = await Promise.all([fetch(`${base}sample/a-short-day.${type}`).then((r) => r.blob()), fetch(`${base}sample/peaks.json`).then((r) => r.json())]);
      if (!on || current.current) return;
      open({ file: new File([blob], `a-short-day.${type}`, { type: `video/${type}` }), url: URL.createObjectURL(blob), sample: true });
      setPeaks(shape); setTimeout(() => { if (on && current.current?.sample) film.current!.tease(); }, 700);
    })().catch(() => {});
    const stop = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); setOver(e.type === 'dragover'); if (e.type === 'drop') pick(e.dataTransfer.files[0]); } };
    const kinds = ['dragover', 'dragleave', 'drop'] as const;
    kinds.forEach((k) => addEventListener(k, stop));
    return () => { on = false; kinds.forEach((k) => removeEventListener(k, stop)); cancelJob(); };
  }, []);

  function open(next: Clip) {
    if (current.current) URL.revokeObjectURL(current.current.url);
    current.current = next; thumbs.current = [];
    film.current!.set({ thumbs: [], head: null, live: null });
    dropResult(); setClip(next); setDur(0); setRange([0, 0]); setPeaks(null); setMute(false); setFrame(''); setTrack(''); setErr(''); setRetry(null); setPlaying(false);
    setO((x) => ({ ...x, vol: 1, fi: 0, fo: 0 }));
  }
  function pick(file?: File) {
    if (!file) return;
    // The file input is left alone here: Safari on iOS can lose the chosen video if it is cleared inside its own callback.
    const no = !(EXTS.includes(ext(file.name)) || file.type.startsWith('video/')) ? 'That isn’t a video AudioLift can read. Try an MP4, MOV, WEBM, MKV, AVI or MPEG.'
      : !file.size ? 'That file is empty. Pick another video.'
      : file.size > 2e9 ? 'That video is over 2 GB, which is more than a browser can handle reliably. Pick a smaller one.' : '';
    if (no) { setErr(no); setRetry(null); return; }
    cancelJob(); setBusy(false);
    const next = { file, url: URL.createObjectURL(file) };
    open(next); hear(next);
    if (scrollY > innerHeight * .6) scrollTo({ top: 0 });
  }
  const isCurrent = (c: Clip) => current.current === c;

  async function hear(c: Clip) {
    setErr(''); setRetry(null);
    try {
      const h = await listen(c.file, (a, b) => setLoad([a, b]));
      if (!isCurrent(c)) return;
      setLoad(null); setPeaks(h.peaks); setTrack(h.track);
      if (!live.current.dur) { setDur(h.dur); setRange([0, h.dur]); }
      if (muteNow.current) stills(c.file, Array.from({ length: 8 }, (_, i) => (i + .5) / 8 * h.dur), async (i, pic) => {
        const img = await createImageBitmap(pic); if (!isCurrent(c)) return;
        const k = document.createElement('canvas'); k.width = img.width; k.height = img.height; k.getContext('2d')!.drawImage(img, 0, 0);
        thumbs.current[i] = k; film.current!.set({ thumbs: thumbs.current.filter(Boolean) });
      }).catch(() => {});
    } catch (e) { if (isCurrent(c)) fail(e, 'listen'); }
  }
  const muteNow = useRef(false); muteNow.current = mute;
  function fail(e: unknown, step: 'listen' | 'lift') {
    const m = (e as Error).message; setLoad(null);
    if (m === 'cancelled') return;
    setErr(PROBLEM[m] ?? PROBLEM.fail); setRetry(m === 'noaudio' ? null : step);
    if (step === 'listen') setPeaks([0]);
  }

  function known() {
    const v = video.current!, c = current.current!;
    if (v.videoWidth) setFrame(`${v.videoWidth}×${v.videoHeight}`);
    if (!isFinite(v.duration) || !v.duration) return;
    setDur(v.duration); setRange([0, v.duration]);
    frames(c.url, v.duration, STILLS, () => isCurrent(c), (i, k) => { if (isCurrent(c)) { thumbs.current[i] = k; film.current!.set({ thumbs: [...thumbs.current] }); } });
  }

  /* Lifting */
  async function lift() {
    const c = current.current;
    if (busy || res || !c || !(len > 0)) return;
    video.current!.pause(); setErr(''); setRetry(null); setPct(0); setSpent(0); setBusy(true);
    const t0 = Date.now(), timer = setInterval(() => setSpent((Date.now() - t0) / 1000), 500);
    try {
      const blob = await extract(c.file, o, range[0], len, (a, b) => setLoad([a, b]), (p) => { setLoad(null); setPct(p); });
      if (!isCurrent(c)) return;
      const stem = c.file.name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || 'audio';
      setPct(1); setRes({ url: URL.createObjectURL(blob), size: blob.size, name: `${stem}-audio.${FORMATS[o.fmt].ext}`, dur: len, from: range[0] }); setBusy(false);
    } catch (e) { if (isCurrent(c)) { fail(e, 'lift'); setBusy(false); } }
    finally { clearInterval(timer); }
  }
  function cancel() { cancelJob(); setBusy(false); setLoad(null); if (!peaks && clip) hear(clip); }
  function dropResult() { setRes((r) => { if (r) URL.revokeObjectURL(r.url); return null; }); }
  function putBack() { audio.current?.pause(); dropResult(); }
  // A finished file no longer matches once something changes, so the sound goes back in.
  function set(p: Partial<Opts>) {
    const next = { ...o, ...p }; setO(next); if (res) putBack();
    try { localStorage.setItem('audiolift', JSON.stringify({ fmt: next.fmt, br: next.br, ch: next.ch, sr: next.sr })); } catch { /* private mode */ }
  }
  function trim(i: 0 | 1, t: number) {
    if (busy || !dur || isNaN(t)) return;
    const least = Math.min(.1, dur);
    setRange((r) => (i ? [r[0], Math.min(dur, Math.max(r[0] + least, t))] : [Math.max(0, Math.min(r[1] - least, t)), r[1]]));
    if (res) return putBack();
    // Show the frame being cut at, for as long as the end is held
    const v = video.current!;
    if (!mute) { v.pause(); v.currentTime = Math.max(0, Math.min(dur - .05, t)); film.current!.set({ head: t, live: v }); }
  }
  const letGo = () => { if (!playing && !res) film.current!.set({ head: null, live: null }); };

  /* Playing */
  function seek(t: number) {
    if (busy || !dur) return;
    if (res) { const a = audio.current!; a.currentTime = Math.max(0, Math.min(res.dur, t - res.from)); film.current!.set({ head: res.from + a.currentTime }); a.play().catch(() => {}); return; }
    if (mute) return;
    const v = video.current!; v.currentTime = t; film.current!.set({ head: t, live: v }); v.play().catch(() => {});
  }
  function toggle() {
    const m = res ? audio.current! : video.current!;
    if (!m.paused) return m.pause();
    if (!res && (m.currentTime < range[0] || m.currentTime >= range[1] - .05)) m.currentTime = range[0];
    m.play().catch(() => {});
  }
  useEffect(() => {
    if (!playing) return;
    let id = 0;
    const follow = () => {
      const s = live.current;
      if (s.res) film.current!.set({ head: s.res.from + audio.current!.currentTime, live: null });
      else { const v = video.current!; if (v.currentTime >= s.range[1] && s.range[1] < s.dur - .05) v.pause(); film.current!.set({ head: Math.min(v.currentTime, s.dur), live: v }); }
      id = requestAnimationFrame(follow);
    };
    id = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(id);
  }, [playing]);
  const sound = { onPlay: () => setPlaying(true), onPause: () => setPlaying(false), onEnded: () => { setPlaying(false); film.current?.set({ head: null, live: null }); } };

  /* Words */
  const eta = pct > .08 && spent > 2 ? spent / pct * (1 - pct) : 0;
  const fetching = load && `Fetching the converter: ${Math.round(load[0] / 1e6)} of ${Math.round(load[1] / 1e6)} MB. This happens once.`;
  const mine = clip && !clip.sample;
  const F = FORMATS[o.fmt];
  const chooser = (label: string, cls: string) => <button type="button" className={cls} onClick={() => input.current!.click()}>{label}</button>;

  let big: ReactNode = 'Pull the sound out.', panel: ReactNode;
  if (!supported) panel = <p role="alert">This browser is missing something AudioLift needs. A recent Chrome, Edge, Firefox or Safari will work.</p>;
  else if (busy) {
    big = `${Math.round(pct * 100)}% out.`;
    panel = <>
      <p role="status">{fetching || (pct ? 'Lifting the sound out of the film.' : 'Getting a grip on the film.')}</p>
      <p className="fact">{clock(spent, false)} so far{eta ? `, about ${clock(eta, false)} to go` : ''}</p>
      <div className="acts"><button type="button" className="line" onClick={cancel}>Cancel</button></div></>;
  } else if (res) {
    big = 'It’s out.';
    panel = <>
      <p className="name" role="status">{res.name}</p>
      <p className="fact">{F.label}, {bytes(res.size)}, {clock(res.dur)}</p>
      <div className="acts"><a className="primary" href={res.url} download={res.name}>Download {F.label}</a><button type="button" className="line" onClick={putBack}>Put it back</button>{chooser('Another video', 'line')}</div></>;
  } else if (mine) panel = <>
      <p className="name">{clip.file.name}</p>
      <p className="fact" role="status">{fetching || (peaks ? [dur && clock(dur), bytes(clip.file.size), frame, track].filter(Boolean).join(', ') : 'Listening to your video. You can already trim it.')}</p>
      {clip.file.size > 5e8 && <p className="fact">This is a big one. If it fails, close some tabs or use a computer.</p>}
      {mute && !err && <p className="fact">Your browser can’t play this kind of video, but AudioLift can still lift its sound.</p>}
      <div className="acts"><button type="button" className="primary" onClick={lift} disabled={!(len > 0) || err === PROBLEM.noaudio}>Lift it out</button>{chooser('Another video', 'line')}</div></>;
  else panel = <>
      <p>AudioLift takes the sound out of a video and saves it as an MP3, WAV, M4A, OGG or FLAC. Your video never leaves your device.</p>
      <div className="acts">{chooser('Choose a video', 'primary')}<button type="button" className="line" onClick={lift} disabled={!(len > 0)}>Try this one</button></div></>;

  const pills = <K extends 'vol' | 'fi' | 'fo' | 'ch' | 'sr' | 'br'>(k: K, label: string, names: string[], off = false) => (
    <div className="drop"><label htmlFor={k}>{label}</label>
      {off ? <select id={k} disabled><option>Lossless</option></select>
        : <select id={k} value={o[k]} onChange={(e) => set({ [k]: +e.target.value } as Partial<Opts>)}>{choices[k].map((v, i) => <option key={v} value={v}>{names[i]}</option>)}</select>}</div>);
  const handle = (i: 0 | 1) => (
    <div ref={i ? to : from} className={i ? 'trim to' : 'trim'} role="slider" tabIndex={busy ? -1 : 0} aria-label={i ? 'End of the part you want' : 'Start of the part you want'} aria-valuemin={0} aria-valuemax={+dur.toFixed(1)} aria-valuenow={+range[i].toFixed(1)} aria-valuetext={clock(range[i])} hidden={!dur}
      onPointerDown={(e) => { if (busy) return; e.preventDefault(); e.currentTarget.focus({ preventScroll: true }); e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) trim(i, film.current!.timeAt(e.clientX + (i ? 1 : -1) * 12)); }}
      onPointerUp={letGo} onPointerCancel={letGo} onBlur={letGo}
      onKeyDown={(e) => { const by = { ArrowLeft: -.1, ArrowDown: -.1, ArrowRight: .1, ArrowUp: .1, PageDown: -5, PageUp: 5, Home: -dur, End: dur }[e.key]; if (by) { e.preventDefault(); trim(i, range[i] + by * (e.shiftKey ? 10 : 1)); } }}>
      <svg viewBox="0 0 12 24" aria-hidden="true"><path d={i ? 'M4 5l5 7-5 7' : 'M8 5l-5 7 5 7'} /></svg><span aria-hidden="true">{clock(range[i])}</span>
    </div>);

  return (<>
    <section className={`stage${over ? ' over' : ''}`} id="extract">
      <div className="intro">
        <h1 className={busy ? 'count' : undefined}>{big}</h1>
        <div className="panel">
          {err && <div className="err" role="alert"><p>{err}</p>{retry && clip && <button type="button" onClick={() => (retry === 'lift' ? lift() : hear(clip))}>Try again</button>}</div>}
          {panel}
        </div>
      </div>
      <input ref={input} id="files" type="file" className="unseen" tabIndex={-1} aria-label="Choose a video" accept={ACCEPT} onClick={(e) => { e.currentTarget.value = ''; }} onChange={(e) => pick(e.target.files?.[0])} />
      <div className={`film${busy ? ' working' : ''}`}>
        <canvas ref={canvas} role="img" aria-label="Your video as a strip of film, with its sound as bars behind it" />
        <div ref={knob} className={`knob${res ? ' down' : ''}`} hidden={busy || !(len > 0)} aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 20V4M5 11l7-7 7 7" /></svg></div>
        {handle(0)}{handle(1)}
      </div>
      <div className="under">
        <button type="button" className="play" onClick={toggle} disabled={busy || !dur || (mute && !res)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={playing ? 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z' : 'M8 4.5v15l12-7.5z'} /></svg>{playing ? 'Pause' : res ? 'Play the sound' : 'Play the video'}</button>
        <p>{busy ? 'All of this happens on your device.' : res ? 'Click the picture to jump around. Pull the sound back down to change something.' : 'Drag the pink ends to trim. Grab the bars and pull up to lift.'}</p>
      </div>
      {clip && <video ref={video} src={clip.url} className="unseen" playsInline preload="auto" tabIndex={-1} aria-hidden="true" onLoadedMetadata={known} onError={() => setMute(true)} onSeeked={() => film.current!.wake()} {...sound} />}
      {res && <audio ref={audio} src={res.url} preload="auto" {...sound} />}
    </section>

    <section className="controls" aria-label="Sound settings">
      <fieldset disabled={busy}>
        <div className="by" role="radiogroup" aria-labelledby="as"><span id="as">Save as</span>
          <div className="switch">{choices.fmt.map((k) => <label key={k}><input type="radio" name="fmt" value={k} checked={o.fmt === k} onChange={() => set({ fmt: k })} /><span>{FORMATS[k].label}</span></label>)}</div></div>
        {pills('br', 'Quality', ['Low, 96 kbps', 'Standard, 128 kbps', 'High, 192 kbps', 'Very high, 256 kbps', 'Best, 320 kbps'], !F.lossy)}
        <Time label="From" value={range[0]} off={!dur} onTime={(t) => { trim(0, t); letGo(); }} />
        <Time label="To" value={range[1]} off={!dur} onTime={(t) => { trim(1, t); letGo(); }} />
        <div className="part"><button type="button" className="line" disabled={!dur || len >= dur - .01} onClick={() => { setRange([0, dur]); if (res) putBack(); }}>Whole video</button></div>
        {pills('vol', 'Volume', ['50%', '75%', '100%', '125%', '150%'])}
        {pills('fi', 'Fade in', ['Off', '1 second', '2 seconds', '3 seconds'])}
        {pills('fo', 'Fade out', ['Off', '1 second', '2 seconds', '3 seconds'])}
        {pills('ch', 'Channels', ['Same as video', 'Mono', 'Stereo'])}
        {pills('sr', 'Sample rate', ['Same as video', '44.1 kHz', '48 kHz'])}
      </fieldset>
    </section>
    <AdSlot slot={res ? import.meta.env.VITE_AD_SLOT_RESULT : import.meta.env.VITE_AD_SLOT_UPLOAD} key={res ? 'result' : 'upload'} />

    <section className="sizes" id="formats">
      <div className="sizes-head"><h2>Same sound, five sizes</h2><p>{len > 0 ? `About how big ${mine ? 'your' : 'this'} ${clock(len)} would be in each format. Tap one to use it.` : 'Tap a format to use it.'}</p></div>
      <ul>{choices.fmt.map((k) => { const s = sizeOf(k, o, len || 60); return (
        <li key={k}><button type="button" aria-pressed={o.fmt === k} disabled={busy} onClick={() => set({ fmt: k })} style={{ '--share': `${Math.max(1.5, s / sizeOf('wav', o, len || 60) * 100)}%` } as CSSProperties}>
          <strong>{FORMATS[k].label}</strong><span>{FORMATS[k].desc}</span><b>{bytes(s)}</b><i /></button></li>); })}</ul>
    </section>
  </>);
}

function Time({ label, value, off, onTime }: { label: string; value: number; off: boolean; onTime(t: number): void }) {
  const [text, setText] = useState<string | null>(null);
  const done = () => { if (text !== null && text !== clock(value)) onTime(seconds(text)); setText(null); };
  return <div className="drop time"><label htmlFor={label}>{label}</label><input id={label} type="text" autoComplete="off" disabled={off} value={text ?? clock(value)} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setText(null); }} /></div>;
}
