/* ═══════════════════════════════════════════════════════════════════════
   rugby.js — le direct rugby : tableau de score et faits de jeu
   Realise par domo-lab31 - Kenny3231

   Un « sport » est un module qui expose :
     init()                          etat vide
     merge(st, match, now, idle)     met a jour l'etat depuis un instantane
     accept(st, event, now)          evenement recu -> element de file, ou null
     start(st, item, now)            l'element commence (statut, minute)
     finish(st, item, now, vide)     l'element se termine (le score monte)
     board(c, st, now)               le tableau de score, au repos
     scene(c, st, item, p)           un fait de jeu, p secondes apres son debut
     isOver(st)                      le direct est termine
     summary(st, now)                ce que renvoie GET /api/panel/<id>/live
   La session (index.js) ne connait rien du rugby : la F1 s'y branchera
   avec le meme contrat.

   Les noms de champs recus sont ceux de l'integration Home Assistant
   rugby_live : l'evenement `rugby_live_event` peut etre transmis tel quel.

   Toute scene est une fonction pure du temps : pas d'etat entre deux
   images, donc un test ou un GIF peuvent la rejouer a n'importe quel instant.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const G     = require('./gfx.js');
const logos = require('./logos.js');
const { fit, measure, rnd, clamp, lerp, clean } = G;

const WHITE = [255, 255, 255];
const DIM   = [150, 150, 165];
const DEF   = { home:[200, 16, 46], away:[30, 110, 230] };

/* ═══ FAITS DE JEU ═══════════════════════════════════════════════════════
   D : duree en secondes. pts : points du geste. status : statut qui suit. */
const EV = {
  kickoff:      { D:4,   title:"COUP D'ENVOI",  status:'first_half',  minute:0 },
  try:          { D:8,   title:'ESSAI',         pts:5, last:'ESSAI' },
  conversion:   { D:6,   title:'TRANSFO',       pts:2, last:'TRANSFO' },
  penalty_goal: { D:6,   title:'PENALITE',      pts:3, last:'PENALITE' },
  drop_goal:    { D:6,   title:'DROP',          pts:3, last:'DROP' },
  yellow_card:  { D:6,   title:'CARTON JAUNE',  card:[255, 205, 0],  face:'JAUNE', last:'CARTON JAUNE' },
  red_card:     { D:6,   title:'CARTON ROUGE',  card:[235, 20, 30],  face:'ROUGE', last:'CARTON ROUGE' },
  substitution: { D:3.5, title:'REMPLACEMENT' },
  half_time:    { D:5,   title:'MI-TEMPS',      status:'half_time',   minute:40 },
  second_half:  { D:4,   title:'REPRISE',       status:'second_half', minute:40 },
  extra_time:   { D:4,   title:'PROLONGATIONS', status:'extra_time',  minute:80 },
  full_time:    { D:9,   title:'FIN DU MATCH',  status:'finished' },
  revoked:      { D:4,   title:'ACTION ANNULEE' },
};
const STATUTS = ['scheduled', 'first_half', 'half_time', 'second_half', 'extra_time', 'finished'];
const RUNNING = { first_half:40, second_half:80, extra_time:100 };   // minute maximale affichee

/* ═══ ETAT ═══════════════════════════════════════════════════════════════ */
const equipe = (nom, col) => ({ name:nom, abbr:nom, col, logo:null });

function init(){
  return {
    comp:'', home:equipe('DOM', DEF.home), away:equipe('EXT', DEF.away),
    score:[0, 0], status:'scheduled', minute:null, stoppage:false, minuteAt:0,
    fresh:true, hl:null, last:null, pending:null, over:false, kickoff:null
  };
}

