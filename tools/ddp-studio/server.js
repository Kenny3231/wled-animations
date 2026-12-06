#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════
   ddp-studio — petit site local qui envoie les animations vers une dalle
   en DDP (UDP 4048), pour le firmware ESP32 HUB75 sans WLED.
   Realise par domo-lab31 - Kenny3231

   Un navigateur ne sait pas emettre de l'UDP : ce serveur sert la page,
   calcule les images avec le moteur du pack (le meme fichier que la
   galerie et les GIF) et les pousse en DDP vers l'IP de la dalle.

     node tools/ddp-studio/server.js            page sur http://127.0.0.1:8090
     node tools/ddp-studio/server.js --lan      page accessible depuis le reseau
     options : --port 8090

   Contrat du firmware (lu dans son code) :
     - une trame logique fixe de la taille de la dalle (256x64), pixel
       y*W+x, ligne par ligne depuis le haut-gauche, RGB 8 bits ;
     - affichage au drapeau PUSH, mis sur le dernier paquet ;
     - le firmware ne vide pas sa trame : on envoie toujours l'image entiere ;
     - aucun gamma cote carte : il est applique ici ;
     - file de reception non mesuree : les paquets partent en rafales
       espacees, reglables dans la page.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const http  = require('http');
const dgram = require('dgram');
const fs    = require('fs');
const os    = require('os');
const path  = require('path');
const { retireesDuPack } = require('../../scripts/retirees');
const { decodeGIF } = require('../../wled-hub/lametric');

const ROOT  = path.join(__dirname, '..', '..');
const PACKS = path.join(ROOT, 'packs');

/* ═══ DDP ═════════════════════════════════════════════════════════════
   En-tete de 10 octets : drapeaux (0x40 = version 1, 0x01 = PUSH),
   sequence sur 4 bits, type (0x0B = RGB 8 bits), destination (1),
   offset en octets sur 32 bits, longueur sur 16 bits, big-endian.     */
const DDP_MAX = 1440;      // 480 pixels : 1450 octets avec l'en-tete, sous la MTU

/** Decoupe une trame en paquets DDP ; PUSH sur le dernier seulement. */
function paquetsDDP(trame, seq){
  const out = [];
  for(let off = 0; off < trame.length; off += DDP_MAX){
    const n = Math.min(DDP_MAX, trame.length - off);
    const p = Buffer.alloc(10 + n);
    p[0] = 0x40 | (off + n >= trame.length ? 0x01 : 0);
    p[1] = seq & 0x0f;
    p[2] = 0x0b;
    p[3] = 1;
    p.writeUInt32BE(off, 4);
    p.writeUInt16BE(n, 8);
    trame.copy(p, 10, off, off + n);
    out.push(p);
  }
  return out;
}

/* ═══ COMPOSITION ═════════════════════════════════════════════════════
   Le firmware ne connait que la taille de sa dalle. Une animation plus
   petite y est agrandie au plus grand facteur entier qui tient (32x8 ->
   x8 sur une 256x64), puis placee : a gauche, au centre, a droite, ou
   repetee sur toute la largeur.                                         */
const PLACEMENTS = ['centre', 'gauche', 'droite', 'repete'];
const clamp8 = v => v < 0 ? 0 : v > 255 ? 255 : v | 0;

function composeur(L, PW, PH, placement, gamma){
  const k  = Math.max(1, Math.min(Math.floor(PW / L.W), Math.floor(PH / L.H)));
  const w  = Math.min(PW, L.W * k), h = Math.min(PH, L.H * k);
  const oy = (PH - h) >> 1;
  const xs = placement === 'gauche' ? [0]
           : placement === 'droite' ? [PW - w]
           : placement === 'repete' ? Array.from({ length: Math.max(1, Math.floor(PW / w)) }, (_, i) => i * w)
           : [(PW - w) >> 1];
  const lut = new Uint8Array(256);
  for(let i = 0; i < 256; i++) lut[i] = Math.round(Math.pow(i / 255, gamma) * 255);
  const trame = Buffer.alloc(PW * PH * 3);
  return function(buf, bright){
    trame.fill(0);
    for(let y = 0; y < h; y++){
      const sy = Math.floor(y / k);
      for(let x = 0; x < w; x++){
        const s = (sy * L.W + Math.floor(x / k)) * 3;
        const r = lut[clamp8(buf[s] * bright)], g = lut[clamp8(buf[s + 1] * bright)], b = lut[clamp8(buf[s + 2] * bright)];
        for(const ox of xs){
          const o = ((oy + y) * PW + ox + x) * 3;
          trame[o] = r; trame[o + 1] = g; trame[o + 2] = b;
        }
      }
    }
    return trame;
  };
}

