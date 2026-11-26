/* ═══════════════════════════════════════════════════════════════════════
   dalles.js — lecture en boucle d'une suite d'images vers des dalles
   Realise par domo-lab31 - Kenny3231

   Deux protocoles, repris des outils du depot. Copies ici parce que
   ddp-studio charge tous les packs et que hub.js demarre le hub des qu'on
   les require ; le studio reste ainsi autonome dans son conteneur.
     ddp   firmware ESP32 HUB75 — tools/ddp-studio/server.js
           trame entiere y*W+x, PUSH sur le dernier paquet, gamma applique ici
     wled  WLED temps reel DNRGB (port 21324) — wled-hub/hub.js
           pixels dans l'ordre physique des LED (serpentin...), 480 par trame
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const dgram = require('dgram');

/* ═══ VALIDATION ══════════════════════════════════════════════════════
   Le serveur emet de l'UDP la ou on lui dit : IPv4 privees seulement.  */
const IP_PRIVEE = /^(10\.\d{1,3}|172\.(1[6-9]|2\d|3[01])|192\.168|169\.254|127\.\d{1,3})\.\d{1,3}\.\d{1,3}$/;
const nombre = (v, a, b, d) => { const n = Number(v); return v !== '' && v != null && Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : d; };

function cible(o){
  const host = String(o.host || '').trim();
  if(!IP_PRIVEE.test(host) || host.split('.').some(x => +x > 255)) throw new Error('adresse IP privee attendue (ex. 192.168.1.50)');
  const protocole = o.protocole === 'wled' ? 'wled' : 'ddp';
  const port = Math.round(nombre(o.port, 1, 65535, protocole === 'wled' ? 21324 : 4048));
  return { host, port, protocole, cle: host + ':' + port };
}

/* ═══ DDP ═════════════════════════════════════════════════════════════ */
const DDP_MAX = 1440;      // 480 pixels : 1450 octets avec l'en-tete, sous la MTU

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

/* ═══ WLED ════════════════════════════════════════════════════════════ */
const MAPPINGS = ['serpentine-h', 'serpentine-v', 'lignes-h', 'lignes-v'];

/** Index logique y*W+x -> index de LED physique. */
function carteLED(W, H, mapping, flipX, flipY){
  const mode = MAPPINGS.includes(mapping) ? mapping : 'serpentine-h';
  const serp = mode.startsWith('serpentine'), rows = mode.endsWith('-h');
  const lut = new Int32Array(W * H);
  for(let y = 0; y < H; y++) for(let x = 0; x < W; x++){
    const px = flipX ? W - 1 - x : x, py = flipY ? H - 1 - y : y;
    lut[y * W + x] = rows ? py * W + ((serp && py % 2) ? W - 1 - px : px)
                          : px * H + ((serp && px % 2) ? H - 1 - py : py);
  }
  return lut;
}

/** Trame physique -> trames DNRGB de 480 LED : [4, delai s, debut u16 BE, RGB...]. */
function paquetsDNRGB(phys, delaiS){
  const out = [], n = phys.length / 3;
  for(let start = 0; start < n; start += 480){
    const cnt = Math.min(480, n - start), p = Buffer.alloc(4 + cnt * 3);
    p[0] = 4; p[1] = delaiS; p.writeUInt16BE(start, 2);
    phys.copy(p, 4, start * 3, (start + cnt) * 3);
    out.push(p);
  }
  return out;
}

/* WLED garde son propre effet tant que « priorite au direct » (lor) est
   active : il recoit nos images (live: true) mais ne les montre pas.
   Envoyer, c'est vouloir voir : on la coupe. Sans WLED, la requete
   echoue en silence.                                                    */
function reprendreWLED(f){
  fetch(`http://${f.host}/json/state`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: '{"lor":0}', signal: AbortSignal.timeout(1500) }).catch(() => {});
  // Une dalle reglee a la mauvaise taille donne des images decalees et repliees : on le signale.
  fetch(`http://${f.host}/json/info`, { signal: AbortSignal.timeout(1500) }).then(r => r.json()).then(j => {
    const m = j && j.leds && j.leds.matrix;
    if(m && (m.w !== f.w || m.h !== f.h)) f.avertissement = `la dalle annonce ${m.w}×${m.h}, la lecture est en ${f.w}×${f.h}`;
  }).catch(() => {});
}

/* ═══ FLUX : une lecture par dalle (ip:port) ══════════════════════════ */
const flux = new Map();
const maintenant = () => Number(process.hrtime.bigint() / 1000000n);

/** Pause courte et precise entre deux rafales : setTimeout ne descend pas sous la ms. */
function pause(us){ const fin = process.hrtime.bigint() + BigInt(Math.round(us * 1000)); while(process.hrtime.bigint() < fin); }

