#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════
   test.js — garde-fous du depot, lances par la CI avant chaque build
   Realise par domo-lab31 - Kenny3231

   Ce qui est verifie, pack par pack :
     - identifiants uniques et utilisables dans un topic MQTT
     - noms uniques : Home Assistant range les animations par nom
     - metadonnees completes (la galerie et le hub les affichent)
     - chaque animation rangee dans une et une seule categorie
     - table des durees GIF coherente avec les animations existantes
     - 20 s de rendu a 25 fps (un cycle et 2 s sur les grands packs, dont
       les animations bouclent exactement), pour chaque valeur d'option :
       aucune valeur NaN ni Infinity, aucune exception
     - hors 32x8 : chaque animation declare sa duree d'export (`clip`)
     - les animations declarees en boucle exacte reviennent a l'identique
       apres un cycle (sinon le GIF saute au raccord)
     - le moteur reste chargeable dans un navigateur (pas de require)
     - la copie embarquee dans l'add-on est identique a la source
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const fs   = require('fs');
const path = require('path');
const { retireesDuPack } = require('./retirees');

const ROOT  = path.join(__dirname, '..');
const PACKS = path.join(ROOT, 'packs');
const HUB   = path.join(ROOT, 'wled-hub', 'wled-animations.js');

let echecs = 0;
const ko = m => { echecs++; console.error('  ✗ ' + m); };
const ok = m => console.log('  ✓ ' + m);

