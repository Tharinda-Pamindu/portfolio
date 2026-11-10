import { useEffect, useImperativeHandle, useRef, type CSSProperties, type Ref } from 'react';
import { createLanyard, type Finish, type Intro, type LanyardHandle, type LanyardOptions } from './engine';
import { CARD_H, CARD_W } from './physics';

/* ───── <Lanyard /> ─────
   An interactive 3D ID badge on a strap. Plain three.js and hand-written physics live in
   ./engine.ts and ./physics.ts; this file only maps props onto them.

   The component fills its parent's width. The strap hangs from `anchor` — put the component's top
   edge on your section's divider line and the strap appears to come out of it.

   "Structural" props (art, sizes, colours, finish) rebuild the scene when they change. The physics
   props (gravity, damping, elasticity, breeze) and `hold` are applied live. */

export interface LanyardProps {
  /** Text printed on the badge */
  name: string;
  roles?: string[];
  location?: string;
  email?: string;
  phone?: string;
  site?: string;
  /** Letter on the back. Defaults to the first letter of `name`. */
  monogram?: string;

  /** Images */
  photo?: string;          // transparent cut-out portrait for the front
  frontImage?: string;     // full replacement for the front art (1024×1440)
  backImage?: string;      // full replacement for the back art (1024×1440)
  strapImage?: string;     // replacement strap print, tiled along the strap

  /** Look */
  finish?: Finish;         // 'glossy' | 'matte' | 'holographic' | 'metallic'
  cornerRadius?: number;   // px
  size?: number;           // card width in px (height follows the 1.6 : 2.25 ratio)
  anchor?: { x: number; y: number };   // x: 0–1 across the component, y: px from its top
  strapLength?: number;    // px
  strapColor?: string;
  strapWidth?: number;     // px
  metalColor?: string;
  accentColor?: string;
  creamColor?: string;

  /** Feel */
  gravity?: number;
  damping?: number;
  elasticity?: number;     // 0 stiff – 1 stretchy
  breeze?: number;         // 0 = still air (and the scene sleeps at rest)
  intro?: Intro;           // 'drop' | 'fade' | 'none'
  /** While true the card stays hidden and the intro waits (e.g. until a preloader is done). */
  hold?: boolean;

  className?: string;
  style?: CSSProperties;
  ref?: Ref<{ flip(): void }>;
}

export default function Lanyard({
  name, roles = [], location, email, phone, site, monogram,
  photo, frontImage, backImage, strapImage,
  finish = 'glossy', cornerRadius = 16, size = 260, anchor = { x: 0.5, y: 0 },
  strapLength = 270, strapColor = '#111111', strapWidth = 52, metalColor = '#c9ced6',
  accentColor = '#CCFF00', creamColor = '#D9B08C',
  gravity = 26, damping = 0.55, elasticity = 0.25, breeze = 1, intro = 'drop', hold = false,
  className, style, ref,
}: LanyardProps) {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<LanyardHandle | null>(null);
  const live = useRef({ gravity, damping, elasticity, breeze, hold });
  useEffect(() => { live.current = { gravity, damping, elasticity, breeze, hold }; });

  // One string for every prop that needs a rebuild, so the effect below has a stable dependency
  const rolesKey = roles.join('|');
  const structural = JSON.stringify([
    name, rolesKey, location, email, phone, site, monogram, photo, frontImage, backImage, strapImage,
    finish, cornerRadius, size, anchor.x, anchor.y, strapLength, strapColor, strapWidth, metalColor,
    accentColor, creamColor, intro,
  ]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const options: LanyardOptions = {
      name, roles: rolesKey ? rolesKey.split('|') : [], location, email, phone, site, monogram,
      photo, frontImage, backImage, strapImage,
      accent: accentColor, cream: creamColor,
      finish, cornerRadius, size, anchor: { x: anchor.x, y: anchor.y },
      strapLength, strapColor, strapWidth, metalColor, intro,
      ...live.current,
    };
    const h = createLanyard(el, options);
    engine.current = h;
    return () => { engine.current = null; h.destroy(); };
    // `structural` stands in for every structural prop read above
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structural]);

  useEffect(() => {
    engine.current?.setLive({ gravity, damping, elasticity, breeze, hold });
  }, [gravity, damping, elasticity, breeze, hold]);

  useImperativeHandle(ref, () => ({ flip: () => engine.current?.flip() }), []);

  // Tall enough for the strap, the card, and a swing below it
  const minHeight = anchor.y + strapLength + size * (CARD_H / CARD_W) * 1.3;
  return (
    <div
      ref={host}
      className={className}
      style={{ position: 'relative', width: '100%', minHeight, pointerEvents: 'none', ...style }}
    />
  );
}