/** meta : en-tete du format binaire (w, h, n, channels 3, delays) + cible et reglages. */
function jouer(meta, pixels){
  const c = cible(meta);
  const W = meta.w | 0, H = meta.h | 0, n = meta.n | 0;
  if(!(W >= 1 && W <= 1024 && H >= 1 && H <= 512)) throw new Error('taille de dalle invalide');
  if(c.protocole === 'wled' && W * H > 65535) throw new Error('WLED : 65 535 LED au plus (index DNRGB sur 16 bits)');
  if(!flux.has(c.cle) && flux.size >= 16) throw new Error('16 dalles en lecture au plus : en arreter une');
  if(meta.channels !== 3 || !(n >= 1) || pixels.length !== W * H * 3 * n) throw new Error('images RGB attendues a la taille de la dalle');
  // Une seule lecture par dalle : deux flux vers la meme IP (DDP + WLED, deux ports) se melangent sur les LED.
  for(const g of [...flux.values()]) if(g.host === c.host) arreter(g.cle, false);

  const gamma = nombre(meta.gamma, 1, 3, c.protocole === 'ddp' ? 2.2 : 1);
  const lut = new Uint8Array(256);
  for(let i = 0; i < 256; i++) lut[i] = Math.round(Math.pow(i / 255, gamma) * 255);
  const carte = c.protocole === 'wled' ? carteLED(W, H, meta.mapping, !!meta.flipX, !!meta.flipY) : null;
  const delais = Array.from({ length: n }, (_, i) => nombre((meta.delays || [])[i], 10, 10000, 100));
  // WLED reprend son effet si rien n'arrive pendant ce delai : plus long que l'image la plus longue
  const maintienS = Math.min(255, Math.ceil(Math.max(...delais) / 1000) + 1);

  const f = { ...c, w: W, h: H, n, etiquette: String(meta.etiquette || '').slice(0, 60),
    lumiere: nombre(meta.lumiere, 0, 1, 1), images: 0, erreurs: 0, debut: Date.now(), seq: 0,
    rafale: Math.round(nombre(meta.rafale, 0, 64, 6)), pauseUs: nombre(meta.pauseUs, 0, 3000, 300),
    sock: dgram.createSocket('udp4'), pret: false, fini: false, timer: null };
  // Dalle eteinte : un socket connecte recoit ECONNREFUSED ; sans ce
  // gestionnaire l'erreur arreterait tout le serveur.
  reprendreWLED(f);                                // IP deja verifiee privee par cible()
  f.sock.on('error', () => {
    f.erreurs++;
    if(!f.pret && !f.fini){ arreter(c.cle, false); try { f.sock.close(); } catch(e){} }   // connect() rate : pas de dalle fantome
  });

  const trame = Buffer.alloc(W * H * 3);
  f.envoyer = src => {
    const k = f.lumiere;
    if(carte) for(let p = 0; p < W * H; p++){
      const o = carte[p] * 3, s = p * 3;
      trame[o] = lut[src[s] * k | 0]; trame[o + 1] = lut[src[s + 1] * k | 0]; trame[o + 2] = lut[src[s + 2] * k | 0];
    }
    else for(let j = 0; j < trame.length; j++) trame[j] = lut[src[j] * k | 0];
    const paquets = carte ? paquetsDNRGB(trame, maintienS) : paquetsDDP(trame, f.seq = f.seq % 15 + 1);
    paquets.forEach((pk, j) => {
      if(j && f.rafale && j % f.rafale === 0 && f.pauseUs) pause(f.pauseUs);
      f.sock.send(pk, err => { if(err) f.erreurs++; });
    });
  };
  const image = i => pixels.subarray(i * W * H * 3, (i + 1) * W * H * 3);
  f.noir = () => f.envoyer(Buffer.alloc(W * H * 3));

  /* Echeances absolues : sous Windows le minuteur avance par pas de
     ~15,6 ms, un setTimeout(delai) par image ralentirait l'animation. */
  let t0, i = 0, echeance = 0;
  const suivante = () => {
    if(f.fini) return;
    try { f.envoyer(image(i)); f.images++; } catch(e){ f.erreurs++; }
    echeance += delais[i];
    i = (i + 1) % n;
    let attente = t0 + echeance - maintenant();
    if(attente < -1000){ t0 = maintenant(); echeance = 0; attente = 0; }   // trop en retard : on repart
    f.timer = setTimeout(suivante, Math.max(0, attente));
  };
  f.sock.connect(c.port, c.host, () => {
    if(f.fini) return f.sock.close();
    f.pret = true; t0 = maintenant();
    suivante();
  });
  flux.set(c.cle, f);
  return f;
}

function arreter(cle, noir){
  const f = flux.get(cle);
  if(!f) return false;
  f.fini = true;
  clearTimeout(f.timer);
  flux.delete(cle);
  if(!f.pret) return true;                         // connect() pas abouti : il fermera le socket
  if(noir) try { f.noir(); } catch(e){}            // le firmware HUB75 garderait sa derniere image
  setTimeout(() => { try { f.sock.close(); } catch(e){} }, 200);
  return true;
}

function lumiere(o){ const f = flux.get(cible(o).cle); if(f) f.lumiere = nombre(o.lumiere, 0, 1, f.lumiere); }
function toutArreter(){ for(const cle of [...flux.keys()]) arreter(cle, true); }

function etat(){
  return [...flux.values()].map(f => ({ cle: f.cle, host: f.host, port: f.port, protocole: f.protocole, w: f.w, h: f.h, n: f.n,
    etiquette: f.etiquette, avertissement: f.avertissement || '', lumiere: f.lumiere, images: f.images, erreurs: f.erreurs, secondes: Math.round((Date.now() - f.debut) / 1000) }));
}

module.exports = { cible, paquetsDDP, carteLED, paquetsDNRGB, jouer, arreter, lumiere, toutArreter, etat, DDP_MAX };