/* ═══ PACKS ═══════════════════════════════════════════════════════════ */
const packs = {};
for(const d of fs.readdirSync(PACKS, { withFileTypes: true })){
  if(!d.isDirectory() || !/^\d+x\d+$/.test(d.name)) continue;
  const dir = path.join(PACKS, d.name), file = path.join(dir, 'wled-animations.js');
  if(!fs.existsSync(file)) continue;
  const L = require(file);
  const retirees = new Set(retireesDuPack(dir, L.ANIMS).ids);
  const cats = JSON.parse(fs.readFileSync(path.join(dir, 'categories.json'), 'utf8')).categories;
  packs[d.name] = { L, file, retirees, cats };
}

function catalogue(){
  return Object.entries(packs)
    .sort((a, b) => a[1].L.W * a[1].L.H - b[1].L.W * b[1].L.H)
    .map(([geo, p]) => ({
      geo, W: p.L.W, H: p.L.H,
      categories: p.cats.map(c => ({ id: c.id, name: c.name, animations: c.animations.filter(id => !p.retirees.has(id)) })),
      animations: p.L.ANIMS.filter(a => !p.retirees.has(a.id)).map(a => ({
        id: a.id, name: a.name, tag: a.tag, desc: a.desc, opt: a.opt || null, texte: a.id === 'message'
      }))
    }));
}

/* ═══ FLUX : une emission par dalle (ip:port) ════════════════════════
   Un socket CONNECTE par dalle : send() sans adresse part tout de suite.
   Avec une adresse, Node la resout d'abord en differe, et les 35 paquets
   partaient d'un bloc apres toutes les pauses (mesure : 3 a 11 us
   d'ecart). Connecte, la pause tombe vraiment entre deux rafales.        */
const flux = new Map();

/** Pause courte et precise : setTimeout ne descend pas sous la milliseconde. */
function pause(us){ const fin = process.hrtime.bigint() + BigInt(Math.round(us * 1000)); while(process.hrtime.bigint() < fin); }

function emetteur(f){
  return trame => {
    f.seq = f.seq % 15 + 1;                       // 1..15 : 0 voudrait dire « sans sequence »
    paquetsDDP(trame, f.seq).forEach((pk, i) => {
      if(i && f.rafale && i % f.rafale === 0 && f.pauseUs) pause(f.pauseUs);
      f.sock.send(pk, err => { if(err) f.erreurs++; });
    });
  };
}

function demarrer(c){
  arreter(c.cle, false);
  const p = packs[c.geo];
  const f = { ...c, inst: p.L.createInstance(c.id, c.opts), compose: composeur(p.L, c.PW, c.PH, c.placement, c.gamma),
              seq: 0, images: 0, erreurs: 0, debut: Date.now(), dernier: process.hrtime.bigint(),
              sock: dgram.createSocket('udp4'), pret: false, fini: false };
  // Dalle eteinte : sous Linux un socket connecte recoit ECONNREFUSED. Sans
  // ce gestionnaire, l'erreur non traitee arreterait tout le serveur.
  f.sock.on('error', () => { f.erreurs++; });
  f.envoyer = emetteur(f);
  /* Echeances absolues plutot que setInterval : sous Windows le minuteur
     avance par pas de ~15,6 ms, et 30 img/s demandees en donnaient 20.
     Ici chaque image vise debut + n x periode, le retard se rattrape. */
  const periode = 1e9 / f.fps;
  let t0, n = 0;
  const image = () => {
    if(f.fini) return;
    const now = process.hrtime.bigint();
    const dt = Math.min(0.1, Number(now - f.dernier) / 1e9);   // temps reel, pas un pas fixe
    f.dernier = now;
    try { f.envoyer(f.compose(f.inst.step(dt), f.bright)); f.images++; }
    catch(e){ console.error('[ddp] %s : %s', f.id, e.message); arreter(f.cle, false); return; }
    n++;
    let ecart = Number(t0 - process.hrtime.bigint()) + n * periode;
    if(ecart < -periode * 3){ n = Math.ceil(Number(process.hrtime.bigint() - t0) / periode); ecart = 0; }   // trop en retard : on repart
    f.timer = setTimeout(image, Math.max(0, ecart / 1e6));
  };
  f.sock.connect(f.port, f.host, () => {
    if(f.fini) return f.sock.close();
    f.pret = true; t0 = process.hrtime.bigint(); f.dernier = t0;
    image();
  });
  flux.set(c.cle, f);
  console.log('[ddp] %s -> %s:%d (%s, %d img/s)', c.id, c.host, c.port, c.geo, c.fps);
}

