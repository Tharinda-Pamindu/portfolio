/* ───── Lanyard artwork ─────
   Everything printed on the badge is drawn here on 2D canvases: the card's front and back
   (1024 × 1440), the strap's repeating print, and two small tiling maps (grain, weave).
   Nothing is random — the same inputs always paint the same pixels. */

export const ART_W = 1024;
export const ART_H = 1440;

export interface ArtContent {
  name: string;
  roles: string[];
  location?: string;
  email?: string;
  phone?: string;
  site?: string;
  monogram?: string;
  accent: string;      // lime
  cream: string;
}

const DISPLAY = '"Orbitron", "Arial Black", sans-serif';
const MONO    = '"JetBrains Mono", "Consolas", monospace';
const FONT_HREF =
  'https://fonts.googleapis.com/css2?family=Orbitron:wght@700;900&family=JetBrains+Mono:wght@400;700&display=swap';
const FONT_LINK_ID = 'lanyard-fonts';

const hash = (n: number) => { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s); };

/** Canvas text can't wait for CSS fonts by itself: make sure the faces exist, then load them. */
export async function loadFonts(timeoutMs = 4000): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  const work = (async () => {
    let link = document.getElementById(FONT_LINK_ID) as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement('link');
      link.id = FONT_LINK_ID;
      link.rel = 'stylesheet';
      link.href = FONT_HREF;
      const loaded = new Promise<void>((res) => { link!.onload = () => res(); link!.onerror = () => res(); });
      document.head.appendChild(link);
      await loaded;
    } else if (!link.sheet) {
      await new Promise<void>((res) => { link!.addEventListener('load', () => res(), { once: true }); setTimeout(res, 1500); });
    }
    await Promise.all([
      document.fonts.load(`900 64px ${DISPLAY}`), document.fonts.load(`700 64px ${DISPLAY}`),
      document.fonts.load(`400 24px ${MONO}`), document.fonts.load(`700 24px ${MONO}`),
    ]);
  })().catch(() => { /* offline: the fallback faces are used */ });
  await Promise.race([work, new Promise<void>((res) => setTimeout(res, timeoutMs))]);
}

export function loadImage(src?: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((res) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = src;
  });
}

function makeCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!] as const;
}

function background(ctx: CanvasRenderingContext2D, accent: string) {
  ctx.fillStyle = '#060606';
  ctx.fillRect(0, 0, ART_W, ART_H);
  // Faint grid
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= ART_W; x += 64) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, ART_H); }
  for (let y = 0; y <= ART_H; y += 64) { ctx.moveTo(0, y + 0.5); ctx.lineTo(ART_W, y + 0.5); }
  ctx.stroke();
  // A breath of the accent in one corner so the black isn't dead flat
  const g = ctx.createRadialGradient(ART_W * 0.85, ART_H * 0.8, 0, ART_W * 0.85, ART_H * 0.8, ART_W * 0.9);
  g.addColorStop(0, accent + '22');
  g.addColorStop(1, accent + '00');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, ART_W, ART_H);
}

