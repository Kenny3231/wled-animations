/* ═══════════════════════════════════════════════════════════════════════
   media.js — video, GIF, WebP, PNG... -> images RGBA, par ffmpeg
   Realise par domo-lab31 - Kenny3231

   Un seul chemin pour tous les formats. Les delais viennent du filtre
   showinfo (pts_time de chaque image) : un GIF garde ses delais exacts,
   une video sa cadence, sauf si on impose des images/s.

   Frontiere de confiance : le fichier vient de l'utilisateur ou de
   Giphy. ffmpeg tourne sans shell, limite aux protocoles file et pipe
   (une playlist piegee ne peut pas aller sur le reseau ; elle pourrait
   encore designer un autre fichier video local), avec une duree et une
   sortie bornees.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const { spawn, spawnSync } = require('child_process');

const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const IMAGES_MAX = 600;
const OCTETS_MAX = 256 * 1024 * 1024;      // sortie RGBA gardee en memoire
const DELAI_MAX_S = 120;

let dispo = null;
function ffmpegDispo(){
  if(dispo === null) dispo = spawnSync(FFMPEG, ['-version'], { stdio: 'ignore', timeout: 5000 }).status === 0;
  return dispo;
}

const nombre = (v, a, b, d) => { const n = Number(v); return v !== '' && v != null && Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : d; };

/** Options d'import lues dans la requete, toutes bornees. */
function optionsImport(o){
  return {
    fps:   o.fps   ? nombre(o.fps, 1, 60, null) : null,
    debut: o.debut ? nombre(o.debut, 0, 86400, 0) : 0,
    duree: o.duree ? nombre(o.duree, 0.1, 600, null) : null,
    max:   Math.round(nombre(o.max, 8, 1024, 512))
  };
}

/** Decode `fichier` ; resout { meta, pixels } au format binaire « images » (RGBA). */
function decoder(fichier, o){
  o = optionsImport(o || {});
  if(!ffmpegDispo()) return Promise.reject(new Error('ffmpeg introuvable : l\'installer ou utiliser l\'image Docker'));
  const filtres = [
    o.fps ? `fps=${o.fps}` : null,
    // plus grand cote ramene a max, sans jamais agrandir ; « area » = moyenne par surface
    `scale='min(iw,${o.max})':'min(ih,${o.max})':force_original_aspect_ratio=decrease:flags=area`,
    'format=rgba', 'showinfo'
  ].filter(Boolean).join(',');
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'info', '-protocol_whitelist', 'file,pipe',
    ...(o.debut ? ['-ss', String(o.debut)] : []), '-i', fichier, ...(o.duree ? ['-t', String(o.duree)] : []),
    '-an', '-sn', '-dn', '-vf', filtres, '-fps_mode', o.fps ? 'cfr' : 'passthrough',
    '-frames:v', String(IMAGES_MAX), '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'];

  return new Promise((ok, ko) => {
    const p = spawn(FFMPEG, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const morceaux = []; let octets = 0, tronque = false, err = '';
    const minuteur = setTimeout(() => { tronque = true; p.kill('SIGKILL'); }, DELAI_MAX_S * 1000);
    p.stdout.on('data', c => {
      if(octets + c.length > OCTETS_MAX){ tronque = true; p.kill('SIGKILL'); return; }
      morceaux.push(c); octets += c.length;
    });
    p.stderr.on('data', c => { err += c; if(err.length > 4e6) err = err.slice(-2e6); });
    p.on('error', e => { clearTimeout(minuteur); ko(e); });
    p.on('close', code => {
      clearTimeout(minuteur);
      const infos = [...err.matchAll(/\bn:\s*(\d+).*?pts_time:\s*([-\d.]+)(?:.*?duration_time:\s*([\d.]+))?.*?\bs:(\d+)x(\d+)/g)];
      if(!infos.length){
        const ligne = err.split('\n').map(l => l.trim()).filter(l => /error|invalid|no such|not supported/i.test(l)).pop();
        return ko(new Error('fichier illisible' + (ligne ? ' : ' + ligne.slice(0, 160) : code ? ` (ffmpeg ${code})` : '')));
      }
      const w = +infos[0][4], h = +infos[0][5], taille = w * h * 4;
      const pixels = Buffer.concat(morceaux);
      const n = Math.min(infos.length, Math.floor(pixels.length / taille));
      if(!n) return ko(new Error('aucune image decodee'));
      const t = infos.slice(0, n).map(m => +m[2]), duree = infos.slice(0, n).map(m => +m[3] || 0);
      // Delai d'une image = sa duree (duration_time), sinon l'ecart avec la
      // suivante. Un delai nul ou de 10 ms vaut 100 ms, comme dans les
      // navigateurs (beaucoup de GIF comptent dessus).
      const delays = t.map((v, i) => {
        let d = duree[i] ? duree[i] * 1000 : i + 1 < t.length ? (t[i + 1] - v) * 1000 : n > 1 ? (t[i] - t[i - 1]) * 1000 : 100;
        if(o.fps) d = 1000 / o.fps;
        return d <= 10 ? 100 : Math.round(Math.min(d, 10000));
      });
      ok({ meta: { w, h, n, channels: 4, delays, tronque: tronque || infos.length >= IMAGES_MAX }, pixels: pixels.subarray(0, n * taille) });
    });
  });
}

/** { meta, pixels } -> Buffer du format binaire « images ». */
function binaire(meta, pixels){
  const tete = Buffer.from(JSON.stringify(meta), 'utf8'), n = Buffer.alloc(4);
  n.writeUInt32LE(tete.length, 0);
  return Buffer.concat([n, tete, pixels]);
}

/** Buffer du format binaire -> { meta, pixels }, en-tete borne. */
function lireBinaire(buf){
  if(buf.length < 4) throw new Error('corps vide');
  const n = buf.readUInt32LE(0);
  if(n > 1e6 || 4 + n > buf.length) throw new Error('en-tete invalide');
  let meta;
  try { meta = JSON.parse(buf.toString('utf8', 4, 4 + n)); } catch(e){ throw new Error('en-tete JSON invalide'); }
  return { meta, pixels: buf.subarray(4 + n) };
}

module.exports = { ffmpegDispo, decoder, binaire, lireBinaire, optionsImport };
