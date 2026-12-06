/* ═══════════════════════════════════════════════════════════════════════
   infos.js — la dalle en ecran d'accueil : heure, meteo, prochain match, prochaine F1
   Realise par domo-lab31 - Kenny3231

   Meme contrat qu'un « sport » (voir rugby.js), mais sans evenements ni fin :
   les pages tournent en boucle (PAGE secondes chacune, glissement entre deux).
   Une page sans donnees est omise ; l'horloge est toujours la.

   Instantane recu (msg.match), tout est facultatif :
     weather : { state, temperature, humidity, wind_speed }       etat HA de weather.*
     rugby   : { team_name, opponent_name, team_logo, opponent_logo,
                 team_color, opponent_color, kickoff, competition }
     f1      : { race_name, circuit_name, race_start, session_start, session }
   L'heure n'est pas recue : elle vient du hub (Intl, fuseau du conteneur).

   Tout est une fonction du temps : board(c, st, now) ne garde rien entre deux
   images. st.wall(now) -> ms permet aux tests de fixer l'heure murale.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const G     = require('./gfx.js');
const logos = require('./logos.js');
const { Canvas, fit, measure, rnd, clamp, lerp, clean } = G;

// Les polices du direct n'ont pas de « % » : on l'ajoute (3x5).
if(!G.FONTS.f3.g['%']) G.FONTS.f3.g['%'] = ['101', '001', '010', '100', '101'];

const PAGE = 8;          // secondes par page
const TRANS = 0.7;       // secondes de glissement
const AMBRE = [255, 176, 32], CIEL = [110, 205, 255], BLANC = [255, 255, 255], CYAN = [150, 232, 255];

/* ═══ ETAT ET VALIDATION (le message vient du reseau local) ══════════════ */
const init = () => ({ weather:null, rugby:null, f1:null, wall:null });

const str = (v, n) => typeof v === 'string' || typeof v === 'number'
  ? String(v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) : '';