function testerPack(geo){
  const dir  = path.join(PACKS, geo);
  const file = path.join(dir, 'wled-animations.js');
  console.log(`\n  Pack ${geo}`);

  const L = require(file);
  if(`${L.W}x${L.H}` !== geo) ko(`le moteur annonce ${L.W}x${L.H}, le dossier dit ${geo}`);

  /* identifiants */
  const ids = L.ANIMS.map(a => a.id);
  const vus = new Set();
  for(const id of ids){
    if(!/^[a-z0-9_-]+$/.test(id)) ko(`identifiant invalide : « ${id} »`);
    if(vus.has(id)) ko(`identifiant en double : ${id}`);
    vus.add(id);
  }
  ok(`${ids.length} animations, identifiants uniques`);

  /* noms : Home Assistant range les animations par nom (select MQTT et
     select de l'integration). Deux noms identiques rendent l'une des deux
     inaccessible, et MQTT rejette carrement une liste avec doublons. */
  const noms = new Map();
  for(const a of L.ANIMS){
    if(noms.has(a.name)) ko(`nom en double « ${a.name} » : ${noms.get(a.name)} et ${a.id}`);
    else noms.set(a.name, a.id);
  }
  if(noms.size === ids.length) ok('noms uniques (listes de Home Assistant)');

  /* metadonnees */
  let meta = 0;
  for(const a of L.ANIMS){
    for(const k of ['name', 'tag', 'desc', 'fx', 'speed'])
      if(typeof a[k] !== 'string' || !a[k].trim()){ ko(`${a.id} : champ « ${k} » manquant`); meta++; }
    if(!Array.isArray(a.cols) || !a.cols.length ||
       a.cols.some(c => !/^#[0-9a-f]{6}$/i.test(c[0]) || typeof c[1] !== 'string')){
      ko(`${a.id} : « cols » doit etre une liste de [#rrggbb, libelle]`); meta++;
    }
    if(typeof a.render !== 'function'){ ko(`${a.id} : pas de render()`); meta++; }
    if(a.opt && (!a.opt.key || !Array.isArray(a.opt.values) || !a.opt.values.includes(a.opt.def))){
      ko(`${a.id} : « opt » incoherent (def absent de values)`); meta++;
    }
  }
  if(!meta) ok('metadonnees completes');

  /* categories */
  const catFile = path.join(dir, 'categories.json');
  if(!fs.existsSync(catFile)) ko('categories.json manquant');
  else {
    const cats = JSON.parse(fs.readFileSync(catFile, 'utf8')).categories;
    const range = {};
    for(const c of cats){
      if(!c.id || !c.name) ko(`categorie sans id ou sans nom`);
      for(const id of c.animations){
        if(!vus.has(id)) ko(`categorie ${c.id} : animation inconnue « ${id} »`);
        (range[id] = range[id] || []).push(c.id);
      }
    }
    const orphelines = ids.filter(id => !range[id]);
    const doubles    = Object.entries(range).filter(([, v]) => v.length > 1);
    if(orphelines.length) ko(`sans categorie : ${orphelines.join(', ')}`);
    for(const [id, v] of doubles) ko(`${id} dans plusieurs categories : ${v.join(', ')}`);
    if(!orphelines.length && !doubles.length) ok(`${cats.length} categories, chaque animation rangee une fois`);
  }

  /* durees GIF — la table ne concerne que le pack 32x8 pour l'instant */
  if(geo === '32x8'){
    const { CLIPS } = require(path.join(ROOT, 'tools', 'export-gif.js'));
    let c = 0;
    for(const [id, v] of Object.entries(CLIPS)){
      if(!vus.has(id)){ ko(`CLIPS : animation inconnue « ${id} »`); c++; }
      if(!(v.seconds > 0) || typeof v.exact !== 'boolean'){ ko(`CLIPS.${id} invalide`); c++; }
    }
    if(!c) ok(`table des durees GIF coherente (${Object.keys(CLIPS).length} entrees)`);
  }

  /* durees GIF des autres packs : pas de table, chaque animation porte la sienne */
  if(geo !== '32x8'){
    const sans = L.ANIMS.filter(a => !a.clip).map(a => a.id);
    if(sans.length) ko(`sans « clip » (duree d'export GIF) : ${sans.join(', ')}`);
    else ok("chaque animation declare sa duree d'export");
  }

  /* rendu */
  const FPS = 25, dt = 1 / FPS;
  let rendu = 0;
  for(const a of L.ANIMS){
    // 20 s sur le 32x8 ; ailleurs un cycle entier plus 2 s suffit (et garde
    // le test sous la minute malgre 32 fois plus de pixels).
    const SECONDES = geo === '32x8' || !a.clip ? 20 : Math.min(20, a.clip.seconds + 2);
    const variantes = a.opt ? a.opt.values.map(v => ({ [a.opt.key]: v })) : [undefined];
    for(const opts of variantes){
      const label = a.id + (opts ? ` ${JSON.stringify(opts)}` : '');
      try {
        const inst = L.createInstance(a.id, opts);
        let bad = -1;
        for(let f = 0; f < FPS * SECONDES && bad < 0; f++){
          const buf = inst.step(dt);
          if(buf.length !== L.W * L.H * 3){ ko(`${label} : buffer redimensionne`); rendu++; break; }
          for(let i = 0; i < buf.length; i++) if(!Number.isFinite(buf[i])){ bad = f; break; }
        }
        if(bad >= 0){ ko(`${label} : valeur non finie a l'image ${bad}`); rendu++; }
      } catch(e){
        ko(`${label} : exception — ${e.message}`); rendu++;
      }
    }
  }
  if(!rendu) ok(`${geo === '32x8' ? '20 s' : 'un cycle + 2 s'} de rendu par animation et par option, aucune valeur invalide`);

  /* boucle exacte : une animation qui declare clip.exact doit revenir a
     l'identique apres un cycle, sinon son GIF saute au raccord */
  let boucle = 0, nExact = 0;
  for(const a of L.ANIMS){
    if(!a.clip) continue;
    if(!(a.clip.seconds > 0) || typeof a.clip.exact !== 'boolean'){ ko(`${a.id} : clip invalide`); boucle++; continue; }
    if(!a.clip.exact || a.init) continue;
    nExact++;
    const b1 = L.newBuf(), b2 = L.newBuf(), o = a.opt ? { [a.opt.key]: a.opt.def } : {};
    for(const t0 of [0.04, 0.52, 1.37]){
      a.render(b1, t0, 0.04, {}, o); a.render(b2, t0 + a.clip.seconds, 0.04, {}, o);
      let ecart = 0; for(let i = 0; i < b1.length; i++) ecart = Math.max(ecart, Math.abs(b1[i] - b2[i]));
      if(ecart > 0.5){ ko(`${a.id} : ne boucle pas exactement sur ${a.clip.seconds} s (écart ${ecart.toFixed(1)} à t=${t0})`); boucle++; break; }
    }
  }
  if(!boucle) ok(`${nExact} boucles exactes vérifiées image à image`);

  /* animations retirees : une faute de frappe ne bloque pas la publication
     (le fichier s'edite a la main sur GitHub), mais elle est signalee. */
  const ret = retireesDuPack(dir, L.ANIMS);
  if(ret.inconnus.length) console.warn(`  ! retirees.txt : identifiant(s) inconnu(s), ignore(s) : ${ret.inconnus.join(', ')}`);
  if(ret.ids.length >= ids.length) ko('retirees.txt retire toutes les animations');
  else ok(`${ret.ids.length} animation(s) retiree(s) du catalogue`);

  /* compatibilite navigateur */
  const src = fs.readFileSync(file, 'utf8');
  if(/\brequire\s*\(/.test(src) || /\bprocess\./.test(src))
    ko('le moteur utilise require() ou process : il ne tournera plus dans la galerie');
  else ok('moteur chargeable dans un navigateur');

  return src;
}

const packs = fs.readdirSync(PACKS, { withFileTypes: true })
  .filter(d => d.isDirectory() && /^\d+x\d+$/.test(d.name))
  .map(d => d.name);
if(!packs.includes('32x8')) ko('pack 32x8 introuvable');

const sources = {};
for(const geo of packs) sources[geo] = testerPack(geo);

/* l'add-on embarque sa propre copie du pack 32x8 */
if(fs.existsSync(HUB)){
  console.log('\n  Add-on');
  if(fs.readFileSync(HUB, 'utf8') !== sources['32x8'])
    ko('wled-hub/wled-animations.js differe de packs/32x8 — lancer « npm run sync-hub »');
  else ok('copie embarquee identique a la source');
  for(const k of ['128x64', '256x64']){
    const f = path.join(ROOT, 'wled-hub', 'packs', k, 'wled-animations.js');
    if(sources[k] !== undefined && (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== sources[k]))
      ko('wled-hub/packs/' + k + ' differe de packs/' + k + ' — lancer « npm run sync-hub »');
    else ok('pack natif ' + k + ' embarque identique');
  }
  const catHub = path.join(ROOT, 'wled-hub', 'categories.json');
  if(!fs.existsSync(catHub) || fs.readFileSync(catHub, 'utf8') !== fs.readFileSync(path.join(PACKS, '32x8', 'categories.json'), 'utf8'))
    ko('wled-hub/categories.json differe de packs/32x8 — lancer « npm run sync-hub »');
  else ok('categories embarquees identiques a la source');
  const retHub = path.join(ROOT, 'wled-hub', 'retirees.txt');
  if(!fs.existsSync(retHub) || fs.readFileSync(retHub, 'utf8') !== fs.readFileSync(path.join(PACKS, '32x8', 'retirees.txt'), 'utf8'))
    ko('wled-hub/retirees.txt differe de packs/32x8 — lancer « npm run sync-hub »');
  else ok('liste des retirees embarquee identique a la source');
}

/* l'emetteur DDP de ddp-studio : decoupage conforme au firmware HUB75 */
{
  console.log('\n  DDP (ddp-studio)');
  const { paquetsDDP, composeur, DDP_MAX } = require(path.join(ROOT, 'tools', 'ddp-studio', 'server.js'));
  const trame = Buffer.alloc(256 * 64 * 3).map((_, i) => i % 251);
  const ps = paquetsDDP(trame, 7);
  const recu = Buffer.alloc(trame.length);
  let ddp = 0;
  ps.forEach((p, i) => {
    const off = p.readUInt32BE(4), n = p.readUInt16BE(8), push = (p[0] & 1) === 1;
    if((p[0] & 0xc0) !== 0x40 || p[1] !== 7 || n > DDP_MAX || p.length !== 10 + n) ddp++;
    if(push !== (i === ps.length - 1)) ddp++;
    p.copy(recu, off, 10);
  });
  if(ps.length !== 35) ko(`256x64 : ${ps.length} paquets au lieu de 35`);
  else if(ddp || !recu.equals(trame)) ko('paquets DDP mal formes ou trame mal reconstruite');
  else ok("256x64 : 35 paquets, PUSH sur le dernier seulement, trame reconstruite a l'identique");
  // 32x8 agrandi x8 sur 256x64 : le pixel (1,0) couvre les colonnes 8 a 15 des lignes 0 a 7
  const b8 = new Float32Array(32 * 8 * 3); b8[3] = 255;
  const t8 = composeur({ W: 32, H: 8 }, 256, 64, 'centre', 1)(b8, 1);
  if(t8.length !== 49152 || t8[7 * 3] !== 0 || t8[8 * 3] !== 255 || t8[15 * 3] !== 255 || t8[16 * 3] !== 0 || t8[(7 * 256 + 8) * 3] !== 255)
    ko('composition 32x8 -> 256x64 incorrecte');
  else ok('32x8 agrandi x8 sur toute la dalle 256x64');
  // --gif : deux images de 100 ms, rouge puis verte, lues en boucle
  const { packGif } = require(path.join(ROOT, 'tools', 'ddp-studio', 'server.js'));
  const { GIFEncoder } = require('gifenc');
  const enc = GIFEncoder();
  for(const index of [0, 1]) enc.writeFrame(new Uint8Array(4).fill(index), 2, 2, { palette: [[255, 0, 0], [0, 255, 0]], delay: 100 });
  enc.finish();
  const g = packGif(Buffer.from(enc.bytes()), 'essai.gif').L, inst = g.createInstance('gif');
  const vus = [0, 0.15, 0.1].map(dt => { const b = inst.step(dt); return b.length + ':' + b[0] + ',' + b[1]; }).join(' ');
  if(g.W !== 2 || g.H !== 2 || vus !== '12:255,0 12:0,255 12:255,0') ko('lecture GIF incorrecte : ' + vus);
  else ok('GIF lu au rythme de ses delais, en boucle');
}

/* Studio GIF : redimensionnement, couleurs, plan IA, format binaire, GIF, dalles */
{
  console.log('\n  Studio GIF');
  const SG = path.join(ROOT, 'studio-gif');
  const Ops = require(path.join(SG, 'public', 'ops.js'));
  const dalles = require(path.join(SG, 'lib', 'dalles.js'));
  const { nettoyerPlan, formatProche } = require(path.join(SG, 'lib', 'ia.js'));
  const { hoteOk, nomGif, nettoyerDalles } = require(path.join(SG, 'server.js'));
  const { decodeGIF } = require(path.join(ROOT, 'wled-hub', 'lametric'));
  const plein = (w, h, c) => { const f = Ops.image(w, h); for(let i = 0; i < w * h; i++) f.data.set(c, i * 4); return f; };

  // 4x1 rouge/rouge/bleu/bleu -> 2x1 : moyenne exacte ; 2x1 -> 4x2 : plus proche voisin
  const src = plein(4, 1, [255, 0, 0, 255]); src.data.set([0, 0, 255, 255], 8); src.data.set([0, 0, 255, 255], 12);
  const red = Ops.redimensionner(src, 2, 1), dem = Ops.redimensionner(src, 3, 1), agr = Ops.redimensionner(red, 4, 2);
  if([...red.data].join() !== '255,0,0,255,0,0,255,255' || dem.data[4] !== 128 || dem.data[6] !== 128 || agr.data[4] !== 255 || agr.data[28] !== 0 || agr.data[30] !== 255)
    ko('redimensionnement par surface incorrect : ' + [...red.data] + ' / ' + [...dem.data]);
  else ok('redimensionnement : moyenne par surface en reduction, net en agrandissement');

  const carre = plein(10, 10, [200, 100, 50, 255]), cad = Ops.adapter(carre, 40, 10, { mode: 'contenir', fond: [0, 0, 0] });
  if(cad.w !== 40 || cad.data[0] !== 0 || cad.data[(15 * 4)] !== 200 || cad.data[(24 * 4)] !== 200 || cad.data[(25 * 4)] !== 0 || cad.data[(14 * 4)] !== 0) ko('adapter « contenir » 10x10 -> 40x10 incorrect');
  else ok('adapter : 10x10 centre dans 40x10, bandes noires');

  // placement libre : 4x2 a l'echelle 2 decale de 1 LED -> pixels nets, coupe a droite, fond ailleurs
  const pl = plein(4, 2, [0, 0, 0, 255]); pl.data.set([255, 0, 0, 255], 0);       // pixel (0,0) rouge
  const p8 = Ops.placer(pl, 8, 4, 2, 1, 0, { fond: [0, 0, 9] });
  const px = (f, x, y) => f.data[(y * f.w + x) * 4];
  const p8b = Ops.placer(pl, 8, 4, 0.5, 3, 1, { fond: [0, 0, 9] });
  if(px(p8, 0, 0) !== 0 || p8.data[2] !== 9 || px(p8, 1, 0) !== 255 || px(p8, 2, 1) !== 255 || px(p8, 3, 0) !== 0 || px(p8, 7, 3) !== 0
     || px(p8b, 3, 1) !== 64 || p8b.data[(0 * 8 + 3) * 4 + 2] !== 9 || Ops.echelles(480, 270, 256, 64).toutVoir.toFixed(3) !== '0.237')
    ko('placement libre incorrect');
  else ok('placement libre : echelle entiere nette, decalage au pixel, reduction moyennee');

  const neutre = Ops.ajuster(carre, { luminosite: 0, contraste: 0, saturation: 0, teinte: 0, gamma: 1 });
  const gris = Ops.ajuster(carre, { saturation: -1 }), tour = Ops.ajuster(carre, { teinte: 360 });
  if([...neutre.data].join() !== [...carre.data].join() || gris.data[0] !== gris.data[1] || gris.data[1] !== gris.data[2]
     || Math.abs(tour.data[0] - 200) > 1 || Math.abs(tour.data[1] - 100) > 1)
    ko('ajustement des couleurs incorrect');
  else ok('couleurs : reglages neutres sans effet, desaturation = gris, teinte 360 = identite');

  const proj = { w: 2, h: 1, frames: [0, 1, 2].map(i => ({ data: plein(2, 1, [i * 100, 0, 0, 255]).data, delay: 100 })) };
  const plan = nettoyerPlan({ explication: 'x', operations: [
    { op: 'recolorer', images: [0, 99], de: [0, 0, 0], vers: [0, 255, 0], tolerance: 5 }, { op: 'vitesse', facteur: 2 },
    { op: 'supprimer', images: [2] }, { op: 'pirate', code: 'rm -rf' }, { op: 'ajuster', images: [], gamma: 999 }] }, 3);
  const apres = Ops.appliquerPlan(proj, plan);
  if(plan.operations.length !== 4 || plan.operations[0].images.join() !== '0' || plan.operations[3].gamma !== 5
     || apres.frames.length !== 2 || apres.frames[0].data[1] !== 255 || apres.frames[1].data[1] !== 0 || apres.frames[0].delay !== 50)
    ko('plan IA mal nettoye ou mal applique : ' + JSON.stringify(plan.operations));
  else ok('plan IA : operations inconnues ecartees, valeurs bornees, plan applique');

  const bin = Ops.ecrireImagesRGB({ w: 2, h: 1, frames: [{ data: new Uint8ClampedArray([10, 20, 30, 255, 200, 200, 200, 0]), delay: 70 }] }, { host: '192.168.1.5' });
  const relu = Ops.lireImages(bin);
  if(relu.meta.host !== '192.168.1.5' || relu.meta.channels !== 3 || [...relu.projet.frames[0].data].join() !== '10,20,30,255,0,0,0,255' || relu.projet.frames[0].delay !== 70)
    ko('format binaire : aller-retour incorrect');
  else ok('format binaire : en-tete et pixels relus, transparent pose sur du noir');

  const g = decodeGIF(Buffer.from(Ops.encoderGIF({ w: 2, h: 1, frames: [
    { data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]), delay: 120 }, { data: new Uint8ClampedArray([0, 255, 0, 255, 0, 255, 0, 255]), delay: 40 }] }, require('gifenc'))));
  if(g.w !== 2 || g.frames.length !== 2 || g.frames[0].delai !== 120 || g.frames[1].delai !== 40 || g.frames[0].rgba[0] !== 255 || g.frames[0].rgba[6] !== 255 || g.frames[1].rgba[1] !== 255)
    ko('export GIF : relecture incorrecte');
  else ok('export GIF : couleurs et delais relus a l\'identique');

  const ps = dalles.paquetsDDP(Buffer.alloc(256 * 64 * 3), 3), carte = dalles.carteLED(4, 2, 'serpentine-h');
  const dn = dalles.paquetsDNRGB(Buffer.alloc(1000 * 3), 2);
  if(ps.length !== 35 || ps.filter(p => p[0] & 1).length !== 1 || carte.join() !== '0,1,2,3,7,6,5,4' || dn.length !== 3 || dn[2].readUInt16BE(2) !== 960 || dn[2].length !== 4 + 40 * 3)
    ko('dalles : paquets DDP / DNRGB ou serpentin incorrects');
  else ok('dalles : 35 paquets DDP, serpentin, trames DNRGB de 480 LED');

  let refus = 0;
  for(const h of ['8.8.8.8', '192.168.1.300', 'exemple.com', '']) try { dalles.cible({ host: h }); } catch(e){ refus++; }
  const hotes = ['localhost:8091', '192.168.1.20:8091', 'nas.local', 'pirate.example.com', 'localhost.attaquant.fr'].map(hoteOk).join();
  if(refus !== 4 || hotes !== 'true,true,true,false,false' || nomGif('../../etc/passwd') !== 'passwd.gif' || nomGif('mon chat!.GIF') !== 'mon chat_.gif' || formatProche(4) !== '4:1' || formatProche(2) !== '16:9')
    ko('studio : validation des entrees incorrecte (' + refus + ' / ' + hotes + ')');
  else ok('studio : IP publiques, hotes etrangers et noms de fichiers pieges refuses');

  // dalles enregistrees sur le serveur : bornees, IP privee obligatoire
  const cfg = nettoyerDalles({ dalles: [{ host: '192.168.1.50', proto: 'wled', w: 99999, gamma: 9, mapping: 'x', nom: 'a'.repeat(99) }], active: 7 });
  let publiqueRefusee = false; try { nettoyerDalles({ dalles: [{ host: '8.8.8.8' }] }); } catch(e){ publiqueRefusee = true; }
  const d0 = cfg.dalles[0];
  if(d0.w !== 1024 || d0.gamma !== 3 || d0.port !== 21324 || d0.mapping !== 'serpentine-h' || d0.nom.length !== 40 || cfg.active !== 0 || !publiqueRefusee)
    ko('dalles enregistrees : nettoyage incorrect ' + JSON.stringify(cfg));
  else ok('dalles enregistrees : valeurs bornees, IP publique refusee');

  // import par lien : rien de local ni de prive (SSRF)
  const web = require(path.join(SG, 'lib', 'web.js'));
  const prives = ['10.0.0.1', '127.0.0.1', '172.20.1.1', '192.168.0.5', '169.254.1.1', '100.64.0.1', '0.0.0.0', '::1', '::ffff:127.0.0.1',
    'fd00::1', 'fe80::1', '::7f00:1', 'fec0::1', '2002:7f00:1::', '64:ff9b::7f00:1'];
  const piegeux = ['file:///etc/passwd', 'http://10.0.0.1/a.gif', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://[::7f00:1]/', 'http://2130706433/',
    'http://0/', 'http://0x7f.1/', 'http://localhost/x', 'http://nas.local/x', 'http://routeur/x', 'http://exemple.com:22/', 'http://a:b@exemple.com/'];
  let liensRefuses = 0;
  for(const l of piegeux) try { web.urlOk(l); } catch(e){ liensRefuses++; }
  // la resolution elle-meme refuse un nom qui pointe vers la machine (rebinding DNS)
  const resolu = require('child_process').execFileSync(process.execPath, ['-e',
    `require(${JSON.stringify(path.join(SG, 'lib', 'web.js'))}).lookupSur('localhost', {}, e => console.log(e ? e.message : 'accepte'))`]).toString();
  if(!/privee/.test(resolu)) ko('import par lien : « localhost » resolu sans refus (' + resolu + ')');
  else ok('import par lien : resolution vers une adresse locale refusee');
  const og = web.mediaDePage('<meta property="og:image" content="https://exemple.com/a.gif"><meta property="og:video" content="/v.mp4?x=1&amp;y=2">', 'https://exemple.com/p');
  const ids = [web.idGiphy('https://giphy.com/gifs/chat-drole-AbC123'), web.idGiphy('https://media1.giphy.com/media/v1.Y2lk/XyZ9/giphy.gif'), web.idGiphy('https://exemple.com/gifs/a-b')].join();
  if(prives.some(web.ipPublique) || !web.ipPublique('8.8.8.8') || !web.ipPublique('2606:4700::1111') || liensRefuses !== piegeux.length || !web.urlOk('https://exemple.com/a.gif')
     || String(og) !== 'https://exemple.com/v.mp4?x=1&y=2' || ids !== 'AbC123,XyZ9,')
    ko('import par lien : filtrage ou lecture de page incorrects (' + liensRefuses + ' / ' + og + ' / ' + ids + ')');
  else ok('import par lien : adresses privees refusees, video de la page trouvee, identifiant Giphy lu');
}

// Direct rugby et F1 (wled-hub/live) : chaque fichier de test tourne a part.
for(const t of ['test-rugby.js', 'test-f1.js', 'test-ha.js', 'test-infos.js', 'test-hub.js', 'test-nodered.js']){
  try { require('child_process').execFileSync(process.execPath, [path.join(__dirname, t)], { stdio:'pipe' }); ok('direct : ' + t); }
  catch(e){ ko('direct : ' + t + '\n' + String(e.stdout || '') + String(e.stderr || '')); }
}

console.log(echecs ? `\n  ${echecs} echec(s)\n` : '\n  Tout est bon\n');
process.exit(echecs ? 1 : 0);
