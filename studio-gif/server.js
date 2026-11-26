#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════
   Studio GIF — serveur local : page, import ffmpeg, Giphy, IA, dalles
   Realise par domo-lab31 - Kenny3231

     node server.js               http://127.0.0.1:8091
     node server.js --lan         aussi depuis le reseau local
     options : --port 8091 ; env HOST, PORT, DATA_DIR, cles (README)

   Le contrat HTTP est decrit dans README.md.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const http = require('http');
const fs   = require('fs');
const os   = require('os');
const net  = require('net');
const path = require('path');
const crypto = require('crypto');
const media  = require('./lib/media');
const dalles = require('./lib/dalles');

const args = process.argv.slice(2);
const arg  = k => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : undefined; };
const PORT = +(arg('port') || process.env.PORT || 8091);
const HOST = args.includes('--lan') ? '0.0.0.0' : (process.env.HOST || '127.0.0.1');
const DATA = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
const BIBLIO = path.join(DATA, 'bibliotheque');
const REGLAGES = path.join(DATA, 'reglages.json');

/* ═══ FICHIERS DE LA PAGE ═════════════════════════════════════════════
   Liste fermee : rien d'autre n'est servi. Dans l'executable autonome
   (Node SEA), ils sont embarques comme assets.                          */
const STATIQUES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/ops.js': ['ops.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/vendor/gifenc.esm.js': ['vendor/gifenc.esm.js', 'text/javascript; charset=utf-8']
};
let sea = null;
try { sea = require('node:sea'); if(!sea.isSea()) sea = null; } catch(e){ sea = null; }
const statique = nom => sea ? Buffer.from(sea.getAsset(nom)) : fs.readFileSync(path.join(__dirname, 'public', nom));

/* ═══ REGLAGES ════════════════════════════════════════════════════════
   Cles saisies dans la page > variables d'environnement. Ecrites dans
   DATA, jamais renvoyees au navigateur.                                */
const CHAMPS = { giphyKey: 'GIPHY_API_KEY', anthropicKey: 'ANTHROPIC_API_KEY', geminiKey: 'GEMINI_API_KEY',
                 claudeModel: 'CLAUDE_MODEL', geminiModel: 'GEMINI_MODEL' };
const DEFAUTS = { claudeModel: 'claude-opus-5-5', geminiModel: 'gemini-nano-banana-2.1' };
let reglages = {};
try { reglages = JSON.parse(fs.readFileSync(REGLAGES, 'utf8')); } catch(e){ reglages = {}; }
const reglage = k => reglages[k] || process.env[CHAMPS[k]] || DEFAUTS[k] || '';
function config(){
  return { ffmpeg: media.ffmpegDispo(), giphy: !!reglage('giphyKey'), claude: !!reglage('anthropicKey'), gemini: !!reglage('geminiKey'),
           claudeModel: reglage('claudeModel'), geminiModel: reglage('geminiModel') };
}
function ecrireReglages(o){
  for(const k of Object.keys(CHAMPS)){
    if(typeof o[k] !== 'string') continue;
    const v = o[k].trim().slice(0, 300);
    if(v) reglages[k] = v; else delete reglages[k];
  }
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(REGLAGES, JSON.stringify(reglages, null, 2), { mode: 0o600 });
}

/* ═══ GIPHY ═══════════════════════════════════════════════════════════
   Recherche par l'API, telechargement par identifiant uniquement, et
   seulement depuis *.giphy.com : pas d'URL libre, qui ouvrirait le
   reseau local (SSRF) a n'importe quelle page.                        */
async function giphy(chemin, params){
  const cle = reglage('giphyKey');
  if(!cle) throw new Error('cle Giphy absente (Reglages)');
  const u = new URL('https://api.giphy.com/v1/gifs/' + chemin);
  for(const [k, v] of Object.entries({ api_key: cle, ...params })) u.searchParams.set(k, v);
  const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if(!r.ok) throw new Error('Giphy : ' + ((j.meta && j.meta.msg) || 'erreur ' + r.status));
  return j;
}
const resume = g => {
  const p = (g.images && (g.images.fixed_width_small || g.images.fixed_width)) || {}, o = (g.images && g.images.original) || {};
  return { id: g.id, titre: g.title || '', apercu: p.webp || p.url || '', w: +o.width || 0, h: +o.height || 0 };
};
async function telechargerGiphy(id){
  if(!/^[A-Za-z0-9]{1,64}$/.test(String(id || ''))) throw new Error('identifiant Giphy invalide');
  const j = await giphy(id, {});
  const o = (j.data && j.data.images && j.data.images.original) || {};
  // mp4 d'abord : couleurs pleines, pas de palette de 256 couleurs
  const url = new URL(o.mp4 || o.url || 'about:blank');
  if(url.protocol !== 'https:' || !/(^|\.)giphy\.com$/.test(url.hostname)) throw new Error('media Giphy introuvable');
  const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(60000) });
  if(!r.ok) throw new Error('telechargement Giphy : ' + r.status);
  return await lireFlux(r.body, 100 * 1024 * 1024);
}
async function lireFlux(corps, max){
  const morceaux = []; let n = 0;
  for await (const c of corps){ n += c.length; if(n > max) throw new Error('fichier trop gros'); morceaux.push(Buffer.from(c)); }
  return Buffer.concat(morceaux);
}

