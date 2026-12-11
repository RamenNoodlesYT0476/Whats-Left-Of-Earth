'use client';
// Drop-in Next.js (App Router or Pages Router) component that plays Ashfall.
// The game is a self-contained page with its own globals, render loop and key handlers, so it runs in an
// iframe served from public/ashfall/ (copy it there with nextjs/sync-to-next.sh). That keeps it out of
// React's tree: no SSR "window is not defined", no double-mount from Strict Mode, no CSS leaking either way.
import { useEffect, useRef } from 'react';

export type AshfallPalette = Partial<Record<
  'mode' | 'background' | 'foreground' | 'accent' | 'muted' | 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan' | 'orange',
  string
>>;

export default function AshfallGame({
  src = '/ashfall/index.html',
  palette,
  seed,
  className,
  style,
}: {
  src?: string;
  palette?: AshfallPalette;      // same theme keys Game Vibes passes in #palette=
  seed?: number;                 // #seed= replays the same round
  className?: string;
  style?: React.CSSProperties;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const hash = new URLSearchParams();
  if (palette) hash.set('palette', JSON.stringify(palette));
  if (seed != null) hash.set('seed', String(seed));
  const url = hash.toString() ? `${src}#${hash}` : src;

  // Give the game keyboard focus once it loads, so WASD/Esc work without clicking first.
  useEffect(() => {
    const f = ref.current;
    if (!f) return;
    const focus = () => f.contentWindow?.focus();
    f.addEventListener('load', focus);
    return () => f.removeEventListener('load', focus);
  }, []);

  return (
    <iframe
      ref={ref}
      src={url}
      title="Ashfall"
      allow="fullscreen; gamepad; autoplay; clipboard-write"
      allowFullScreen
      className={className}
      style={{ border: 0, width: '100%', height: '100%', display: 'block', ...style }}
    />
  );
}