const nombre = (v, a, b) => {
  if((typeof v !== 'number' && typeof v !== 'string') || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? clamp(x, a, b) : null;
};
const instant = v => {                       // ISO (ou ms) -> ms, ou null
  if(typeof v !== 'string' && typeof v !== 'number') return null;
  const t = new Date(v).getTime();
  return Number.isFinite(t) && t > 9.46e11 && t < 4.1e12 ? t : null;
};
function couleur(v, def){
  if(Array.isArray(v) && v.length === 3 && v.every(n => Number.isFinite(+n))) return v.map(n => clamp(Math.round(+n), 0, 255));
  const m = /^#?([0-9a-f]{6})$/i.exec(typeof v === 'string' ? v.trim() : '');
  return m ? [0, 2, 4].map(i => parseInt(m[1].substr(i, 2), 16)) : def;
}
/** Une dalle est sombre : on releve les couleurs d'equipe trop foncees. */
function lift(c){
  const m = Math.max(c[0], c[1], c[2]);
  if(m >= 190) return c;
  if(m <= 5) return [190, 190, 190];
  return c.map(v => Math.min(255, Math.round(v * 190 / m)));
}
const sigle = nom => {
  const m = clean(nom).split(/[^A-Z0-9]+/).filter(Boolean);
  return !m.length ? '?' : m.length > 1 ? m.slice(0, 3).map(x => x[0]).join('') : m[0].slice(0, 3);
};
const objet = v => v && typeof v === 'object' && !Array.isArray(v) ? v : null;

function merge(st, m){
  const w = m.weather;
  if(w !== undefined){
    const o = objet(w), s = o && typeof o.state === 'string' ? o.state.toLowerCase() : '';
    const temp = o ? nombre(o.temperature, -90, 70) : null, cond = /^[a-z][a-z-]{0,29}$/.test(s) && !['unknown', 'unavailable'].includes(s) ? s : null;
    st.weather = o && (temp != null || cond) ? {
      cond, temp, hum:o ? nombre(o.humidity, 0, 100) : null, vent:o ? nombre(o.wind_speed, 0, 500) : null } : null;
  }
  if(m.rugby !== undefined){
    const o = objet(m.rugby), at = o ? instant(o.kickoff) : null, a = o ? str(o.team_name, 40) : '', b = o ? str(o.opponent_name, 40) : '';
    st.rugby = o && at != null && a && b ? {
      at, comp:str(o.competition, 40),
      eq:[{ name:a, abbr:sigle(a), col:lift(couleur(o.team_color, [200, 16, 46])), logo:typeof o.team_logo === 'string' ? o.team_logo.slice(0, 300) : null },
          { name:b, abbr:sigle(b), col:lift(couleur(o.opponent_color, [30, 110, 230])), logo:typeof o.opponent_logo === 'string' ? o.opponent_logo.slice(0, 300) : null }]
    } : null;
  }
  if(m.f1 !== undefined){
    const o = objet(m.f1), nom = o ? str(o.race_name, 60) : '';
    const course = o ? instant(o.race_start) : null, seance = o ? instant(o.session_start) : null;
    st.f1 = o && nom && (course != null || seance != null) ? {
      nom, circuit:str(o.circuit_name, 60), course, seance,
      cle:/^[a-z_]{1,24}$/.test(str(o.session, 24)) ? str(o.session, 24) : '' } : null;
  }
  return [];
}

const accept = () => null;
const start = () => {};
const finish = () => {};
const scene = () => {};
const isOver = () => false;

/* ═══ HEURE LOCALE (fuseau du conteneur) ═════════════════════════════════ */
const DTF_H = new Intl.DateTimeFormat('fr-FR', { hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
const DTF_D = new Intl.DateTimeFormat('fr-FR', { weekday:'long', day:'numeric', month:'long' });
const DTF_J = new Intl.DateTimeFormat('fr-FR', { weekday:'long' });
const DTF_C = new Intl.DateTimeFormat('fr-FR', { day:'numeric', month:'short' });
const DTF_Y = new Intl.DateTimeFormat('en-CA', { year:'numeric', month:'2-digit', day:'2-digit' });

function hm(d){
  const p = DTF_H.formatToParts(d), v = t => (p.find(x => x.type === t) || {}).value || '00';
  return [v('hour'), v('minute')];
}
const heureH = d => hm(d).join('H');                                  // 14H30
const jourNum = d => { const [y, m, j] = DTF_Y.format(d).split('-').map(Number); return Date.UTC(y, m - 1, j) / 864e5; };
const sansPoint = s => clean(s).replace(/\./g, '');

/** AUJOURD'HUI, DEMAIN, SAMEDI (ou SAM), puis « 12 DEC ». court : sigles. */
function jourDe(at, wall, court){
  const diff = Math.round(jourNum(new Date(at)) - jourNum(new Date(wall)));
  if(diff === 0) return court ? 'AUJ' : "AUJOURD'HUI";
  if(diff === 1) return 'DEMAIN';
  if(diff >= 2 && diff < 7){ const j = clean(DTF_J.format(at)); return court ? j.slice(0, 3) : j; }
  return sansPoint(DTF_C.format(at));
}

/* ═══ PAGES DISPONIBLES ═══════════════════════════════════════════════════ */
const COURSE_EN_COURS = 2 * 3600e3;   // course : encore « a venir » 2 h apres le depart
const SEANCE_EN_COURS = 75 * 60e3;    // essais, qualifs : 1 h 15
const SEANCES = { race:'COURSE', qualifying:'QUALIFS', sprint:'SPRINT', sprint_qualifying:'QUALIF SPRINT',
                  first_practice:'ESSAIS 1', second_practice:'ESSAIS 2', third_practice:'ESSAIS 3' };

/** Prochaine echeance F1 { at, label } encore a venir, ou null. */
function f1Prochaine(f, wall){
  const ok = (t, duree = COURSE_EN_COURS) => t != null && t > wall - duree;
  const longue = f.cle === 'race' || f.cle === 'sprint' || f.course === f.seance;
  if(ok(f.seance, longue ? COURSE_EN_COURS : SEANCE_EN_COURS)){
    const label = SEANCES[f.cle] || (f.course === f.seance ? 'COURSE' : 'SEANCE');
    return { at:f.seance, label };
  }
  return ok(f.course) ? { at:f.course, label:'COURSE' } : null;
}

function pages(st, wall){
  const p = ['horloge'];
  if(st.weather) p.push('meteo');
  if(st.rugby && st.rugby.at > wall - 600e3) p.push('match');
  if(st.f1 && f1Prochaine(st.f1, wall)) p.push('f1');
  return p;
}
const wallOf = (st, now) => st.wall ? st.wall(now) : Date.now();

/* ═══ OUTILS DE DESSIN ═══════════════════════════════════════════════════ */
/** Texte qui tient dans la zone, sinon qui defile. */
function ligne(c, s, x0, x1, y, h, col, t){
  const F = fit(s, x1 - x0 + 1, h);
  if(F.over){
    const k = Math.max(1, Math.floor(h / 5));
    c.scroll(s, y + Math.max(0, (h - 5 * k) / 2), col, t, 14 * k, { f:'f3', k, x0, x1 });
    return 5 * k;
  }
  c.textC(s, (x0 + x1) / 2 + 0.5, y + (h - F.h) / 2, col, { f:F.f, k:F.k, x0, x1 });
  return F.h;
}

function segment(c, x0, y0, x1, y1, col, a, e){
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2));
  for(let i = 0; i <= n; i++){
    const x = lerp(x0, x1, i / n), y = lerp(y0, y1, i / n);
    if(e > 1) c.disc(x, y, e / 2 - 0.2, col, a); else c.px(x, y, col, a);
  }
}

/** Bande d'accent du haut : un trait de 2 px (1 px en tout petit) qui s'efface vers les bords. */
function bande(c, col){
  const h = c.h >= 32 ? 2 : 0;
  for(let x = 0; x < c.w; x++){
    const u = Math.abs(x + 0.5 - c.w / 2) / (c.w / 2);
    c.rect(x, 0, 1, h, col, 1 - 0.75 * u * u);
  }
  return h;
}

function degre(c, x, y, k, col){
  const d = Math.max(3, Math.round(k * 1.1) + 1);
  c.ring(x + d / 2 - 0.5, y + d / 2 - 0.5, d / 2 - 0.4, 1, col, 1);
  return d;
}

function ecusson(c, T, x, y, bw, bh){
  const img = logos.get(T.logo);
  if(img){
    const f = logos.fit(img, bw, bh);
    c.image(f, x + Math.floor((bw - f.w) / 2), y + Math.floor((bh - f.h) / 2), 1);
    return;
  }
  const d = Math.min(bw, bh), cx = x + bw / 2 - 0.5, cy = y + bh / 2 - 0.5;
  c.disc(cx, cy, d / 2 - 0.5, T.col, 1);
  if(d >= 14){
    const F = fit(T.abbr, d * 0.78, d * 0.42);
    if(!F.over) c.textC(T.abbr, cx + 0.5, cy - F.h / 2 + 0.5, BLANC, { f:F.f, k:F.k });
  }
}

/* ═══ PAGE HORLOGE ═══════════════════════════════════════════════════════ */
function pageHorloge(c, st, now, wall, box){
  const W = c.w, H = c.h, d = new Date(wall), [h, m] = hm(d);
  const s = h + (wall % 1000 < 650 ? ':' : ' ') + m;                   // les deux-points clignotent
  bande(c, CYAN);
  if(H < 16){                                                           // tout petit : l'heure, puis la date
    const txt = now % PAGE < 5.5 ? s : sansPoint(DTF_C.format(d));
    const F = fit(txt, W, H);
    c.textC(txt, W / 2 + 0.5, (H - F.h) / 2, now % PAGE < 5.5 ? CYAN : AMBRE, { f:F.f, k:F.k });
    return;
  }
  const date = clean(DTF_D.format(d));
  const Fd = fit(date, W - 8, 10), hd = Fd.over ? 5 : Fd.h;
  const F = fit('88:88', W - 8, box.h - hd - 2);
  const y = box.y0 + Math.max(0, (box.h - (F.h + 2 + hd)) / 2);
  c.textC(s, W / 2 + 0.5, y, CYAN, { f:F.f, k:F.k });
  ligne(c, date, 4, W - 5, y + F.h + 2, hd, AMBRE, now);
}

/* ═══ PAGE METEO ═════════════════════════════════════════════════════════ */
const LIBELLES = { sunny:'ENSOLEILLE', 'clear-night':'NUIT CLAIRE', cloudy:'NUAGEUX', partlycloudy:'ECLAIRCIES',
  rainy:'PLUIE', pouring:'FORTE PLUIE', snowy:'NEIGE', 'snowy-rainy':'NEIGE FONDUE', fog:'BROUILLARD', hail:'GRELE',
  windy:'VENTEUX', 'windy-variant':'VENT ET NUAGES', lightning:'ORAGE', 'lightning-rainy':'ORAGE ET PLUIE', exceptional:'EXCEPTIONNEL' };

function cloud(c, cx, cy, w, col, edge){
  const r = [[-0.25, 0.04, 0.19], [0, -0.1, 0.27], [0.27, 0.04, 0.18]];
  for(const [dx, dy, rr] of r) c.disc(cx + dx * w, cy + dy * w, rr * w, col, 1);
  c.rect(cx - 0.44 * w, cy + 0.04 * w, 0.89 * w, 0.2 * w, col, 1);
  c.rect(cx - 0.44 * w, cy + 0.2 * w, 0.89 * w, Math.max(1, 0.05 * w), edge, 1);   // ombre du dessous
}
function soleil(c, cx, cy, r, t){
  for(let i = 0; i < 8; i++){
    const a = i * Math.PI / 4 + t * 0.35, r0 = r * 1.4, r1 = r0 + r * 0.6 * (0.7 + 0.3 * Math.sin(t * 3 + i));
    segment(c, cx + Math.cos(a) * r0, cy + Math.sin(a) * r0, cx + Math.cos(a) * r1, cy + Math.sin(a) * r1, [255, 205, 40], 1, r >= 8 ? 2 : 1);
  }
  c.disc(cx, cy, r, [255, 200, 30], 1);
  c.disc(cx - r * 0.2, cy - r * 0.2, r * 0.55, [255, 240, 150], 0.9);
}
function lune(c, cx, cy, r, t){
  c.disc(cx, cy, r, [255, 238, 165], 1);
  c.disc(cx + r * 0.6, cy - r * 0.4, r * 0.85, [0, 0, 0], 1);
  for(let i = 0; i < 3; i++){
    const x = cx + [1.1, 1.5, 0.7][i] * r, y = cy + [-1.2, 0.3, 1.1][i] * r;
    c.px(x, y, BLANC, 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 2.3 + i * 2)));
  }
}
function pluie(c, x0, x1, y0, y1, t, n, vit, S){
  const hh = y1 - y0, len = Math.max(2, Math.round(S / 9));
  for(let i = 0; i < n; i++){
    const y = y0 + (t * vit + rnd(i, 9) * hh) % hh, x = x0 + rnd(i, 5) * (x1 - x0) - (y - y0) * 0.12;
    for(let j = 0; j < len; j++){
      c.px(x - j * 0.12, y - j, [90, 190, 255], 1 - j / len * 0.7);
      if(S >= 40) c.px(x + 1 - j * 0.12, y - j, [90, 190, 255], 0.8 - j / len * 0.7);
    }
  }
}
function neige(c, x0, x1, y0, y1, t, n, S){
  const hh = y1 - y0;
  for(let i = 0; i < n; i++){
    const y = y0 + (t * (S * 0.12 + rnd(i, 4) * S * 0.08) + rnd(i, 9) * hh) % hh;
    const x = x0 + rnd(i, 5) * (x1 - x0) + Math.sin(t * 1.3 + i) * S * 0.04;
    if(S >= 30) c.disc(x, y, 0.9, BLANC, 1); else c.px(x, y, BLANC, 1);
  }
}
function eclair(c, cx, cy, S, t){
  const ph = t % 2.4, on = ph < 0.14 || (ph > 0.24 && ph < 0.34);
  const P = [[0.06, -0.12], [-0.12, 0.14], [0.03, 0.12], [-0.1, 0.42]].map(([x, y]) => [cx + x * S, cy + y * S]);
  const w = Math.max(1, Math.round(S / 14)), col = on ? [255, 250, 160] : [255, 205, 40];
  if(on) c.disc(cx, cy + S * 0.15, S * 0.4, [255, 230, 90], 0.3, true);
  for(let i = 0; i < 3; i++) segment(c, P[i][0], P[i][1], P[i + 1][0], P[i + 1][1], col, on ? 1 : 0.8, w);
}
function brume(c, cx, cy, S, t){
  for(let i = 0; i < 4; i++){
    const y = cy + S * (0.22 + i * 0.1), x = cx - S * 0.3 + Math.sin(t * 0.8 + i * 1.7) * S * 0.08;
    c.rect(x, y, S * 0.6, Math.max(1, S / 24), [190, 210, 235], 0.9);
  }
}
function vent(c, x, y, S, t){
  for(let i = 0; i < 3; i++){
    const yy = y + S * (0.28 + i * 0.22), L = S * (0.62 - i * 0.08), x0 = x + S * (0.1 + i * 0.06);
    for(let s = 0; s < L; s++){
      const py = yy + Math.sin(s * 0.45 - t * 3 + i) * S * 0.03, a = 1 - s / L * 0.5;
      c.px(x0 + s, py, [175, 225, 255], a);
      if(S >= 30) c.px(x0 + s, py + 1, [175, 225, 255], a);
    }
    c.ring(x0 + L, yy - S * 0.05, S * 0.05, 1, [175, 225, 255], 0.9);
  }
}

