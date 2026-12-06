#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════
   hub.js — service de diffusion des animations WLED
   Realise par domo-lab31 - Kenny3231

   Un processus pilote N panneaux WLED en UDP temps reel (DNRGB) et les
   expose dans Home Assistant via la decouverte MQTT.

   Entites creees par panneau :
     switch.<panneau>            marche / arret du flux
     select.<panneau>_animation  toutes les animations
     number.<panneau>_luminosite 0 a 100 %
     text.<panneau>_message      texte de l'animation « message »

   Notifications, sans entite (MQTT ou HTTP) :
     wledhub/<panneau>/flash   {"animation":"porte"}
       -> joue l'animation puis restaure l'etat precedent.
          C'est ce qu'il faut pour « la porte s'ouvre -> message ».
     Elles passent par une FILE D'ATTENTE : la porte puis la fenetre
     s'affichent l'une apres l'autre, chacune en entier.
       seconds   absent = un cycle complet (le message defile en entier)
       text      texte de l'animation « message », le temps de la notif
       mode      file (defaut) | maintenant (coupe la file) | vider

   Animations retirees : celles que le proprietaire du catalogue a
   enlevees du site (packs/32x8/retirees.txt). Le hub embarque la liste et
   la relit sur le site toutes les 6 h (option catalog_sync) ; elles
   sortent alors de toutes les listes, comme sur le site.

   Selection : les animations que l'on garde dans les listes.
     GET  /api/selection            { tout, ids }
     POST /api/selection            { ids:[...] } ou { tout:true }
     Les automatisations peuvent toujours jouer n'importe quelle animation.

   API HTTP pour Node-RED, si tu preferes un noeud http request :
     GET  /api/panels
     GET  /api/animations
     GET  /api/icons?q=batman        recherche dans la galerie LaMetric
     GET  /api/icon/<id>             icone 8x8 decodee, images + alpha
     POST /api/panel/<id>        {animation, brightness, power, text}
     POST /api/panel/<id>/flash  {animation, seconds?, text?, mode?}
     GET  /api/catalog?w=32&h=8      animations + categories + selection

   Composition (animation `compose`), sur le meme POST /api/panel/<id> :
     {compose_text, text2, icons, icon_side, bg_mode, bg, bg_to, bg_axis,
      bg_anim, text_mode, text_color, text_to, text_anim, speed}

     icons      liste d'identifiants LaMetric, 3 au maximum :
                [1431, 510] ou "1431,510" ou [] pour tout retirer
     icon_side  left | center | right, utile avec UNE seule icone

   Le texte n'existe que s'il reste de la place :
     aucune icone  -> une zone (compose_text)
     une icone     -> une zone, ou DEUX si elle est au centre
                      (compose_text a gauche, text2 a droite)
     deux ou trois -> aucune zone de texte
   Chaque zone a ses couleurs : text_mode / text_color / text_to /
   text_anim pour la premiere, text2_mode / text2_color / text2_to /
   text2_anim pour la seconde.

   Une icone LaMetric fait 8x8 : elle est posee telle quelle sur une dalle
   de hauteur 8, et agrandie par les packs natifs (128x64, 256x64). Sur
   les autres tailles, seuls le fond et le texte restent.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const dgram = require('dgram');
const net   = require('net');
const http  = require('http');
const https = require('https');
const fs    = require('fs');
const path  = require('path');
const L     = require(path.join(__dirname, 'wled-animations.js'));
/* Packs natifs (128x64, 256x64) : une dalle de cette taille joue les animations
   dessinees pour elle au lieu d'un agrandissement du 32x8. Memes identifiants
   et memes noms, le pack 256x64 en ajoute quelques-unes. Charges a la demande. */
