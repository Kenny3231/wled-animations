/* ═══════════════════════════════════════════════════════════════════════
   web.js — telechargement d'une animation depuis un lien (Tenor, Imgur,
   un .gif direct...)
   Realise par domo-lab31 - Kenny3231

   Le serveur va chercher l'URL donnee : sans garde-fou, n'importe quelle
   page du reseau local deviendrait lisible (SSRF). D'ou :
     - http/https seulement, ports 80/443 et 1024+ ;
     - chaque adresse resolue doit etre publique, verifiee DANS la
       resolution (option lookup) : l'adresse controlee est celle utilisee,
       pas de rebinding DNS entre la verification et la connexion ;
     - redirections suivies a la main, 3 au plus, chacune reverifiee ;
     - taille et duree bornees ;
     - page HTML : on y prend og:video / og:image, un seul niveau.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const dns = require('dns');
const net = require('net');
const http = require('http');
const https = require('https');

/** true si l'IP (v4 ou v6) est routable sur Internet. */
function ipPublique(ip){
  let a = String(ip || '').toLowerCase();
  const m4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);        // IPv4 dans IPv6
  if(m4) a = m4[1];
  if(net.isIPv4(a)){
    const [x, y] = a.split('.').map(Number);
    return !(x === 0 || x === 10 || x === 127 || x >= 224 ||
      (x === 100 && y >= 64 && y <= 127) ||                   // CGNAT
      (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31) ||
      (x === 192 && y === 168) || (x === 192 && y === 0) || (x === 198 && (y === 18 || y === 19)));
  }
  if(net.isIPv6(a)){
    if(a.startsWith('::') || a.startsWith('64:ff9b:') || a.startsWith('2002:')) return false;   // ::/96 compatible IPv4, NAT64, 6to4
    return !/^(f[c-d]|fe[89a-f]|ff)/.test(a);                // ULA, lien local, site local, multicast
  }
  return false;
}

/** Resolution qui refuse toute adresse non publique (passee a http.get). */
function lookupSur(hote, opts, rappel){
  dns.lookup(hote, { ...opts, all: true }, (err, adresses) => {
    if(err) return rappel(err);
    const bonne = adresses.find(x => ipPublique(x.address));
    if(!bonne || adresses.some(x => !ipPublique(x.address))) return rappel(Object.assign(new Error('adresse locale ou privee refusee'), { code: 403 }));
    if(opts && opts.all) return rappel(null, [bonne]);
    rappel(null, bonne.address, bonne.family);
  });
}