/** Icone animee de la condition HA dans le carre (x, y, S). */
function icone(c, cond, x, y, S, t){
  const cx = x + S / 2, cy = y + S / 2, dx = Math.sin(t * 0.7) * S * 0.04;
  const CL = [205, 224, 252], SO = [150, 178, 225], SOMBRE = [150, 170, 210];
  const nuage = (col, edge, ox, oy) => cloud(c, cx + dx + (ox || 0) * S, cy + (oy || 0) * S, S * 0.82, col, edge);
  switch(cond){
    case 'sunny': soleil(c, cx, cy, S * 0.22, t); break;
    case 'clear-night': lune(c, cx - S * 0.06, cy, S * 0.3, t); break;
    case 'partlycloudy': soleil(c, cx - S * 0.18, cy - S * 0.16, S * 0.17, t); nuage(CL, SO, 0.06, 0.14); break;
    case 'rainy': case 'pouring':
      nuage(SOMBRE, [110, 130, 175], 0, -0.1);
      pluie(c, cx - S * 0.3, cx + S * 0.3, cy + S * 0.14, y + S, t, cond === 'pouring' ? 20 : 11, S * (cond === 'pouring' ? 0.9 : 0.6), S); break;
    case 'snowy': nuage(CL, SO, 0, -0.1); neige(c, cx - S * 0.3, cx + S * 0.3, cy + S * 0.14, y + S, t, 9, S); break;
    case 'snowy-rainy': case 'hail':
      nuage(SOMBRE, [110, 130, 175], 0, -0.1);
      pluie(c, cx - S * 0.3, cx - S * 0.02, cy + S * 0.14, y + S, t, 4, S * 0.6, S);
      neige(c, cx, cx + S * 0.3, cy + S * 0.14, y + S, t, 4, S); break;
    case 'fog': nuage(CL, SO, 0, -0.2); brume(c, cx, cy, S, t); break;
    case 'windy': vent(c, x, y, S, t); break;
    case 'windy-variant': nuage(CL, SO, 0, -0.18); vent(c, x + S * 0.1, y + S * 0.4, S * 0.7, t); break;
    case 'lightning': nuage(SOMBRE, [110, 130, 175], 0, -0.14); eclair(c, cx + S * 0.02, cy + S * 0.2, S, t); break;
    case 'lightning-rainy':
      nuage(SOMBRE, [110, 130, 175], 0, -0.14);
      pluie(c, cx - S * 0.32, cx + S * 0.32, cy + S * 0.12, y + S, t, 7, S * 0.6, S);
      eclair(c, cx + S * 0.02, cy + S * 0.22, S, t); break;
    default: nuage(CL, SO, 0.08, 0.02); cloud(c, cx - S * 0.2 + dx * 0.5, cy - S * 0.12, S * 0.5, SO, [120, 145, 200]); nuage(CL, SO, 0.06, 0.1);
  }
}

