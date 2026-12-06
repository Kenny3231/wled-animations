/* ═══════════════════════════════════════════════════════════════════════
   gfx.js — dessin sur un tampon RGB de taille quelconque
   Realise par domo-lab31 - Kenny3231

   Le moteur d'animations est fige en 32x8. Le direct, lui, dessine a la
   taille reelle de la dalle : meme format de tampon (Float32, R,G,B de 0 a
   255, index (y*W+x)*3), mais W et H sont ceux du panneau.

   Tout est calcul pur : aucune E/S, aucun etat entre deux images. Une
   scene est donc une fonction du temps, comme les animations du catalogue.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const path = require('path');
const L    = require(path.join(__dirname, '..', 'wled-animations.js'));

/* Les polices du moteur n'ont pas toute la ponctuation du direct. */
const G7 = Object.assign({}, L.F7, {
  ' ':['00000','00000','00000','00000','00000','00000','00000'],
  '-':['00000','00000','00000','11111','00000','00000','00000'],
  '+':['00000','00100','00100','11111','00100','00100','00000'],
  ':':['00000','01100','01100','00000','01100','01100','00000'],
  "'":['00100','00100','01000','00000','00000','00000','00000'],
  ',':['00000','00000','00000','00000','01100','00100','01000'],
  '/':['00001','00001','00010','00100','01000','10000','10000'],
});
const G3 = Object.assign({}, L.F3, {
  "'":['010','010','000','000','000'],
  ',':['000','000','000','010','100'],
});
const FONTS = { f7:{ g:G7, w:5, h:7 }, f3:{ g:G3, w:3, h:5 } };

const clamp = (v, a, b) => v < a ? a : (v > b ? b : v);
const lerp  = (a, b, t) => a + (b - a) * t;

/** Majuscules sans accents : les polices n'ont que A-Z, 0-9 et un peu de ponctuation. */
const clean = s => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

/** Largeur en pixels d'un texte (espace d'un pixel `k` entre les lettres). */
function measure(str, font, k){
  const n = Array.from(str).length;
  return n ? n * (FONTS[font].w + 1) * k - k : 0;
}

/**
 * Plus grande police qui tient dans maxW x maxH. Les chiffres 5x7 sont
 * plus beaux, la 3x5 passe quand la largeur manque. `over` : meme la
 * plus petite deborde, a l'appelant de faire defiler.
 */
function fit(str, maxW, maxH){
  const s = clean(str);
  let best = null;
  for(const name of ['f7', 'f3']){
    const f = FONTS[name];
    for(let k = Math.floor(maxH / f.h); k >= 1; k--){
      if(measure(s, name, k) <= maxW){
        // La 5x7 est plus lisible : elle l'emporte sauf si la 3x5 est nettement plus haute.
        const sc = f.h * k * (name === 'f7' ? 1.3 : 1);
        if(!best || sc > best.sc) best = { f:name, k, h:f.h * k, sc };
        break;
      }
    }
  }
  return best || { f:'f3', k:1, h:5, over:true };
}

