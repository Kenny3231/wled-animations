#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════
   live-sim.js — voir et jouer le direct sans match ni Home Assistant
   Realise par domo-lab31 - Kenny3231

   Planche d'une scene, a la taille d'une vraie dalle (pixels espaces comme
   des LED) :
     node tools/live-sim.js --sheet essai.png --type try --size 128x64
     node tools/live-sim.js --sheet tout.png  --type all --size 32x8

   Match scripte joue pour de vrai sur un hub, comme le ferait rugby_live :
     node tools/live-sim.js --hub http://<ip-du-hub>:8099 --panel <id> [--speed 4]

   Par defaut les logos sont remplaces par des ecussons de repli ; --logos
   telecharge les vrais, comme le hub le fait pendant un match.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const fs   = require('fs');
const zlib = require('zlib');
const http = require('http');
const path = require('path');
const live = require(path.join(__dirname, '..', 'wled-hub', 'live'));
const rugby = require(path.join(__dirname, '..', 'wled-hub', 'live', 'rugby.js'));

const logo = id => 'https://a.espncdn.com/i/teamlogos/rugby/teams/500/' + id + '.png';
const MATCH = {
  competition:'Top 14',
  home_name:'Toulouse', home_color:'#d20a1e', home_logo:logo(25922),
  away_name:'Montpellier', away_color:'#1b4f9c', away_logo:logo(25918),
  home_score:0, away_score:0, status:'first_half', minute:1
};
const GENS = (type, side, extra) => Object.assign({
  type, side, player:side === 'home' ? 'Mathieu Lacaze' : 'Louis Fabre', minute:23,
  home_name:MATCH.home_name, away_name:MATCH.away_name
}, extra);

/* Le match que joue --hub : (secondes, evenement, score apres). */
const SCRIPT = [
  [ 2, GENS('kickoff', null, { minute:0 }), [0, 0]],
  [10, GENS('try', 'home', { minute:8 }), [5, 0]],
  [20, GENS('conversion', 'home', { minute:9, player:'Thibault Garnier' }), [7, 0]],
  [30, GENS('penalty_goal', 'away', { minute:17 }), [7, 3]],
  [40, GENS('yellow_card', 'away', { minute:25, player:'Paul Delmas' }), [7, 3]],
  [50, GENS('try', 'away', { minute:33 }), [7, 8]],
  [60, GENS('half_time', null, { minute:40 }), [7, 8]],
  [70, GENS('second_half', null, { minute:40 }), [7, 8]],
  [80, GENS('drop_goal', 'home', { minute:52, player:'Romain Delmas' }), [10, 8]],
  [90, GENS('red_card', 'home', { minute:61, player:'Julien Perrin' }), [10, 8]],
  [100, GENS('full_time', null, { minute:80 }), [10, 8]],
];

