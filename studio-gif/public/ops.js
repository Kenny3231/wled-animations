/* ═══════════════════════════════════════════════════════════════════════
   ops.js — traitements d'image du Studio GIF, sans dependance
   Realise par domo-lab31 - Kenny3231

   Le meme fichier tourne dans la page (window.Ops) et sous Node (tests).

   Une image : { w, h, data }   data = Uint8ClampedArray RGBA, w*h*4
   Un projet : { w, h, frames: [{ data, delay }] }   delay en ms

   Format binaire « images » (import, envoi vers les dalles) :
     u32 LE  longueur de l'en-tete JSON
     JSON    { w, h, n, channels, delays: [ms...], ... }
     octets  n images de w*h*channels, a la suite
   ═══════════════════════════════════════════════════════════════════════ */
(function(racine){
'use strict';

const clamp8 = v => v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
const image = (w, h) => ({ w, h, data: new Uint8ClampedArray(w * h * 4) });
const copie = f => ({ w: f.w, h: f.h, data: new Uint8ClampedArray(f.data) });

/* ═══ REDIMENSIONNEMENT ═══════════════════════════════════════════════
   Moyenne par surface (boite) : en reduction, chaque pixel cible est la
   moyenne exacte des pixels source qu'il couvre, ce qui garde les
   couleurs au lieu d'en tirer un au hasard comme le plus proche voisin.
   En agrandissement entier, c'est exactement le plus proche voisin :
   le pixel art reste net. Alpha premultiplie, sinon les bords
   transparents baveraient du noir.                                     */
function poids(src, dst){
  const k = src / dst, out = [];
  for(let i = 0; i < dst; i++){
    const a = i * k, b = (i + 1) * k, l = [];
    for(let j = Math.floor(a); j < Math.min(src, Math.ceil(b)); j++){
      const w = Math.min(b, j + 1) - Math.max(a, j);
      if(w > 1e-9) l.push(j, w / k);
    }
    out.push(l);
  }
  return out;
}

function redimensionner(f, W, H){
  if(f.w === W && f.h === H) return copie(f);
  const px = poids(f.w, W), py = poids(f.h, H), s = f.data;
  const tmp = new Float32Array(W * f.h * 4);             // passe horizontale, premultipliee
  for(let y = 0; y < f.h; y++) for(let x = 0; x < W; x++){
    const l = px[x]; let r = 0, g = 0, b = 0, a = 0;
    for(let k = 0; k < l.length; k += 2){
      const o = (y * f.w + l[k]) * 4, w = l[k + 1], al = s[o + 3] * w;
      r += s[o] * al; g += s[o + 1] * al; b += s[o + 2] * al; a += al;
    }
    const o = (y * W + x) * 4; tmp[o] = r; tmp[o + 1] = g; tmp[o + 2] = b; tmp[o + 3] = a;
  }
  const out = image(W, H), d = out.data;
  for(let y = 0; y < H; y++){
    const l = py[y];
    for(let x = 0; x < W; x++){
      let r = 0, g = 0, b = 0, a = 0;
      for(let k = 0; k < l.length; k += 2){
        const o = (l[k] * W + x) * 4, w = l[k + 1];
        r += tmp[o] * w; g += tmp[o + 1] * w; b += tmp[o + 2] * w; a += tmp[o + 3] * w;
      }
      const o = (y * W + x) * 4;
      if(a > 0){ d[o] = clamp8(r / a); d[o + 1] = clamp8(g / a); d[o + 2] = clamp8(b / a); }
      d[o + 3] = clamp8(a);
    }
  }
  return out;
}

function recadrer(f, x, y, w, h){
  x = Math.max(0, Math.min(f.w - 1, x | 0)); y = Math.max(0, Math.min(f.h - 1, y | 0));
  w = Math.max(1, Math.min(f.w - x, w | 0)); h = Math.max(1, Math.min(f.h - y, h | 0));
  const out = image(w, h);
  for(let j = 0; j < h; j++) out.data.set(f.data.subarray(((y + j) * f.w + x) * 4, ((y + j) * f.w + x + w) * 4), j * w * 4);
  return out;
}

/** Pose b (avec son alpha) sur a, en (ox, oy). Modifie a. */
function poser(a, b, ox, oy){
  for(let y = 0; y < b.h; y++){
    const ty = y + oy; if(ty < 0 || ty >= a.h) continue;
    for(let x = 0; x < b.w; x++){
      const tx = x + ox; if(tx < 0 || tx >= a.w) continue;
      const s = (y * b.w + x) * 4, d = (ty * a.w + tx) * 4, al = b.data[s + 3] / 255;
      if(al <= 0) continue;
      for(let c = 0; c < 3; c++) a.data[d + c] = b.data[s + c] * al + a.data[d + c] * (1 - al);
      a.data[d + 3] = Math.max(a.data[d + 3], b.data[s + 3]);
    }
  }
  return a;
}

/** Fond de W x H : une couleur, ou une plaque (image W x H, par ex. generee par l'IA). */
function fond(W, H, o){
  if(o && o.plaque && o.plaque.w === W && o.plaque.h === H) return copie(o.plaque);
  const f = image(W, H), c = (o && o.fond) || [0, 0, 0];
  for(let i = 0; i < W * H; i++){ f.data[i * 4] = c[0]; f.data[i * 4 + 1] = c[1]; f.data[i * 4 + 2] = c[2]; f.data[i * 4 + 3] = 255; }
  return f;
}

/** Adapte une image a W x H.
 *  o.mode    'contenir' (tout visible, bandes), 'couvrir' (plein cadre, rogne), 'etirer'
 *  o.zone    { x, y, w, h } : partie de la source a garder (sinon tout)
 *  o.ax/o.ay alignement 0..1 (0,5 = centre), o.fond [r,g,b] ou o.plaque    */
function adapter(f, W, H, o){
  o = o || {};
  const z = o.zone ? recadrer(f, o.zone.x, o.zone.y, o.zone.w, o.zone.h) : f;
  const ax = o.ax == null ? 0.5 : o.ax, ay = o.ay == null ? 0.5 : o.ay;
  const out = fond(W, H, o);
  if(o.mode === 'etirer') return poser(out, redimensionner(z, W, H), 0, 0);
  const k = o.mode === 'couvrir' ? Math.max(W / z.w, H / z.h) : Math.min(W / z.w, H / z.h);
  const dw = Math.max(1, Math.round(z.w * k)), dh = Math.max(1, Math.round(z.h * k));
  return poser(out, redimensionner(z, dw, dh), Math.round((W - dw) * ax), Math.round((H - dh) * ay));
}

/* ═══ PLACEMENT LIBRE SUR UNE DALLE ═══════════════════════════════════
   L'atelier de cadrage pense en LED : l'image source est mise a
   l'echelle s (LED par pixel source : 1 = un pixel par LED, net ; 2 =
   net, agrandi ; 0,5 = reduite de moitie) et son coin haut-gauche pose
   en (ox, oy) LED sur la dalle W x H. Ce qui depasse est coupe, ce qui
   manque est le fond. Seule la partie visible est redimensionnee : un
   gros zoom sur une grande image reste rapide.                          */
function placer(f, W, H, s, ox, oy, o){
  const out = fond(W, H, o);
  const sx0 = Math.max(0, Math.floor(-ox / s)), sy0 = Math.max(0, Math.floor(-oy / s));
  const sx1 = Math.min(f.w, Math.ceil((W - ox) / s)), sy1 = Math.min(f.h, Math.ceil((H - oy) / s));
  if(sx1 <= sx0 || sy1 <= sy0) return out;
  const x = Math.round(ox + sx0 * s), y = Math.round(oy + sy0 * s);
  const dw = Math.max(1, Math.round(ox + sx1 * s) - x), dh = Math.max(1, Math.round(oy + sy1 * s) - y);
  return poser(out, redimensionner(recadrer(f, sx0, sy0, sx1 - sx0, sy1 - sy0), dw, dh), x, y);
}

/** Echelles de reference pour une source sw x sh sur une dalle W x H. */
function echelles(sw, sh, W, H){
  return { toutVoir: Math.min(W / sw, H / sh), remplir: Math.max(W / sw, H / sh) };
}

function placerProjet(p, W, H, s, ox, oy, o){
  return { ...p, w: W, h: H, frames: p.frames.map(fr => ({ ...fr, data: placer({ w: p.w, h: p.h, data: fr.data }, W, H, s, ox, oy, o).data })) };
}

/* ═══ COULEURS ════════════════════════════════════════════════════════
   r = { luminosite, contraste, saturation : -1..1, teinte : degres,
         gamma : 0,2..5 (1 = neutre) }. Teinte et saturation passent par
   une matrice 3x3 (rotation autour de l'axe des gris, comme le filtre
   CSS hue-rotate), le reste par une table de 256 valeurs.            */
function matriceCouleur(r){
  const t = (r.teinte || 0) * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
  const h = [
    0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
    0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283,
    0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072];
  const v = 1 + (r.saturation || 0), L = [0.299, 0.587, 0.114];
  const sat = [0, 1, 2].flatMap(i => [0, 1, 2].map(j => L[j] * (1 - v) + (i === j ? v : 0)));
  const m = [];
  for(let i = 0; i < 3; i++) for(let j = 0; j < 3; j++) m.push(sat[i * 3] * h[j] + sat[i * 3 + 1] * h[3 + j] + sat[i * 3 + 2] * h[6 + j]);
  return m;
}

function ajuster(f, r){
  const out = copie(f), d = out.data, m = matriceCouleur(r);
  const lum = r.luminosite || 0, con = 1 + (r.contraste || 0), g = 1 / Math.max(0.2, Math.min(5, r.gamma || 1));
  const lut = new Uint8ClampedArray(256);
  for(let i = 0; i < 256; i++){
    let v = i / 255 + lum;
    v = (v - 0.5) * con + 0.5;
    lut[i] = clamp8(Math.pow(Math.max(0, Math.min(1, v)), g) * 255);
  }
  const neutre = !r.teinte && !r.saturation;
  for(let o = 0; o < d.length; o += 4){
    let R = d[o], G = d[o + 1], B = d[o + 2];
    if(!neutre){
      const r2 = m[0] * R + m[1] * G + m[2] * B, g2 = m[3] * R + m[4] * G + m[5] * B, b2 = m[6] * R + m[7] * G + m[8] * B;
      R = clamp8(r2); G = clamp8(g2); B = clamp8(b2);
    }
    d[o] = lut[R]; d[o + 1] = lut[G]; d[o + 2] = lut[B];
  }
  return out;
}

/** Remplace les pixels proches de `de` (distance RGB <= tolerance 0..441) par `vers`. */
function recolorer(f, de, vers, tolerance){
  const out = copie(f), d = out.data, t2 = Math.pow(tolerance == null ? 40 : tolerance, 2);
  for(let o = 0; o < d.length; o += 4){
    if(d[o + 3] === 0) continue;                         // un fond transparent reste transparent
    const dr = d[o] - de[0], dg = d[o + 1] - de[1], db = d[o + 2] - de[2];
    if(dr * dr + dg * dg + db * db <= t2){ d[o] = vers[0]; d[o + 1] = vers[1]; d[o + 2] = vers[2]; }
  }
  return out;
}

function retourner(f, axe){
  const out = image(f.w, f.h);
  for(let y = 0; y < f.h; y++) for(let x = 0; x < f.w; x++){
    const sx = axe === 'h' ? f.w - 1 - x : x, sy = axe === 'v' ? f.h - 1 - y : y;
    out.data.set(f.data.subarray((sy * f.w + sx) * 4, (sy * f.w + sx) * 4 + 4), (y * f.w + x) * 4);
  }
  return out;
}

/* ═══ PROJET ══════════════════════════════════════════════════════════ */
/** Applique fn(image) -> image a chaque image du projet (ou a celles de `quelles`). */
function surImages(p, fn, quelles){
  return { ...p, frames: p.frames.map((fr, i) => !quelles || quelles.includes(i) ? { ...fr, data: fn({ w: p.w, h: p.h, data: fr.data }).data } : fr) };
}

/** Adapte tout le projet a W x H (memes options que adapter). */
function adapterProjet(p, W, H, o){
  return { ...p, w: W, h: H, frames: p.frames.map(fr => ({ ...fr, data: adapter({ w: p.w, h: p.h, data: fr.data }, W, H, o).data })) };
}

/* Plan d'edition renvoye par Claude (voir lib/ia.js) : une liste
   d'operations deterministes, appliquees ici, donc previsualisables et
   annulables. `images` vide = toutes les images.                      */
function appliquerPlan(p, plan){
  let q = { ...p, frames: p.frames.slice() };
  const quelles = op => op.images && op.images.length ? op.images : null;
  for(const op of (plan && plan.operations) || []){
    switch(op.op){
      case 'ajuster':   q = surImages(q, f => ajuster(f, op), quelles(op)); break;
      case 'recolorer': q = surImages(q, f => recolorer(f, op.de, op.vers, op.tolerance), quelles(op)); break;
      case 'retourner': q = surImages(q, f => retourner(f, op.axe), quelles(op)); break;
      case 'recadrer': {
        const z = recadrer({ w: q.w, h: q.h, data: q.frames[0].data }, op.x, op.y, op.w, op.h);
        q = { ...surImages(q, f => recadrer(f, op.x, op.y, op.w, op.h)), w: z.w, h: z.h };
        break;
      }
      case 'supprimer': if(op.images && op.images.length < q.frames.length) q.frames = q.frames.filter((_, i) => !op.images.includes(i)); break;
      case 'garder': {
        const a = Math.max(0, op.debut | 0), b = Math.min(q.frames.length - 1, op.fin | 0);
        if(b >= a) q.frames = q.frames.slice(a, b + 1);
        break;
      }
      case 'vitesse': { const k = Math.max(0.05, Math.min(20, op.facteur || 1)); q.frames = q.frames.map(fr => ({ ...fr, delay: Math.max(10, Math.round(fr.delay / k)) })); break; }
      case 'inverser': q.frames = q.frames.slice().reverse(); break;
      case 'allerRetour': q.frames = q.frames.concat(q.frames.slice(1, -1).reverse()); break;
    }
  }
  return q;
}

/* ═══ FORMAT BINAIRE ══════════════════════════════════════════════════ */
function lireImages(buf){
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const n = new DataView(u8.buffer, u8.byteOffset, 4).getUint32(0, true);
  const meta = JSON.parse(new TextDecoder().decode(u8.subarray(4, 4 + n)));
  const taille = meta.w * meta.h * meta.channels, frames = [];
  for(let i = 0; i < meta.n; i++){
    const brut = u8.subarray(4 + n + i * taille, 4 + n + (i + 1) * taille);
    let data;
    if(meta.channels === 4) data = new Uint8ClampedArray(brut);
    else {
      data = new Uint8ClampedArray(meta.w * meta.h * 4);
      for(let j = 0, k = 0; j < brut.length; j += 3, k += 4){ data[k] = brut[j]; data[k + 1] = brut[j + 1]; data[k + 2] = brut[j + 2]; data[k + 3] = 255; }
    }
    frames.push({ data, delay: meta.delays[i] || 100 });
  }
  return { meta, projet: { w: meta.w, h: meta.h, frames } };
}

/** Projet -> binaire RGB (alpha pose sur du noir), pret pour /api/dalles/jouer. */
function ecrireImagesRGB(p, extra){
  const meta = new TextEncoder().encode(JSON.stringify({ ...(extra || {}), w: p.w, h: p.h, n: p.frames.length, channels: 3, delays: p.frames.map(f => f.delay) }));
  const taille = p.w * p.h * 3, out = new Uint8Array(4 + meta.length + taille * p.frames.length);
  new DataView(out.buffer).setUint32(0, meta.length, true);
  out.set(meta, 4);
  p.frames.forEach((fr, i) => {
    const d = fr.data, base = 4 + meta.length + i * taille;
    for(let j = 0, k = 0; k < d.length; j += 3, k += 4){
      const a = d[k + 3] / 255;
      out[base + j] = d[k] * a; out[base + j + 1] = d[k + 1] * a; out[base + j + 2] = d[k + 2] * a;
    }
  });
  return out;
}

/** Encode un GIF avec gifenc (passe en parametre : module ESM dans la page, require sous Node).
 *  Palette par image : chaque image garde ses meilleures couleurs (rgb565) ; si elle a des
 *  pixels transparents (alpha < 128), un indice de plus leur est reserve. */
function encoderGIF(p, gifenc){
  const { GIFEncoder, quantize, applyPalette } = gifenc;
  const enc = GIFEncoder();
  for(const fr of p.frames){
    let transp = false;
    for(let i = 3; i < fr.data.length; i += 4) if(fr.data[i] < 128){ transp = true; break; }
    const palette = quantize(fr.data, transp ? 255 : 256, { format: 'rgb565' });
    const index = applyPalette(fr.data, palette, 'rgb565');
    const ti = palette.length;
    if(transp){
      palette.push([0, 0, 0]);
      for(let i = 0; i < index.length; i++) if(fr.data[i * 4 + 3] < 128) index[i] = ti;
    }
    enc.writeFrame(index, p.w, p.h, { palette, delay: fr.delay, transparent: transp, transparentIndex: transp ? ti : 0 });
  }
  enc.finish();
  return enc.bytes();
}

const Ops = { image, copie, redimensionner, recadrer, poser, adapter, adapterProjet, placer, placerProjet, echelles, ajuster, recolorer, retourner,
  surImages, appliquerPlan, lireImages, ecrireImagesRGB, encoderGIF };
if(typeof module === 'object' && module.exports) module.exports = Ops;
else racine.Ops = Ops;
})(typeof window !== 'undefined' ? window : globalThis);