const couleurTemp = t => t <= 0 ? [130, 205, 255] : t <= 15 ? CYAN : t <= 25 ? [255, 225, 90] : [255, 140, 40];

function pageMeteo(c, st, now, wall, box){
  const W = c.w, H = c.h, w = st.weather, tiny = H < 16;
  bande(c, CIEL);
  const S = tiny ? Math.min(H, 8) : Math.min(box.h, Math.floor(W * 0.30));
  const ix = tiny ? 0 : 6, iy = box.y0 + (box.h - S) / 2;
  icone(c, w.cond, ix, iy, S, now);
  const xa = ix + S + (tiny ? 2 : 8), xb = W - (tiny ? 1 : 6), zw = xb - xa + 1;
  if(w.temp == null) return ligne(c, LIBELLES[w.cond] || clean(String(w.cond || '').replace(/-/g, ' ')), xa, xb, box.y0, box.h, CIEL, now);
  const col = couleurTemp(w.temp), dw = tiny ? 3 : 8;
  let txt = w.temp.toFixed(1);
  let F = fit(txt, zw - dw, tiny ? H : Math.floor(box.h * 0.56));
  if(F.over || (tiny && F.f === 'f3')){ txt = String(Math.round(w.temp)); F = fit(txt, zw - dw, tiny ? H : Math.floor(box.h * 0.56)); }
  const label = LIBELLES[w.cond] || clean(String(w.cond || '').replace(/-/g, ' '));
  if(tiny){
    const tw = measure(txt, F.f, F.k), x = xa + Math.max(0, (zw - tw - dw) / 2);
    c.text(txt, x, (H - F.h) / 2, col, { f:F.f, k:F.k });
    degre(c, x + tw + 1, (H - F.h) / 2, 1, col);
    return;
  }
  const large = W >= 200;
  const Fl = fit(label, zw, 10), hl = Fl.over ? 5 : Fl.h;
  const small = [w.hum != null ? 'HUM ' + Math.round(w.hum) + '%' : '', w.vent != null ? 'VENT ' + Math.round(w.vent) + ' KMH' : ''].filter(Boolean);
  const bloc = F.h + 4 + hl + (!large && small.length ? 8 : 0), y = box.y0 + Math.max(0, (box.h - bloc) / 2);
  const tw = measure(txt, F.f, F.k);
  c.text(txt, xa, y, col, { f:F.f, k:F.k });
  degre(c, xa + tw + 2, y, F.k, col);
  ligne(c, label, xa, xb, y + F.h + 4, hl, CIEL, now);
  if(large){                                                           // humidite et vent en colonne, a droite
    const rx = xa + tw + dw + 14, yy = y + (F.h - 24) / 2;
    small.forEach((s, i) => ligne(c, s, rx, xb, yy + i * 14, 10, [200, 220, 245], now));
  } else if(small.length) ligne(c, [w.hum != null ? Math.round(w.hum) + '%' : '', w.vent != null ? Math.round(w.vent) + 'KMH' : ''].filter(Boolean).join(' '), xa, xb, y + F.h + 4 + hl + 3, 5, [200, 220, 245], now);
}