function urlOk(s){
  let u;
  try { u = new URL(String(s || '').trim()); } catch(e){ throw new Error('lien invalide'); }
  if(u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('lien http ou https attendu');
  if(u.username || u.password) throw new Error('lien avec identifiants refuse');
  const port = +u.port;
  if(port && port !== 80 && port !== 443 && port < 1024) throw new Error('port refuse');
  const h = u.hostname.replace(/^\[|\]$/g, '');
  if(net.isIP(h) && !ipPublique(h)) throw Object.assign(new Error('adresse locale ou privee refusee'), { code: 403 });
  if(!net.isIP(h) && (!h.includes('.') || /\.(local|lan|home|internal|localdomain|arpa)$/i.test(h) || /^localhost$/i.test(h)))
    throw Object.assign(new Error('nom de machine locale refuse'), { code: 403 });
  return u;
}

/** Une requete GET, sans suivre les redirections. */
function obtenir(u, max){
  return new Promise((ok0, ko0) => {
    const lib = u.protocol === 'https:' ? https : http;
    const minuterie = setTimeout(() => req.destroy(new Error('telechargement trop long')), 90000);
    const ok = v => { clearTimeout(minuterie); ok0(v); }, ko = e => { clearTimeout(minuterie); ko0(e); };
    const req = lib.get(u, { lookup: lookupSur, timeout: 20000,
      headers: { 'User-Agent': 'Mozilla/5.0 (studio-gif)', 'Accept': 'video/mp4,image/gif,image/webp,image/*,text/html;q=0.8,*/*;q=0.5' } }, res => {
      if(res.statusCode >= 300 && res.statusCode < 400 && res.headers.location){
        res.resume();
        // hors de l'executeur de la Promise : une exception ici ferait tomber le serveur
        try { return ok({ redirection: new URL(res.headers.location, u) }); } catch(e){ return ko(new Error('redirection invalide')); }
      }
      if(res.statusCode !== 200){ res.resume(); return ko(new Error('le site a repondu ' + res.statusCode)); }
      if(+res.headers['content-length'] > max){ res.destroy(); return ko(Object.assign(new Error('fichier trop gros'), { code: 413 })); }
      const morceaux = []; let n = 0;
      res.on('data', c => { n += c.length; if(n > max){ res.destroy(); ko(Object.assign(new Error('fichier trop gros'), { code: 413 })); } else morceaux.push(c); });
      res.on('end', () => ok({ type: String(res.headers['content-type'] || ''), corps: Buffer.concat(morceaux), url: u }));
      res.on('error', ko);
    });
    req.on('timeout', () => req.destroy(new Error('le site ne repond pas')));
    req.on('error', ko);
  });
}

async function suivre(u, max){
  for(let i = 0; i <= 3; i++){
    const r = await obtenir(u, max);
    if(!r.redirection) return r;
    u = urlOk(r.redirection.href);
  }
  throw new Error('trop de redirections');
}

/** Media annonce par une page (balises og:/twitter:), video d'abord. */
function mediaDePage(html, base){
  const metas = {};
  for(const m of html.matchAll(/<meta\s[^>]*>/gi)){
    const t = m[0], cle = /(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(t), val = /content\s*=\s*["']([^"']+)["']/i.exec(t);
    if(cle && val && !metas[cle[1].toLowerCase()]) metas[cle[1].toLowerCase()] = val[1].replace(/&amp;/g, '&');
  }
  for(const k of ['og:video:secure_url', 'og:video:url', 'og:video', 'twitter:player:stream', 'og:image:secure_url', 'og:image', 'twitter:image']){
    if(metas[k]) try { return new URL(metas[k], base); } catch(e){}
  }
  return null;
}

/** Identifiant Giphy dans un lien giphy.com/gifs/nom-ID ou media*.giphy.com/media/ID/... */
function idGiphy(s){
  let u; try { u = new URL(String(s || '').trim()); } catch(e){ return null; }
  if(!/(^|\.)giphy\.com$/i.test(u.hostname)) return null;
  const m = /\/media\/(?:v\d+\.[^/]+\/)?([A-Za-z0-9]+)\//.exec(u.pathname) || /\/(?:gifs|stickers|clips|embed)\/(?:[^/]*-)?([A-Za-z0-9]+)\/?$/.exec(u.pathname);
  return m ? m[1] : null;
}

/** Telecharge l'animation d'un lien : { corps, nom }. */
async function telecharger(lien, max){
  let r = await suivre(urlOk(lien), max);
  if(/text\/html|application\/xhtml/i.test(r.type)){
    const media = mediaDePage(r.corps.toString('utf8', 0, Math.min(r.corps.length, 2 * 1024 * 1024)), r.url);
    if(!media) throw new Error('aucune animation trouvee sur cette page : copier le lien de l\'image elle-meme');
    r = await suivre(urlOk(media.href), max);
    if(/text\/html/i.test(r.type)) throw new Error('la page ne donne pas d\'animation directe');
  }
  // listes de lecture (HLS, concat) : ffmpeg y suivrait des chemins locaux
  if(/^\s*(#EXTM3U|ffconcat)/i.test(r.corps.toString('latin1', 0, 64))) throw new Error('liste de lecture refusee : lien vers la video elle-meme attendu');
  let nom = 'lien';
  try { nom = decodeURIComponent(r.url.pathname.split('/').pop() || 'lien').replace(/\.[a-z0-9]+$/i, '').slice(0, 60) || 'lien'; } catch(e){}
  return { corps: r.corps, nom: r.url.hostname.replace(/^(www|media\d*|i)\./, '') + '-' + nom };
}

module.exports = { ipPublique, urlOk, lookupSur, mediaDePage, idGiphy, telecharger };
