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
const web    = require('./lib/web');

const args = process.argv.slice(2);
const arg  = k => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : undefined; };
let sea = null;
try { sea = require('node:sea'); if(!sea.isSea()) sea = null; } catch(e){ sea = null; }
// Application (fenetre a elle) : l'executable par defaut, ou --app ; --serveur garde le serveur seul.
const APP = args.includes('--app') || (!!sea && !args.includes('--serveur'));
// port fixe en application : l'origine de la page (et ce que le navigateur y garde) ne change pas
const PORT = +(arg('port') || process.env.PORT || (APP ? 8095 : 8091));
const HOST = args.includes('--lan') ? '0.0.0.0' : (process.env.HOST || '127.0.0.1');
// executable : donnees a cote de lui, d'ou qu'on le lance (cles, dalles, bibliotheque)
const DATA = path.resolve(process.env.DATA_DIR || path.join(sea ? path.dirname(process.execPath) : process.cwd(), 'data'));
const BIBLIO = path.join(DATA, 'bibliotheque');
const REGLAGES = path.join(DATA, 'reglages.json');
const DALLES = path.join(DATA, 'dalles.json');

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

/* ═══ DALLES ENREGISTREES ═════════════════════════════════════════════
   Gardees sur disque (DATA/dalles.json) : elles survivent a un autre
   navigateur ou a un cache vide. Champ par champ, borne et nettoye.    */
const MAPPINGS = ['serpentine-h', 'serpentine-v', 'lignes-h', 'lignes-v'];
const entre = (v, a, b, d) => Number.isFinite(+v) ? Math.min(b, Math.max(a, +v)) : d;
function nettoyerDalles(o){
  const liste = Array.isArray(o && o.dalles) ? o.dalles.slice(0, 32) : [];
  const dalles2 = liste.map(d => {
    const c = dalles.cible({ host: d && d.host, port: d && d.port, protocole: d && d.proto });   // IP privee, sinon erreur
    return { nom: String(d.nom || c.host).slice(0, 40), host: c.host, port: c.port, proto: c.protocole,
      w: Math.round(entre(d.w, 1, 1024, 128)), h: Math.round(entre(d.h, 1, 1024, 64)),
      mapping: MAPPINGS.includes(d.mapping) ? d.mapping : 'serpentine-h', flipX: !!d.flipX, flipY: !!d.flipY,
      gamma: entre(d.gamma, 1, 3, 2.2), lum: Math.round(entre(d.lum, 1, 100, 60)) };
  });
  return { dalles: dalles2, active: Math.round(entre(o && o.active, 0, Math.max(0, dalles2.length - 1), 0)) };
}
function lireDalles(){ try { return nettoyerDalles(JSON.parse(fs.readFileSync(DALLES, 'utf8'))); } catch(e){ return { dalles: [], active: 0, vide: true }; } }

/* ═══ GIPHY ═══════════════════════════════════════════════════════════
   Recherche par l'API, telechargement par identifiant depuis *.giphy.com.
   Les liens des autres sites passent par lib/web.js, qui refuse toute
   adresse locale ou privee (SSRF).                                     */