/* ═══ IMPORT ══════════════════════════════════════════════════════════ */
/* Un decodage a la fois : chacun peut tenir ~1 Go en memoire (fichier,
   sortie RGBA, reponse) ; plusieurs en parallele feraient tomber le
   conteneur ou le PC.                                                  */
let decodageEnCours = false;
async function decoderTampon(buf, opts, nom){
  if(decodageEnCours) throw Object.assign(new Error('un import est deja en cours, reessayer dans un instant'), { code: 429 });
  decodageEnCours = true;
  const tmp = path.join(os.tmpdir(), 'studio-gif-' + crypto.randomBytes(8).toString('hex'));
  try {
    fs.writeFileSync(tmp, buf);
    const { meta, pixels } = await media.decoder(tmp, opts);
    return media.binaire({ ...meta, nom }, pixels);
  } finally { decodageEnCours = false; fs.rm(tmp, { force: true }, () => {}); }
}

/* ═══ BIBLIOTHEQUE ════════════════════════════════════════════════════ */
function nomGif(n){
  // accents retires (« été » -> « ete ») plutot que remplaces : deux noms differents ne s'ecrasent pas
  const base = path.basename(String(n || '')).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\.gif$/i, '').replace(/[^\w\- .]/g, '_').replace(/^[.\s]+/, '').slice(0, 80).trim();
  if(!base) throw new Error('nom de fichier invalide');
  return base + '.gif';
}
function bibliotheque(){
  fs.mkdirSync(BIBLIO, { recursive: true });
  return fs.readdirSync(BIBLIO).filter(f => f.endsWith('.gif') && nomGif(f) === f).map(nom => {
    const s = fs.statSync(path.join(BIBLIO, nom));
    return { nom, octets: s.size, date: s.mtime.toISOString() };
  }).sort((a, b) => b.date.localeCompare(a.date));
}

/* ═══ HTTP ════════════════════════════════════════════════════════════
   En-tete Host : IP, noms sans point et domaines locaux seulement (un
   domaine exterieur pointe sur cette machine — DNS rebinding — est
   refuse). Ecriture : en-tete X-Studio obligatoire ; un autre site ne
   peut pas l'ajouter sans pre-verification CORS, jamais accordee.      */
const LOCAL = /\.(local|lan|home|home\.arpa|internal|localdomain)$/;
function hoteOk(host){
  if(!host) return false;
  let nom = String(host).toLowerCase();
  nom = nom.startsWith('[') ? nom.slice(1, nom.indexOf(']')) : nom.replace(/:\d+$/, '');
  return net.isIP(nom) > 0 || !nom.includes('.') || LOCAL.test(nom);
}

