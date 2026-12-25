import { FFmpeg } from '@ffmpeg/ffmpeg';

export type Fmt = 'mp3' | 'wav' | 'm4a' | 'ogg' | 'flac';
export interface Opts { fmt: Fmt; br: number; ch: 0 | 1 | 2; sr: 0 | 44100 | 48000; vol: number; fi: number; fo: number }
export const FORMATS: Record<Fmt, { label: string; ext: string; mime: string; desc: string; lossy: boolean; codec: string[] }> = {
  mp3: { label: 'MP3', ext: 'mp3', mime: 'audio/mpeg', desc: 'Plays on everything. Pick this if you aren’t sure.', lossy: true, codec: ['-c:a', 'libmp3lame'] },
  m4a: { label: 'M4A', ext: 'm4a', mime: 'audio/mp4', desc: 'AAC sound. At home on phones and Apple devices.', lossy: true, codec: ['-c:a', 'aac'] },
  ogg: { label: 'OGG', ext: 'ogg', mime: 'audio/ogg', desc: 'An open format that games and web projects like.', lossy: true, codec: ['-c:a', 'libvorbis'] },
  flac: { label: 'FLAC', ext: 'flac', mime: 'audio/flac', desc: 'Nothing thrown away, packed smaller than WAV.', lossy: false, codec: ['-c:a', 'flac', '-compression_level', '8'] },
  wav: { label: 'WAV', ext: 'wav', mime: 'audio/wav', desc: 'Raw 16-bit sound. Best for editing programs.', lossy: false, codec: ['-c:a', 'pcm_s16le'] },
};

/** Told about the engine download in bytes, until it is ready. */
export type OnLoad = (received: number, total: number) => void;

const WASM_SIZE = 32_232_419;
const asset = (name: string) => new URL(`${import.meta.env.BASE_URL}ffmpeg/${name}`, document.baseURI).href;

let wasm: Promise<string> | null = null; // kept across cancels, so the 30 MB is fetched once
let ff: FFmpeg | null = null;
let loading: Promise<FFmpeg> | null = null; // single shared load: never two instances
let run = 0; // cancelling moves this on, which retires every job that started before
let last: Promise<unknown> = Promise.resolve();
let listener: OnLoad | null = null;
const log: string[] = [];

async function fetchWasm() {
  const res = await fetch(asset('ffmpeg-core.wasm'));
  if (!res.ok || !res.body) throw new Error('engine');
  const reader = res.body.getReader(), parts: BlobPart[] = [];
  for (let got = 0; ;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length; listener?.(got, WASM_SIZE);
  }
  return URL.createObjectURL(new Blob(parts, { type: 'application/wasm' }));
}

function loadEngine(): Promise<FFmpeg> {
  if (ff?.loaded) return Promise.resolve(ff);
  loading ??= (async () => {
    const f = new FFmpeg();
    f.on('log', ({ message }) => { log.push(message); if (log.length > 300) log.shift(); });
    try {
      wasm ??= fetchWasm();
      await f.load({ coreURL: asset('ffmpeg-core.js'), wasmURL: await wasm });
    } catch { wasm = null; f.terminate(); throw new Error('engine'); }
    return ff = f;
  })().finally(() => { loading = null; });
  return loading;
}

export function cancelJob() { run++; ff?.terminate(); ff = null; }

/** Runs one job at a time against the file, then clears up after it. */
function withFile<R>(file: File, onLoad: OnLoad, job: (f: FFmpeg, src: string) => Promise<R>): Promise<R> {
  const mine = run;
  const work = last.then(async () => {
    const check = () => { if (mine !== run) throw new Error('cancelled'); };
    check();
    listener = onLoad;
    let f: FFmpeg | null = null;
    try {
      f = await loadEngine();
      check();
      log.length = 0;
      const src = 'source.' + (/\.([a-z0-9]+)$/i.exec(file.name)?.[1].toLowerCase() ?? 'mp4');
      await f.createDir('/in');
      // WORKERFS reads the File lazily: the video is never copied into memory
      await f.mount('WORKERFS' as never, { files: [new File([file], src)] } as never, '/in');
      const out = await job(f, '/in/' + src);
      check();
      return out;
    } catch (e) {
      if (mine !== run) throw new Error('cancelled');
      const m = String((e as Error)?.message ?? e);
      throw new Error(m === 'noaudio' || m === 'engine' ? m : /memory|alloc|oom/i.test(m) ? 'oom' : 'fail');
    } finally {
      listener = null;
      if (f && mine === run) try { await f.unmount('/in'); await f.deleteDir('/in'); } catch { /* the engine was stopped */ }
    }
  });
  last = work.catch(() => {});
  return work;
}