/* ═══ PAGE PROCHAIN MATCH ════════════════════════════════════════════════ */
const COMPETITIONS = { top14:'TOP 14', pro_d2:'PRO D2', champions_cup:'CHAMPIONS CUP', challenge_cup:'CHALLENGE CUP',
                       six_nations:'6 NATIONS', rugby_championship:'RUGBY CHAMPIONSHIP' };

function pageMatch(c, st, now, wall, box){
  const W = c.w, H = c.h, r = st.rugby, [A, B] = r.eq, d = new Date(r.at);
  const comp = COMPETITIONS[r.comp.toLowerCase()] || clean(r.comp).replace(/[_-]+/g, ' ');
  if(H < 16){                                                           // tout petit : ecussons + texte qui defile
    const s = H - 1;
    ecusson(c, A, 0, 0, s, s); ecusson(c, B, W - s, 0, s, s);
    ligne(c, jourDe(r.at, wall, true) + ' ' + heureH(d), s + 2, W - s - 3, 0, H, AMBRE, now);
    return;
  }
  for(let x = 0; x < W; x++){                                           // voiles aux couleurs des clubs
    const u = Math.abs(x + 0.5 - W / 2) / (W / 2);
    c.rect(x, 0, 1, H, x < W / 2 ? A.col : B.col, 0.26 * u * u * u);
  }
  const bw = Math.floor(W / 2), h2 = bande(c, A.col);
  for(let x = 0; x < W; x++) c.rect(x, 0, 1, h2, x < bw ? A.col : B.col, 1 - 0.7 * Math.pow(Math.abs(x + 0.5 - W / 2) / (W / 2), 2) * (x < bw ? 1 : 1));
  const L = Math.min(44, Math.floor(W * 0.17), box.h - 8), lx = 8, ly = box.y0 + Math.floor((box.h - L - 7) / 2);
  const rx = W - 8 - L;
  ecusson(c, A, lx, ly, L, L); ecusson(c, B, rx, ly, L, L);
  ligne(c, A.name, lx - 4, lx + L + 3, ly + L + 3, 5, A.col.map(v => Math.min(255, v + 40)), now);
  ligne(c, B.name, rx - 4, rx + L + 3, ly + L + 3, 5, B.col.map(v => Math.min(255, v + 40)), now);
  const x0 = lx + L + 10, x1 = rx - 11;
  const Fj = fit(jourDe(r.at, wall, false), x1 - x0 + 1, 14), hj = Fj.over ? 5 : Fj.h;
  const hc = comp ? 7 : 0, rest = box.h - hc - hj - (comp ? 6 : 3);
  const Ft = fit('88H88', x1 - x0 + 1, rest);
  const total = hc + (comp ? 3 : 0) + hj + 3 + Ft.h, y = box.y0 + Math.max(0, (box.h - total) / 2);
  let yy = y;
  if(comp){ ligne(c, comp, x0, x1, yy, hc, AMBRE, now); yy += hc + 3; }
  ligne(c, jourDe(r.at, wall, false), x0, x1, yy, hj, BLANC, now); yy += hj + 3;
  c.textC(heureH(d), (x0 + x1) / 2 + 0.5, yy, CYAN, { f:Ft.f, k:Ft.k });
}