async function giphy(chemin, params){
  const cle = reglage('giphyKey');
  if(!cle) throw new Error('cle Giphy absente (Reglages)');
  const u = new URL('https://api.giphy.com/v1/' + chemin);
  for(const [k, v] of Object.entries({ api_key: cle, ...params })) u.searchParams.set(k, v);
  const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if(!r.ok) throw new Error('Giphy : ' + ((j.meta && j.meta.msg) || 'erreur ' + r.status));
  return j;
}
const resume = g => {
  const p = (g.images && (g.images.fixed_width_small || g.images.fixed_width)) || {}, o = (g.images && g.images.original) || {};
  return { id: g.id, titre: g.title || '', apercu: p.webp || p.url || '', w: +o.width || 0, h: +o.height || 0, page: g.url || '' };
};
const TYPES_GIPHY = ['gifs', 'stickers', 'clips'];
async function telechargerGiphy(id, type){
  if(!/^[A-Za-z0-9]{1,64}$/.test(String(id || ''))) throw new Error('identifiant Giphy invalide');
  const j = await giphy('gifs/' + id, {});
  const o = (j.data && j.data.images && j.data.images.original) || {};
  // mp4 d'abord : couleurs pleines, pas de palette de 256 couleurs ;
  // sauf les stickers, dont le mp4 perd la transparence
  const url = new URL((type === 'stickers' ? o.url || o.mp4 : o.mp4 || o.url) || 'about:blank');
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
    if(p === '/api/dalles/config') return repondre(res, 200, lireDalles());
    if(p === '/api/giphy/recherche'){
      const offset = String(Math.max(0, Math.min(4999, q.offset | 0)));
      const type = TYPES_GIPHY.includes(q.type) ? q.type : 'gifs';
      // les clips n'ont pas de tendances : sans mot-cle, on cherche « trending »
      const requete = q.q || type === 'clips' ? giphy(type + '/search', { q: String(q.q || 'trending').slice(0, 50), limit: '24', offset, rating: 'pg-13' })
                                              : giphy(type + '/trending', { limit: '24', offset, rating: 'pg-13' });
      const j = await requete.catch(e => {
        throw type === 'clips' ? new Error('Giphy refuse les clips pour cette cle : leur acces se demande a Giphy (clips@giphy.com). '
          + 'Un lien giphy.com/clips/... colle dans « Depuis un lien » fonctionne sans cela.') : e;
      });
      return repondre(res, 200, { resultats: (j.data || []).map(resume).filter(r => r.apercu), total: (j.pagination && j.pagination.total_count) || 0 });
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
      if(o.type === 'clips'){                       // video du clip : par sa page giphy.com
        const page = web.urlOk(o.page);
        if(!/(^|\.)giphy\.com$/.test(page.hostname)) throw new Error('page de clip Giphy attendue');
        const t = await web.telecharger(page.href, 100 * MO);
        return repondre(res, 200, await decoderTampon(t.corps, o, 'giphy-clip-' + String(o.id).slice(0, 64)), BINAIRE);
      }
      return repondre(res, 200, await decoderTampon(await telechargerGiphy(o.id, o.type), o, 'giphy-' + o.id), BINAIRE);
    }
    case '/api/url/import': {
      const o = await lireJSON(req, 8192);
      const id = web.idGiphy(o.url), sticker = /\/stickers\//.test(String(o.url));
      // lien Giphy (sauf clip) : par l'API si la cle est la (mp4 plein couleurs), sinon comme un autre site
      if(id && reglage('giphyKey') && !/\/clips\//.test(String(o.url)))
        return repondre(res, 200, await decoderTampon(await telechargerGiphy(id, sticker ? 'stickers' : 'gifs'), o, 'giphy-' + id), BINAIRE);
      const t = await web.telecharger(o.url, 100 * MO);
      return repondre(res, 200, await decoderTampon(t.corps, o, t.nom), BINAIRE);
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
    case '/api/dalles/config': {
      const c = nettoyerDalles(await lireJSON(req, 65536));
      fs.mkdirSync(DATA, { recursive: true });
      fs.writeFileSync(DALLES, JSON.stringify(c, null, 2), { mode: 0o600 });
      return repondre(res, 200, c);
    }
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

if(require.main === module && APP){
  const fin = () => { dalles.toutArreter(); setTimeout(() => process.exit(0), 300); };
  const fenetre = () => {
    const f = require('./lib/fenetre').ouvrir(`http://127.0.0.1:${PORT}/`, path.join(DATA, 'fenetre'));
    if(f){ f.on('exit', fin); f.on('error', fin); }               // fenetre fermee : le studio s'arrete
  };
  // deja lance (double-clic de trop) : on ouvre juste une fenetre de plus sur lui
  serveur.once('error', e => { if(e.code === 'EADDRINUSE') fenetre(); else throw e; });
  serveur.listen(PORT, '127.0.0.1', fenetre);
  process.on('SIGINT', fin); process.on('SIGTERM', fin);
} else if(require.main === module){
  serveur.listen(PORT, HOST, () => {
    console.log(`\n  Studio GIF : http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}` + (HOST === '0.0.0.0' ? '  (ouvert au reseau local)' : ''));
    console.log(`  donnees : ${DATA}`);
    if(!media.ffmpegDispo()) console.log('  ATTENTION : ffmpeg introuvable, l\'import ne marchera pas');
    console.log('');
  });
  const fin = () => { dalles.toutArreter(); setTimeout(() => process.exit(0), 300); };
  process.on('SIGINT', fin); process.on('SIGTERM', fin);
}

module.exports = { hoteOk, nomGif, nettoyerDalles };