const silent = () => log.some((l) => /matches no streams|does not contain any stream/.test(l));

export interface Heard { peaks: number[]; dur: number; track: string }
/** Reads the whole soundtrack once, at a very low rate, to draw its shape. */
export const listen = (file: File, onLoad: OnLoad): Promise<Heard> => withFile(file, onLoad, async (f, src) => {
  const rate = 4000, raw = 'shape.raw';
  const code = await f.exec(['-i', src, '-vn', '-map', '0:a:0', '-ac', '1', '-ar', String(rate), '-f', 's16le', raw]);
  if (code !== 0) throw new Error(silent() ? 'noaudio' : 'fail');
  const bytes = await f.readFile(raw) as Uint8Array;
  await f.deleteFile(raw);
  const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length >> 1);
  const peaks = shape(pcm, 1200);
  const found = log.map((l) => /Audio: (\w+).*?, (\d+) Hz, ([\w.]+)/.exec(l)).find(Boolean);
  const track = found ? `${found[1].toUpperCase()}, ${+found[2] / 1000} kHz, ${found[3]}` : '';
  return { peaks, dur: pcm.length / rate, track };
});

function shape(pcm: Int16Array, count: number) {
  const n = Math.min(count, pcm.length), out: number[] = [];
  for (let i = 0; i < n; i++) {
    let top = 0;
    for (let k = Math.floor(i * pcm.length / n), end = Math.floor((i + 1) * pcm.length / n); k < end; k++) top = Math.max(top, Math.abs(pcm[k]));
    out.push(top);
  }
  const most = out.reduce((a, b) => Math.max(a, b), 0);
  // Below this the track is as good as silent, and scaling it up would only draw noise.
  return out.map((v) => v / Math.max(most, 330));
}

/** Stills for videos the browser can't show by itself. Hands over each one as it is ready. */
export const stills = (file: File, at: number[], onStill: (i: number, picture: Blob) => void) => withFile(file, () => {}, async (f, src) => {
  for (let i = 0; i < at.length; i++) {
    if (await f.exec(['-ss', at[i].toFixed(2), '-i', src, '-frames:v', '1', '-vf', 'scale=-2:240', '-q:v', '5', 'still.jpg']) !== 0) return;
    const d = await f.readFile('still.jpg');
    await f.deleteFile('still.jpg');
    onStill(i, new Blob([d as unknown as BlobPart], { type: 'image/jpeg' }));
  }
});

/** The bitrate the encoder will accept. Vorbis turns down high rates for a single channel. */
export const bitrate = (o: Opts) => (o.fmt === 'ogg' && o.ch === 1 ? Math.min(o.br, 192) : o.br);

export const extract = (
  file: File, o: Opts, start: number, dur: number, onLoad: OnLoad, onPct: (p: number) => void,
): Promise<Blob> => withFile(file, onLoad, async (f, src) => {
  const F = FORMATS[o.fmt], out = 'audio.' + F.ext;
  const onProg = ({ time }: { time: number }) => { if (dur > 0) onPct(Math.max(0, Math.min(1, time / 1e6 / dur))); };
  f.on('progress', onProg);
  try {
    onPct(0);
    const a = ['-ss', String(start)];
    if (dur > 0) a.push('-t', String(dur));
    a.push('-i', src, '-vn', '-map', '0:a:0');
    const fl: string[] = [];
    if (o.vol !== 1) fl.push(`volume=${o.vol}`);
    const fi = Math.min(o.fi, dur || o.fi), fo = Math.min(o.fo, dur);
    if (fi) fl.push(`afade=t=in:st=0:d=${fi.toFixed(3)}`);
    if (fo) fl.push(`afade=t=out:st=${(dur - fo).toFixed(3)}:d=${fo.toFixed(3)}`);
    if (fl.length) a.push('-af', fl.join(','));
    if (o.ch) a.push('-ac', String(o.ch));
    if (o.sr) a.push('-ar', String(o.sr));
    a.push(...F.codec);
    if (F.lossy) a.push('-b:a', bitrate(o) + 'k');
    a.push(out);
    if (await f.exec(a) !== 0) throw new Error(silent() ? 'noaudio' : 'fail');
    const d = await f.readFile(out);
    return new Blob([d as unknown as BlobPart], { type: F.mime });
  } finally {
    f.off('progress', onProg);
    await f.deleteFile(out).catch(() => {});
  }
});