const ENTETES = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob: https://*.giphy.com; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
};
function repondre(res, code, corps, type, extra){
  res.writeHead(code, { ...ENTETES, 'Content-Type': type || 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...(extra || {}) });
  res.end(typeof corps === 'string' || Buffer.isBuffer(corps) ? corps : JSON.stringify(corps));
}
function lireCorps(req, max){
  const trop = () => Object.assign(new Error(`fichier trop gros (${Math.round(max / 1048576)} Mo au plus)`), { code: 413 });
  if(+req.headers['content-length'] > max){ req.resume(); return Promise.reject(trop()); }
  return new Promise((ok, ko) => {
    let n = 0, depasse = false; const morceaux = [];
    // Au-dela du maximum, le reste est lu et jete : couper la connexion
    // empecherait le 413 d'arriver (le navigateur verrait « Failed to fetch »).
    req.on('data', c => { if(depasse) return; n += c.length; if(n > max){ depasse = true; morceaux.length = 0; ko(trop()); } else morceaux.push(c); });
    req.on('end', () => { if(!depasse) ok(Buffer.concat(morceaux)); });
    req.on('error', ko);
  });
}
async function lireJSON(req, max){
  if(!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw Object.assign(new Error('JSON attendu'), { code: 415 });
  const buf = await lireCorps(req, max);
  try { return JSON.parse(buf.toString('utf8') || '{}'); } catch(e){ throw new Error('JSON invalide'); }
}
async function lireBinaire(req, max){
  if(!/^application\/octet-stream\b/i.test(req.headers['content-type'] || '')) throw Object.assign(new Error('application/octet-stream attendu'), { code: 415 });
  return lireCorps(req, max);
}
const MO = 1024 * 1024;
const BINAIRE = 'application/octet-stream';

async function router(req, res){
  const u = new URL(req.url, 'http://x'), p = u.pathname, q = Object.fromEntries(u.searchParams);
  const m = /^\/api\/bibliotheque\/([^/]+?)(\/images)?$/.exec(p);

  if(req.method === 'GET'){
    if(STATIQUES[p]) return repondre(res, 200, statique(STATIQUES[p][0]), STATIQUES[p][1]);
    if(p === '/api/config') return repondre(res, 200, config());
    if(p === '/api/dalles') return repondre(res, 200, dalles.etat());
    if(p === '/api/giphy/recherche'){
      const offset = String(Math.max(0, Math.min(4999, q.offset | 0)));
      const j = q.q ? await giphy('search', { q: String(q.q).slice(0, 50), limit: '24', offset, rating: 'pg-13' })
                    : await giphy('trending', { limit: '24', offset, rating: 'pg-13' });
      return repondre(res, 200, { resultats: (j.data || []).map(resume), total: (j.pagination && j.pagination.total_count) || 0 });
    }
    if(p === '/api/bibliotheque') return repondre(res, 200, bibliotheque());
    if(m){
      const nom = nomGif(decodeURIComponent(m[1])), f = path.join(BIBLIO, nom);
      if(!fs.existsSync(f)) return repondre(res, 404, { erreur: 'introuvable' });
      if(m[2]) return repondre(res, 200, await decoderTampon(fs.readFileSync(f), { max: 1024 }, nom), BINAIRE);
      return repondre(res, 200, fs.readFileSync(f), 'image/gif', { 'Content-Disposition': `attachment; filename="${nom}"` });
    }
    return repondre(res, 404, { erreur: 'introuvable' });
  }

  if(req.method !== 'POST' && req.method !== 'DELETE') return repondre(res, 405, { erreur: 'methode refusee' });
  if(req.headers['x-studio'] !== '1') return repondre(res, 403, { erreur: 'en-tete X-Studio manquant' });

  if(req.method === 'DELETE'){
    if(!m || m[2]) return repondre(res, 404, { erreur: 'introuvable' });
    fs.rmSync(path.join(BIBLIO, nomGif(decodeURIComponent(m[1]))), { force: true });
    return repondre(res, 200, { ok: true });
  }

  switch(p){
    case '/api/config': ecrireReglages(await lireJSON(req, 16384)); return repondre(res, 200, config());
    case '/api/import': {
      const buf = await lireBinaire(req, 300 * MO);
      let nom = 'import'; try { nom = decodeURIComponent(req.headers['x-nom'] || 'import').slice(0, 120); } catch(e){}
      return repondre(res, 200, await decoderTampon(buf, q, nom), BINAIRE);
    }
    case '/api/giphy/import': {
      const o = await lireJSON(req, 4096);
      return repondre(res, 200, await decoderTampon(await telechargerGiphy(o.id), o, 'giphy-' + o.id), BINAIRE);
    }
    case '/api/ia/claude': {
      const o = await lireJSON(req, 20 * MO);
      return repondre(res, 200, await require('./lib/ia').claude(reglage('anthropicKey'), reglage('claudeModel'), o));
    }
    case '/api/ia/gemini': {
      const o = await lireJSON(req, 20 * MO);
      return repondre(res, 200, await require('./lib/ia').gemini(reglage('geminiKey'), reglage('geminiModel'), o));
    }
    case '/api/dalles/jouer': {
      const { meta, pixels } = media.lireBinaire(await lireBinaire(req, 128 * MO));
      dalles.jouer(meta, Buffer.from(pixels));
      return repondre(res, 200, dalles.etat());
    }
    case '/api/dalles/arreter': dalles.arreter(dalles.cible(await lireJSON(req, 4096)).cle, true); return repondre(res, 200, dalles.etat());
    case '/api/dalles/lumiere': dalles.lumiere(await lireJSON(req, 4096)); return repondre(res, 200, dalles.etat());
    case '/api/bibliotheque': {
      const nom = nomGif(q.nom), buf = await lireBinaire(req, 64 * MO);
      if(buf.toString('ascii', 0, 3) !== 'GIF') throw new Error('ce n\'est pas un GIF');
      fs.mkdirSync(BIBLIO, { recursive: true });
      fs.writeFileSync(path.join(BIBLIO, nom), buf);
      return repondre(res, 200, { nom });
    }
  }
  return repondre(res, 404, { erreur: 'introuvable' });
}

const serveur = http.createServer(async (req, res) => {
  if(!hoteOk(req.headers.host)) return repondre(res, 403, { erreur: 'hote refuse' });
  try { await router(req, res); }
  catch(e){
    if(!res.headersSent) repondre(res, e.code >= 400 && e.code < 600 ? e.code : 400, { erreur: e.message });
    else res.destroy();
  }
});

if(require.main === module){
  serveur.listen(PORT, HOST, () => {
    console.log(`\n  Studio GIF : http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}` + (HOST === '0.0.0.0' ? '  (ouvert au reseau local)' : ''));
    console.log(`  donnees : ${DATA}`);
    if(!media.ffmpegDispo()) console.log('  ATTENTION : ffmpeg introuvable, l\'import ne marchera pas');
    console.log('');
  });
  const fin = () => { dalles.toutArreter(); setTimeout(() => process.exit(0), 300); };
  process.on('SIGINT', fin); process.on('SIGTERM', fin);
}

module.exports = { hoteOk, nomGif };