function arreter(cle, noir){
  const f = flux.get(cle);
  if(!f) return false;
  f.fini = true;
  clearTimeout(f.timer);
  flux.delete(cle);
  if(!f.pret) return true;                         // connect() pas encore abouti : il fermera le socket
  if(noir) f.envoyer(Buffer.alloc(f.PW * f.PH * 3));   // le firmware garderait sa derniere image
  setTimeout(() => { try { f.sock.close(); } catch(e){} }, 200);   // laisser partir l'image noire
  return true;
}

function etat(){
  return [...flux.values()].map(f => ({
    cle: f.cle, host: f.host, port: f.port, geo: f.geo, id: f.id, name: packs[f.geo].L.getAnim(f.id).name,
    fps: f.fps, bright: f.bright, images: f.images, erreurs: f.erreurs, secondes: Math.round((Date.now() - f.debut) / 1000)
  }));
}

/* ═══ VALIDATION ══════════════════════════════════════════════════════
   Le serveur emet de l'UDP la ou on lui dit : seules les adresses IPv4
   privees du reseau local sont acceptees, et chaque nombre est borne.  */
const IP_PRIVEE = /^(10\.\d{1,3}|172\.(1[6-9]|2\d|3[01])|192\.168|169\.254|127\.\d{1,3})\.\d{1,3}\.\d{1,3}$/;
const nombre = (v, a, b, d) => { const n = Number(v); return v !== '' && v != null && Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : d; };

function cible(o){
  const host = String(o.host || '').trim();
  if(!IP_PRIVEE.test(host) || host.split('.').some(x => +x > 255)) throw new Error('adresse IP privee attendue (ex. 192.168.1.50)');
  const port = Math.round(nombre(o.port, 1, 65535, 4048));
  return { host, port, cle: host + ':' + port };
}

function lecture(o){
  const c = cible(o);
  const p = packs[o.geo];
  if(!p) throw new Error('pack inconnu');
  const a = p.L.getAnim(String(o.id));
  if(!a || p.retirees.has(a.id)) throw new Error('animation inconnue');
  const [PW, PH] = String(o.dalle || '256x64').split('x').map(Number);
  if(!(PW >= 8 && PW <= 1024 && PH >= 8 && PH <= 512)) throw new Error('taille de dalle invalide');
  const opts = {}, src = o.opts || {};
  if(a.opt && a.opt.values.includes(String(src[a.opt.key]))) opts[a.opt.key] = String(src[a.opt.key]);
  if(a.id === 'message'){
    if(typeof src.text === 'string' && src.text.trim()) opts.text = src.text.slice(0, 200);
    if(Array.isArray(src.color) && src.color.length === 3) opts.color = src.color.map(v => nombre(v, 0, 255, 255));
  }
  return { ...c, geo: o.geo, id: a.id, opts, PW, PH,
    placement: PLACEMENTS.includes(o.placement) ? o.placement : 'centre',
    fps: Math.round(nombre(o.fps, 1, 60, 30)), bright: nombre(o.bright, 0, 1, 1),
    gamma: nombre(o.gamma, 1, 3, 2.2), rafale: Math.round(nombre(o.rafale, 0, 64, 6)),
    pauseUs: nombre(o.pauseUs, 0, 3000, 300) };
}

/* ═══ HTTP ════════════════════════════════════════════════════════════ */
const args = process.argv.slice(2);
const LAN  = args.includes('--lan');
const PORT = (i => i >= 0 ? +args[i + 1] : 8090)(args.indexOf('--port'));

