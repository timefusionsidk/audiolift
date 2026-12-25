import type { CSSProperties, ReactNode } from 'react';
import { AdSlot } from './AdSlot';
import { Lifter } from './Lifter';

const HOME = 'https://timefusionsidk.com';
const MAIL = 'timefusions.idk@gmail.com';
const page = (p: string) => `${import.meta.env.BASE_URL}${p}`;

const FAQ: [string, string][] = [
  ['Is my video uploaded anywhere?', 'No. This page reads and converts it on your own device. There is no upload, no account and no database, and closing the page clears everything.'],
  ['How do I turn an MP4 or MOV into an MP3?', 'Choose the video, leave MP3 selected, and pull the bars up or press “Lift it out”. WEBM, MKV, AVI, M4V and MPEG work the same way.'],
  ['Why is the first time slower?', 'The converter is about 30 MB. Your browser fetches it once and then keeps it.'],
  ['Why did a big video fail?', 'Browsers limit memory, especially on phones. Under 500 MB is safest. Close other tabs, use a computer, or trim to the part you need.'],
  ['My browser can’t play the video. Will it still work?', 'Usually, yes. MKV and AVI files often can’t be played in a browser, but AudioLift has its own reader for them.'],
  ['Can I use a YouTube or TikTok link?', 'No. AudioLift only works with files on your device. Only use videos you own or have permission to use.'],
];
const TOOLS: [string, string, string, string, string][] = [
  ['ClipTurn', 'Quick video edits', 'https://clipturn.timefusionsidk.com', '#c4b1ff', '#1d0d52'], ['ClearCut', 'Background removal', 'https://clearcut.timefusionsidk.com', '#ff94bb', '#3d0720'],
  ['Tempo', 'Timer and stopwatch', 'https://tempo.timefusionsidk.com', '#ffb41f', '#3b1a00'], ['BodyMetric', 'BMI, explained', 'https://bodymetric.timefusionsidk.com', '#0b5a45', '#eafff0'], ['VectorMint', 'Image to SVG', 'https://vectormint-wheat.vercel.app', '#a5f0cf', '#04352a'],
];

const Brand = () => <a href={HOME} className="brand" aria-label="Timefusionsidk home"><svg viewBox="0 0 48 48" aria-hidden="true"><rect width="48" height="48" rx="13" /><path d="M20 10h8v10h9v7h-9v7q0 4 8 2v7q-16 4-16-9v-7h-7v-7h7z" /></svg>timefusionsidk</a>;

function Shell({ children }: { children: ReactNode }) {
  return (<>
    <a className="skip" href="#main">Skip to the tool</a>
    <header><Brand /><nav aria-label="Main"><a href={`${HOME}/tools`}>Free tools</a><a className="ask" href={page('contact')}>Get help</a></nav></header>
    <main id="main">{children}</main>
    <nav className="tools" aria-label="More free tools by Timefusionsidk">{TOOLS.map(([name, job, href, g, i]) => <a key={name} href={href} style={{ '--g': g, '--i': i } as CSSProperties}><strong>{name}</strong>{job}</a>)}</nav>
    <footer><Brand />
      <p>© {new Date().getFullYear()} AudioLift, a free tool by Timefusionsidk.</p>
      <nav aria-label="Footer"><a href={page('')}>AudioLift</a><a href={page('privacy')}>Privacy</a><a href={page('terms')}>Terms</a><a href={page('contact')}>Contact</a></nav></footer>
  </>);
}

const Home = () => <Shell>
  <Lifter />
  <AdSlot slot={import.meta.env.VITE_AD_SLOT_CONTENT} />
  <section className="faq" id="faq"><h2>Good to know</h2><div>{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div></section>
</Shell>;

const PRIVACY = ['Video and audio files are processed locally in your browser.', 'Files are not intentionally uploaded to AudioLift servers and are not stored in any database.', 'Refreshing or closing the page clears the active project. Your format and quality choices are remembered in your browser.', 'When advertising is enabled, advertising providers such as Google may use cookies, device identifiers, and similar technologies to show and measure ads. Their use of data is governed by their own privacy policies and available ad controls.', 'AudioLift does not sell your media files. You are responsible for having permission to process the media you select.'];
const TERMS = ['AudioLift is provided free and “as is”, without warranties.', 'Only process videos you own or have permission to use.', 'AudioLift does not download videos from third-party platforms.', 'Very large files may fail depending on your device and browser.', 'We may change or discontinue the service at any time.'];

const Legal = ({ title, items }: { title: string; items: string[] }) => <Shell><article className="page">
  <h1>{title}</h1><ul>{items.map((t) => <li key={t}>{t}</li>)}</ul>
  <p>Last updated: December 25, 2026. For questions, use the <a href={page('contact')}>contact page</a>.</p></article></Shell>;

const Contact = () => <Shell><article className="page">
  <h1>Stuck on something?</h1>
  <p>Need help, found a bug, or have a copyright concern? Send an email. Please don’t attach private media files.</p>
  <p><a className="primary" href={`mailto:${MAIL}`}>{MAIL}</a></p>
  <h2>Before you write</h2>
  <ul><li>Include your browser, device, the kind of video, and the message you saw.</li><li>Don’t share copyrighted or sensitive video.</li><li>If a conversion failed, try a smaller file or another format first.</li></ul></article></Shell>;

export default function App() {
  const p = location.pathname.replace(/\/$/, '');
  if (p === '/privacy') return <Legal title="Privacy policy" items={PRIVACY} />;
  if (p === '/terms') return <Legal title="Terms of use" items={TERMS} />;
  if (p === '/contact') return <Contact />;
  return <Home />;
}