/** Hachage deterministe 0..1 : les confettis sont une fonction du temps. */
function rnd(i, j){
  const x = Math.sin(i * 127.1 + (j || 0) * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

class Canvas {
  constructor(w, h){ this.w = w; this.h = h; this.buf = new Float32Array(w * h * 3); }

  clear(c){
    const r = c ? c[0] : 0, g = c ? c[1] : 0, b = c ? c[2] : 0, B = this.buf;
    for(let i = 0; i < B.length; i += 3){ B[i] = r; B[i+1] = g; B[i+2] = b; }
  }

  px(x, y, c, a){
    if(a === undefined) a = 1;
    x = Math.round(x); y = Math.round(y);
    if(x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0) return;
    const i = (y * this.w + x) * 3, B = this.buf;
    if(a >= 1){ B[i] = c[0]; B[i+1] = c[1]; B[i+2] = c[2]; }
    else { B[i] += (c[0] - B[i]) * a; B[i+1] += (c[1] - B[i+1]) * a; B[i+2] += (c[2] - B[i+2]) * a; }
  }

  /** Ajoute de la lumiere (halos, etincelles) au lieu de remplacer. */
  add(x, y, c, k){
    x = Math.round(x); y = Math.round(y);
    if(x < 0 || y < 0 || x >= this.w || y >= this.h || k <= 0) return;
    const i = (y * this.w + x) * 3, B = this.buf;
    B[i] += c[0] * k; B[i+1] += c[1] * k; B[i+2] += c[2] * k;
  }

  rect(x, y, w, h, c, a){
    const x0 = Math.max(0, Math.round(x)), x1 = Math.min(this.w, Math.round(x + w));
    const y0 = Math.max(0, Math.round(y)), y1 = Math.min(this.h, Math.round(y + h));
    for(let yy = y0; yy < y1; yy++) for(let xx = x0; xx < x1; xx++) this.px(xx, yy, c, a);
  }

  disc(cx, cy, r, c, a, add){
    if(a === undefined) a = 1;
    for(let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r + 1); y++)
      for(let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r + 1); x++){
        const k = clamp(r + 0.5 - Math.hypot(x - cx, y - cy), 0, 1) * a;
        if(add) this.add(x, y, c, k); else this.px(x, y, c, k);
      }
  }

  ring(cx, cy, r, w, c, a, add){
    if(a === undefined) a = 1;
    for(let y = Math.floor(cy - r - w - 1); y <= Math.ceil(cy + r + w + 1); y++)
      for(let x = Math.floor(cx - r - w - 1); x <= Math.ceil(cx + r + w + 1); x++){
        const d = Math.abs(Math.hypot(x - cx, y - cy) - r);
        if(d > w) continue;
        const k = clamp(1 - d / w, 0, 1) * a;
        if(add) this.add(x, y, c, k); else this.px(x, y, c, k);
      }
  }

  /** Texte aligne a gauche en (x,y). o : f ('f7'|'f3'), k, a, x0/x1 (zone de decoupe). */
  text(str, x, y, c, o){
    o = o || {};
    const font = FONTS[o.f || 'f3'], k = o.k || 1, a = o.a === undefined ? 1 : o.a;
    const x0 = o.x0 === undefined ? 0 : o.x0, x1 = o.x1 === undefined ? this.w - 1 : o.x1;
    let cx = Math.round(x);
    for(const ch of clean(str)){
      const g = font.g[ch];
      if(g) for(let r = 0; r < font.h; r++) for(let col = 0; col < font.w; col++){
        if(g[r][col] !== '1') continue;
        for(let dy = 0; dy < k; dy++) for(let dx = 0; dx < k; dx++){
          const px = cx + col * k + dx;
          if(px >= x0 && px <= x1) this.px(px, y + r * k + dy, c, a);
        }
      }
      cx += (font.w + 1) * k;
    }
    return cx - k;
  }

  /** Texte centre sur cx. */
  textC(str, cx, y, c, o){
    o = o || {};
    return this.text(str, cx - measure(clean(str), o.f || 'f3', o.k || 1) / 2, y, c, o);
  }

  /** Texte qui defile en boucle dans [x0,x1], a `speed` pixels par seconde. */
  scroll(str, y, c, t, speed, o){
    o = o || {};
    const x0 = o.x0 === undefined ? 0 : o.x0, x1 = o.x1 === undefined ? this.w - 1 : o.x1;
    const w = measure(clean(str), o.f || 'f3', o.k || 1);
    return this.text(str, L.scrollLoop(w, x0, x1, t, speed), y,
                     c, Object.assign({}, o, { x0, x1 }));
  }

  /** Image { w, h, rgba } posee en (x,y), opacite a. */
  image(img, x, y, a){
    if(a === undefined) a = 1;
    x = Math.round(x); y = Math.round(y);
    for(let j = 0; j < img.h; j++) for(let i = 0; i < img.w; i++){
      const o = (j * img.w + i) * 4, al = img.rgba[o + 3] / 255 * a;
      if(al > 0.02) this.px(x + i, y + j, [img.rgba[o], img.rgba[o+1], img.rgba[o+2]], al);
    }
  }

  /** this = a * (1 - k) + b * k, image par image. */
  mix(a, b, k){
    const B = this.buf;
    for(let i = 0; i < B.length; i++) B[i] = a[i] + (b[i] - a[i]) * k;
  }
}

module.exports = { Canvas, FONTS, clean, measure, fit, rnd, clamp, lerp };