// Largest font size ≤ max at which `text` fits in `width`
function fit(ctx: CanvasRenderingContext2D, text: string, weight: number, family: string, max: number, width: number) {
  ctx.font = `${weight} ${max}px ${family}`;
  const w = Math.max(1, ctx.measureText(text).width);
  return Math.floor(Math.min(max, (max * width) / w));
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, size = 22, align: CanvasTextAlign = 'left') {
  ctx.font = `400 ${size}px ${MONO}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.letterSpacing = '3px';
  ctx.fillText(text.toUpperCase(), x, y);
  ctx.letterSpacing = '0px';
}

export function paintFront(content: ArtContent, photo: HTMLImageElement | null): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(ART_W, ART_H);
  const { accent, cream } = content;
  const [first = '', ...rest] = content.name.trim().split(/\s+/);
  const last = rest.join(' ');
  background(ctx, accent);
  ctx.textBaseline = 'alphabetic';

  // Labels either side of the slot
  label(ctx, 'ID // PASS', 64, 236, cream);
  label(ctx, 'ALL ACCESS', ART_W - 64, 236, cream, 22, 'right');

  // Photo cut-out bleeding off the bottom-right, with a glowing accent outline
  if (photo) {
    const srcW = photo.naturalWidth || photo.width, srcH = photo.naturalHeight || photo.height;
    const ph = Math.round(ART_H * 0.74), pw = Math.round(ph * (srcW / srcH));
    const x = Math.round(ART_W - pw * 0.9), y = ART_H - ph + Math.round(ph * 0.05);
    const pad = 48;
    const [cut, cctx] = makeCanvas(pw, ph);
    cctx.drawImage(photo, 0, 0, pw, ph);
    // Silhouette in the accent colour, stamped around a ring to make an even outline
    const [sil, sctx] = makeCanvas(pw, ph);
    sctx.drawImage(cut, 0, 0);
    sctx.globalCompositeOperation = 'source-in';
    sctx.fillStyle = accent;
    sctx.fillRect(0, 0, pw, ph);
    const [glow, gctx] = makeCanvas(pw + pad * 2, ph + pad * 2);
    gctx.shadowColor = accent;
    gctx.shadowBlur = 30;
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      gctx.drawImage(sil, pad + Math.cos(a) * 5, pad + Math.sin(a) * 5);
    }
    ctx.drawImage(glow, x - pad, y - pad);
    ctx.drawImage(cut, x, y);
  }

  // Shade under the name block
  const shade = ctx.createLinearGradient(0, ART_H - 520, 0, ART_H - 200);
  shade.addColorStop(0, 'rgba(6,6,6,0)');
  shade.addColorStop(1, 'rgba(6,6,6,0.92)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, ART_H - 520, ART_W, 320);
  ctx.fillStyle = 'rgba(6,6,6,0.92)';
  ctx.fillRect(0, ART_H - 200, ART_W, 200);

  // First name running up the left edge (after the shade, so its foot stays full strength)
  const upper = first.toUpperCase();
  const vSize = fit(ctx, upper, 900, DISPLAY, 250, ART_H * 0.74);
  ctx.save();
  ctx.translate(64 + vSize * 0.74, ART_H - 96);
  ctx.rotate(-Math.PI / 2);
  ctx.font = `900 ${vSize}px ${DISPLAY}`;
  ctx.textAlign = 'left';
  ctx.fillStyle = accent;
  ctx.fillText(upper, 0, 0);
  ctx.restore();

  // Role badge, bottom-right
  const roleText = content.roles.join('  /  ').toUpperCase();
  const right = ART_W - 64;
  const roleSize = fit(ctx, roleText, 700, MONO, 30, ART_W * 0.62);
  ctx.font = `700 ${roleSize}px ${MONO}`;
  const rw = ctx.measureText(roleText).width;
  const badgeH = Math.round(roleSize * 2.1), badgeW = Math.round(rw + roleSize * 1.6);
  const badgeY = ART_H - 84 - badgeH;
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.roundRect(right - badgeW, badgeY, badgeW, badgeH, 10);
  ctx.fill();
  ctx.fillStyle = '#060606';
  ctx.textAlign = 'right';
  ctx.fillText(roleText, right - roleSize * 0.8, badgeY + badgeH / 2 + roleSize * 0.36);

  // Full name above it
  const nameSize = Math.min(
    fit(ctx, first.toUpperCase(), 700, DISPLAY, 84, ART_W * 0.66),
    fit(ctx, (last || first).toUpperCase(), 700, DISPLAY, 84, ART_W * 0.66),
  );
  ctx.font = `700 ${nameSize}px ${DISPLAY}`;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'right';
  const lastY = badgeY - 34;
  if (last) {
    ctx.fillText(last.toUpperCase(), right, lastY);
    ctx.fillText(first.toUpperCase(), right, lastY - nameSize * 1.12);
  } else {
    ctx.fillText(first.toUpperCase(), right, lastY);
  }
  return c;
}

export function paintBack(content: ArtContent): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(ART_W, ART_H);
  const { accent, cream } = content;
  background(ctx, accent);
  ctx.textBaseline = 'alphabetic';
  const cx = ART_W / 2;

  // Monogram in a ring
  const mono = (content.monogram || content.name.trim()[0] || '?').toUpperCase();
  ctx.strokeStyle = cream;
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(cx, 440, 170, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = accent + '55';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, 440, 192, 0, Math.PI * 2); ctx.stroke();
  ctx.font = `900 220px ${DISPLAY}`;
  ctx.fillStyle = accent;
  ctx.textAlign = 'center';
  ctx.fillText(mono, cx, 440 + 78);

  // Name + roles
  const name = content.name.toUpperCase();
  const nSize = fit(ctx, name, 700, DISPLAY, 58, ART_W - 160);
  ctx.font = `700 ${nSize}px ${DISPLAY}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(name, cx, 730);
  content.roles.forEach((r, i) => label(ctx, r, cx, 786 + i * 38, cream, 24, 'center'));

  // Contact rows
  let y = 800 + content.roles.length * 38 + 50;
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(96, y - 34, ART_W - 192, 2);
  const rows: [string, string | undefined][] = [['LOC', content.location], ['MAIL', content.email], ['TEL', content.phone]];
  for (const [k, v] of rows) {
    if (!v) continue;
    y += 30;
    label(ctx, k, 96, y, cream, 22);
    const vSize = fit(ctx, v, 400, MONO, 28, ART_W - 192 - 150);
    ctx.font = `400 ${vSize}px ${MONO}`;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'right';
    ctx.fillText(v, ART_W - 96, y);
    y += 30;
  }

  // Barcode — bar widths derived from the name, so it is stable per person
  const bcW = 720, bcH = 120, bcX = cx - bcW / 2, bcY = ART_H - 290;
  let seed = 0;
  for (const ch of content.name) seed += ch.charCodeAt(0);
  ctx.fillStyle = accent;
  for (let x = 0, i = 0; x < bcW; i++) {
    const w = 3 + Math.floor(hash(seed + i) * 4) * 3;
    if (i % 2 === 0) ctx.fillRect(bcX + x, bcY, Math.min(w, bcW - x), bcH);
    x += w;
  }
  if (content.site) {
    ctx.font = `700 28px ${MONO}`;
    ctx.fillStyle = accent;
    ctx.textAlign = 'center';
    ctx.letterSpacing = '4px';
    ctx.fillText(content.site, cx, ART_H - 110);
    ctx.letterSpacing = '0px';
  }
  return c;
}

