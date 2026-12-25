export const bytes = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 9.95e6 ? `${Math.round(b / 1e6)} MB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

/** 65.2 -> "1:05.2" */
export function clock(s: number, tenths = true) {
  const n = tenths ? Math.round(s * 10) / 10 : Math.round(s), h = Math.floor(n / 3600), m = Math.floor(n / 60) % 60, rest = (n % 60).toFixed(tenths ? 1 : 0).padStart(tenths ? 4 : 2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`;
}
/** Reads "65.2", "1:05.2" or "1:02:03". NaN when it is none of those. */
export function seconds(text: string) {
  const parts = text.trim().replace(',', '.').split(':');
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return NaN;
  return parts.reduce((a, p) => a * 60 + +p, 0);
}

const until = (v: HTMLVideoElement, event: string) => new Promise<boolean>((ok) => {
  const end = (e?: Event) => { clearTimeout(timer); v.removeEventListener(event, end); v.removeEventListener('error', end); ok(e?.type === event); };
  const timer = setTimeout(end, 4000);
  v.addEventListener(event, end); v.addEventListener('error', end);
});
/** Walks through a video the browser can play and hands over evenly spaced stills. */
export async function frames(url: string, dur: number, count: number, alive: () => boolean, onFrame: (i: number, c: HTMLCanvasElement) => void) {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  if (await until(v, 'loadeddata')) for (let i = 0; i < count && alive(); i++) {
    v.currentTime = (i + .5) / count * dur;
    if (!await until(v, 'seeked') || !v.videoWidth) break;
    const c = document.createElement('canvas'), s = Math.min(1, 300 / v.videoHeight);
    c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s);
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
    onFrame(i, c);
  }
  v.removeAttribute('src'); v.load();
}