const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const num = (v, a, b) => {
  if(v == null || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? clamp(Math.round(x), a, b) : null;
};

/** '#c8102e', 'c8102e' ou [r,g,b]. */
function couleur(v, def){
  if(Array.isArray(v) && v.length === 3 && v.every(n => Number.isFinite(+n)))
    return v.map(n => clamp(Math.round(+n), 0, 255));
  const m = /^#?([0-9a-f]{6})$/i.exec(String(v == null ? '' : v).trim());
  return m ? [0, 2, 4].map(i => parseInt(m[1].substr(i, 2), 16)) : def;
}

/** Sigle de repli : initiales des mots (« Stade Francais Paris » -> SFP), sinon 3 lettres. */
function sigle(nom){
  const mots = clean(nom).split(/[^A-Z0-9]+/).filter(Boolean);
  if(!mots.length) return '?';
  return mots.length > 1 ? mots.slice(0, 3).map(m => m[0]).join('') : mots[0].slice(0, 3);
}

/** Une dalle est sombre : un bleu marine a 10/35/66 disparaitrait. On releve la luminosite. */
function lift(c){
  const m = Math.max(c[0], c[1], c[2]);
  if(m >= 190) return c;
  if(m <= 5) return [190, 190, 190];
  return c.map(v => Math.min(255, Math.round(v * 190 / m)));
}
const teamOf = (st, side) => { const t = st[side]; return { name:t.name, abbr:t.abbr, logo:t.logo, col:lift(t.col) }; };
const scale = (c, k) => c.map(v => v * k);

function merge(st, m, now, idle){
  if(m.competition !== undefined) st.comp = str(m.competition, 40);
  for(const side of ['home', 'away']){
    const t = st[side];
    if(m[side + '_name'] !== undefined){
      t.name = str(m[side + '_name'], 40) || t.name;
      t.abbr = str(m[side + '_abbr'], 4).toUpperCase() || sigle(t.name);
    }
    if(m[side + '_color'] !== undefined) t.col = couleur(m[side + '_color'], t.col);
    if(m[side + '_logo']  !== undefined) t.logo = typeof m[side + '_logo'] === 'string' ? m[side + '_logo'].slice(0, 300) : null;
  }
  // Le score des instantanes n'est pris qu'au repos : pendant un fait de jeu,
  // c'est l'evenement qui le porte, et il ne doit pas apparaitre avant la scene.
  const sh = num(m.home_score != null ? m.home_score : m.score_home, 0, 999);
  const sa = num(m.away_score != null ? m.away_score : m.score_away, 0, 999);
  if(sh != null || sa != null){
    const sc = [sh != null ? sh : st.score[0], sa != null ? sa : st.score[1]];
    // Le capteur de score arrive souvent avant l'evenement : il ne doit ni gacher la scene
    // ni etre compte deux fois. Hors premier instantane, il n'est qu'une correction differee (tick).
    if(st.fresh) st.score = sc;
    else if(sc[0] !== st.score[0] || sc[1] !== st.score[1]) st.attente = { score:sc, at:now };
    else st.attente = null;
  }
  if(STATUTS.includes(m.status)){ st.status = m.status; if(m.status === 'finished' && idle) st.over = true; }
  const mn = num(m.minute, 0, 130);
  if(mn != null){ st.minute = mn; st.minuteAt = now; }
  if(m.stoppage !== undefined) st.stoppage = !!m.stoppage;
  if(m.kickoff !== undefined){ const d = new Date(m.kickoff); st.kickoff = isNaN(d) ? null : d; }
  st.fresh = false;
}

/* Ni cartons ni remplacements a l'ecran : seuls les points et le deroule du match comptent. */
const IGNORES = new Set(['yellow_card', 'red_card', 'substitution']);

/** Evenement recu -> element de file. Un type inconnu est ignore sans bruit. */
function accept(st, e, now){
  const def = EV[e.type];
  if(!def || IGNORES.has(e.type)) return null;
  let side = e.side === 'home' || e.side === 'away' ? e.side : null;
  if(!side && e.team_id != null){
    if(String(e.team_id) === String(e.home_id)) side = 'home';
    else if(String(e.team_id) === String(e.away_id)) side = 'away';
  }
  if(st.fresh) merge(st, { home_name:e.home_name, away_name:e.away_name, competition:e.competition }, now, true);

  const avant = st.pending || st.score;
  let apres = null;
  const sh = num(e.score_home != null ? e.score_home : (e.score || [])[0], 0, 999);
  const sa = num(e.score_away != null ? e.score_away : (e.score || [])[1], 0, 999);
  if(sh != null && sa != null) apres = [sh, sa];
  else if(side && def.pts){
    apres = avant.slice(); const i = side === 'home' ? 0 : 1, autre = i ? sh : sa, sien = i ? sa : sh;
    apres[i] = sien != null ? sien : apres[i] + def.pts;
    if(autre != null) apres[1 - i] = autre;
  }
  if(apres && st.attente && apres[0] === st.attente.score[0] && apres[1] === st.attente.score[1]) st.attente = null;
  st.pending = apres || avant;

  let pts = def.pts || 0;
  if(apres && side){ const d = apres[side === 'home' ? 0 : 1] - avant[side === 'home' ? 0 : 1]; if(d > 0) pts = d; }
  return { type:e.type, def, D:def.D, side, player:str(e.player, 60), minute:num(e.minute, 0, 130), apres, pts };
}

function start(st, item, now){
  const d = item.def;
  if(d.status) st.status = d.status;
  if(item.minute != null){ st.minute = item.minute; st.minuteAt = now; }
  else if(d.minute != null){ st.minute = d.minute; st.minuteAt = now; }
  st.fresh = false;
}

function finish(st, item, now, vide){
  const i = item.side === 'home' ? 0 : 1;
  const avant = st.score.slice();
  if(item.apres) st.score = item.apres.slice();
  if(item.side && st.score[i] > avant[i]) st.hl = { side:item.side, pts:st.score[i] - avant[i], at:now };
  if(item.def.last) st.last = { label:item.def.last, side:item.side, player:item.player, at:now };
  if(item.type === 'full_time') st.over = true;
  if(vide) st.pending = null;
}

const isOver = st => st.over;

/** Correction du score par le capteur, 25 s apres, si aucun evenement ne l'a porte entre-temps. */
function tick(st, now, idle){
  if(st.attente && idle && now - st.attente.at > 25){ st.score = st.attente.score; st.attente = null; }
}

const summary = (st, now) => ({
  status:st.status, score:st.score.slice(), clock:horloge(st, now, false),
  home:st.home.name, away:st.away.name, over:st.over
});

/* ═══ OUTILS DE DESSIN ═══════════════════════════════════════════════════ */

/** Minute affichee : la minute recue, qui avance seule entre deux instantanes. */
function horloge(st, now, court){
  if(st.status === 'half_time') return court ? 'MT' : 'MI-TEMPS';
  if(st.status === 'finished')  return court ? 'FIN' : 'FIN DU MATCH';
  if(st.status === 'scheduled' || st.minute == null) return '';
  const cap = RUNNING[st.status] || 130;
  const m = st.minute + Math.floor(Math.max(0, now - st.minuteAt) / 60);
  return Math.min(m, cap) + "'" + (st.stoppage || m > cap ? '+' : '');
}

/**
 * Ecusson : le logo s'il est la, sinon un disque aux couleurs de l'equipe avec son sigle.
 * shine (secondes) : un reflet balaie le logo toutes les SHINE secondes, comme
 * un blason en metal sous les projecteurs. Il ne touche que les pixels du logo.
 */
const SHINE = 6;
function crest(c, T, x, y, bw, bh, a, shine){
  if(a === undefined) a = 1;
  if(bw < 2 || bh < 2) return;
  const img = logos.get(T.logo);
  if(img){
    const f = logos.fit(img, bw, bh);
    const ox = x + Math.floor((bw - f.w) / 2), oy = y + Math.floor((bh - f.h) / 2);
    c.image(f, ox, oy, a);
    if(shine != null){
      const q = (shine % SHINE) / 1.1;            // le reflet passe en 1,1 s puis attend
      if(q < 1){
        const pos = lerp(-f.h * 0.6, f.w + f.h * 0.6, q), bande = Math.max(2, f.w / 9);
        for(let j = 0; j < f.h; j++) for(let i = 0; i < f.w; i++){
          const al = f.rgba[(j * f.w + i) * 4 + 3] / 255;
          if(al < 0.5) continue;
          const k = 1 - Math.abs(i + j * 0.6 - pos) / bande;
          if(k > 0) c.add(ox + i, oy + j, WHITE, k * 0.6 * al * a);
        }
      }
    }
    return;
  }
  const d = Math.min(bw, bh), cx = x + bw / 2 - 0.5, cy = y + bh / 2 - 0.5;
  c.disc(cx, cy, d / 2 - 0.5, T.col, a);
  if(d >= 14){
    const F = fit(T.abbr, d * 0.78, d * 0.42);
    if(!F.over) c.textC(T.abbr, cx + 0.5, cy - F.h / 2 + 0.5, WHITE, { f:F.f, k:F.k, a });
  }
}

/** Texte qui tient dans la zone, sinon qui defile. */
function ligne(c, s, x0, x1, y, h, col, t, o){
  o = o || {};
  const F = fit(s, x1 - x0 + 1, h);
  if(F.over){
    // Ne tient pas : ca defile, et on en profite pour prendre la plus grande police 3x5 de la hauteur.
    const k = Math.max(1, Math.floor(h / 5));
    c.scroll(s, y + Math.max(0, (h - 5 * k) / 2), col, t, (o.speed || 14) * k, { f:'f3', k, x0, x1 });
  }
  else c.textC(s, (x0 + x1) / 2 + 0.5, y + (h - F.h) / 2, col, { f:F.f, k:F.k, x0, x1, a:o.a });
}

function confetti(c, t, cols, seed){
  const W = c.w, H = c.h, s = H >= 24 ? 2 : 1, n = Math.max(6, Math.round(W * H / 180)), span = H * 1.3;
  for(let i = 0; i < n; i++){
    const y = (rnd(i, seed + 2) * span + t * (0.25 + rnd(i, seed + 1) * 0.5) * H) % span - H * 0.15;
    c.rect(rnd(i, seed) * W + Math.sin(t * 2.2 + i) * W * 0.015, y, s, s, cols[i % cols.length]);
  }
}

function bursts(c, cx, cy, t, col){
  const R = Math.hypot(c.w, c.h) * 0.5;
  for(let i = 0; i < 3; i++){
    const q = (t * 0.8 + i / 3) % 1;
    c.ring(cx, cy, q * R, Math.max(1, c.h / 24), col, (1 - q) * 0.55, true);
  }
}

const margeDe = H => H < 12 ? 0 : Math.max(1, Math.round(H / 16));

/* Geometrie du tableau : de la taille de la police a celle des logos, tout
   decoule de la dalle. Les logos cedent la place aux chiffres, jamais l'inverse. */
function mise(W, H, ih, score, pad){
  const n = Math.max(String(score[0]).length, String(score[1]).length, 2), tout = '8'.repeat(n);
  const tiny = H < 12, minLogo = tiny ? 5 : Math.max(8, Math.floor(ih * 0.5));
  const lwMax = Math.min(ih, Math.floor(W * 0.30));
  // On cherche d'abord les plus gros chiffres qui laissent au moins la moitie
  // de la hauteur aux logos ; les logos prennent ensuite toute la place restante.
  for(let hmax = ih * 0.8; hmax >= 5; hmax -= 1){
    const F = fit(tout, W, hmax);
    if(F.over) break;
    const numW = measure(tout, F.f, F.k);
    const sepW = tiny ? 1 : 2 * F.k, gap = tiny ? 1 : F.k;
    const reste = W - (2 * numW + sepW + 2 * gap);
    const lw = Math.min(lwMax, Math.floor((reste - (tiny ? 0 : 2 * pad)) / 2));
    if(lw >= minLogo) return { lw, F, sepW, gap };
  }
  const F = fit('8', W / 2, ih * 0.8);
  return { lw:0, F, sepW:1, gap:1 };
}

/** Les deux scores de part et d'autre du tiret, centres sur la dalle. */
function chiffres(c, S, score, y, cols, a, cx){
  if(cx === undefined) cx = c.w / 2;
  const o = { f:S.F.f, k:S.F.k, a };
  const sL = String(score[0]), sR = String(score[1]);
  c.text(sL, cx - S.sepW / 2 - S.gap - measure(sL, o.f, o.k), y, cols[0], o);
  c.text(sR, cx + S.sepW / 2 + S.gap, y, cols[1], o);
  c.rect(cx - S.sepW / 2, y + Math.floor(S.F.h / 2), S.sepW, Math.max(1, S.F.k), DIM, a);
}

/* ═══ TABLEAU DE SCORE ═══════════════════════════════════════════════════ */

/** Heure du coup d'envoi, a l'heure locale du hub : « 14H30 ». */
function heure(d){
  if(!d) return '';
  const p = new Intl.DateTimeFormat('fr-FR', { hour:'2-digit', minute:'2-digit', hour12:false }).formatToParts(d);
  const v = t => (p.find(x => x.type === t) || {}).value || '';
  return v('hour') + 'H' + v('minute');
}

/**
 * Grande dalle (64 lignes et plus de 160 de large) : facon habillage TV.
 * Les deux blasons en pleine hauteur, qui entrent par les cotes a
 * l'activation et accrochent un reflet. Fond noir, aplats nets : les
 * degrades rendent mal en 256x64. Au centre : competition, score geant, puis le dernier fait de
 * jeu (ou le nom des equipes au repos). Avant le match : l'heure du coup d'envoi.
 */
function boardTV(c, st, now){
  const W = c.w, H = c.h, home = teamOf(st, 'home'), away = teamOf(st, 'away');
  c.clear();
  const sh = Math.max(1, Math.round(H / 32));
  c.rect(0, 0, W / 2, sh, home.col); c.rect(W / 2, 0, W / 2, sh, away.col);
  c.rect(0, H - sh, W / 2, sh, home.col); c.rect(W / 2, H - sh, W / 2, sh, away.col);

  const lw = Math.min(H - 2 * sh - 4, Math.floor(W * 0.24)), ly = Math.round((H - lw) / 2);
  const entree = 1 - Math.pow(1 - clamp(now / 0.9, 0, 1), 3);       // glisse depuis les bords
  const dx = (1 - entree) * (lw + 4);
  for(const [T, cx, ph] of [[home, 2 + lw / 2 - dx, 0], [away, W - 2 - lw / 2 + dx, SHINE / 2]]){
    crest(c, T, cx - lw / 2, ly, lw, lw, entree, now + ph);
  }

  const x0 = lw + 8, x1 = W - lw - 9, cx = (x0 + x1) / 2 + 0.5;
  const comp = clean(st.comp);
  if(comp) ligne(c, comp, x0, x1, sh + 3, 5, [200, 200, 215], now);

  const yb = H - sh - 8;          // ligne du bas
  const haut = sh + 10, bas = yb - 3;
  if(st.status === 'scheduled' && st.kickoff){
    const h = heure(st.kickoff), F = fit(h, x1 - x0 + 1, bas - haut);
    c.textC(h, cx, haut + (bas - haut - F.h) / 2, WHITE, { f:F.f, k:F.k });
    affiche(c, home.name, away.name, cx, Math.round(lw * 0.8) + 2, yb, WHITE, now);
    return;
  }

  const n = Math.max(String(st.score[0]).length, String(st.score[1]).length, 2);
  const F = fit('8'.repeat(n) + '-' + '8'.repeat(n), x1 - x0 + 1, bas - haut);
  const S = { F, sepW:2 * F.k, gap:F.k };
  const hl = st.hl && now - st.hl.at < 2.4 ? st.hl : null;
  const cols = [WHITE, WHITE];
  if(hl && Math.floor((now - hl.at) * 5) % 2 === 0) cols[hl.side === 'home' ? 0 : 1] = teamOf(st, hl.side).col;
  const sy = Math.round(haut + (bas - haut - F.h) / 2);
  chiffres(c, S, st.score, sy, cols, 1, cx);
  if(hl){
    const q = (now - hl.at) / 2.4, T = teamOf(st, hl.side);
    const ix = hl.side === 'home' ? x0 + 6 : x1 - 6;
    c.textC('+' + hl.pts, ix, sy + F.h / 2 - 3 - q * 6, T.col, { f:'f3', k:1, a:1 - q });
  }

  // Bas : le dernier fait de jeu pendant 90 s, sinon le nom des equipes.
  const L = st.last && now - st.last.at < 90 ? st.last : null;
  if(L){
    const T = L.side ? teamOf(st, L.side) : { col:WHITE };
    ligne(c, L.label + (L.player ? '  ' + L.player : ''), x0, x1, yb, 5, T.col, now);
  } else if(st.over) ligne(c, 'FIN DU MATCH', x0, x1, yb, 5, WHITE, now);
  else affiche(c, home.name, away.name, cx, Math.round(lw * 0.8) + 2, yb, [200, 200, 215], now);
}

/** « DOMICILE - VISITEUR » avec le tiret sous celui du score : chaque nom colle a son cote.
    La ligne descend sous la pointe des blasons (place libre). Trop long : ligne centree classique. */
function affiche(c, a, b, cx, xa, y, col, t){
  const xb = c.w - 1 - xa, d = measure('-', 'f3', 1), g = 3;
  const wa = measure(a, 'f3', 1), wb = measure(b, 'f3', 1);
  const xd = Math.round(cx - d / 2);
  if(xd - g - wa < xa || xd + d + g + wb > xb) return ligne(c, a + '  -  ' + b, xa, xb, y, 5, col, t);
  c.text(a, xd - g - wa, y, col, { f:'f3', k:1 });
  c.text('-', xd, y, col, { f:'f3', k:1 });
  c.text(b, xd + d + g, y, col, { f:'f3', k:1 });
}

function board(c, st, now){
  const W = c.w, H = c.h, big = H >= 40;
  if(big && W >= 160) return boardTV(c, st, now);
  const home = teamOf(st, 'home'), away = teamOf(st, 'away');
  c.clear();

  if(H >= 12) for(let x = 0; x < W; x++){
    const u = Math.abs(x + 0.5 - W / 2) / (W / 2);
    c.rect(x, 0, 1, H, x < W / 2 ? home.col : away.col, 0.22 * u * u * u);
  }
  const sh = H >= 16 ? Math.max(1, Math.round(H / 32)) : 0;
  if(sh) for(const y of [0, H - sh]){ c.rect(0, y, W / 2, sh, home.col); c.rect(W / 2, y, W / 2, sh, away.col); }

  const hk = (W >= 192 && H >= 48) ? 2 : 1;
  const hdr = big ? 5 * hk + 5 : 0, ftr = big ? 5 * hk + 6 : 0;
  const y0 = sh + hdr, ih = H - 2 * sh - hdr - ftr, pad = margeDe(H);
  const S = mise(W, H, ih, st.score, pad);

  // Logos de part et d'autre, ou un liseré de couleur si la dalle est trop etroite.
  if(S.lw >= 4){
    crest(c, home, 0, y0, S.lw, ih);
    crest(c, away, W - S.lw, y0, S.lw, ih);
  } else {
    c.rect(0, 0, 2, H, home.col); c.rect(W - 2, 0, 2, H, away.col);
  }

  const hl = st.hl && now - st.hl.at < 2.4 ? st.hl : null;
  const cols = [WHITE, WHITE];
  if(hl && Math.floor((now - hl.at) * 5) % 2 === 0) cols[hl.side === 'home' ? 0 : 1] = teamOf(st, hl.side).col;

  const sy = y0 + (ih - S.F.h) / 2;
  chiffres(c, S, st.score, sy, cols, 1);

  if(hl && big){
    const q = (now - hl.at) / 2.4, ix = hl.side === 'home' ? W / 2 - S.gap - S.F.k * 8 : W / 2 + S.gap + S.F.k * 8;
    c.textC('+' + hl.pts, ix, sy - 5 * hk - 2 - q * 3, teamOf(st, hl.side).col, { f:'f3', k:hk, a:1 - q });
  }

  if(big){
    const comp = clean(st.comp);
    if(comp) ligne(c, comp, 2, W - 3, sh + 2, 5 * hk, DIM, now);
    if(st.last){
      const L = st.last, T = L.side ? teamOf(st, L.side) : { col:WHITE };
      const s = L.label + (L.player ? '  ' + L.player : '');
      ligne(c, s, 2, W - 3, H - sh - 5 * hk - 3, 5 * hk, T.col, now);
    }
  }
}

/* ═══ SCENES ═════════════════════════════════════════════════════════════ */

/**
 * Composition « vedette » : un grand symbole a gauche (logo, carton), le
 * titre, une ligne de detail et le joueur a droite. Sur une dalle de 8
 * lignes, les memes elements se succedent au lieu de cohabiter.
 */
function vedette(c, o){
  const W = c.w, H = c.h, t = o.t;
  const pad = margeDe(H) || 1;
  const joueur = [o.tag, o.item.player].filter(Boolean).join('  ');

  if(H < 16){
    const lw = Math.min(H, Math.floor(W * 0.28));
    o.icone(c, lw / 2, H / 2, lw, t);
    const x0 = lw + 1, x1 = W - 1;
    if(t < 2.2 || !joueur) ligne(c, o.title, x0, x1, 1, H - 2, WHITE, t);
    else ligne(c, (o.sub ? o.sub + '  ' : '') + joueur, x0, x1, 1, H - 2, o.col, t - 2.2);
    return;
  }
  const S = Math.round(Math.min(H * (W >= 160 ? 0.86 : 0.66), W * 0.30));   // grande dalle : le blason en vedette
  o.icone(c, pad * 2 + S / 2, H / 2, S, t);
  const x0 = S + pad * 4, x1 = W - pad * 2, tw = x1 - x0 + 1;
  const F = fit(o.title, tw, H * 0.34);
  const a = clamp(t / 0.25, 0, 1), ty = H * 0.10;
  if(!F.over){
    const tx = (x0 + x1) / 2 - measure(clean(o.title), F.f, F.k) / 2;
    c.text(o.title, tx + F.k, ty + F.k, o.col, { f:F.f, k:F.k, a, x0, x1 });
    c.text(o.title, tx, ty, WHITE, { f:F.f, k:F.k, a, x0, x1 });
  } else ligne(c, o.title, x0, x1, ty, 5, WHITE, t);
  const k = Math.max(1, Math.floor(H / 32)), yJ = H - 5 * k - pad * 2;
  const yS = ty + (F.over ? 5 : F.h) + pad * 2;
  if(o.sub) ligne(c, o.sub, x0, x1, yS, Math.max(7, Math.min(H * 0.26, yJ - yS - pad)), o.col, t);
  if(joueur) ligne(c, joueur, x0, x1, yJ, 5 * k, WHITE, t);
}

const iconeLogo = T => (c, cx, cy, S, t) => {
  c.disc(cx, cy, S * 0.62, T.col, 0.28 + 0.12 * Math.sin(t * 6), true);
  crest(c, T, cx - S / 2, cy - S / 2, S, S);
};

function poteaux(c, gx, p){
  const H = c.h, g = Math.max(2, Math.round(H * 0.14)), w = Math.max(1, Math.round(H / 32));
  const col = [255, 235, 160];
  c.rect(gx - g - w / 2, H * 0.08, w, H * 0.84, col, p);
  c.rect(gx + g - w / 2, H * 0.08, w, H * 0.84, col, p);
  c.rect(gx - g, H * 0.52, 2 * g, w, col, p);
  c.rect(gx - w / 2, H * 0.52, w, H * 0.40, col, p);
}

/** Essai, transformation, penalite, drop : le geste, l'eclat, puis la vedette. */
function sceneScore(c, st, item, T, p){
  const W = c.w, H = c.h, essai = item.type === 'try';
  const tA = essai ? 1.3 : 1.7;
  const gx = item.side === 'home' ? W * 0.10 : W * 0.90;
  c.clear();

  if(p < tA){
    const q = p / tA, r = Math.max(1, H / 14);
    if(essai) c.rect(gx - 0.5, 0, Math.max(1, H / 32), H, DIM, 0.8);
    else poteaux(c, gx, 0.9);
    const pos = u => [
      lerp(W * 0.5, gx, u),
      essai ? H * 0.85 - H * 0.6 * Math.sin(u * Math.PI)
            : H * 0.88 - H * 0.7 * (1 - Math.pow((u - 0.75) / 0.75, 2))
    ];
    for(let k = 7; k >= 1; k--){ const [x, y] = pos(Math.max(0, q - k * 0.03)); c.disc(x, y, r * 0.7, T.col, (1 - k / 8) * 0.5, true); }
    const [bx, by] = pos(q);
    c.disc(bx, by, r, [245, 245, 250]);
    return;
  }

  const t = p - tA;
  c.clear(scale(T.col, 0.16 + 0.05 * Math.sin(t * 7)));
  bursts(c, H < 16 ? 4 : H, H / 2, t, T.col);
  confetti(c, t, [T.col, WHITE, [255, 215, 90]], 3);
  const fl = clamp(1 - t / 0.45, 0, 1);
  if(fl > 0) c.rect(0, 0, W, H, T.col.map(v => (v + 255 * 2) / 3), fl * 0.8);
  vedette(c, { item, T, t, col:T.col, title:item.def.title, sub:'+' + item.pts, icone:iconeLogo(T) });
}

/** Carton : un coup de sifflet, puis le carton tombe et rebondit. */
function sceneCarton(c, st, item, T, p){
  const H = c.h, col = item.def.card;
  c.clear(scale(col, 0.07 + 0.04 * Math.sin(p * 4)));
  if(p < 1.2) for(let i = 0; i < 3; i++){
    const q = clamp(p / 1.2 - i * 0.12, 0, 1);
    c.ring(H < 16 ? 4 : H, H / 2, q * H * 0.9, Math.max(1, H / 24), WHITE, (1 - q) * 0.7, true);
  }
  const icone = (cc, cx, cy, S, t) => {
    const cw = Math.max(3, S * 0.5), ch = cw * 1.4;
    const q = clamp(t / 0.7, 0, 1);
    const rebond = t > 0.7 ? Math.abs(Math.sin(t * 7)) * Math.max(0, 1.6 - t) * S * 0.12 : 0;
    const y = lerp(-ch, cy, 1 - Math.pow(1 - q, 3)) - rebond;
    const ang = H < 16 ? 0 : 0.5 * Math.exp(-3 * t) * Math.cos(12 * t), cs = Math.cos(ang), sn = Math.sin(ang);
    for(let yy = Math.floor(y - ch); yy <= Math.ceil(y + ch); yy++) for(let xx = Math.floor(cx - ch); xx <= Math.ceil(cx + ch); xx++){
      const dx = xx - cx, dy = yy - y, u = dx * cs + dy * sn, v = -dx * sn + dy * cs;
      if(Math.abs(u) <= cw / 2 && Math.abs(v) <= ch / 2) cc.px(xx, yy, col);
    }
  };
  vedette(c, { item, T:T || { col, name:'' }, t:Math.max(0, p - 0.3), col, title:'CARTON',
               sub:item.def.face, tag:T ? T.name : '', icone });
}

/** Coup d'envoi, mi-temps, reprise, fin, annulation : les deux logos et un titre. */
function sceneInfo(c, st, item, p){
  const W = c.w, H = c.h, home = teamOf(st, 'home'), away = teamOf(st, 'away');
  const annule = item.type === 'revoked', fin = item.type === 'full_time';
  const score = item.apres || st.score;
  c.clear(annule ? [40, 0, 4] : [0, 0, 0]);
  const gagnant = fin && score[0] !== score[1] ? (score[0] > score[1] ? home : away) : null;
  const m = H >= 16 ? 1 : 0, ih = H - 2 * m, pad = margeDe(H), S = mise(W, H, ih, score, pad);
  const colT = annule ? [255, 70, 60] : (gagnant ? gagnant.col : WHITE);

  if(gagnant){
    confetti(c, p, [gagnant.col, WHITE, [255, 215, 90]], 7);
    const hx = gagnant === home ? S.lw / 2 : W - S.lw / 2;
    c.disc(hx, H / 2, Math.min(S.lw, ih) * (0.6 + 0.06 * Math.sin(p * 6)), gagnant.col, 0.3, true);
  }
  if(S.lw >= 4){ crest(c, home, 0, m, S.lw, ih); crest(c, away, W - S.lw, m, S.lw, ih); }

  const x0 = S.lw ? S.lw + pad : 3, x1 = W - 1 - (S.lw ? S.lw + pad : 3);
  const detail = item.player ? item.def.title + '  ' + item.player : item.def.title;
  if(H >= 24){
    ligne(c, detail, x0, x1, 2, Math.floor(H * 0.3), colT, p);
    chiffres(c, S, score, H - 2 - S.F.h - Math.round(H * 0.08), [WHITE, WHITE], 1);
  } else if(Math.floor(p / 1.8) % 2 === 0) ligne(c, detail, x0, x1, m, ih, colT, p);
  else chiffres(c, S, score, m + (ih - S.F.h) / 2, [WHITE, WHITE], 1);
}

function scene(c, st, item, p){
  const T = item.side ? teamOf(st, item.side) : null;
  if(item.def.pts && T)  return sceneScore(c, st, item, T, p);
  if(item.def.card)      return sceneCarton(c, st, item, T, p);
  return sceneInfo(c, st, item, p);
}

module.exports = { id:'rugby', EV, init, merge, accept, start, finish, board, scene, isOver, summary, horloge, tick };
