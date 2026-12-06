/* ═══════════════════════════════════════════════════════════════════════
   logos.js — logos d'equipes : telechargement, cache, reduction en pixels
   Realise par domo-lab31 - Kenny3231

   Les logos ne sont JAMAIS dans le depot (depot public, blasons proteges) :
   le hub les telecharge au premier match, a l'adresse que lui donne
   Home Assistant, et les garde dans son dossier de donnees.

   L'adresse vient d'une requete HTTP du reseau local : on ne la suit donc
   pas aveuglement. https seulement, hotes de la liste blanche, pas de
   redirection, taille bornee. Sans cela, le hub servirait de relais pour
   atteindre n'importe quelle machine depuis le reseau local (SSRF).
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const https  = require('https');
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const { decodePNG } = require(path.join(__dirname, '..', 'lametric.js'));

// ESPN (logos rugby hors Top 14), LNR (logos officiels du Top 14), F1 (photos des pilotes).
const HOTES      = new Set(['a.espncdn.com', 'cdn.lnr.fr', 'media.formula1.com']);
const TAILLE_MAX = 1024 * 1024;
const DELAI      = 8000;
const RETENTER   = 60 * 1000;     // un echec n'est retente qu'apres une minute
const MEMOIRE_MAX = 64;
const SOURCE_MAX  = 128;      // cote maximal garde en memoire apres decodage

const DOSSIER = fs.existsSync('/data') ? '/data/logos' : path.join(__dirname, '..', 'logos');

/** Ajoute des hotes autorises (option logo_hosts du hub hors add-on). */
function autoriser(liste){ for(const h of liste || []) HOTES.add(String(h).toLowerCase()); }

/** URL acceptable, ou null. */
function valider(url){
  let u; try { u = new URL(String(url)); } catch(e){ return null; }
  if(u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return null;
  return HOTES.has(u.hostname.toLowerCase()) ? u.href : null;
}

const memoire = new Map();   // url -> { img, etat:'charge'|'ok'|'echec', apres }

function telecharger(url){
  return new Promise((ok, ko) => {
    const req = https.get(url, { timeout:DELAI, headers:{ 'User-Agent':'wled-hub' } }, res => {
      if(res.statusCode !== 200){ res.resume(); return ko(new Error('HTTP ' + res.statusCode)); }
      const morceaux = []; let recu = 0;
      res.on('data', c => {
        recu += c.length;
        if(recu > TAILLE_MAX){ res.destroy(); return ko(new Error('logo trop gros')); }
        morceaux.push(c);
      });
      res.on('end', () => ok(Buffer.concat(morceaux)));
      res.on('error', ko);
    });
    req.on('timeout', () => req.destroy(new Error('delai depasse')));
    req.on('error', ko);
  });
}

function fichier(url){
  return path.join(DOSSIER, crypto.createHash('sha1').update(url).digest('hex') + '.png');
}

async function charger(url){
  const f = fichier(url);
  let buf, enCache = true;
  try { buf = fs.readFileSync(f); }
  catch(e){ buf = await telecharger(url); enCache = false; }
  // Les blasons LNR font jusqu'a 2000 px de haut : on decode large (~20 Mo au pire), puis on
  // ne garde qu'une reduction de 128 px (assez pour 64 lignes, 60 Ko en memoire).
  let p;
  try { p = decodePNG(buf, { pixels:3000 * 3000, inflate:40 * 1024 * 1024 }); }
  catch(e){ if(enCache) try { fs.unlinkSync(f); } catch(e2){} throw e; }   // fichier en cache abime : on le retelechargera
  if(!enCache) try {   // on ne met en cache qu'un PNG lisible, ecrit d'un bloc
    fs.mkdirSync(DOSSIER, { recursive:true }); fs.writeFileSync(f + '.tmp', buf); fs.renameSync(f + '.tmp', f);
  } catch(e2){ /* cache facultatif */ }
  const img = { w:p.w, h:p.h, rgba:p.frames[0].rgba };
  return img.w > SOURCE_MAX || img.h > SOURCE_MAX ? fit(img, SOURCE_MAX, SOURCE_MAX) : img;
}

/**
 * Le logo decode, ou null s'il n'est pas (encore) la. Le premier appel
 * lance le telechargement en arriere-plan : la scene dessine un ecusson
 * de repli en attendant, puis le vrai logo apparait tout seul.
 */
function get(url){
  const u = valider(url);
  if(!u) return null;
  let e = memoire.get(u);
  if(e && e.etat === 'ok') return e.img;
  if(e && (e.etat === 'charge' || Date.now() < e.apres)) return null;
  if(!e && memoire.size >= MEMOIRE_MAX) memoire.delete(memoire.keys().next().value);
  e = { img:null, etat:'charge', apres:0 };
  memoire.set(u, e);
  charger(u).then(img => { e.img = img; e.etat = 'ok'; })
    .catch(err => {
      e.etat = 'echec'; e.apres = Date.now() + RETENTER;
      console.warn('[live] logo %s : %s', new URL(u).pathname, err.message);
    });
  return null;
}

/** Image deja decodee, pour les tests et l'outil de simulation. */
function poser(url, img){ memoire.set(url, { img, etat:'ok', apres:0 }); }

/**
 * Reduit `img` pour tenir dans bw x bh, proportions gardees. Moyenne par
 * surface, alpha pondere : un contour fin ne disparait pas et les bords
 * transparents ne salissent pas les couleurs.
 */
function fit(img, bw, bh){
  const key = bw + 'x' + bh;
  img.fits = img.fits || {};
  if(img.fits[key]) return img.fits[key];
  const s  = Math.min(bw / img.w, bh / img.h);
  const tw = Math.max(1, Math.round(img.w * s)), th = Math.max(1, Math.round(img.h * s));
  const sx = img.w / tw, sy = img.h / th;
  const out = new Uint8ClampedArray(tw * th * 4);
  for(let ty = 0; ty < th; ty++) for(let tx = 0; tx < tw; tx++){
    let r = 0, g = 0, b = 0, a = 0, poids = 0;
    const y0 = ty * sy, y1 = y0 + sy, x0 = tx * sx, x1 = x0 + sx;
    for(let y = Math.floor(y0); y < Math.min(img.h, Math.ceil(y1)); y++){
      const wy = Math.min(y1, y + 1) - Math.max(y0, y);
      for(let x = Math.floor(x0); x < Math.min(img.w, Math.ceil(x1)); x++){
        const w = wy * (Math.min(x1, x + 1) - Math.max(x0, x));
        const o = (y * img.w + x) * 4, al = img.rgba[o + 3] / 255;
        r += img.rgba[o] * al * w; g += img.rgba[o+1] * al * w; b += img.rgba[o+2] * al * w;
        a += al * w; poids += w;
      }
    }
    const o = (ty * tw + tx) * 4;
    if(a > 0){ out[o] = r / a; out[o+1] = g / a; out[o+2] = b / a; }
    out[o + 3] = poids ? a / poids * 255 : 0;
  }
  return (img.fits[key] = { w:tw, h:th, rgba:out });
}

module.exports = { autoriser, valider, get, poser, fit };