/** Strap print: matte webbing with the text printed INTO the weave, stitched hems, no glow.
    `tileLen` is the tile's length in px (4096, or 2048 on low-end devices); `leadWidths` is the
    blank run before the first letter, in strap widths, so the print starts clear of the fold.
    Returns the tile and its length/width ratio, so the engine can repeat it unstretched. */
export function paintStrap(
  content: ArtContent, color: string, tileLen = 4096, leadWidths = 1,
): { canvas: HTMLCanvasElement; aspect: number } {
  const W = tileLen >= 4096 ? 256 : 128, S = W / 128;
  const text = [content.name, ...content.roles].join('   •   ').toUpperCase() + '   •   ';
  const lead = Math.round(leadWidths * W);
  const [, pctx] = makeCanvas(8, 8);
  // Bold monospace capitals, about a third of the strap's width, openly tracked — the look of a
  // printed event lanyard. The run simply repeats; it is fine for the clamp to cut a word.
  let size = Math.round(44 * S);
  const track = (px: number) => `${(px * 0.1).toFixed(1)}px`;
  pctx.font = `700 ${size}px ${MONO}`;
  pctx.letterSpacing = track(size);
  let len = pctx.measureText(text).width;
  // Never clip the text to make it fit: shrink the type until one full run fits the tile
  if (lead + len > tileLen) {
    size = Math.floor((size * (tileLen - lead)) / len);
    pctx.font = `700 ${size}px ${MONO}`;
    pctx.letterSpacing = track(size);
    len = pctx.measureText(text).width;
  }
  const H = Math.min(tileLen, Math.max(256, Math.ceil(lead + len)));
  const [c, ctx] = makeCanvas(W, H);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, W, H);

  // The print goes down first…
  ctx.save();
  ctx.translate(W / 2, lead);
  ctx.rotate(Math.PI / 2);
  ctx.font = `700 ${size}px ${MONO}`;
  ctx.letterSpacing = track(size);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = content.accent;
  ctx.fillText(text, 0, 2 * S);
  ctx.restore();

  // …and the weave is drawn over it, so the ink sits in the fabric instead of floating on top
  const rib = 4 * S;
  for (let y = 0; y < H; y += rib) {
    ctx.fillStyle = `rgba(255,255,255,${0.03 + hash(y) * 0.025})`;
    ctx.fillRect(0, y, W, rib / 2);
    ctx.fillStyle = 'rgba(0,0,0,0.26)';
    ctx.fillRect(0, y + rib / 2, W, rib / 2);
  }
  for (let x = 0; x < W; x += 8 * S) {           // warp threads
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(x, 0, S, H);
  }
  // Slightly denser hems, with a dotted row of stitches just inside each edge
  const hem = Math.round(W * 0.05);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(0, 0, hem, H);
  ctx.fillRect(W - hem, 0, hem, H);
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  const sx = Math.round(W * 0.085), sw = Math.max(1, Math.round(2 * S)), sl = 3.5 * S, gap = 9 * S;
  for (let y = 0; y < H; y += gap) {
    ctx.fillRect(sx, y, sw, sl);
    ctx.fillRect(W - sx - sw, y, sw, sl);
  }
  return { canvas: c, aspect: H / W };
}

/** Fine tiling grain for the card's surface (used as roughness + bump). */
export function paintGrain(): HTMLCanvasElement {
  const N = 128;
  const [c, ctx] = makeCanvas(N, N);
  const img = ctx.createImageData(N, N);
  for (let i = 0; i < N * N; i++) {
    const v = 150 + Math.floor(hash(i * 1.618 + 7) * 70);
    img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Tiling tangent-space normal map of the weave: ribs across the strap, finer warp threads along it. */
export function paintWeaveNormal(): HTMLCanvasElement {
  const N = 64;
  const [c, ctx] = makeCanvas(N, N);
  const height = (x: number, y: number) =>
    0.5 + 0.38 * Math.sin((y / 4) * Math.PI * 2) + 0.12 * Math.sin((x / 8) * Math.PI * 2);
  const img = ctx.createImageData(N, N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = height(x + 1, y) - height(x - 1, y), dy = height(x, y + 1) - height(x, y - 1);
      const inv = 1 / Math.hypot(dx, dy, 1), i = (y * N + x) * 4;
      img.data[i]     = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      img.data[i + 1] = Math.round((dy * inv * 0.5 + 0.5) * 255);
      img.data[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}