/* En-tete Host : un site exterieur qui ferait pointer son domaine sur cette
   machine (DNS rebinding) enverrait son propre nom et serait refuse. */
function hotes(){
  const h = new Set(['localhost', '127.0.0.1', '[::1]']);
  if(LAN) for(const l of Object.values(os.networkInterfaces()).flat()) if(l && l.family === 'IPv4') h.add(l.address);
  return h;
}
const hoteOk = req => hotes().has(String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase());

const ENTETES = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
};
function repondre(res, code, corps, type){
  res.writeHead(code, { ...ENTETES, 'Content-Type': type || 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(typeof corps === 'string' || Buffer.isBuffer(corps) ? corps : JSON.stringify(corps));
}
function lireJSON(req){
  return new Promise((ok, ko) => {
    let n = 0; const morceaux = [];
    req.on('data', c => { n += c.length; if(n > 16384){ ko(new Error('requete trop grosse')); req.destroy(); } else morceaux.push(c); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(morceaux).toString('utf8') || '{}')); } catch(e){ ko(new Error('JSON invalide')); } });
    req.on('error', ko);
  });
}

const serveur = http.createServer(async (req, res) => {
  if(!hoteOk(req)) return repondre(res, 403, { erreur: 'hote refuse' });
  const url = req.url.split('?')[0];
  try {
    if(req.method === 'GET'){
      if(url === '/') return repondre(res, 200, fs.readFileSync(path.join(__dirname, 'index.html')), 'text/html; charset=utf-8');
      if(url === '/app.js') return repondre(res, 200, fs.readFileSync(path.join(__dirname, 'app.js')), 'text/javascript; charset=utf-8');
      if(url === '/api/packs') return repondre(res, 200, catalogue());
      if(url === '/api/etat') return repondre(res, 200, etat());
      // Moteur pour l'apercu dans la page, enveloppe pour que plusieurs
      // packs (chacun avec son W et son H) cohabitent.
      const m = /^\/moteur\/(\d+x\d+)\.js$/.exec(url);
      if(m && packs[m[1]]) return repondre(res, 200,
        `(function(){var module={exports:{}};\n${fs.readFileSync(packs[m[1]].file, 'utf8')}\n` +
        `(window.MOTEURS=window.MOTEURS||{})[${JSON.stringify(m[1])}]=module.exports;})();`, 'text/javascript; charset=utf-8');
      return repondre(res, 404, { erreur: 'introuvable' });
    }
    if(req.method === 'POST'){
      // JSON seulement : un formulaire d'un autre site ne peut pas l'envoyer
      // sans pre-verification CORS, que ce serveur n'accorde jamais.
      if(!/^application\/json\b/i.test(req.headers['content-type'] || '')) return repondre(res, 415, { erreur: 'JSON attendu' });
      const o = await lireJSON(req);
      if(url === '/api/jouer'){ demarrer(lecture(o)); return repondre(res, 200, etat()); }
      if(url === '/api/arreter'){ arreter(cible(o).cle, true); return repondre(res, 200, etat()); }
      if(url === '/api/lumiere'){
        const f = flux.get(cible(o).cle);
        if(f) f.bright = nombre(o.bright, 0, 1, f.bright);
        return repondre(res, 200, etat());
      }
      return repondre(res, 404, { erreur: 'introuvable' });
    }
    repondre(res, 405, { erreur: 'methode refusee' });
  } catch(e){
    repondre(res, 400, { erreur: e.message });
  }
});

/* ═══ FICHIER GIF ═════════════════════════════════════════════════════
   Un GIF devient un « pack » d'une seule animation, pour suivre le meme
   chemin que les autres (composition, cadence, DDP).                  */
function packGif(buf, name){
  const g = decodeGIF(buf);
  const frames = g.frames.map(f => ({ ms: f.delai,
    rgb: Buffer.from(f.rgba.filter((_, i) => i % 4 !== 3)) }));   // le transparent est deja noir
  const duree = frames.reduce((s, f) => s + f.ms, 0);
  const anim = { id: 'gif', name };
  return { retirees: new Set(), cats: [{ animations: ['gif'] }], L: {
    W: g.w, H: g.h, ANIMS: [anim], getAnim: id => id === 'gif' ? anim : null,
    createInstance: () => {
      let t = 0;
      return { step: dt => {
        t = (t + dt * 1000) % duree;
        let fin = 0;
        return frames.find(f => t < (fin += f.ms)).rgb;
      } };
    } } };
}