/* ═══ PAGE PROCHAINE F1 ══════════════════════════════════════════════════ */
function pageF1(c, st, now, wall, box){
  const W = c.w, H = c.h, f = st.f1, e = f1Prochaine(f, wall), d = new Date(e.at);
  const nom = clean(f.nom).replace(/GRAND PRIX/g, 'GP').replace(/\s+/g, ' ').trim();
  const rouge = [255, 40, 50];
  const quand = e.label + ' ' + jourDe(e.at, wall, true) + ' ' + heureH(d);
  if(H < 16){
    for(let x = 0; x < W; x++) c.px(x, 0, (Math.floor((x + now * 6) / 2) & 1) ? BLANC : rouge, 1);
    ligne(c, nom + '  ' + quand, 0, W - 1, 1, H - 1, BLANC, now);
    return;
  }
  const bh = H >= 32 ? 2 : 1;                                           // damier qui defile
  for(let x = 0; x < W; x++) for(let j = 0; j < bh; j++)
    c.px(x, j, ((Math.floor((x + now * 6) / 2) + j) & 1) ? BLANC : rouge, 1);
  const hc = f.circuit ? 7 : 0;
  const Fn = fit(nom, W - 12, Math.min(21, box.h - 14 - hc - 9)), hn = Fn.over ? 5 : Fn.h;
  const Fq = fit(quand, W - 12, 14), hq = Fq.over ? 5 : Fq.h;
  const total = hn + 4 + hq + (hc ? 5 + hc : 0), y = box.y0 + Math.max(0, (box.h - total) / 2);
  ligne(c, nom, 6, W - 7, y, hn, BLANC, now);
  ligne(c, quand, 6, W - 7, y + hn + 4, hq, AMBRE, now);
  if(hc) ligne(c, f.circuit, 6, W - 7, y + hn + 4 + hq + 5, hc, [255, 120, 125], now);
}