const PACKS = {};
const NATIFS = ['128x64', '256x64'];   // tailles qui ont un pack natif (le reste : 32x8 agrandi)
function packPour(w, h){
  const k = w + 'x' + h, f = path.join(__dirname, 'packs', k, 'wled-animations.js');
  if(!(k in PACKS)){
    PACKS[k] = null;
    if(fs.existsSync(f)) try {
      const lib = require(f);
      let ret = [];
      try { ret = fs.readFileSync(path.join(__dirname, 'packs', k, 'retirees.txt'), 'utf8').split('\n').map(x => x.replace(/#.*/, '').trim()).filter(Boolean); } catch(e){}
      lib.retirees = new Set(ret);
      PACKS[k] = lib;
      if(lib.setLogo) chargerLogos(lib);
      console.log('[hub] pack natif %s : %d animations', k, lib.ANIMS.length);
    } catch(e){ console.warn('[hub] pack %s illisible : %s', k, e.message); }
  }
  return PACKS[k] || L;
}
/* Logos des clubs pour les animations Top 14 des packs natifs : telecharges ici
   (jamais dans le depot), passes au pack par setLogo ; en attendant, le sigle. */
// shortcut: le suffixe de version vient des capteurs rugby_live, a remplacer si la LNR le change.
const LOGO_URL = s => `https://cdn.lnr.fr/club/${s}/photo/logo.006973c3fdaf23345d4c26b914dcca87e8ef842a`;
const CLUBS = { ubb:'bordeaux-begles', toulon:'toulon', clermont:'clermont', larochelle:'la-rochelle',
  racing92:'racing-92', stadefrancais:'paris', castres:'castres', pau:'pau', bayonne:'bayonne', lyon:'lyon',
  montpellier:'montpellier', perpignan:'perpignan', vannes:'vannes', stade:'toulouse' };
const LOGOS_CLUBS = {};   // id -> image decodee, aussi servie a la page d'apercu
function chargerLogos(lib){
  const tour = () => {
    let reste = 0;
    for(const [id, slug] of Object.entries(CLUBS)){
      const img = LOGOS_CLUBS[id] || LIVE.logos.get(LOGO_URL(slug));
      if(img){ LOGOS_CLUBS[id] = img; lib.setLogo(id, img); } else reste++;
    }
    if(reste) setTimeout(tour, 3000).unref();
  };
  setImmediate(tour);
}
const LM    = require(path.join(__dirname, 'lametric.js'));
const LIVE  = require(path.join(__dirname, 'live'));
const HA    = require(path.join(__dirname, 'live', 'ha.js'));

let mqttLib = null;
try { mqttLib = require('mqtt'); } catch (e) { /* MQTT optionnel */ }

/* ═══ CONFIGURATION ═══════════════════════════════════════════════════
   Dans l'add-on Home Assistant, le Superviseur ecrit /data/options.json.
   En dehors, on lit config.json a cote du script.                      */
function loadConfig(){
  // HUB_CONFIG : config de test (scripts/test-hub.js), jamais utilisee dans l'add-on.
  for(const p of [process.env.HUB_CONFIG, '/data/options.json', path.join(__dirname,'config.json')].filter(Boolean)){
    if(fs.existsSync(p)){
      console.log('[hub] configuration :', p);
      return JSON.parse(fs.readFileSync(p,'utf8'));
    }
  }
  console.error('[hub] aucune configuration trouvee (config.json)');
  process.exit(1);
}
const CFG = loadConfig();

const FPS       = CFG.fps       || 40;
const HTTP_PORT = CFG.http_port || 8099;
const DISCOVERY = CFG.discovery_prefix || 'homeassistant';
const BASE      = CFG.base_topic || 'wledhub';
const PANELS    = CFG.panels    || [];
// Hotes d'ou le direct accepte de telecharger des logos d'equipes, en plus
// de a.espncdn.com (voir live/logos.js).
LIVE.logos.autoriser(CFG.logo_hosts);
// Le site public, d'ou le hub relit la liste des animations retirees.
// catalog_sync: false coupe toute requete sortante vers le site.
const SITE      = CFG.catalog_sync === false ? null
                : String(CFG.site_url || 'https://wled-animations.pages.dev').replace(/\/+$/, '');

// Plus d'arret si la liste est vide : le plugin Home Assistant enregistre
// ses panneaux a chaud via POST /api/panels.

/* ═══ MAPPING PHYSIQUE ════════════════════════════════════════════════ */
function buildMap(p){
  const Wd=p.width, Ht=p.height;
  const lut=new Int32Array(Wd*Ht);
  const mode=p.mapping||'serpentine-h';
  const serp=mode.startsWith('serpentine'), rows=mode.endsWith('-h');
  for(let y=0;y<Ht;y++) for(let x=0;x<Wd;x++){
    const px=p.flip_x?Wd-1-x:x, py=p.flip_y?Ht-1-y:y;
    lut[y*Wd+x] = rows
      ? py*Wd + ((serp && py%2) ? Wd-1-px : px)
      : px*Ht + ((serp && px%2) ? Ht-1-py : py);
  }
  return lut;
}

/* ═══ SECURITE DE L'API ═══════════════════════════════════════════════
   Le hub ecoute sur le reseau local sans mot de passe : c'est ce qui rend
   Node-RED et Home Assistant simples a brancher. Trois verrous l'empechent
   pour autant d'etre pilote depuis une page web quelconque :

   1. En-tete Host : seules les adresses IP, les noms sans point
      (homeassistant) et les domaines locaux (.local, .lan, .home.arpa,
      .internal) sont acceptes. Un site qui ferait pointer son propre
      domaine vers l'adresse du hub — attaque dite de DNS rebinding — est
      refuse, parce que le navigateur enverrait ce domaine en Host.
   2. CORS : le navigateur ne peut lire ou ecrire que depuis une origine du
      reseau local. Une page d'Internet n'obtient aucune autorisation.
   3. Origin : une ecriture annoncant une origine etrangere est refusee
      meme sans controle prealable du navigateur, et une ecriture doit etre
      envoyee en application/json, ce qu'un formulaire HTML ne sait pas
      faire sans ce controle.

   L'option « allowed_hosts » ajoute des noms de domaine supplementaires, pour
   qui accede a son Home Assistant par un nom maison.

   Reste ce qui est inherent a un service local : toute machine du reseau
   peut piloter la dalle, comme elle peut deja piloter WLED lui-meme. */
const HOTES_EN_PLUS = (CFG.allowed_hosts || []).map(h => String(h).toLowerCase());
const LOCAL = /\.(local|lan|home|home\.arpa|internal|localdomain)$/;
const CORPS_MAX = 64 * 1024;      // au-dela, la requete est coupee
const FILE_MAX  = 20;             // notifications en attente
const PANNEAUX_MAX = 16;          // panneaux enregistres a chaud

function ipPrivee(ip){
  if(net.isIPv4(ip)){
    const [a,b] = ip.split('.').map(Number);
    return a===10 || a===127 || (a===172 && b>=16 && b<=31) || (a===192 && b===168)
        || (a===169 && b===254) || (a===100 && b>=64 && b<=127);
  }
  const x = String(ip).toLowerCase();
  if(x.startsWith('::ffff:')) return ipPrivee(x.slice(7));
  return x === '::1' || x.startsWith('fe80:') || x.startsWith('fc') || x.startsWith('fd');
}
function nomLocal(nom){
  if(!nom) return false;
  if(net.isIP(nom)) return true;
  return !nom.includes('.') || LOCAL.test(nom) || HOTES_EN_PLUS.includes(nom);
}
function hoteAutorise(host){
  if(!host) return true;                       // client sans en-tete Host
  let nom = String(host).toLowerCase();
  nom = nom.startsWith('[') ? nom.slice(1, nom.indexOf(']')) : nom.replace(/:\d+$/, '');
  return nomLocal(nom);
}
function origineLocale(origine){
  let u; try { u = new URL(origine); } catch(e){ return false; }
  const nom = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return net.isIP(nom) ? ipPrivee(nom) : nomLocal(nom);
}
/** Destination UDP acceptable : une adresse privee, ou un nom local. */
function hoteDalleOk(h){
  const nom = String(h || '').toLowerCase();
  if(!nom || nom.length > 100) return false;
  if(net.isIP(nom)) return ipPrivee(nom) && nom !== '255.255.255.255';
  return /^[a-z0-9.\-_]+$/.test(nom) && nomLocal(nom);
}

/* ═══ UN PANNEAU ══════════════════════════════════════════════════════ */
class Panel {
  constructor(cfg){
    this.id     = cfg.id;
    this.name   = cfg.name || cfg.id;
    this.host   = cfg.host;
    this.port   = cfg.port || 21324;
    // La bibliotheque rend en 32x8. Un panneau plus grand recoit un
    // agrandissement entier au plus proche voisin (16x64 = x2, etc.).
    this.width  = cfg.width  || 32;
    this.height = cfg.height || 8;
    this.lib    = packPour(this.width, this.height);
    const L     = this.lib;
    this.scale  = Math.max(1, Math.min(
      Math.floor(this.width / L.W) || 1,
      Math.floor(this.height / L.H) || 1));
    this.timeout = cfg.timeout || 2;
    // Une grande dalle HUB75 (16 384 LED) plafonne vers 25 i/s sur ESP32-S3 : on lui
    // cale 24 i/s reguliers, sur sa propre horloge (pas arrondie a celle du hub).
    this.periode = 1000 / (cfg.fps || (this.width * this.height > 8192 ? 24 : FPS));
    this.prochaine = 0; this.derniere = 0;

    this.lut  = buildMap({width:this.width,height:this.height,
                          mapping:cfg.mapping,flip_x:cfg.flip_x,flip_y:cfg.flip_y});
    this.sock = dgram.createSocket('udp4');

    // Une trame DNRGB ne porte que 489 LEDs au maximum, et un paquet de
    // plus de 1500 octets serait fragmente par IP (peu fiable en wifi).
    // Au-dela, on decoupe en plusieurs trames avec leur index de depart.
    this.n      = this.width * this.height;
    this.frame  = new Uint8Array(this.n * 3);   // indexe par LED physique
    // DDP (port 4048) : 16 384 LEDs en 34 paquets au lieu de 35 trames DNRGB,
    // et WLED n'affiche qu'au drapeau « push » du dernier : pas de dechirure.
    this.ddp    = cfg.proto === 'ddp' || this.port === 4048;
    this.chunks = [];
    const H = this.ddp ? 10 : 4;
    for(let start=0; start<this.n; start+=480){
      const cnt = Math.min(480, this.n - start);
      const pkt = Buffer.alloc(H + cnt*3);
      if(this.ddp){
        const last = start + cnt >= this.n;
        pkt[0] = 0x40 | (last ? 0x01 : 0); pkt[2] = 0x01; pkt[3] = 0x01;
        pkt.writeUInt32BE(start*3, 4); pkt.writeUInt16BE(cnt*3, 8);
      } else { pkt[0]=4; pkt[1]=this.timeout; pkt.writeUInt16BE(start,2); }
      this.chunks.push({ start, cnt, pkt, H });
    }
    // En rafale, la file UDP de l'ESP32 deborde et la moitie des images se perdent
    // (mesure : 8 i/s affichees sur 16 envoyees) ; par lots de 3 espaces, tout arrive.
    this.lot = this.chunks.length > 6 ? 3 : 0;

    this.power      = cfg.power !== false;
    this.brightness = cfg.brightness == null ? 80 : cfg.brightness;
    this.text       = cfg.text || 'HELLO';
    this.animation  = cfg.animation || L.listIds()[0];

    // Reglages de l'animation `compose`. Ils vivent a part du reste parce
    // qu'ils survivent a un changement d'animation : on retrouve sa
    // composition en revenant dessus.
    this.compose = Object.assign(composeDefaut(), cfg.compose || {});
    // Une configuration ecrite avant le passage a plusieurs icones n'a
    // qu'un `iconId` : on la remonte sans rien lui demander.
    if(this.compose.iconId != null && !this.compose.iconIds.length)
      this.compose.iconIds = [this.compose.iconId];
    delete this.compose.iconId;
    this.icones = [];                   // images decodees, resolues a part
    this.inst  = null;
    this.flashBack  = null;   // etat a restaurer quand la file est vide
    this.flashUntil = 0;
    this.file       = [];     // notifications en attente
    this.flashEnCours = null;
    this.blanked    = false;
    this.live       = null;   // session de direct (match, course), voir live/
    this.load(this.animation);
  }

  opts(){
    if(this.animation === 'compose') return this.optsCompose();
    if(this.animation === 'message') return { text:this.text, speed:11 };
    return {};
  }

  /** Une icone LaMetric fait 8x8 : posee telle quelle en hauteur 8, agrandie
      par les packs natifs (leur `compose` sait le faire). Ailleurs, rien. */
  get iconesPosables(){ return this.height === 8 || this.lib !== L; }

  /** Les reglages de composition, plus les images des icones si elles
      sont posables. Sinon on garde le fond et le texte. */
  optsCompose(){
    const o = Object.assign({}, this.compose);
    o.icons = this.iconesPosables ? this.icones.slice(0, 3) : [];
    return o;
  }

  /** Applique des reglages de composition sans casser l'animation en
      cours : on ecrit dans les opts de l'instance vivante plutot que de
      la recreer, sinon le defilement repartirait de zero a chaque frappe. */
  majCompose(champs){
    Object.assign(this.compose, champs);
    if(this.animation === 'compose' && this.inst)
      Object.assign(this.inst.opts, this.optsCompose());
  }

  /**
   * Resout une liste d'icones LaMetric puis l'injecte dans l'animation.
   * Trois au maximum : au-dela il ne reste plus un pixel de libre sur
   * une dalle de 32 de large.
   * Une icone illisible est ecartee plutot que de faire echouer les
   * autres — mieux vaut deux icones sur trois qu'une erreur seche.
   */
  async chargerIcones(ids){
    const trouvees = await this.resoudreIcones(ids);
    this.icones = trouvees;
    this.majCompose({ iconIds: trouvees.map(i => i.id) });
    return trouvees;
  }

  /** Les images des icones, sans rien toucher a l'affichage. */
  async resoudreIcones(ids){
    const liste = (Array.isArray(ids) ? ids : (ids == null || ids === '' ? [] : [ids]))
      .map(v => parseInt(v, 10))
      .filter(v => Number.isFinite(v) && v > 0)
      .slice(0, 3);

    const trouvees = [], echecs = [];
    for(const id of liste){
      try { trouvees.push(await LM.icone(id)); }
      catch(e){ echecs.push(id + ' (' + e.message + ')'); }
    }
    if(echecs.length) console.warn('[%s] icones ignorees : %s', this.id, echecs.join(', '));
    return trouvees;
  }

  load(id){
    const L = this.lib;
    if(!L.getAnim(id)){
      console.warn('[%s] animation inconnue : %s', this.id, id);
      // Sans instance, tick() leverait une exception a chaque image et
      // noierait le journal. On garde celle en cours, ou a defaut la
      // premiere du catalogue, pour que la dalle continue d'afficher.
      if(!this.inst){
        const repli = L.listIds()[0];
        this.animation = repli;
        this.inst = L.createInstance(repli, this.opts());
      }
      return false;
    }
    this.animation = id;
    this.inst = L.createInstance(id, this.opts());
    return true;
  }

  /**
   * File d'attente des notifications. Chaque demande joue une animation,
   * puis la suivante ; quand la file est vide, l'etat d'avant la premiere
   * notification revient. La porte puis la fenetre s'affichent donc l'une
   * apres l'autre, chacune en entier, au lieu de s'ecraser.
   *   req = { animation, seconds?, text?, mode? }
   * Avec `compose`, req porte aussi ses champs de composition (icons,
   * compose_text, couleurs...) : ils partent des reglages par defaut et ne
   * touchent pas a la composition de l'utilisateur, restauree a la fin.
   * Renvoie null si l'animation est inconnue.
   */
  flash(req){
    if(req.mode === 'vider'){
      this.file = [];
      if(this.flashEnCours) this.suivant();
      return { en_cours:null, attente:0 };
    }
    const id = req.animation;
    if(!this.lib.getAnim(id)) return null;
    const text = req.text != null && req.text !== '' ? String(req.text).slice(0, 256) : null;
    const item = { animation:id, text, seconds:dureeFlash(id, req.seconds, text || this.text) };
    if(id === 'compose'){
      const ids = req.icons !== undefined ? req.icons : req.icon;
      item.compose = Object.assign(composeDefaut(), lireCompose(req), {
        iconIds: (Array.isArray(ids) ? ids : String(ids == null ? '' : ids).split(','))
          .map(v => parseInt(v, 10)).filter(v => v > 0).slice(0, 3) });
      // Sans duree : le temps que le texte defile une fois en entier (packs
      // natifs, texte vectoriel de 24 px ; la zone est un peu plus etroite que la dalle).
      if(!(parseFloat(req.seconds) > 0) && item.compose.text && this.lib.vtextW)
        item.seconds = Math.min(600, Math.ceil((this.lib.vtextW(item.compose.text + '   ', 24) + this.width) / item.compose.speed));
      // Images en cache disque apres le premier usage ; au tout premier,
      // le logo apparait des qu'il est telecharge.
      item.icones = [];
      this.resoudreIcones(item.compose.iconIds).then(l => {
        item.icones = l;
        if(this.flashEnCours === item){ this.icones = l; this.majCompose({}); }
      }).catch(e => console.error('[%s] icones : %s', this.id, e.message));
    }
    const cle = x => x.animation + '|' + (x.text || '') + '|' + (x.compose ? JSON.stringify(x.compose) : '');
    if(req.mode === 'maintenant' || req.mode === 'now'){
      this.file = [item];
      this.suivant();
    } else {
      // La meme notification deja affichee ou en attente n'est pas doublee :
      // une porte ouverte deux fois de suite ne fait qu'un message.
      const doublon = (this.flashEnCours && cle(this.flashEnCours) === cle(item))
                   || this.file.some(x => cle(x) === cle(item));
      if(this.file.length >= FILE_MAX){
        console.warn('[%s] file pleine (%d) : notification ignoree', this.id, FILE_MAX);
      } else if(!doublon) this.file.push(item);
      if(!this.flashEnCours) this.suivant();
    }
    // Toujours republier : une notification simplement mise en attente
    // doit aussi faire monter le compteur « en attente » dans Home Assistant.
    publishState(this);
    return { en_cours:this.flashEnCours && this.flashEnCours.animation, attente:this.file.length };
  }

  /** Notification suivante, ou retour a l'etat d'avant la file. */
  suivant(){
    const item = this.file.shift();
    if(!item){
      const b = this.flashBack;
      this.flashBack = null; this.flashEnCours = null; this.flashUntil = 0;
      if(b){ this.power = b.power; this.text = b.text; this.restaurerCompose(b); this.load(b.animation); }
      publishState(this);
      return;
    }
    if(!this.flashBack)
      this.flashBack = { animation:this.animation, power:this.power, text:this.text,
                         compose:this.compose, icones:this.icones };
    this.flashEnCours = item;
    this.power = true;
    if(item.text != null) this.text = item.text;
    if(item.compose){ this.compose = Object.assign({}, item.compose); this.icones = item.icones; }
    this.load(item.animation);
    this.flashUntil = Date.now() + item.seconds*1000;
    publishState(this);
  }

  /** Une commande manuelle l'emporte : la file est abandonnee, et ce que
      l'utilisateur vient de choisir ne sera pas ecrase par une restauration. */
  annulerFile(){
    if(this.flashBack) this.restaurerCompose(this.flashBack);
    this.file = []; this.flashBack = null; this.flashEnCours = null; this.flashUntil = 0;
  }

  /** Remet la composition de l'utilisateur qu'une notification avait remplacee. */
  restaurerCompose(b){
    if(b.compose){ this.compose = b.compose; this.icones = b.icones; }
  }

  /** L'animation « de fond », hors notification : c'est elle qu'affiche le
      select de Home Assistant, pour qu'il ne clignote pas a chaque flash. */
  get animationFond(){ return this.flashBack ? this.flashBack.animation : this.animation; }
  /** Pareil pour la composition : celle de l'utilisateur, jamais celle d'une notification. */
  get composeFond(){ return this.flashBack ? this.flashBack.compose : this.compose; }

  tick(dt){
    if(this.flashUntil && Date.now() > this.flashUntil) this.suivant();
    // Le direct avance meme dalle eteinte ou occupee par une notification :
    // sa minute et sa file de faits de jeu ne doivent pas se figer.
    let direct = null;
    if(this.live){
      // Une erreur de rendu rend la dalle a son animation au lieu de la figer.
      if(this.live.active){
        try { direct = this.live.step(dt); }
        catch(e){ console.error('[%s] direct arrete : %s', this.id, e.message); this.live = null; }
      }
      else this.live = null;          // match termine ou arrete : retour a l'animation
    }
    if(!this.power){
      // une seule trame noire, puis on laisse WLED reprendre son effet
      if(!this.blanked){ this.frame.fill(0); this.flush(); this.blanked = true; }
      return;
    }
    this.blanked = false;
    // Une notification (porte, sonnette) reste prioritaire sur le direct.
    if(direct && !this.flashEnCours){ this.sendNative(direct); return; }
    this.inst.step(dt);
    this.send(this.inst.buf);
  }

  /** Message de direct. La session n'est gardee qu'une fois le message accepte :
      un premier message mal forme ne doit pas afficher un tableau vide. */
  liveUpdate(msg){
    if(msg && msg.stop){ const etait = !!this.live; this.live = null; return { live:false, etait }; }
    let s = this.live;
    if(!s || (msg && msg.sport && msg.sport !== s.sport)){
      try { s = LIVE.create(this.width, this.height, msg && msg.sport); }
      catch(e){ throw new Error(String(e.message).slice(0, 200)); }
    }
    const r = s.update(msg);
    if(s !== this.live) console.log('[%s] direct %s', this.id, s.sport);
    this.live = s;
    return Object.assign({ live:true }, r, s.state());
  }

  /** Tampon deja a la taille de la dalle (le direct) : copie 1:1 vers les LED. */
  sendNative(buf){
    const b = this.brightness/100, f = this.frame;
    for(let i=0;i<this.n;i++){
      const o=this.lut[i]*3, s=i*3;
      const r=buf[s]*b, g=buf[s+1]*b, bl=buf[s+2]*b;
      f[o]   = r <0?0:(r >255?255:r |0);
      f[o+1] = g <0?0:(g >255?255:g |0);
      f[o+2] = bl<0?0:(bl>255?255:bl|0);
    }
    this.flush();
  }

  /** Buffer logique 32x8 -> tampon physique, avec agrandissement si besoin. */
  send(buf){
    const b = this.brightness/100, s = this.scale, f = this.frame, L = this.lib;
    for(let y=0;y<this.height;y++) for(let x=0;x<this.width;x++){
      const sx=Math.min(L.W-1,(x/s)|0), sy=Math.min(L.H-1,(y/s)|0);
      const o=this.lut[y*this.width+x]*3, i=(sy*L.W+sx)*3;
      const r=buf[i]*b, g=buf[i+1]*b, bl=buf[i+2]*b;
      f[o]   = r <0?0:(r >255?255:r |0);
      f[o+1] = g <0?0:(g >255?255:g |0);
      f[o+2] = bl<0?0:(bl>255?255:bl|0);
    }
    this.flush();
  }

  /** Envoie le tampon physique, decoupe en trames DNRGB de 480 LEDs. */
  flush(){
    for(const c of this.chunks) c.pkt.set(this.frame.subarray(c.start*3,(c.start+c.cnt)*3), c.H);
    const envoi = c => this.sock.send(c.pkt, this.port, this.host, err=>{
      if(err && !this.warned){ console.error('[%s] UDP : %s', this.id, err.message); this.warned=true; }
    });
    clearTimeout(this.rythme);   // image precedente pas finie : la nouvelle la remplace
    if(!this.lot){ this.chunks.forEach(envoi); return; }
    let i = 0;
    const pas = Math.max(1, Math.floor(this.periode * 0.8 / Math.ceil(this.chunks.length / this.lot)));
    const lot = () => {
      for(let k = 0; k < this.lot && i < this.chunks.length; k++) envoi(this.chunks[i++]);
      if(i < this.chunks.length) this.rythme = setTimeout(lot, pas);
    };
    lot();
  }

  state(){
    return {
      power:this.power, animation:this.animation,
      brightness:this.brightness, text:this.text,
      // La carte a besoin de savoir si l'icone est posable pour griser
      // son selecteur plutot que de laisser croire a une panne.
      icon_supported: this.iconesPosables,
      icon_max: 3,
      compose: Object.assign({}, this.composeFond),
      flash: this.flashEnCours ? this.flashEnCours.animation : null,
      file: this.file.length
    };
  }
}

/* Reglages par defaut de l'animation `compose` (copie neuve a chaque appel). */
function composeDefaut(){
  return {
    text:'', text2:'',
    textMode:'solid',  textColor:[255,255,255],  textTo:[0,180,255],  textAnim:0,
    text2Mode:'solid', text2Color:[255,255,255], text2To:[0,180,255], text2Anim:0,
    bgMode:'none', bg:[0,0,0], bgTo:[0,0,0], bgAxis:'h', bgAnim:0, bgV:0.55,
    iconIds:[], iconSide:'left', speed:11
  };
}

/* Champs de composition d'une requete (HTTP ou notification), valides.
   Les couleurs arrivent en [r,g,b] ; tout ce qui n'est pas un triplet
   valide est ignore plutot que de peindre la dalle en noir sur une faute
   de frappe. Les icones sont traitees a part (asynchrones). */
function lireCompose(j){
  const rgb = v => (Array.isArray(v) && v.length === 3 &&
                    v.every(n => typeof n === 'number' && isFinite(n)))
    ? v.map(n => Math.max(0, Math.min(255, Math.round(n)))) : null;
  const maj = {};
  if(typeof j.text2 === 'string')      maj.text2 = j.text2.slice(0,128);
  if(typeof j.compose_text === 'string') maj.text = j.compose_text.slice(0,128);
  if(['solid','gradient','rainbow'].indexOf(j.text_mode) >= 0) maj.textMode = j.text_mode;
  if(rgb(j.text_color)) maj.textColor = rgb(j.text_color);
  if(rgb(j.text_to))    maj.textTo    = rgb(j.text_to);
  if(j.text_anim !== undefined) maj.textAnim = Math.max(0, Math.min(2, +j.text_anim || 0));
  // La seconde zone de texte a ses propres couleurs.
  if(['solid','gradient','rainbow'].indexOf(j.text2_mode) >= 0) maj.text2Mode = j.text2_mode;
  if(rgb(j.text2_color)) maj.text2Color = rgb(j.text2_color);
  if(rgb(j.text2_to))    maj.text2To    = rgb(j.text2_to);
  if(j.text2_anim !== undefined) maj.text2Anim = Math.max(0, Math.min(2, +j.text2_anim || 0));
  if(['none','solid','gradient','rainbow'].indexOf(j.bg_mode) >= 0) maj.bgMode = j.bg_mode;
  if(rgb(j.bg))    maj.bg    = rgb(j.bg);
  if(rgb(j.bg_to)) maj.bgTo  = rgb(j.bg_to);
  if(j.bg_axis === 'h' || j.bg_axis === 'v') maj.bgAxis = j.bg_axis;
  if(j.bg_anim !== undefined) maj.bgAnim = Math.max(0, Math.min(2, +j.bg_anim || 0));
  if(j.bg_v !== undefined)    maj.bgV    = Math.max(0, Math.min(1, +j.bg_v || 0));
  if(['left','center','right'].indexOf(j.icon_side) >= 0) maj.iconSide = j.icon_side;
  if(j.speed !== undefined) maj.speed = Math.max(1, Math.min(60, +j.speed || 11));
  return maj;
}

/* Duree d'une notification : celle demandee, sinon UN CYCLE COMPLET de
   l'animation. C'est ce qui garantit qu'un message defile en entier au
   lieu d'etre coupe au milieu par un delai fixe. */
function dureeFlash(id, seconds, text){
  const s = parseFloat(seconds);
  if(Number.isFinite(s) && s > 0) return Math.min(600, Math.max(1, s));
  if(id === 'message'){
    const txt = ((text || 'HELLO') + '   ').toUpperCase();
    return Math.min(600, L.scrollTime(txt, 0, L.W - 1, 11));
  }
  const a = L.getAnim(id) || {};   // animation propre a un pack natif : duree par defaut
  if(a.clip && a.clip.seconds) return a.clip.seconds;
  const m = /(\d+(?:[.,]\d+)?)\s*s/.exec(a.speed || '');
  return m ? Math.min(60, parseFloat(m[1].replace(',', '.'))) : 10;
}

/* ═══ CATEGORIES ═══════════════════════════════════════════════════════
   Copiees depuis packs/32x8/categories.json par `npm run sync-hub`. La
   carte s'en sert pour cocher une categorie entiere d'un coup. */
let CATEGORIES = [];
try {
  CATEGORIES = JSON.parse(fs.readFileSync(path.join(__dirname,'categories.json'),'utf8')).categories;
} catch(e){ console.warn('[hub] categories.json absent : catalogue sans categories'); }
const CAT_OF = {};
for(const c of CATEGORIES) for(const id of c.animations) CAT_OF[id] = c.id;

/* ═══ ANIMATIONS RETIREES ══════════════════════════════════════════════
   Trois sources, de la plus ancienne a la plus fraiche : la copie
   embarquee (retirees.txt, figee a la construction de l'add-on), la
   derniere liste lue sur le site (gardee dans /data pour survivre a un
   redemarrage hors ligne), puis la lecture du site toutes les 6 h.
   Une animation retiree reste jouable par son identifiant : seules les
   listes l'ignorent, exactement comme la selection. */
const RET_CACHE = fs.existsSync('/data') ? '/data/retirees.json'
                                         : path.join(__dirname,'retirees.json');
function lireRetirees(texte){
  const ids = [];
  for(const ligne of String(texte || '').split(/\r?\n/)){
    const m = /^\s*([a-z0-9_-]+)/i.exec(ligne.replace(/#.*/, ''));
    if(m && !ids.includes(m[1].toLowerCase())) ids.push(m[1].toLowerCase());
  }
  return ids;
}
const connue = id => !!L.getAnim(id);
let RETIREES = new Set();
try { RETIREES = new Set(lireRetirees(fs.readFileSync(path.join(__dirname,'retirees.txt'),'utf8')).filter(connue)); }
catch(e){ /* pas de liste embarquee */ }
try {
  const j = JSON.parse(fs.readFileSync(RET_CACHE,'utf8'));
  if(Array.isArray(j.retirees)) RETIREES = new Set(j.retirees.map(String).filter(connue));
} catch(e){ /* jamais lue sur le site */ }
const visible = id => connue(id) && !RETIREES.has(id);
const animsVisibles = () => L.ANIMS.filter(a => visible(a.id));

function appliquerRetirees(ids){
  const nouveau = new Set(ids.map(String).filter(connue));
  const pareil = nouveau.size === RETIREES.size && [...nouveau].every(id => RETIREES.has(id));
  try { fs.writeFileSync(RET_CACHE, JSON.stringify({ retirees:[...nouveau] })); } catch(e){}
  if(pareil) return;
  RETIREES = nouveau;
  console.log('[hub] animations retirees (site) : %d', RETIREES.size);
  if(mq) for(const p of panels){ discovery(p); publishState(p); }
}

/** Relit la liste sur le site. Adresse fixe, pas de redirection suivie,
    reponse bornee a 64 Ko : rien d'autre qu'une liste d'identifiants
    connus ne peut en sortir. */
function suivreSite(){
  if(!SITE) return;
  const url = `${SITE}/packs/${L.W}x${L.H}/retirees.json`;
  const req = https.get(url, { timeout:10000, headers:{ 'User-Agent':'wled-hub' } }, res => {
    if(res.statusCode !== 200){ res.resume(); console.warn('[hub] %s : HTTP %d', url, res.statusCode); return; }
    const morceaux = []; let n = 0;
    res.on('data', c => { n += c.length; if(n > 64*1024) req.destroy(); else morceaux.push(c); });
    res.on('end', () => {
      try {
        const j = JSON.parse(Buffer.concat(morceaux).toString('utf8'));
        if(Array.isArray(j.retirees)) appliquerRetirees(j.retirees);
      } catch(e){ console.warn('[hub] liste des retirees illisible :', e.message); }
    });
  });
  req.on('timeout', () => req.destroy(new Error('delai depasse')));
  req.on('error', e => console.warn('[hub] site injoignable (%s) : liste des retirees inchangee', e.message));
}

/* ═══ SELECTION ════════════════════════════════════════════════════════
   Le site propose des centaines d'animations ; chacun garde celles qu'il
   veut voir. La selection ne filtre que les LISTES (select MQTT, carte) :
   une automatisation peut toujours jouer n'importe quelle animation par
   son identifiant. Pas de fichier = tout le catalogue. */
const SEL_FILE = fs.existsSync('/data') ? '/data/selection.json'
                                        : path.join(__dirname,'selection.json');
let SELECTION = null;
try {
  const j = JSON.parse(fs.readFileSync(SEL_FILE,'utf8'));
  if(Array.isArray(j.ids)) SELECTION = new Set(j.ids.filter(id => L.getAnim(id)));
} catch(e){ /* pas de selection : tout le catalogue */ }
const estChoisie = id => !SELECTION || SELECTION.has(id);
const animsChoisies = () => animsVisibles().filter(a => estChoisie(a.id));

/** ids = null pour revenir a tout le catalogue. Renvoie un message
    d'erreur, ou null si c'est enregistre. */
function enregistrerSelection(ids){
  if(ids == null){
    SELECTION = null;
    try { fs.unlinkSync(SEL_FILE); } catch(e){}
  } else {
    const valides = [...new Set(ids.map(String))].filter(id => L.getAnim(id));
    if(!valides.length) return 'il faut garder au moins une animation';
    SELECTION = new Set(valides);
    fs.writeFileSync(SEL_FILE, JSON.stringify({ ids:valides }, null, 2));
  }
  console.log('[hub] selection : %s', SELECTION ? SELECTION.size + ' animation(s)' : 'tout le catalogue');
  // La liste du select MQTT change : on republie la decouverte.
  if(mq) for(const p of panels){ discovery(p); publishState(p); }
  return null;
}

/* ═══ CATALOGUE PAR GEOMETRIE ═════════════════════════════════════════
   Chaque format de dalle aura ses propres animations, rangees par dalle
   dans un depot GitHub. Le jeu 32x8 est embarque en local et sert de
   premier pack ; les autres seront telecharges via `catalog_url`.
   La structure attendue cote depot :
     index.json  ->  { "32x8": "packs/32x8/index.json", "16x32": ... }
   ═══════════════════════════════════════════════════════════════════ */
const GEOMETRY = `${L.W}x${L.H}`;          // le pack embarque : 32x8
const catalog = {
  [GEOMETRY]: L.ANIMS.map(a => ({ id:a.id, name:a.name, tag:a.tag, source:'local' }))
};
function catalogFor(w,h){
  const key = `${w}x${h}`;
  if(catalog[key]) return catalog[key];
  // Pas encore de pack pour cette geometrie : on renvoie le pack 32x8
  // marque `upscale` plutot qu'une liste vide. Sans ce repli la carte
  // Lovelace n'afficherait aucune vignette sur une 16x16 alors que la
  // decouverte MQTT propose quand meme toutes les animations : deux
  // comportements contradictoires pour le meme panneau.
  return catalog[GEOMETRY].map(a => Object.assign({}, a, { source:'upscale' }));
}

/* ═══ PANNEAUX : statiques + enregistres par le plugin ════════════════ */
const STORE = fs.existsSync('/data') ? '/data/panels.json'
                                     : path.join(__dirname,'panels.json');
function loadStored(){
  try { return JSON.parse(fs.readFileSync(STORE,'utf8')); }
  catch(e){ return []; }
}
function saveStored(){
  const dyn = panels.filter(p => p.dynamic).map(p => {
    // On recopie la composition courante dans la configuration stockee,
    // sinon les couleurs et l'icone seraient perdues au redemarrage.
    p.cfg.compose = Object.assign({}, p.composeFond);   // jamais celle d'une notification
    return p.cfg;
  });
  try { fs.writeFileSync(STORE, JSON.stringify(dyn,null,2)); }
  catch(e){ console.error('[hub] sauvegarde panneaux :', e.message); }
}

const panels = [];
for(const c of PANELS)      panels.push(new Panel(c));
for(const c of loadStored()){
  if(!panels.find(p => p.id === c.id)){
    const p = new Panel(c); p.dynamic = true; p.cfg = c; panels.push(p);
  }
}
console.log('[hub] %d panneau(x) : %s', panels.length,
            panels.map(p=>p.id).join(', ') || '(aucun)');
console.log('[hub] catalogue %s : %d animations, %d retiree(s)', GEOMETRY, animsVisibles().length, RETIREES.size);
// Premiere lecture une fois MQTT lance, puis toutes les 6 h.
if(SITE){
  setTimeout(suivreSite, 5000);
  setInterval(suivreSite, 6*3600*1000).unref();
}

// Les icones sont en cache disque : ce rechargement est quasi instantane
// hors premier demarrage, et ne bloque pas la boucle de rendu.
for(const p of panels){
  const ids = p.compose && p.compose.iconIds;
  if(ids && ids.length)
    p.chargerIcones(ids)
     .then(l => console.log('[%s] %d icone(s) rechargee(s)', p.id, l.length))
     .catch(e => console.error('[%s] icones : %s', p.id, e.message));
}

/* ═══ BOUCLE DE RENDU ═════════════════════════════════════════════════ */
// Horloge fine (8 ms) : chaque dalle rend a sa propre cadence (Panel.periode).
setInterval(() => {
  const now = Date.now();
  for(const p of panels){
    if(now < p.prochaine) continue;
    const dt = p.derniere ? Math.min(0.1, (now - p.derniere)/1000) : 1/FPS;
    p.derniere = now;
    p.prochaine = p.prochaine + p.periode > now ? p.prochaine + p.periode : now + p.periode;
    try { p.tick(dt); }
    catch(e){ if(!p.err){ console.error('[%s] rendu : %s', p.id, e.message); p.err=true; } }
  }
}, 8);

/* ═══ MQTT + DECOUVERTE HOME ASSISTANT ════════════════════════════════ */
let mq = null;
const BY_NAME = {}, BY_ID = {};
const indexer = lib => lib.ANIMS.forEach(a => { BY_NAME[a.name]=a.id; BY_ID[a.id]=a.name; });
indexer(L);

/* Direct : le hub suit Home Assistant et lance tout seul le match ou la
   course (live/ha.js). Choisir une animation a la main QUITTE le direct et
   repasse la dalle en mode « Arret » : sans cela le suivi automatique
   reprendrait la dalle a la mise a jour suivante. Pour rearmer, rechoisir
   le mode (Auto, Rugby, F1). */
// « Animations » = pas de direct : la dalle joue son animation choisie.
const LIVE_LIBELLE = { off:'Animations', auto:'Auto', rugby:'Rugby', f1:'F1', infos:'Infos' };
for(const k of Object.keys(LIVE_LIBELLE)) if(!HA.MODES.includes(k)) delete LIVE_LIBELLE[k];   // mode pas encore gere par le pont
const LIVE_VALEUR  = { 'arrêt':'off', arret:'off' }; for(const k in LIVE_LIBELLE){ LIVE_VALEUR[LIVE_LIBELLE[k].toLowerCase()] = k; LIVE_VALEUR[k] = k; }
const suivi = HA.create({
  cfg: CFG,
  panels: () => panels,
  send: (p, msg) => p.liveUpdate(msg),
  changed: p => publishState(p),
  fichier: fs.existsSync('/data') ? '/data/live.json' : path.join(__dirname, 'live.json'),
  log: console.log
});
function quitterDirect(p){
  p.live = null;
  if(suivi.getFollow(p.id).mode !== 'off') suivi.setFollow(p.id, { mode:'off' });
}

const stateTopic = p => `${BASE}/${p.id}/state`;
const availTopic = () => `${BASE}/status`;

function publishState(p){
  if(!mq) return;
  // Le select refuse une valeur absente de ses options : si l'animation de
  // fond n'est pas dans la selection, on republie la liste qui l'inclut.
  if(p.optionsPubliees && !p.optionsPubliees.has(p.animationFond)) discovery(p);
  const s = p.state();
  mq.publish(stateTopic(p), JSON.stringify({
    power: s.power ? 'ON' : 'OFF',
    animation: BY_ID[p.animationFond] || p.animationFond,
    notification: s.flash ? (BY_ID[s.flash] || s.flash) : 'Aucune',
    file: s.file,
    brightness: s.brightness,
    text: s.text,
    compose_text: s.compose.text,
    compose_text2: s.compose.text2,
    icon: (s.compose.iconIds || []).join(','),
    icon_side: s.compose.iconSide,
    live_mode: LIVE_LIBELLE[suivi.getFollow(p.id).mode],
    driver: suivi.getFollow(p.id).driver,
    direct: suivi.direct(p)
  }), { retain:true });
  p.directPublie = suivi.direct(p);
}

function discovery(p){
  const dev = {
    identifiers: [`wledhub_${p.id}`],
    name: p.name,
    manufacturer: 'domo-lab31 - Kenny3231',
    model: `Panneau WLED ${p.width}x${p.height}`
  };
  const common = {
    availability_topic: availTopic(),
    state_topic: stateTopic(p),
    device: dev, qos: 0
  };
  const send = (comp, obj, cfg) =>
    mq.publish(`${DISCOVERY}/${comp}/wledhub_${p.id}/${obj}/config`,
               JSON.stringify(cfg), { retain:true });

  send('switch','power', Object.assign({}, common, {
    name:'Alimentation', unique_id:`wledhub_${p.id}_power`,
    command_topic:`${BASE}/${p.id}/set/power`,
    value_template:'{{ value_json.power }}',
    payload_on:'ON', payload_off:'OFF', icon:'mdi:led-strip-variant' }));

  // Seulement la selection, plus l'animation en cours si elle n'en fait
  // pas partie (sinon le select passerait en « inconnu »).
  // Dalle a pack natif : tout son catalogue (hors retirees), la selection vise le 32x8.
  if(p.lib !== L) indexer(p.lib);
  const ids = p.lib === L ? animsChoisies().map(a => a.id)
                          : p.lib.ANIMS.filter(a => !p.lib.retirees.has(a.id)).map(a => a.id);
  if(!ids.includes(p.animationFond) && p.lib.getAnim(p.animationFond)) ids.push(p.animationFond);
  p.optionsPubliees = new Set(ids);
  send('select','animation', Object.assign({}, common, {
    name:'Animation', unique_id:`wledhub_${p.id}_anim`,
    command_topic:`${BASE}/${p.id}/set/animation`,
    value_template:'{{ value_json.animation }}',
    options: ids.map(id => BY_ID[id]), icon:'mdi:animation-play' }));

  // La file d'attente, visible dans Home Assistant.
  send('sensor','notification', Object.assign({}, common, {
    name:'Notification en cours', unique_id:`wledhub_${p.id}_notif`,
    value_template:'{{ value_json.notification }}', icon:'mdi:bell-ring' }));
  send('sensor','file', Object.assign({}, common, {
    name:'Notifications en attente', unique_id:`wledhub_${p.id}_file`,
    value_template:'{{ value_json.file }}', icon:'mdi:tray-full',
    state_class:'measurement' }));

  send('number','brightness', Object.assign({}, common, {
    name:'Luminosite', unique_id:`wledhub_${p.id}_bri`,
    command_topic:`${BASE}/${p.id}/set/brightness`,
    value_template:'{{ value_json.brightness }}',
    min:0, max:100, step:5, unit_of_measurement:'%', icon:'mdi:brightness-6' }));

  send('text','message', Object.assign({}, common, {
    name:'Message', unique_id:`wledhub_${p.id}_txt`,
    command_topic:`${BASE}/${p.id}/set/text`,
    value_template:'{{ value_json.text }}',
    max:64, icon:'mdi:message-text' }));

  // Composition : pilotable depuis une automatisation sans passer par la
  // carte. L'icone n'est exposee que la ou elle peut s'afficher.
  send('text','compose_text', Object.assign({}, common, {
    name:'Composition texte', unique_id:`wledhub_${p.id}_ctxt`,
    command_topic:`${BASE}/${p.id}/set/compose_text`,
    value_template:'{{ value_json.compose_text }}',
    max:64, icon:'mdi:format-text' }));

  send('text','compose_text2', Object.assign({}, common, {
    name:'Composition texte 2', unique_id:`wledhub_${p.id}_ctxt2`,
    command_topic:`${BASE}/${p.id}/set/compose_text2`,
    value_template:'{{ value_json.compose_text2 }}',
    max:64, icon:'mdi:format-text-variant' }));

  // Direct : le hub suit Home Assistant (voir live/ha.js).
  send('select','live_mode', Object.assign({}, common, {
    name:'Mode', unique_id:`wledhub_${p.id}_live`,
    command_topic:`${BASE}/${p.id}/set/live_mode`,
    value_template:'{{ value_json.live_mode }}',
    options: Object.values(LIVE_LIBELLE), icon:'mdi:broadcast' }));
  send('text','driver', Object.assign({}, common, {
    name:'Pilote suivi', unique_id:`wledhub_${p.id}_driver`,
    command_topic:`${BASE}/${p.id}/set/driver`,
    value_template:'{{ value_json.driver }}',
    min:3, max:3, pattern:'^[A-Za-z]{3}$', icon:'mdi:racing-helmet' }));
  send('sensor','direct', Object.assign({}, common, {
    name:'Direct en cours', unique_id:`wledhub_${p.id}_direct`,
    value_template:'{{ value_json.direct }}', icon:'mdi:soccer-field' }));

  if(p.height === 8){
    send('text','icon', Object.assign({}, common, {
      name:'Icones LaMetric', unique_id:`wledhub_${p.id}_icon`,
      command_topic:`${BASE}/${p.id}/set/icon`,
      value_template:'{{ value_json.icon }}',
      max:32, icon:'mdi:emoticon-outline' }));

    send('select','icon_side', Object.assign({}, common, {
      name:'Position icone', unique_id:`wledhub_${p.id}_iside`,
      command_topic:`${BASE}/${p.id}/set/icon_side`,
      value_template:'{{ value_json.icon_side }}',
      options:['left','center','right'], icon:'mdi:arrow-expand-horizontal' }));
  }
}

function handleCommand(panelId, field, payload){
  const p = panels.find(x => x.id === panelId);
  if(!p) return;
  const v = payload.toString().trim();
  switch(field){
    case 'power':      p.annulerFile(); p.power = (v.toUpperCase()==='ON'); break;
    case 'brightness': p.brightness = Math.max(0,Math.min(100,parseFloat(v)||0)); break;
    case 'animation':  p.annulerFile(); quitterDirect(p); p.load(BY_NAME[v] || v); break;
    case 'live_mode':  if(LIVE_VALEUR[v.toLowerCase()]) suivi.setFollow(p.id, { mode:LIVE_VALEUR[v.toLowerCase()] }); break;
    case 'driver':     try { suivi.setFollow(p.id, { driver:v }); } catch(e){ console.warn('[%s] %s', p.id, e.message); } break;
    case 'text':       p.text = v.slice(0,256); if(p.animation==='message') p.load('message'); break;
    case 'compose_text':  p.majCompose({ text:v.slice(0,128) });  break;
    case 'compose_text2': p.majCompose({ text2:v.slice(0,128) }); break;
    case 'icon':
      // « 1431 » ou « 1431,510,1078 » ou vide pour tout retirer.
      p.chargerIcones(v === '' || v === 'none' ? [] : v.split(','))
       .then(() => { saveStored(); publishState(p); })
       .catch(e => console.error('[%s] icones : %s', p.id, e.message));
      break;
    case 'icon_side':
      if(['left','center','right'].indexOf(v) >= 0) p.majCompose({ iconSide:v });
      break;
    case 'flash': {
      let j; try { j = JSON.parse(v); } catch(e){ j = { animation:v }; }
      if(typeof j !== 'object' || j === null) j = { animation:String(v) };
      p.flash(Object.assign({}, j, { animation: BY_NAME[j.animation] || j.animation }));
      return;   // flash publie lui-meme l'etat
    }
    default: return;
  }
  publishState(p);
}

/* Dans l'add-on, le Superviseur fournit les identifiants du broker. */
async function mqttCreds(){
  if(CFG.mqtt_host) return {
    host:CFG.mqtt_host, port:CFG.mqtt_port||1883,
    username:CFG.mqtt_user||undefined, password:CFG.mqtt_password||undefined };
  const tok = process.env.SUPERVISOR_TOKEN;
  if(!tok) return null;
  try{
    const r = await new Promise((res,rej)=>{
      http.get({host:'supervisor',path:'/services/mqtt',
        headers:{Authorization:'Bearer '+tok}}, resp=>{
        let d=''; resp.on('data',c=>d+=c); resp.on('end',()=>res(JSON.parse(d)));
      }).on('error',rej);
    });
    if(r.result!=='ok') return null;
    console.log('[hub] broker MQTT fourni par le Superviseur');
    return { host:r.data.host, port:r.data.port,
             username:r.data.username, password:r.data.password };
  }catch(e){ return null; }
}

(async () => {
  if(!mqttLib){ console.warn('[hub] module mqtt absent : API HTTP seule'); return; }
  const c = await mqttCreds();
  if(!c){ console.warn('[hub] pas de broker MQTT : API HTTP seule'); return; }

  mq = mqttLib.connect(`mqtt://${c.host}:${c.port}`, {
    username:c.username, password:c.password,
    will:{ topic:availTopic(), payload:'offline', retain:true }
  });

  mq.on('connect', () => {
    console.log('[hub] MQTT connecte a %s:%s', c.host, c.port);
    mq.publish(availTopic(), 'online', { retain:true });
    for(const p of panels){ discovery(p); publishState(p); }
    mq.subscribe(`${BASE}/+/set/+`);
    mq.subscribe(`${BASE}/+/flash`);
  });

  mq.on('message', (topic, payload) => {
    const t = topic.split('/');
    if(t[2]==='flash')    handleCommand(t[1],'flash',payload);
    else if(t[2]==='set') handleCommand(t[1],t[3],payload);
  });

  mq.on('error', e => console.error('[hub] MQTT :', e.message));
})();

// Le direct se termine de lui-meme (tableau final) : on republie le capteur.
suivi.start();
setInterval(() => { for(const p of panels) if(p.directPublie !== suivi.direct(p)) publishState(p); }, 5000).unref();

/* ═══ API HTTP (pour Node-RED) ════════════════════════════════════════ */
http.createServer((req,res) => {
  const url = req.url.split('?')[0];

  // CORS indispensable : la carte Lovelace est servie par Home Assistant
  // sur le port 8123 et interroge ce hub sur 8099. Sans ces en-tetes le
  // navigateur bloque toutes les requetes de la carte.
  const CORS = { 'X-Content-Type-Options':'nosniff', 'Vary':'Origin' };
  const json = (code,obj) => {
    res.writeHead(code, Object.assign({'Content-Type':'application/json'}, CORS));
    res.end(JSON.stringify(obj));
  };

  // Voir « SECURITE DE L'API » plus haut.
  if(!hoteAutorise(req.headers.host)) return json(403, {error:'hote refuse'});

  const origine = req.headers.origin;
  if(origine && origineLocale(origine)){
    CORS['Access-Control-Allow-Origin'] = origine;
    CORS['Access-Control-Allow-Methods'] = 'GET, POST, DELETE, OPTIONS';
    CORS['Access-Control-Allow-Headers'] = 'Content-Type';
    CORS['Access-Control-Max-Age'] = '600';
  }
  if(req.method === 'OPTIONS'){ res.writeHead(204, CORS); return res.end(); }

  if(req.method !== 'GET' && req.method !== 'HEAD'){
    if(origine && !origineLocale(origine)) return json(403, {error:'origine refusee'});
    if(req.method === 'POST' && !/^application\/json\b/i.test(req.headers['content-type'] || ''))
      return json(415, {error:'Content-Type: application/json attendu'});
  }

  if(req.method==='GET' && url==='/api/panels')
    return json(200, panels.map(p => Object.assign(
      {id:p.id,name:p.name,width:p.width,height:p.height}, p.state())));

  if(req.method==='GET' && url==='/api/animations')
    return json(200, animsVisibles().map(a => ({id:a.id,name:a.name,tag:a.tag,selected:estChoisie(a.id)})));

  if(req.method==='GET' && url==='/api/selection')
    return json(200, { tout: !SELECTION, ids: animsChoisies().map(a => a.id), total: animsVisibles().length, retirees: [...RETIREES] });

  if(req.method==='POST' && url==='/api/selection'){
    let body='';
    // Un corps demesure serait avale en memoire : on coupe la connexion.
    req.on('data',c=>{ body+=c; if(body.length > CORPS_MAX) req.destroy(); });
    req.on('end',()=>{
      let j; try{ j=JSON.parse(body||'{}'); }
      catch(e){ return json(400,{error:'JSON invalide'}); }
      if(!j.tout && !Array.isArray(j.ids)) return json(400,{error:'ids (liste) ou tout:true attendu'});
      let err;
      try { err = enregistrerSelection(j.tout ? null : j.ids); }
      catch(e){ return json(500,{error:e.message}); }
      if(err) return json(400,{error:err});
      json(200, { tout: !SELECTION, ids: animsChoisies().map(a => a.id), total: animsVisibles().length, retirees: [...RETIREES] });
    });
    return;
  }

  // Catalogue filtre par geometrie : ?w=32&h=8
  if(req.method==='GET' && url==='/api/catalog'){
    const q = new URLSearchParams(req.url.split('?')[1]||'');
    const w = parseInt(q.get('w'),10)||L.W, h = parseInt(q.get('h'),10)||L.H;
    return json(200, {
      geometry:`${w}x${h}`,
      animations: catalogFor(w,h).filter(a => visible(a.id)).map(a => Object.assign({}, a,
        { category: CAT_OF[a.id] || null, selected: estChoisie(a.id) })),
      categories: CATEGORIES.map(c => ({ id:c.id, name:c.name })),
      selection_active: !!SELECTION
    });
  }

  // Le moteur, servi a la carte Lovelace pour animer ses apercus.
  if(req.method==='GET' && url==='/api/engine.js'){
    // Sans cette en-tete, le navigateur peut resservir un moteur perime
    // apres une mise a jour de l'add-on : la carte afficherait alors un
    // rendu different de celui de la dalle, ce qui est tout l'inverse
    // du but recherche.
    res.writeHead(200, Object.assign({
      'Content-Type':'application/javascript; charset=utf-8',
      'Cache-Control':'no-cache'
    }, CORS));
    // ?w=256&h=64 : le pack natif de cette taille s'il existe (page d'apercu).
    const q = new URLSearchParams(req.url.split('?')[1]||'');
    const k = (parseInt(q.get('w'),10)||0) + 'x' + (parseInt(q.get('h'),10)||0);
    const natif = NATIFS.includes(k) && packPour(...k.split('x').map(Number)) !== L;
    return res.end(fs.readFileSync(natif ? path.join(__dirname,'packs',k,'wled-animations.js')
                                         : path.join(__dirname,'wled-animations.js')));
  }

  // Categories du pack d'une taille (page d'apercu).
  if(req.method==='GET' && url==='/api/categories'){
    const q = new URLSearchParams(req.url.split('?')[1]||'');
    const k = (parseInt(q.get('w'),10)||0) + 'x' + (parseInt(q.get('h'),10)||0);
    const lib = NATIFS.includes(k) ? packPour(...k.split('x').map(Number)) : L;
    const f = lib !== L ? path.join(__dirname,'packs',k,'categories.json') : path.join(__dirname,'categories.json');
    const ret = lib !== L ? lib.retirees : RETIREES;
    let cats = [];
    try { cats = JSON.parse(fs.readFileSync(f,'utf8')).categories || []; } catch(e){}
    cats = cats.map(c => Object.assign({}, c, { animations:(c.animations||[]).filter(id => !ret.has(id)) }))
               .filter(c => c.animations.length);
    return json(200, { categories:cats, retirees:[...ret] });
  }

  // Logos des clubs deja charges, pour que l'apercu les montre comme la dalle.
  if(req.method==='GET' && url==='/api/logos'){
    const out = {};
    for(const [id, im] of Object.entries(LOGOS_CLUBS)) out[id] = { w:im.w, h:im.h, rgba:Buffer.from(im.rgba.buffer, im.rgba.byteOffset, im.rgba.byteLength).toString('base64') };
    return json(200, out);
  }

  // Page d'apercu : toutes les animations jouees dans le navigateur, clic = envoi sur la dalle.
  if(req.method==='GET' && (url==='/apercu' || url==='/apercu/')){
    res.writeHead(200, { 'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-cache',
                         'X-Content-Type-Options':'nosniff' });
    return res.end(fs.readFileSync(path.join(__dirname,'apercu.html')));
  }

  // Recherche dans la galerie LaMetric. On passe par le hub plutot que
  // d'appeler LaMetric depuis le navigateur : la carte garde une seule
  // origine a joindre, et le decodage se fait au meme endroit.
  if(req.method==='GET' && url==='/api/icons'){
    const q = new URLSearchParams(req.url.split('?')[1]||'');
    LM.rechercher({
      q: q.get('q') || '',
      categorie: q.get('cat') || '',
      page: parseInt(q.get('page'),10) || 0,
      nb: Math.min(120, parseInt(q.get('nb'),10) || 60)
    }).then(r => json(200, r))
      .catch(e => json(502, { error: e.message }));
    return;
  }

  // Une icone decodee : { id, w, h, anime, frames:[{delai, rgba:[...] }] }
  const ico = url.match(/^\/api\/icon\/(\d+)$/);
  if(req.method==='GET' && ico){
    LM.icone(ico[1])
      .then(i => json(200, i))
      .catch(e => json(404, { error: e.message }));
    return;
  }

  // Enregistrement d'un panneau par le plugin Home Assistant.
  if(req.method==='POST' && url==='/api/panels'){
    let body='';
    // Un corps demesure serait avale en memoire : on coupe la connexion.
    req.on('data',c=>{ body+=c; if(body.length > CORPS_MAX) req.destroy(); });
    req.on('end',()=>{
      let c; try{ c=JSON.parse(body||'{}'); }
      catch(e){ return json(400,{error:'JSON invalide'}); }
      if(!c.id || !c.host) return json(400,{error:'id et host obligatoires'});
      if(!/^[a-z0-9_-]{1,40}$/i.test(String(c.id)))
        return json(400,{error:'id : lettres, chiffres, tiret et souligne, 40 au plus'});
      // La dalle recoit de l'UDP en continu : on refuse d'arroser une
      // adresse publique, et donc de servir de relais vers Internet.
      if(!hoteDalleOk(c.host))
        return json(400,{error:'host : adresse privee ou nom local attendu'});
      const port = c.port === undefined ? 21324 : parseInt(c.port,10);
      if(!(port >= 1 && port <= 65535)) return json(400,{error:'port invalide'});
      c.port = port;
      c.width  = Math.max(8, Math.min(256, parseInt(c.width,10)  || 32));
      c.height = Math.max(8, Math.min(64,  parseInt(c.height,10) || 8));
      if(!panels.find(p => p.id===c.id) && panels.filter(p => p.dynamic).length >= PANNEAUX_MAX)
        return json(429,{error:'trop de panneaux enregistres'});

      // Le plugin Home Assistant reenregistre ses panneaux a CHAQUE
      // demarrage du coeur, et n'envoie que la geometrie. Sans cette
      // reprise, la composition, l'animation, la luminosite et l'etat
      // seraient remis a zero a chaque redemarrage de Home Assistant.
      const old = panels.findIndex(p => p.id===c.id);
      let repris = null;
      if(old>=0){
        const a = panels[old];
        repris = {
          compose: Object.assign({}, a.compose), icones: a.icones,
          animation: a.animation, brightness: a.brightness,
          power: a.power, text: a.text
        };
        try{ a.sock.close(); }catch(e){}
        panels.splice(old,1);
      }
      // Ce que le plugin envoie l'emporte ; le reste est repris tel quel.
      const fusion = Object.assign({}, repris ? {
        compose: repris.compose, animation: repris.animation,
        brightness: repris.brightness, power: repris.power, text: repris.text
      } : {}, c);

      const p = new Panel(fusion); p.dynamic = true; p.cfg = fusion;
      // Les images sont deja decodees : inutile de retourner chez LaMetric.
      if(repris && repris.icones && repris.icones.length){
        p.icones = repris.icones;
        p.majCompose({});
      }
      panels.push(p); saveStored();
      console.log('[hub] panneau enregistre : %s (%dx%d @ %s)', p.id, p.width, p.height, p.host);
      json(200, Object.assign({id:p.id,name:p.name,width:p.width,height:p.height}, p.state()));
    });
    return;
  }

  const del = url.match(/^\/api\/panel\/([\w-]+)$/);
  if(req.method==='DELETE' && del){
    const i = panels.findIndex(p => p.id===del[1]);
    if(i<0) return json(404,{error:'panneau inconnu'});
    const p = panels[i];
    p.frame.fill(0); p.flush();
    setTimeout(()=>{ try{ p.sock.close(); }catch(e){} },150);
    panels.splice(i,1); saveStored(); suivi.forget(del[1]);
    console.log('[hub] panneau retire : %s', del[1]);
    return json(200,{removed:del[1]});
  }

  // Direct : un match (ou une course) pilote la dalle, voir wled-hub/live/.
  //   POST   {sport?, match?, event?}   instantane et/ou fait de jeu
  //   POST   {stop:true} ou DELETE      rend la dalle a son animation
  //   GET                               etat de la session
  const lv = url.match(/^\/api\/panel\/([\w-]+)\/live$/);
  if(lv){
    const p = panels.find(x => x.id===lv[1]);
    if(!p) return json(404,{error:'panneau inconnu'});
    if(req.method==='GET') return json(200, p.live ? Object.assign({live:true}, p.live.state()) : {live:false});
    if(req.method==='DELETE'){ quitterDirect(p); return json(200,{live:false}); }   // et le mode repasse a Arret
    if(req.method==='POST'){
      let body='';
      // Un corps demesure serait avale en memoire : on coupe la connexion.
      req.on('data',c=>{ body+=c; if(body.length > CORPS_MAX) req.destroy(); });
      req.on('end',()=>{
        let j; try{ j=JSON.parse(body||'{}'); }
        catch(e){ return json(400,{error:'JSON invalide'}); }
        try { json(200, p.liveUpdate(j)); }
        catch(e){ json(400,{error:e.message}); }
      });
      return;
    }
  }

  // Suivi automatique de Home Assistant : {mode: off|auto|rugby|f1, driver: TLA}
  const fw = url.match(/^\/api\/panel\/([\w-]+)\/follow$/);
  if(fw){
    const p = panels.find(x => x.id===fw[1]);
    if(!p) return json(404,{error:'panneau inconnu'});
    const etat = () => Object.assign({}, suivi.getFollow(p.id), { direct: suivi.direct(p), ha: suivi.connecte });
    if(req.method==='GET') return json(200, etat());
    if(req.method==='POST'){
      let body='';
      req.on('data',c=>{ body+=c; if(body.length > CORPS_MAX) req.destroy(); });
      req.on('end',()=>{
        let j; try{ j=JSON.parse(body||'{}'); }
        catch(e){ return json(400,{error:'JSON invalide'}); }
        if(typeof j !== 'object' || j === null || Array.isArray(j)) return json(400,{error:'objet JSON attendu'});
        try { suivi.setFollow(p.id, j); }
        catch(e){ return json(400,{error:e.message}); }
        publishState(p);
        json(200, etat());
      });
      return;
    }
  }

  const m = url.match(/^\/api\/panel\/([\w-]+)(\/flash)?$/);
  if(req.method==='POST' && m){
    const p = panels.find(x => x.id===m[1]);
    if(!p) return json(404,{error:'panneau inconnu'});
    let body='';
    // Un corps demesure serait avale en memoire : on coupe la connexion.
    req.on('data',c=>{ body+=c; if(body.length > CORPS_MAX) req.destroy(); });
    req.on('end',()=>{
      let j; try{ j=JSON.parse(body||'{}'); }
      catch(e){ return json(400,{error:'JSON invalide'}); }
      if(m[2]){
        const r = p.flash(Object.assign({}, j, { animation: BY_NAME[j.animation]||j.animation }));
        if(!r) return json(400,{error:'animation inconnue'});
        return json(200, Object.assign(p.state(), r));
      } else {
        if(j.power!==undefined || j.animation!==undefined) p.annulerFile();
        if(j.animation!==undefined) quitterDirect(p); // choisir une animation a la main quitte le direct
        if(j.power!==undefined)      p.power = !!j.power;
        if(j.brightness!==undefined) p.brightness = Math.max(0,Math.min(100,+j.brightness));
        if(j.text!==undefined)       p.text = String(j.text).slice(0,256);

        const maj = lireCompose(j);
        if(Object.keys(maj).length) p.majCompose(maj);

        if(j.animation!==undefined)  p.load(BY_NAME[j.animation]||j.animation);
        else if(j.text!==undefined && p.animation==='message') p.load('message');

        // Les icones sont asynchrones : au premier usage il faut un
        // aller-retour chez LaMetric, donc on repond apres.
        // `icons` est la forme courante ; `icon` reste accepte, y compris
        // sous la forme « 1431,510 » pratique depuis Node-RED.
        const demande = j.icons !== undefined ? j.icons : j.icon;
        if(demande !== undefined){
          const liste = Array.isArray(demande) ? demande
            : (demande === null || demande === '' ? []
               : String(demande).split(','));
          p.chargerIcones(liste)
           .then(() => { if(p.dynamic) saveStored(); publishState(p); json(200, p.state()); })
           .catch(e => json(502, { error: e.message }));
          return;
        }
        if(Object.keys(maj).length && p.dynamic) saveStored();
      }
      publishState(p);
      json(200, p.state());
    });
    return;
  }
  json(404,{error:'route inconnue'});
}).listen(HTTP_PORT, () => console.log('[hub] API HTTP sur le port %d', HTTP_PORT));

/* ═══ ARRET PROPRE ════════════════════════════════════════════════════ */
function bye(){
  console.log('[hub] arret');
  // trame noire sur chaque panneau, puis WLED reprend son effet
  for(const p of panels){ p.frame.fill(0); p.flush(); }
  if(mq) mq.publish(availTopic(),'offline',{retain:true});
  setTimeout(()=>process.exit(0),200);
}
process.on('SIGINT',bye);
process.on('SIGTERM',bye);