/* ═══ MODE CONSOLE ════════════════════════════════════════════════════
   Sans page web, pour tester vite depuis un terminal :
     node tools/ddp-studio/server.js --liste [--pack 256x64]
     node tools/ddp-studio/server.js --ip 192.168.1.50 --anim pikachu
     node tools/ddp-studio/server.js --ip 192.168.1.50 --tout --duree 8
   --tout fait defiler toutes les animations du pack, chacune --duree
   secondes. --gif fichier.gif joue un GIF a la place d'une animation : il
   doit deja tenir dans la dalle (agrandi si plus petit, jamais reduit).
   Autres reglages : --pack --dalle --port-ddp --fps --gamma
   --lumiere (0..1) --placement --texte. Ctrl+C eteint la dalle.        */
const arg = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
function modeConsole(){
  const gif = args.includes('--gif');
  if(gif){
    try {
      const fichier = arg('gif');
      if(!fichier) throw new Error('chemin manquant : --gif fichier.gif');
      const p = packGif(fs.readFileSync(fichier), path.basename(fichier));
      const dalle = arg('dalle', '256x64'), [PW, PH] = dalle.split('x').map(Number);
      if(p.L.W > PW || p.L.H > PH) throw new Error(`GIF de ${p.L.W}x${p.L.H}, plus grand que la dalle ${dalle} : le convertir a cette taille`);
      packs.gif = p;
    } catch(e){ console.error('  ' + e.message); process.exit(1); }
  }
  const geo = gif ? 'gif' : arg('pack', '256x64');
  if(!packs[geo]){ console.error(`  pack inconnu : ${geo} (packs : ${Object.keys(packs).join(', ')})`); process.exit(1); }
  const ids = catalogue().find(p => p.geo === geo).animations.map(a => a.id);
  if(args.includes('--liste')){ console.log(ids.join('\n')); return; }
  const base = { host: arg('ip'), port: arg('port-ddp', 4048), dalle: arg('dalle', '256x64'), geo,
    fps: arg('fps', 30), gamma: arg('gamma', 2.2), bright: arg('lumiere', 1), placement: arg('placement', 'centre'),
    opts: { text: arg('texte') } };
  const jouer = id => {
    demarrer(lecture({ ...base, id }));         // memes controles que la page : IP privee, bornes
    console.log(`  > ${id.padEnd(14)} ${packs[geo].L.getAnim(id).name}`);
  };
  // compose reste noire sans icone ni texte : on la saute dans le defilement
  const liste = gif ? ['gif'] : args.includes('--tout') ? ids.filter(id => id !== 'compose') : [arg('anim')];
  if(!liste[0]){ console.error('  precise --anim <id> ou --tout (ids : --liste)'); process.exit(1); }
  try { jouer(liste[0]); } catch(e){ console.error('  ' + e.message); process.exit(1); }
  console.log(`  vers ${base.host}:${base.port} — Ctrl+C pour arreter\n`);
  if(liste.length > 1){
    let i = 0;
    setInterval(() => { i = (i + 1) % liste.length; jouer(liste[i]); }, nombre(arg('duree', 8), 2, 600, 8) * 1000);
  }
}

if(require.main === module && ['--ip', '--liste', '--gif'].some(a => args.includes(a))){
  const fin = () => { for(const cle of [...flux.keys()]) arreter(cle, true); setTimeout(() => process.exit(0), 300); };
  process.on('SIGINT', fin); process.on('SIGTERM', fin);
  modeConsole();
} else if(require.main === module){
  serveur.listen(PORT, LAN ? '0.0.0.0' : '127.0.0.1', () => {
    console.log(`\n  ddp-studio : http://127.0.0.1:${PORT}` + (LAN ? '  (aussi depuis le reseau local)' : ''));
    console.log(`  packs : ${Object.keys(packs).join(', ')}\n`);
  });
  const fin = () => { for(const cle of [...flux.keys()]) arreter(cle, true); setTimeout(() => process.exit(0), 100); };
  process.on('SIGINT', fin); process.on('SIGTERM', fin);
}

module.exports = { paquetsDDP, composeur, lecture, packGif, DDP_MAX };
