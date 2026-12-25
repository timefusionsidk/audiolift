import { useEffect } from 'react';

/* The ad script loads only when fully configured. */
type AdW = Window & { adsbygoogle?: unknown[] };
export function AdSlot({ slot }: { slot?: string }) {
  const pub = import.meta.env.VITE_AD_PUBLISHER_ID as string | undefined;
  const on = import.meta.env.VITE_AD_PROVIDER === 'adsense' && !!pub && !!slot;
  useEffect(() => {
    if (!on) return;
    if (!document.querySelector('script[data-ads]')) {
      const s = document.createElement('script');
      s.async = true; s.crossOrigin = 'anonymous'; s.dataset.ads = '1';
      s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${pub}`;
      document.head.appendChild(s);
    }
    try { const w = window as AdW; (w.adsbygoogle = w.adsbygoogle || []).push({}); } catch { /* ad blocked */ }
  }, [on, pub, slot]);
  if (!on) return null;
  return (
    <aside className="ad" aria-label="Advertisement">
      <p>Advertisement</p>
      <ins className="adsbygoogle" style={{ display: 'block' }} data-ad-client={pub} data-ad-slot={slot} data-ad-format="auto" data-full-width-responsive="true" />
    </aside>
  );
}