/* ═══ COMPOSITION ════════════════════════════════════════════════════════ */
const RENDU = { horloge:pageHorloge, meteo:pageMeteo, match:pageMatch, f1:pageF1 };
const scratch = new Map();
function tampons(w, h){
  const k = w + 'x' + h;
  if(!scratch.has(k)){ if(scratch.size > 8) scratch.clear(); scratch.set(k, [new Canvas(w, h), new Canvas(w, h)]); }
  return scratch.get(k);
}

function board(c, st, now){
  const W = c.w, H = c.h, wall = wallOf(st, now), list = pages(st, wall), n = list.length;
  const k = Math.floor(now / PAGE), pt = now - k * PAGE;
  const box = H >= 32 ? { y0:4, h:H - 4 - 6 } : { y0:0, h:H };
  const dessine = (cv, id) => { cv.clear(); RENDU[id](cv, st, now, wall, box); };
  const [A, B] = tampons(W, H);
  const ia = k % n;
  let q = 0;
  if(n > 1 && pt > PAGE - TRANS) q = 1 - Math.pow(1 - (pt - (PAGE - TRANS)) / TRANS, 3);   // glissement vers la page suivante
  dessine(A, list[ia]);
  if(q > 0){
    dessine(B, list[(ia + 1) % n]);
    const s = Math.round(q * W), o = c.buf;
    for(let y = 0; y < H; y++){
      const row = y * W * 3;
      for(let x = 0; x < W; x++){
        const src = x + s < W ? A.buf : B.buf, sx = x + s < W ? x + s : x + s - W, i = row + sx * 3, j = row + x * 3;
        o[j] = src[i]; o[j + 1] = src[i + 1]; o[j + 2] = src[i + 2];
      }
    }
  } else c.buf.set(A.buf);
  if(n > 1 && H >= 32){                                                 // indicateur de page : un point par page
    const act = q > 0.5 ? (ia + 1) % n : ia, gap = 6, x0 = Math.round(W / 2 - ((n - 1) * gap + 2) / 2);
    for(let i = 0; i < n; i++) c.rect(x0 + i * gap, H - 3, 2, 2, i === act ? BLANC : [70, 95, 140], 1);
  }
}

const summary = (st, now) => ({ pages:pages(st, wallOf(st, now || 0)), over:false });

module.exports = { id:'infos', PAGE, init, merge, accept, start, finish, board, scene, isOver, summary };
