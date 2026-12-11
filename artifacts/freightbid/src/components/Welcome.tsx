import { useState, type ReactNode } from 'react';
import { ArrowRight, ShieldCheck, Truck } from 'lucide-react';

const SEEN_KEY = 'freightbid-welcome-seen';

function readSeen(): boolean {
  // An agent's join link goes straight to sign-up with the code filled in.
  if (window.location.pathname.startsWith('/join/')) return true;
  try { return sessionStorage.getItem(SEEN_KEY) === '1'; } catch { return false; }
}

/** First screen for signed-out visitors: a full-height hero, then the sign-in form. */
export default function Welcome({ children }: { children: ReactNode }) {
  const [seen, setSeen] = useState(readSeen);
  if (seen) return <>{children}</>;
  const go = () => {
    try { sessionStorage.setItem(SEEN_KEY, '1'); } catch { /* private mode: just continue */ }
    setSeen(true);
  };
  return (
    <div className="welcome" data-testid="screen-welcome">
      <RoadScene />
      <div className="welcome-shade" />
      <header className="welcome-brand"><span className="brand-mark"><Truck size={20} strokeWidth={2.4} /></span><span>Freight<span className="brand-accent">Bid</span></span></header>
      <div className="welcome-copy">
        <h1>Your freight partner.</h1>
        <p>Post a load, compare fair bids from verified truck operators, and follow every delivery to the door.</p>
        <button className="button button-primary button-full welcome-cta" onClick={go} data-testid="button-get-started">Get started <ArrowRight size={18} /></button>
        <button className="welcome-secondary" onClick={go} data-testid="button-welcome-signin">I already have an account</button>
        <span className="welcome-trust"><ShieldCheck size={15} /> Verified operators · Clear minimum prices</span>
      </div>
    </div>
  );
}

/** Dusk road scene drawn in SVG so it loads instantly on mobile data. */
function RoadScene() {
  return (
    <svg className="welcome-scene" viewBox="0 0 400 760" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
      <defs>
        <linearGradient id="fb-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0b2340" />
          <stop offset=".22" stopColor="#1d4a73" />
          <stop offset=".36" stopColor="#e9894a" />
          <stop offset=".42" stopColor="#f6b26b" />
          <stop offset="1" stopColor="#0b2340" />
        </linearGradient>
        <linearGradient id="fb-road" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2a3744" />
          <stop offset="1" stopColor="#0f1720" />
        </linearGradient>
      </defs>
      <rect width="400" height="760" fill="url(#fb-sky)" />
      <circle cx="300" cy="262" r="44" fill="#ffc98a" opacity=".85" />
      <path d="M0 282 L60 244 L118 270 L182 222 L250 264 L318 232 L400 268 L400 360 L0 360 Z" fill="#183a5c" opacity=".92" />
      <path d="M0 310 L70 286 L140 304 L210 278 L290 302 L360 284 L400 294 L400 380 L0 380 Z" fill="#122d48" />
      <rect y="330" width="400" height="430" fill="#0e2236" />
      <path d="M150 330 L250 330 L460 760 L-60 760 Z" fill="url(#fb-road)" />
      <path d="M198 338 L202 338 L206 366 L194 366 Z M193 386 L207 386 L212 428 L188 428 Z M186 456 L214 456 L222 520 L178 520 Z" fill="#f57c1f" opacity=".9" />
      <g transform="translate(78 286) scale(1.28)">
        <TruckShape />
      </g>
    </svg>
  );
}

function TruckShape() {
  return (
    <g>
      <ellipse cx="96" cy="72" rx="98" ry="6" fill="#000" opacity=".28" />
      <rect x="0" y="4" width="128" height="56" rx="4" fill="#eef2f6" />
      <rect x="0" y="4" width="128" height="8" rx="3" fill="#d4dde6" />
      <rect x="8" y="22" width="76" height="4" rx="2" fill="#f57c1f" />
      <text x="10" y="44" fontFamily="DM Sans, sans-serif" fontWeight="700" fontSize="13" fill="#0e2c4c">FreightBid</text>
      <rect x="128" y="50" width="10" height="8" fill="#55606b" />
      <path d="M138 14 L168 14 Q176 14 180 22 L190 40 Q192 44 192 48 L192 60 L138 60 Z" fill="#f57c1f" />
      <path d="M146 20 L166 20 Q170 20 172 24 L180 38 L146 38 Z" fill="#163a5c" />
      <rect x="186" y="48" width="8" height="5" rx="1" fill="#ffe2a8" />
      <rect x="138" y="58" width="56" height="5" fill="#3c4650" />
      <circle cx="26" cy="64" r="9" fill="#1a1f25" /><circle cx="26" cy="64" r="4" fill="#9aa6b2" />
      <circle cx="48" cy="64" r="9" fill="#1a1f25" /><circle cx="48" cy="64" r="4" fill="#9aa6b2" />
      <circle cx="104" cy="64" r="9" fill="#1a1f25" /><circle cx="104" cy="64" r="4" fill="#9aa6b2" />
      <circle cx="172" cy="64" r="9" fill="#1a1f25" /><circle cx="172" cy="64" r="4" fill="#9aa6b2" />
    </g>
  );
}

/** Small truck illustration for cards and banners. */
export function TruckArt({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="-4 0 200 78" aria-hidden="true">
      <TruckShape />
    </svg>
  );
}