/* ═══ PNG (sans dependance) ═══════════════════════════════════════════ */
const CRC = (() => { const t = new Uint32Array(256); for(let n = 0; n < 256; n++){ let c = n; for(let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b){ let c = 0xffffffff; for(const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data){
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]), crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, rgb){
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for(let y = 0; y < h; y++){ raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/* ═══ PLANCHE ═════════════════════════════════════════════════════════ */
async function attendreLogos(){
  for(const u of [MATCH.home_logo, MATCH.away_logo]){
    for(let i = 0; i < 100 && !live.logos.get(u); i++) await new Promise(r => setTimeout(r, 100));
  }
}

function cadres(W, H, type, side){
  const s = live.create(W, H, 'rugby');
  const trames = [];
  const avance = sec => { let b; for(let i = 0; i < Math.round(sec * 20); i++) b = s.step(0.05); return b; };
  const copie = b => Float32Array.from(b);
  s.update({ match:MATCH });
  trames.push(copie(avance(3)));
  const def = rugby.EV[type], D = def.D;
  const jeu = !!(def.pts || def.card);
  const apres = side === 'home' ? [MATCH.home_score + (def.pts || 0), 0] : [0, def.pts || 0];
  s.update({ event:GENS(type, jeu ? side : null, Object.assign({ score_home:apres[0], score_away:apres[1] }, jeu ? {} : { player:'' })) });
  let t = 0;
  for(let k = 0; k < 8; k++){
    const cible = D * (k + 0.5) / 8;
    trames.push(copie(avance(cible - t))); t = cible;
  }
  trames.push(copie(avance(D - t + 0.9)));
  return trames;
}

function planche(W, H, lignes, px, cols){
  cols = cols || 5;
  const cw = W * px + 6, ch = H * px + 6;
  const rows = Math.ceil(lignes.length / cols), IW = cols * cw, IH = rows * ch;
  const img = Buffer.alloc(IW * IH * 3, 18);
  lignes.forEach((buf, n) => {
    const ox = (n % cols) * cw + 3, oy = Math.floor(n / cols) * ch + 3;
    for(let y = 0; y < H; y++) for(let x = 0; x < W; x++){
      const o = (y * W + x) * 3;
      for(let dy = 0; dy < px; dy++) for(let dx = 0; dx < px; dx++){
        const led = px < 4 || (dx < px - 1 && dy < px - 1);   // un liseré noir imite l'espace entre LED
        const d = ((oy + y * px + dy) * IW + ox + x * px + dx) * 3;
        for(let c = 0; c < 3; c++) img[d + c] = led ? Math.max(0, Math.min(255, buf[o + c])) : 6;
      }
    }
  });
  return png(IW, IH, img);
}

/* ═══ F1 ══════════════════════════════════════════════════════════════ */
const F1_PILOTES = [['NOR', 'Lando', 'Norris', 'McLaren', '#F47600'], ['RUS', 'George', 'Russell', 'Mercedes', '#00D7B6'],
  ['PIA', 'Oscar', 'Piastri', 'McLaren', '#F47600'], ['VER', 'Max', 'Verstappen', 'Red Bull Racing', '#4781D7'],
  ['HAM', 'Lewis', 'Hamilton', 'Ferrari', '#ED1131'], ['LEC', 'Charles', 'Leclerc', 'Ferrari', '#ED1131'],
  ['ANT', 'Kimi', 'Antonelli', 'Mercedes', '#00D7B6'], ['ALO', 'Fernando', 'Alonso', 'Aston Martin', '#229971'],
  ['GAS', 'Pierre', 'Gasly', 'Alpine', '#00A1E8'], ['SAI', 'Carlos', 'Sainz', 'Williams', '#1868DB'],
  ['ALB', 'Alexander', 'Albon', 'Williams', '#1868DB'], ['HUL', 'Nico', 'Hulkenberg', 'Audi', '#01C00E'],
  ['BEA', 'Oliver', 'Bearman', 'Haas', '#9C9FA2'], ['OCO', 'Esteban', 'Ocon', 'Haas', '#9C9FA2'],
  ['STR', 'Lance', 'Stroll', 'Aston Martin', '#229971'], ['LAW', 'Liam', 'Lawson', 'Racing Bulls', '#6C98FF'],
  ['LIN', 'Arvid', 'Lindblad', 'Racing Bulls', '#6C98FF'], ['BOR', 'Gabriel', 'Bortoleto', 'Audi', '#01C00E'],
  ['COL', 'Franco', 'Colapinto', 'Alpine', '#00A1E8'], ['HAD', 'Isack', 'Hadjar', 'Red Bull Racing', '#4781D7'],
  ['PER', 'Sergio', 'Perez', 'Cadillac', '#AAAAAA'], ['BOT', 'Valtteri', 'Bottas', 'Cadillac', '#AAAAAA']];
const f1Url = tla => 'https://media.formula1.com/sim/' + tla + '.png';

/* Photos factices (jamais de vraies images dans le depot) : une tete et des epaules aux couleurs de l'ecurie. */
function f1Portraits(){
  for(const [tla, , , , col] of F1_PILOTES){
    const w = 90, h = 90, rgba = new Uint8ClampedArray(w * h * 4), c = [1, 3, 5].map(i => parseInt(col.substr(i, 2), 16));
    for(let y = 0; y < h; y++) for(let x = 0; x < w; x++){
      const o = (y * w + x) * 4, head = Math.hypot(x - 45, y - 34) < 20, sh = y > 62 && Math.hypot((x - 45) / 1.7, y - 100) < 38;
      const hel = head && y < 30;
      if(head || sh){ const k = hel ? c : (head ? [226, 178, 140] : c); rgba.set([k[0], k[1], k[2], 255], o); }
    }
    live.logos.poser(f1Url(tla), { w, h, rgba });
  }
}

function f1Drivers(ordre, st){
  return ordre.map((tla, i) => {
    const p = F1_PILOTES.find(x => x[0] === tla);
    return { tla, number:String(i + 1), first:p[1], last:p[2], team:p[3], color:p[4], pos:i + 1, status:(st && st[tla]) || '', headshot:f1Url(tla) };
  });
}
const F1_ORDRE = F1_PILOTES.map(p => p[0]);
const f1Match = (extra, ordre, st) => Object.assign({
  meeting:'Abu Dhabi Grand Prix', session:'Race', session_type:'Race', status:'live', track:'CLEAR',
  lap:23, total_laps:58, favorite:'VER', drivers:f1Drivers(ordre || F1_ORDRE, st)
}, extra);

const F1_TYPES = ['board', 'overtake', 'flag_yellow', 'flag_vsc', 'flag_sc', 'flag_red', 'flag_green', 'podium', 'pole'];
/* Trames d'un cas F1 : n images reparties sur la duree de la scene (ou 18 s pour le tableau). */
function cadresF1(W, H, type, n){
  const f1 = require(path.join(__dirname, '..', 'wled-hub', 'live', 'f1.js'));
  const s = live.create(W, H, 'f1'), trames = [];
  const avance = sec => { let b; for(let i = 0; i < Math.round(sec * 20); i++) b = s.step(0.05); return b; };
  const echantillon = D => { let t = 0; for(let k = 0; k < n; k++){ const cible = D * (k + 0.5) / n; trames.push(Float32Array.from(avance(cible - t))); t = cible; } };
  const apres = F1_ORDRE.slice(); [apres[2], apres[3]] = [apres[3], apres[2]];
  if(type === 'pole'){
    const q = { session:'Qualifying', session_type:'Qualifying' };
    s.update({ match:f1Match(q) }); avance(2);
    s.update({ match:f1Match(Object.assign({ status:'finished' }, q), apres) }); avance(0.1);
    echantillon(f1.EV.pole.D); return trames;
  }
  s.update({ match:f1Match(type === 'flag_green' ? { track:'SC' } : {}) }); avance(2);
  if(type === 'board'){ echantillon(14); return trames; }
  if(type === 'overtake'){
    s.update({ match:f1Match({}, apres) }); avance(3.2); s.update({ match:f1Match({}, apres) }); avance(0.1);
    echantillon(f1.EV.overtake.D); return trames;
  }
  if(type === 'podium'){
    const o = ['PIA', 'NOR', 'VER'].concat(F1_ORDRE.filter(t => !['PIA', 'NOR', 'VER'].includes(t)));
    s.update({ match:f1Match({ status:'finished', lap:58 }, o) }); avance(0.1);
    echantillon(f1.EV.finish.D + 1); return trames;
  }
  const flag = { flag_yellow:'YELLOW', flag_vsc:'VSC', flag_sc:'SC', flag_red:'RED', flag_green:'CLEAR' }[type];
  if(flag === 'CLEAR') s.update({ match:f1Match({ track:'CLEAR' }) });
  else s.update({ match:f1Match({ track:flag }) });
  avance(0.1);
  echantillon(6); return trames;
}

/* ═══ JEU SUR UN HUB ══════════════════════════════════════════════════ */
function poster(base, panel, corps){
  return new Promise((ok, ko) => {
    const u = new URL('/api/panel/' + panel + '/live', base), data = JSON.stringify(corps);
    const req = http.request(u, { method:'POST', headers:{ 'Content-Type':'application/json', 'Content-Length':Buffer.byteLength(data) } },
      res => { let b = ''; res.on('data', c => b += c); res.on('end', () => res.statusCode === 200 ? ok(b) : ko(new Error('HTTP ' + res.statusCode + ' ' + b))); });
    req.on('error', ko); req.end(data);
  });
}

async function jouer(base, panel, vitesse){
  console.log('  Match simule vers %s (panneau %s), vitesse x%s', base, panel, vitesse);
  await poster(base, panel, { sport:'rugby', match:MATCH });
  let t0 = 0;
  for(const [t, ev, score] of SCRIPT){
    await new Promise(r => setTimeout(r, (t - t0) * 1000 / vitesse)); t0 = t;
    await poster(base, panel, { event:Object.assign({}, ev, { score_home:score[0], score_away:score[1] }) });
    console.log('  %s s : %s %s -> %s-%s', String(t).padStart(3), ev.type, ev.side || '', score[0], score[1]);
  }
}

/* ═══ CLI ═════════════════════════════════════════════════════════════ */
(async () => {
  const a = {};
  for(let i = 2; i < process.argv.length; i++){
    if(!process.argv[i].startsWith('--')) continue;
    const k = process.argv[i].slice(2), n = process.argv[i + 1];
    if(n && !n.startsWith('--')){ a[k] = n; i++; } else a[k] = true;
  }
  if(a.hub){
    if(!a.panel){ console.error('  --panel <id> obligatoire avec --hub'); process.exit(1); }
    return jouer(a.hub, a.panel, parseFloat(a.speed) || 1);
  }
  if(!a.sheet){
    console.log('  Usage : --sheet <fichier.png> [--type try|all] [--size 128x64] [--side home|away] [--logos]');
    console.log('          --sport f1 --type board|overtake|flag_sc|flag_vsc|flag_yellow|flag_red|flag_green|podium|pole|all [--cols 2] [--frames 8] [--px 3]');
    console.log('          --hub <url> --panel <id> [--speed 4]');
    return;
  }
  if(a.sport === 'f1'){
    const [W, H] = String(a.size || '256x64').split('x').map(Number);
    if(!(W >= 8 && H >= 8)) throw new Error('--size attendu sous la forme 256x64');
    const types = a.type === 'all' || !a.type ? F1_TYPES : [a.type];
    for(const t of types) if(!F1_TYPES.includes(t)) throw new Error('type F1 inconnu : ' + t + ' (' + F1_TYPES.join(', ') + ')');
    f1Portraits();
    const cols = parseInt(a.cols, 10) || (W >= 192 ? 2 : 4), n = parseInt(a.frames, 10) || 8;
    const px = parseInt(a.px, 10) || Math.max(1, Math.min(16, Math.floor(420 / W)));
    const trames = types.flatMap(t => cadresF1(W, H, t, n));
    fs.writeFileSync(a.sheet, planche(W, H, trames, px, cols));
    console.log('  %d images de %dx%d (pixel x%d) -> %s', trames.length, W, H, px, a.sheet);
    return;
  }
  const [W, H] = String(a.size || '128x64').split('x').map(Number);
  if(!(W >= 8 && H >= 8)) throw new Error('--size attendu sous la forme 128x64');
  if(a.logos) await attendreLogos();
  const types = a.type === 'all' || !a.type ? ['try', 'penalty_goal', 'yellow_card', 'half_time'] : [a.type];
  for(const t of types) if(!rugby.EV[t]) throw new Error('type inconnu : ' + t + ' (' + Object.keys(rugby.EV).join(', ') + ')');
  const side = a.side || 'home';
  const px = Math.max(1, Math.min(16, Math.floor(420 / W)));
  const trames = types.flatMap(t => cadres(W, H, t, side));
  fs.writeFileSync(a.sheet, planche(W, H, trames, px));
  console.log('  %d images de %dx%d (pixel x%d) -> %s', trames.length, W, H, px, a.sheet);
})().catch(e => { console.error('  ' + e.message); process.exit(1); });
