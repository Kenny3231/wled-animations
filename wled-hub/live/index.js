/* ═══════════════════════════════════════════════════════════════════════
   index.js — session de direct : un match (ou une course) sur une dalle
   Realise par domo-lab31 - Kenny3231

   Une session recoit des messages JSON (instantane du match, fait de jeu)
   et rend, image par image, un tampon RGB a la taille exacte de la dalle.
   Le panneau du hub l'envoie tel quel (Panel.sendNative).

     const live = require('./live');
     const s = live.create(128, 64, 'rugby');
     s.update({ match:{ home_name:'Toulouse', ... }, event:{ type:'try', side:'home' } });
     const buf = s.step(1/40);      // Float32Array(w*h*3), 0..255

   Les faits de jeu passent par une file : deux essais a la suite
   s'affichent l'un apres l'autre, chacun en entier, et le score ne monte
   qu'a la fin de la scene, comme sur une retransmission.

   Un sport est un module de ce dossier (voir rugby.js pour le contrat).
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const { Canvas, clamp } = require('./gfx.js');
const logos = require('./logos.js');

// Un sport = un module de ce dossier. Ajouter un sport : un fichier et une ligne ici.
const SPORTS = { rugby: require('./rugby.js'), f1: require('./f1.js'), infos: require('./infos.js') };

const FILE_MAX    = 8;          // faits de jeu en attente : au-dela, le plus ancien saute sa scene
const LINGER      = 300;        // secondes ou le tableau final reste affiche
const SILENCE_MAX = 6 * 3600;   // plus aucune nouvelle depuis 6 h : on rend la dalle

class LiveSession {
  constructor(w, h, sport){
    this.sp = Object.hasOwn(SPORTS, sport) ? SPORTS[sport] : null;
    if(!this.sp) throw new Error('sport inconnu : ' + sport + ' (disponibles : ' + Object.keys(SPORTS).join(', ') + ')');
    this.sport = sport; this.w = w; this.h = h;
    this.st = this.sp.init();
    this.main = new Canvas(w, h);
    this.alt  = new Canvas(w, h);
    this.now = 0; this.silence = 0; this.finDepuis = 0;
    this.queue = []; this.cur = null; this.active = true;
  }

  get idle(){ return !this.cur && !this.queue.length; }

  /** Applique un message. Leve une Error (message lisible) s'il est mal forme. */
  update(msg){
    if(!msg || typeof msg !== 'object' || Array.isArray(msg)) throw new Error('objet JSON attendu');
    if(msg.stop){ this.active = false; return { queued:false }; }
    for(const k of ['match', 'event'])
      if(msg[k] != null && (typeof msg[k] !== 'object' || Array.isArray(msg[k]))) throw new Error(k + ' : objet attendu');

    this.active = true; this.silence = 0;
    // merge peut deduire des faits de jeu de l'instantane (la F1 compare les
    // positions d'un instantane a l'autre) : il les renvoie en tableau.
    const deduits = msg.match ? this.sp.merge(this.st, msg.match, this.now, this.idle) : null;
    const evs = (Array.isArray(deduits) ? deduits : []).concat(msg.event ? [msg.event] : []);
    let queued = false;
    for(const ev of evs){
      const item = this.sp.accept(this.st, ev, this.now);
      if(item){
        if(this.queue.length >= FILE_MAX){
          // File pleine : le plus ancien saute sa scene mais garde ses effets,
          // sinon le score et le statut ne se rattraperaient jamais.
          const old = this.queue.shift();
          this.sp.start(this.st, old, this.now); this.sp.finish(this.st, old, this.now, false);
        }
        this.queue.push(item); queued = true;
      }
    }
    return { queued };
  }

  /** Avance de dt secondes, renvoie le tampon a envoyer. */
  step(dt){
    dt = clamp(dt, 0, 0.25);
    const sp = this.sp, st = this.st;
    this.now += dt; this.silence += dt;
    if(this.silence > SILENCE_MAX) this.active = false;

    if(sp.tick) sp.tick(st, this.now, this.idle);   // travail differe du sport (facultatif)
    if(!this.cur && this.queue.length){
      this.cur = { item:this.queue.shift(), t:0 };
      sp.start(st, this.cur.item, this.now);
    }
    if(this.cur){
      this.cur.t += dt;
      if(this.cur.t >= this.cur.item.D){
        const it = this.cur.item; this.cur = null;
        sp.finish(st, it, this.now, !this.queue.length);
      }
    }

    if(this.cur){
      const t = this.cur.t, D = this.cur.item.D;
      const env = clamp(Math.min(t / 0.3, (D - t) / 0.4), 0, 1);   // fondu entree / sortie
      if(env >= 1) sp.scene(this.main, st, this.cur.item, t);
      else {
        sp.board(this.main, st, this.now);
        sp.scene(this.alt, st, this.cur.item, t);
        this.main.mix(this.main.buf, this.alt.buf, env);
      }
    } else sp.board(this.main, st, this.now);

    // Le match est fini : on laisse le score un moment, puis on rend la dalle.
    if(sp.isOver(st) && this.idle){
      this.finDepuis += dt;
      if(this.finDepuis > LINGER) this.active = false;
    } else this.finDepuis = 0;
    return this.main.buf;
  }

  state(){
    return Object.assign({
      active:this.active, sport:this.sport, queue:this.queue.length,
      playing:this.cur ? this.cur.item.type : null
    }, this.sp.summary(this.st, this.now));
  }
}

function create(w, h, sport){ return new LiveSession(w, h, sport || 'rugby'); }

module.exports = { create, LiveSession, sports:() => Object.keys(SPORTS), logos };
