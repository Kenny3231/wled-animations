/* ═══════════════════════════════════════════════════════════════════════
   f1.js — le direct F1 : tour de chronometrage, drapeaux, depassement, podium
   Realise par domo-lab31 - Kenny3231

   Meme contrat que rugby.js (init, merge, accept, start, finish, board,
   scene, isOver, summary). Particularite : merge() compare l'instantane au
   precedent et RENVOIE les faits de jeu deduits (changement de drapeau,
   depassement du favori, fin de course) ; la session les passe ensuite a
   accept() puis les met en file.

   Message attendu (construit par le pont Home Assistant) :
     { sport:'f1', match:{
         meeting, session, session_type, status, track, lap, total_laps, favorite,
         drivers:[{ tla, number, first, last, team, color, pos, status, headshot }] } }
   Tous les champs sont facultatifs et valides : un message bizarre ne leve rien.

   Toute scene est une fonction pure du temps (pas d'etat entre deux images).
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const G     = require('./gfx.js');
const logos = require('./logos.js');
const { fit, measure, rnd, clamp, lerp, clean } = G;

const WHITE = [255, 255, 255];
const DIM   = [170, 170, 185];
const GOLD  = [255, 205, 40];
const BASE  = [200, 200, 215];   // couleur d'ecurie inconnue
const FLAGCOL = {
  CLEAR:[0, 210, 70], GREEN:[0, 210, 70], YELLOW:[255, 205, 0],
  VSC:[255, 170, 0], SC:[255, 110, 0], RED:[255, 25, 35]
};
const TRACKS  = ['CLEAR', 'YELLOW', 'VSC', 'SC', 'RED'];
const STATUTS = ['pre', 'live', 'suspended', 'break', 'finished', 'finalised', 'ended'];
const FIN     = ['finished', 'finalised', 'ended'];
const DST     = ['', 'pit_in', 'pit_out', 'retired', 'stopped'];
const HORS    = ['pit_in', 'pit_out', 'retired', 'stopped'];   // ne peut pas etre « double »
const BADGE_T = 8;      // s : un badge d'infos (places gagnees/perdues, arret) reste affiche
const STABLE  = 3;      // s : un gain de place doit durer avant d'etre annonce
const REBOND  = 10;     // s : un meme drapeau ne se rejoue pas plus vite
const PAGE_T  = 6;      // s par page du classement
const MORPH   = 0.7;    // s de transition entre deux pages

/* ═══ FAITS DE JEU ═══════════════════════════════════════════════════════ */
const EV = {
  flag:     { D:5.5, title:'DRAPEAU' },
  overtake: { D:7,   title:'DEPASSEMENT' },
  finish:   { D:12,  title:'ARRIVEE' },
  pole:     { D:10,  title:'POLE POSITION' },
  banner:   { D:6,   title:'INFO' },
  lights:   { D:7,   title:'DEPART' },
};
const VIOLET = [190, 80, 255], ORANGE = [255, 140, 0], BLEU = [90, 160, 255], ROUGE = [235, 30, 40];
const PNEU_NOM = { S:'TENDRES', M:'MEDIUMS', H:'DURS', I:'INTER', W:'PLUIE' };

/* ═══ VALIDATION ═════════════════════════════════════════════════════════ */
/** Messages de la direction de course : anglais -> francais (ce qui n'est pas reconnu reste tel quel). */
const TRAD = [
  [/FIA STEWARDS:?\s*/g, ''], [/\s*\(\d\d:\d\d:\d\d\)/g, ''],
  [/INCIDENT INVOLVING CARS?\s+(\d+ \(\w{3}\)(?:,? (?:AND )?\d+ \(\w{3}\))*)/g, (m, c) => 'INCIDENT ENTRE ' + (c.match(/\(\w{3}\)/g) || []).map(x => x.slice(1, 4)).join(' ET ')],
  [/CARS?\s+\d+\s+\((\w{3})\)/g, '$1'], [/\bCAR\s+(\d+)\b/g, 'VOITURE $1'],
  [/\bTURN\s+(\d+)/g, 'VIRAGE $1'], [/\bSECTOR\s+(\d+)/g, 'SECTEUR $1'],
  [/UNDER INVESTIGATION/g, 'EN ENQUETE'], [/\bNOTED\b/g, 'NOTE'],
  [/NO FURTHER (?:INVESTIGATION|ACTION)/g, "PAS D'ENQUETE"], [/WILL BE INVESTIGATED AFTER THE (?:RACE|SESSION)/g, 'ENQUETE APRES LA COURSE'],
  [/CAUSING A COLLISION/g, 'COLLISION PROVOQUEE'], [/LEAVING THE TRACK AND GAINING (?:A LASTING|AN) ADVANTAGE/g, 'SORTIE DE PISTE AVEC AVANTAGE'],
  [/FORCING ANOTHER DRIVER OFF THE TRACK/g, 'A POUSSE UN PILOTE HORS PISTE'], [/MOVING UNDER BRAKING/g, 'CHANGEMENT DE TRAJECTOIRE AU FREINAGE'],
  [/MORE THAN ONE CHANGE OF DIRECTION/g, 'PLUSIEURS CHANGEMENTS DE TRAJECTOIRE'], [/SPEEDING IN THE PIT LANE/g, 'EXCES DE VITESSE AUX STANDS'],
  [/UNSAFE RE-?JOIN(?:ING)?/g, 'REPRISE DANGEREUSE'], [/\bIMPEDING\b/g, 'GENE'],
  [/(\d+) SECOND TIME PENALTY/g, '$1 SECONDES DE PENALITE'], [/DRIVE[- ]THROUGH PENALTY/g, 'DRIVE-THROUGH'], [/STOP\/?GO PENALTY/g, 'STOP AND GO'],
  [/\bPENALTY\b/g, 'PENALITE'], [/\bSERVED\b/g, 'EFFECTUEE'],
  [/MARSHALS ON TRACK/g, 'COMMISSAIRES SUR LA PISTE'], [/TRACK CLEAR/g, 'PISTE LIBRE'],
  [/VIRTUAL SAFETY CAR DEPLOYED|VSC DEPLOYED/g, 'VSC DEPLOYE'], [/VIRTUAL SAFETY CAR ENDING|VSC ENDING/g, 'FIN DU VSC'],
  [/SAFETY CAR DEPLOYED/g, 'SAFETY CAR EN PISTE'], [/SAFETY CAR IN THIS LAP/g, 'SAFETY CAR RENTRE A CE TOUR'],
  [/PIT EXIT OPEN/g, 'SORTIE DES STANDS OUVERTE'], [/PIT EXIT CLOSED/g, 'SORTIE DES STANDS FERMEE'],
  [/PIT LANE OPEN/g, 'VOIE DES STANDS OUVERTE'], [/PIT LANE CLOSED/g, 'VOIE DES STANDS FERMEE'],
  [/DRS ENABLED/g, 'DRS ACTIVE'], [/DRS DISABLED/g, 'DRS DESACTIVE'], [/RED FLAG/g, 'DRAPEAU ROUGE'], [/YELLOW FLAG/g, 'DRAPEAU JAUNE'],
  [/BLACK AND WHITE FLAG/g, 'DRAPEAU NOIR ET BLANC'], [/\bSTOPPED\b/g, 'ARRETEE'], [/\bON TRACK\b/g, 'SUR LA PISTE'], [/\bAT\b/g, 'AU'],
  [/\bAND\b/g, 'ET'], [/\bFOR\b/g, 'POUR'], [/\bDELETED\b/g, 'SUPPRIME'], [/\bTIME\b/g, 'TEMPS'], [/\bLAP\b/g, 'TOUR']
];
const fr = t => TRAD.reduce((x, [a, b]) => x.replace(a, b), String(t == null ? '' : t)).replace(/\s+/g, ' ').trim();
const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const num = (v, a, b) => {
  if(v == null || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? clamp(Math.round(x), a, b) : null;
};

/** '#c8102e', 'c8102e' ou [r,g,b]. */
function couleur(v, def){
  if(Array.isArray(v) && v.length === 3 && v.every(n => Number.isFinite(+n)))
    return v.map(n => clamp(Math.round(+n), 0, 255));
  const m = /^#?([0-9a-f]{6})$/i.exec(String(v == null ? '' : v).trim());
  return m ? [0, 2, 4].map(i => parseInt(m[1].substr(i, 2), 16)) : def;
}

/** Une dalle est sombre : on releve la luminosite des couleurs d'ecurie. */
function lift(c){
  const m = Math.max(c[0], c[1], c[2]);
  if(m >= 190) return c;
  if(m <= 5) return [190, 190, 190];
  return c.map(v => Math.min(255, Math.round(v * 190 / m)));
}
const scale   = (c, k) => c.map(v => v * k);
const contr   = c => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) > 140 ? [0, 0, 0] : WHITE;
const ease    = u => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
const sinus   = (a, b) => 0.5 + 0.5 * Math.sin(a * b);

/** Liste de pilotes bien formes, triee par place. Accepte `color` ou `col`. */
function parseDrivers(arr){
  if(!Array.isArray(arr)) return null;
  const out = [], vus = new Set();
  for(const d of arr.slice(0, 40)){
    if(!d || typeof d !== 'object') continue;
    const tla = str(d.tla, 8).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
    if(!tla || vus.has(tla)) continue;
    vus.add(tla);
    out.push({
      tla, number:str(d.number, 3), first:str(d.first, 30), last:str(d.last, 30) || tla,
      team:str(d.team, 40), col:couleur(d.color !== undefined ? d.color : d.col, BASE),
      pos:num(d.pos, 1, 99), status:DST.includes(d.status) ? d.status : '',
      sec:Array.isArray(d.sec) ? [0, 1, 2].map(i => /^[PGY]$/.test(d.sec[i]) ? d.sec[i] : null) : null,
      best:/^[0-9:.]{1,9}$/.test(d.best) ? d.best : '', int:/^\+[0-9.]{1,8}T?$/.test(d.int) ? d.int : '',
      gap:/^\+[0-9.]{1,8}T?$/.test(d.gap) ? d.gap : '',
      tyre:/^[SMHIW]$/.test(d.tyre) ? d.tyre : '', stops:num(d.stops, 0, 9),
      headshot:typeof d.headshot === 'string' ? d.headshot.slice(0, 300) : ''
    });
  }
  return out.map((d, i) => ({ d, i }))
    .sort((a, b) => ((a.d.pos == null ? 999 : a.d.pos) - (b.d.pos == null ? 999 : b.d.pos)) || (a.i - b.i))
    .map(o => o.d);
}

function kindOf(type, name){
  const un = s => {
    s = String(s || '').toLowerCase();
    if(/sprint/.test(s)) return /(qualif|shootout)/.test(s) ? 'sq' : 'sprint';
    if(/qualif/.test(s)) return 'quali';
    if(/practice|essai|fp\d/.test(s)) return 'practice';
    if(/race|course/.test(s)) return 'race';
    return '';
  };
  return un(type) || un(name);
}
const isRace = st => st.kind === 'race' || st.kind === 'sprint';
const find   = (ds, tla) => ds.find(d => d.tla === tla) || null;
const top3   = ds => ds.filter(d => d.pos != null && d.pos <= 3).slice(0, 3);

/* ═══ ETAT ═══════════════════════════════════════════════════════════════ */
function init(){
  return {
    meeting:'', session:'', stype:'', kind:'', status:'', track:null, trackSeen:null,
    lap:null, total:null, fav:'VER', drivers:[], favPos:null, cand:null,
    flagAt:{}, fresh:true, finEmitted:false, scenePending:false, podium:null, over:false,
    seen:{}, flAt:-99, rain:null, rainAt:-999, ovt:null
  };
}

function merge(st, m, now, idle){
  const evs = [], fresh = st.fresh, avant = st.drivers;
  if(m.meeting !== undefined) st.meeting = str(m.meeting, 60);
  if(m.session !== undefined) st.session = str(m.session, 40);
  if(m.session_type !== undefined) st.stype = str(m.session_type, 30);
  st.kind = kindOf(st.stype, st.session);
  if(m.lap !== undefined) st.lap = num(m.lap, 0, 200);
  if(m.start !== undefined){ const d = new Date(m.start); st.start = isNaN(d) ? null : d; }
  if(m.total_laps !== undefined) st.total = num(m.total_laps, 0, 200);
  if(m.favorite !== undefined){
    const f = str(m.favorite, 8).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
    if(f && f !== st.fav){ st.fav = f; st.favPos = null; st.cand = null; }
  }
  const ds = parseDrivers(m.drivers);
  if(ds){
    // Infos du moment (courses) : places gagnees/perdues et arret, comparees a l'instantane precedent.
    if(!fresh && isRace(st)) for(const d of ds){
      const p = find(avant, d.tla);
      if(!p) continue;
      d.ev = p.ev && p.ev.until > now ? p.ev : null; d.pitUntil = p.pitUntil > now ? p.pitUntil : 0;
      if(!d.status && !p.status && d.pos != null && p.pos != null && d.pos !== p.pos)
        d.ev = { up:d.pos < p.pos, n:Math.abs(d.pos - p.pos), until:now + BADGE_T };
      if(!d.status && ((d.stops != null && p.stops != null && d.stops > p.stops) || (d.tyre && p.tyre && d.tyre !== p.tyre)))
        d.pitUntil = now + BADGE_T;
    }
    st.drivers = ds;
    // Prechargement : la photo doit etre la quand la scene (depassement, podium) demarre.
    for(const d of ds) if(d.headshot) logos.get(d.headshot);
  }

  const was = st.status;
  if(STATUTS.includes(m.status)) st.status = m.status;
  const fin = FIN.includes(st.status), wasFin = FIN.includes(was), race = isRace(st);

  // Drapeau : seul un changement de `track` fait une scene (pas le premier instantane,
  // pas avant le depart ni apres l'arrivee, pas deux fois le meme en moins de REBOND s).
  if(m.track !== undefined){
    const t = m.track == null ? null : String(m.track).toUpperCase();
    st.track = TRACKS.includes(t) ? t : null;
    if(st.track){
      if(!fresh && !fin && st.status !== 'pre'){
        const prev = st.trackSeen || 'CLEAR';
        if(st.track !== prev){
          const flag = st.track === 'CLEAR' ? 'GREEN' : st.track, last = st.flagAt[flag];
          if(last === undefined || now - last >= REBOND){ evs.push({ type:'flag', flag }); st.flagAt[flag] = now; }
        }
      }
      st.trackSeen = st.track;
    }
  }

  // Depassement du favori, deduit des places : un gain n'est annonce que s'il tient STABLE s.
  const fav = find(st.drivers, st.fav);
  if(fav && fav.pos != null){
    const p = fav.pos;
    const ok = race && !fin && (st.status === 'live' || st.status === '') &&
               !['SC', 'VSC', 'RED'].includes(st.track) && !HORS.includes(fav.status);
    if(st.favPos == null || !ok || p >= st.favPos){ st.favPos = p; st.cand = null; }
    else {
      let c = st.cand;
      if(!c || c.pos !== p){
        const dbl = avant.find(d => d.pos === p && d.tla !== fav.tla) || null;
        c = st.cand = { pos:p, from:st.favPos, at:now, tla:dbl ? dbl.tla : null, avant:dbl ? dbl.status : '' };
      }
      if(now - c.at >= STABLE){
        const dbl = c.tla ? find(st.drivers, c.tla) : null;
        const bon = dbl && !HORS.includes(c.avant) && !HORS.includes(dbl.status) && (dbl.pos == null || dbl.pos > p);
        if(bon) evs.push({ type:'overtake', from:c.from, to:p, fav:Object.assign({}, fav), passed:Object.assign({}, dbl) });
        st.favPos = p; st.cand = null;
      }
    }
  }

  // Faits annonces en bandeau : chacun une seule fois (cle `seen`), jamais au premier instantane.
  const vivant = !fresh && ['live', 'suspended', 'break'].includes(st.status);
  const nouveau = k => { if(st.seen[k]) return false; st.seen[k] = 1; return vivant; };
  const bandeau = (titre, sous, col, tla) => evs.push({ type:'banner', titre, sous, col, tla });
  if(!fresh && was === 'pre' && st.status === 'live' && race) evs.push({ type:'lights' });
  if(race && st.lap != null && st.total && st.lap >= st.total && nouveau('dernier')) bandeau('DERNIER TOUR', st.total + ' TOURS', GOLD);
  const fl = m.fastest;
  if(race && fl && fl.tla && fl.time && st.lap >= 2 && nouveau('fl:' + fl.tla + fl.time) && now - st.flAt >= 20){
    st.flAt = now; bandeau('MEILLEUR TOUR', fl.tla + ' ' + str(fl.time, 9), VIOLET, fl.tla);
  }
  for(const p of Array.isArray(m.penalties) ? m.penalties.slice(0, 6) : []){
    const t = String(p.text || ''), n = /(\d+)\s*SECOND/i.exec(t);
    if(nouveau('pen:' + p.driver + t)) bandeau('PENALITE ' + str(p.driver, 3), n ? n[1] + ' SECONDES' : /DRIVE/i.test(t) ? 'DRIVE-THROUGH' : /STOP/i.test(t) ? 'STOP AND GO' : str(fr(t), 40), ROUGE, p.driver);
  }
  for(const i of Array.isArray(m.investigations) ? m.investigations.slice(0, 6) : [])
    if(nouveau('inv:' + (i.drivers || []).join('/') + i.reason)) bandeau('ENQUETE', str((i.drivers || []).join(' ') + ' : ' + fr(i.reason), 160), ORANGE, (i.drivers || [])[0]);
  const rc = m.control;
  if(rc && rc.text && !/^(Flag|SafetyCar)$/i.test(rc.cat || '') && !/DELETED|TRACK LIMITS/i.test(rc.text) && nouveau('rc:' + rc.id)) bandeau('DIRECTION DE COURSE', str(fr(rc.text), 200), BLEU);
  const inc = m.incident;
  if(inc && inc.id && nouveau('inc:' + inc.id)) bandeau('INCIDENT PISTE', str((inc.tla || '') + ' ' + fr(inc.reason), 120), ORANGE, inc.tla);
  for(const [tla, l] of Object.entries(m.limits && typeof m.limits === 'object' ? m.limits : {}).slice(0, 22)){
    if(l.penalty && nouveau('lim:' + tla + 'p')) bandeau('LIMITES DE PISTE', tla + ' PENALITE', ROUGE, tla);
    else if(l.warning && nouveau('lim:' + tla + 'w')) bandeau('LIMITES DE PISTE', tla + ' DRAPEAU NOIR ET BLANC', GOLD, tla);
  }
  const rain = num(m.rain, 0, 100);
  if(m.rain !== undefined){
    if(vivant && rain != null && rain >= 40 && (st.rain == null || rain > st.rain) && now - st.rainAt >= 600){ st.rainAt = now; bandeau('RISQUE DE PLUIE', rain + ' %', BLEU); }
    st.rain = rain;
  }
  if(typeof m.overtake_mode === 'boolean'){
    if(vivant && race && st.ovt != null && st.ovt !== m.overtake_mode) bandeau('MODE DEPASSEMENT', m.overtake_mode ? 'ACTIVE' : 'COUPE', m.overtake_mode ? [0, 210, 70] : GRIS);
    st.ovt = m.overtake_mode;
  }
  const fa = find(avant, st.fav), fn = find(st.drivers, st.fav);
  if(vivant && race && fa && fn){
    if(fn.status === 'retired' && fa.status !== 'retired' && nouveau('ret:' + fn.tla)) bandeau('ABANDON ' + fn.tla, clean(fn.last), ROUGE, fn.tla);
    const n0 = fa.stops || 0;   // pas encore de ligne aux stands = 0 arret
    if(fn.status === "pit_in" && fa.status !== "pit_in" && nouveau("box:" + fn.tla + n0))
      bandeau(fn.tla + " AUX STANDS", "ARRET N" + (n0 + 1), ORANGE, fn.tla);
    if((fn.stops || 0) > n0 && nouveau("pit:" + fn.tla + fn.stops))
      bandeau("ARRET " + fn.tla, (PNEU_NOM[fn.tyre] || "PNEUS") + " - ARRET " + fn.stops, PNEU[fn.tyre] || WHITE, fn.tla);
  }

  // Fin de session.
  if(fresh){
    if(fin){ st.over = true; if(race && top3(st.drivers).length) st.podium = top3(st.drivers); }
  } else if(fin && !wasFin && !st.finEmitted){
    st.finEmitted = true;
    const top = top3(st.drivers);
    if(top.length && race){ evs.push({ type:'finish', podium:top }); st.scenePending = true; }
    else if(top.length && (st.kind === 'quali' || st.kind === 'sq')){ evs.push({ type:'pole', podium:top }); st.scenePending = true; }
  }
  if(fin && idle && !st.scenePending) st.over = true;

  st.fresh = false;
  return evs;
}

const FLAGN = { YELLOW:'YELLOW', VSC:'VSC', SC:'SC', RED:'RED', GREEN:'GREEN', CLEAR:'GREEN' };

/** Evenement -> element de file, ou null (type inconnu ou incomplet). */
function accept(st, e, now){
  if(!e || typeof e !== 'object') return null;
  if(e.type === 'flag'){
    const f = FLAGN[String(e.flag == null ? '' : e.flag).toUpperCase()];
    return f ? { type:'flag', flag:f, D:f === 'SC' || f === 'RED' ? 6 : EV.flag.D } : null;
  }
  if(e.type === 'overtake'){
    const one = d => (parseDrivers([d]) || [])[0] || null;
    const fav = one(e.fav) || find(st.drivers, st.fav);
    if(!fav) return null;
    const from = num(e.from, 1, 99), to = num(e.to, 1, 99);
    return { type:'overtake', D:EV.overtake.D, fav, passed:one(e.passed), from:from == null ? (to == null ? 0 : to + 1) : from, to:to == null ? (fav.pos || 0) : to };
  }
  if(e.type === 'banner'){
    const titre = str(e.titre, 28).toUpperCase();
    if(!titre) return null;
    const tla = str(e.tla, 3).toUpperCase();
    return { type:'banner', D:clamp(EV.banner.D + str(e.sous, 200).length / 12, EV.banner.D, 16), titre, sous:str(e.sous, 200).toUpperCase(), col:couleur(e.col, WHITE), driver:find(st.drivers, tla) };
  }
  if(e.type === 'lights') return { type:'lights', D:EV.lights.D };
  if(e.type === 'finish' || e.type === 'pole'){
    const pod = top3(parseDrivers(e.podium) || []);
    if(!pod.length) return null;
    return { type:e.type, D:EV[e.type].D, podium:pod };
  }
  return null;
}

function start(st, item, now){
  st.fresh = false;
  if(item.type === 'finish') st.podium = item.podium;   // le tableau sous la scene est deja le podium
}

function finish(st, item, now, vide){
  if(item.type === 'finish'){ st.podium = item.podium; st.over = true; st.scenePending = false; }
  if(item.type === 'pole'){ st.over = true; st.scenePending = false; }
}

const isOver = st => st.over;

function summary(st, now){
  const lead = st.drivers.find(d => d.pos === 1), fav = find(st.drivers, st.fav);
  return {
    status:st.status, session:st.session, track:st.track, leader:lead ? lead.tla : null,
    favorite_pos:fav && fav.pos != null ? fav.pos : null, over:st.over
  };
}

/* ═══ OUTILS DE DESSIN ═══════════════════════════════════════════════════ */
const gpCourt = st => clean(st.meeting).replace(/\s*GRAND PRIX\s*$/, '').trim() || 'F1';

/** Heure locale du hub : « 15H00 ». */
function heure(d){
  const p = new Intl.DateTimeFormat('fr-FR', { hour:'2-digit', minute:'2-digit', hour12:false }).formatToParts(d);
  const v = t => (p.find(x => x.type === t) || {}).value || '';
  return v('hour') + 'H' + v('minute');
}

function labelSession(st){
  const m = /(\d)\s*$/.exec(clean(st.session));
  switch(st.kind){
    case 'practice': return 'ESSAIS' + (m ? ' ' + m[1] : '');
    case 'quali':    return 'QUALIFS';
    case 'sq':       return 'QUALIF SPRINT';
    case 'sprint':   return 'SPRINT';
    case 'race':     return 'COURSE';
    default:         return clean(st.session).slice(0, 16) || 'F1';
  }
}

function etiquette(st, court){
  if(st.status === 'suspended') return 'SUSPENDUE';
  if(st.status === 'break')     return 'PAUSE';
  if(FIN.includes(st.status))   return isRace(st) ? 'ARRIVEE' : 'TERMINE';
  if(st.status === 'pre')       return labelSession(st) + (st.start ? ' ' + heure(st.start) : '');
  if(isRace(st) && st.lap != null)
    return (court ? 'T' : 'TOUR ') + st.lap + (st.total ? '/' + st.total : '');
  return labelSession(st);
}

/** Texte centre qui tient dans la zone, sinon defile. */
function ligne(c, s, x0, x1, y, h, col, t, a){
  a = a === undefined ? 1 : a;
  const F = fit(s, x1 - x0 + 1, h);
  if(F.over){
    const k = Math.max(1, Math.floor(h / 5));
    c.scroll(s, y + Math.max(0, (h - 5 * k) / 2), col, t, 14 * k, { f:'f3', k, x0, x1, a });
  } else c.textC(s, (x0 + x1) / 2 + 0.5, y + (h - F.h) / 2, col, { f:F.f, k:F.k, x0, x1, a });
}

/** Texte aligne a gauche qui tient dans la zone, sinon defile (f3). */
function gauche(c, s, x0, x1, y, col, t, a){
  const F = fit(s, x1 - x0 + 1, 7);
  if(F.over) c.scroll(s, y + 1, col, t, 14, { f:'f3', k:1, x0, x1, a });
  else c.text(s, x0, y + (7 - F.h) / 2, col, { f:F.f, k:F.k, x0, x1, a });
}

/** Gros texte centre avec une ombre decalee. */
function ombre(c, s, cx, y, F, col, sh, a, x0, x1){
  const o = { f:F.f, k:F.k, a, x0, x1 };
  c.textC(s, cx + F.k + 0.5, y + F.k, sh, o);
  c.textC(s, cx + 0.5, y, col, o);
}

/** Fleche vers la droite, `len` de long, centree sur la ligne cy. */
function fleche(c, x, cy, len, th, col, a){
  const s = Math.max(2, Math.round(len * 0.45));
  c.rect(x, cy - Math.floor(th / 2), len - s + 1, th, col, a);
  for(let j = 0; j < s; j++){ const h = s - 1 - j; c.rect(x + len - s + j, cy - h, 1, 2 * h + 1, col, a); }
}

const pair = n => ((n % 2) + 2) % 2;

/** Damier (drapeau a damier ou bandeau), decale de `dec` pixels. */
function damier(c, x0, y0, w, h, sz, dec, a, onde, t){
  const amp = onde || 0;
  for(let x = x0; x < x0 + w; x++){
    const ph = x * 0.075 - (t || 0) * 6.5, off = Math.sin(ph) * amp, sh = onde ? 0.78 + 0.22 * Math.sin(ph + 1.1) : 1;
    for(let y = y0; y < y0 + h; y++){
      const v = pair(Math.floor((x + dec) / sz) + Math.floor((y - off) / sz));
      const k = (v ? 245 : 14) * sh;
      c.px(x, y, [k, k, k], a);
    }
  }
}

/** Drapeau uni plein cadre qui ondule. */
function drapeau(c, col, t, a){
  const W = c.w, H = c.h, m = H < 16 ? 0 : Math.round(H * 0.07), amp = H < 16 ? 0.8 : H * 0.07;
  for(let x = 0; x < W; x++){
    const ph = x * 0.075 - t * 6.5, off = Math.sin(ph) * amp, sh = 0.8 + 0.2 * Math.sin(ph + 1.1);
    c.rect(x, m + off, 1, H - 2 * m, scale(col, sh), a);
  }
}

/** Bande de hachures diagonales (alerte). */
function hachures(c, y0, h, t, col){
  const sz = Math.max(3, h * 1.2);
  for(let y = y0; y < y0 + h; y++) for(let x = 0; x < c.w; x++)
    c.px(x, y, pair(Math.floor((x - (y - y0) - t * 30) / sz)) ? col : [12, 12, 12]);
}

function confetti(c, t, cols, seed, y0){
  const W = c.w, H = c.h, s = H >= 24 ? 2 : 1, n = Math.max(6, Math.round(W * H / 220)), span = H * 1.3;
  for(let i = 0; i < n; i++){
    const y = (rnd(i, seed + 2) * span + t * (0.25 + rnd(i, seed + 1) * 0.5) * H) % span - H * 0.15;
    if(y < y0) continue;
    c.rect(rnd(i, seed) * W + Math.sin(t * 2.2 + i) * W * 0.015, y, s, s, cols[i % cols.length]);
  }
}

/** Photo du pilote (halo d'ecurie), sinon un disque avec son trigramme. */
function photo(c, d, x, y, S, a){
  if(S < 4) return;
  const col = lift(d.col), img = d.headshot ? logos.get(d.headshot) : null;
  c.disc(x + S / 2 - 0.5, y + S / 2 - 0.5, S / 2, col, (img ? 0.38 : 0.9) * a);
  if(img){
    const f = logos.fit(img, S, S);
    c.image(f, x + Math.floor((S - f.w) / 2), y + S - f.h, a);
  } else if(S >= 14){
    const F = fit(d.tla, S * 0.8, S * 0.4);
    if(!F.over) c.textC(d.tla, x + S / 2, y + (S - F.h) / 2, contr(col), { f:F.f, k:F.k, a });
  }
}

/**
 * Composition « vedette » : un symbole a gauche, le titre (une ou deux
 * lignes) et un detail a droite. Dalle de 8 lignes : titre seul, qui defile.
 */
function compo(c, o){
  const W = c.w, H = c.h, t = o.t, a = clamp(t / 0.25, 0, 1);
  if(H < 16){
    const lw = Math.min(H, Math.floor(W * 0.28));
    o.icone(c, lw / 2, H / 2, lw, t);
    ligne(c, o.lines.join(' '), lw + 1, W - 1, 0, H, WHITE, t);
    return;
  }
  const pad = Math.max(1, Math.round(H / 16)), band = H >= 24 ? Math.max(2, Math.round(H / 10)) : 0, ih = H - 2 * band;
  const S = Math.round(Math.min(ih * 0.9, W * 0.30));
  o.icone(c, pad * 2 + S / 2, H / 2, S, t);
  const x0 = S + pad * 5, x1 = W - pad * 3, tw = x1 - x0 + 1, cx = (x0 + x1) / 2;
  const n = o.lines.length, longue = o.lines.reduce((u, v) => v.length > u.length ? v : u, '');
  const F = fit(longue, tw, ih * 0.5 / n), Fs = o.sub ? fit(o.sub, tw, Math.max(7, ih * 0.2)) : null;
  if(F.over){ ligne(c, o.lines.join(' '), x0, x1, H * 0.25, 7, WHITE, t); return; }
  const gap = Math.max(2, Math.round(F.h / 4));
  const multi = Fs && Fs.over && H >= 40;   // sous-titre long : plusieurs lignes, centrees avec le titre
  const ls = multi ? coupe(o.sub, tw, 'f3', 1).slice(0, Math.max(1, Math.floor((ih - n * F.h - gap * 3) / 7))) : [];
  const bloc = n * F.h + (n - 1) * gap + (multi ? gap * 2 + ls.length * 7 - 2 : Fs && !Fs.over ? gap * 2 + Fs.h : 0);
  let y = (H - bloc) / 2;
  for(const l of o.lines){ ombre(c, l, cx, y, F, WHITE, o.col, a, x0, x1); y += F.h + gap; }
  if(multi){
    ls.forEach((l, i) => c.textC(l, cx, y + gap + i * 7, o.col, { f:'f3', k:1, x0, x1, a }));
  } else if(Fs) ligne(c, o.sub, x0, x1, y + gap, Fs.over ? 7 : Fs.h, o.col, t, a);
}

/** Coupe un texte en lignes de largeur maximale w (aux espaces). */
function coupe(s, w, f, k){
  const out = []; let l = '';
  for(const m of String(s).split(' ')){
    const essai = l ? l + ' ' + m : m;
    if(l && measure(essai, f, k) > w){ out.push(l); l = m; } else l = essai;
  }
  if(l) out.push(l);
  return out;
}

/* ═══ TABLEAU : TOUR DE CHRONOMETRAGE ════════════════════════════════════ */
function layout(W, H){
  if(H < 40) return null;
  const hdr = 10, rowH = 9, rows = Math.max(1, Math.floor((H - hdr) / rowH)), cols = W >= 120 ? 2 : 1, colW = Math.floor(W / cols);
  return { hdr, rowH, rows, cols, colW, per:rows * cols, named:colW >= 110, oy:hdr + Math.floor((H - hdr - rows * rowH) / 2) };
}

const PUCE = { pit_in:['PIT', [255, 175, 0]], pit_out:['PIT', [255, 175, 0]], retired:['OUT', [235, 30, 40]], stopped:['STOP', [235, 30, 40]] };

const PNEU = { S:[255, 30, 30], M:[255, 210, 0], H:[240, 240, 240], I:[0, 200, 60], W:[40, 120, 255] };
const SECT = { P:[170, 60, 255], G:[0, 210, 70], Y:[255, 210, 0] }, SECT0 = [45, 45, 55];
const GRIS = [140, 140, 155];

/** Texte f3 aligne a droite en xr, raccourci s'il depasse xmin ; renvoie son bord gauche. */
function droite(c, s, xr, xmin, y, col, a){
  while(s.length > 2 && xr - measure(s, 'f3', 1) < xmin) s = s.slice(0, -1).replace(/\.$/, '');
  const x = xr - measure(s, 'f3', 1);
  if(x < xmin) return xr;
  c.text(s, x, y, col, { f:'f3', k:1, a });
  return x;
}

/** Triangle plein 5x3 (pointe en haut si `up`). */
function triangle(c, x, y, up, col, a){
  for(let j = 0; j < 3; j++){ const w = 1 + 2 * (up ? j : 2 - j); c.rect(x + 2 - (w - 1) / 2, y + j, w, 1, col, a); }
}

/** Badge plein « ▲2 » (vert) ou « ▼1 » (rouge) aligne a droite ; renvoie son bord gauche. */
function badge(c, xr, xmin, y, h, ev, a){
  const t = String(Math.min(ev.n, 99)), w = 5 + 1 + measure(t, 'f3', 1) + 4, x = xr - w;
  if(x < xmin) return xr;
  const col = ev.up ? [0, 210, 70] : [235, 30, 40];
  c.rect(x, y + 1, w, h - 2, col, a);
  triangle(c, x + 2, y + Math.floor((h - 3) / 2), ev.up, [0, 0, 0], a);
  c.text(t, x + 8, y + 2, [0, 0, 0], { f:'f3', k:1, a });
  return x;
}

/** Qualifs : les 3 secteurs du tour en cours en blocs de couleur, puis le meilleur tour a droite. */
function ligneQuali(c, d, x0, xr, y, h, a){
  const zw = xr - x0, bw = zw >= 60 ? 8 : zw >= 20 ? 5 : 3, used = 3 * bw + 2;
  for(let i = 0; i < 3; i++) c.rect(x0 + i * (bw + 1), y + 2, bw, h - 4, SECT[d.sec && d.sec[i]] || SECT0, a);
  let b = d.best;
  if(measure(b, 'f3', 1) > xr - x0 - used - 3) b = b.slice(0, 6);
  if(b && measure(b, 'f3', 1) <= xr - x0 - used - 3) c.text(b, xr - measure(b, 'f3', 1), y + 2, WHITE, { f:'f3', k:1, a });
}

/** Course : pneu (clignote apres un arret), arrets, puis ecart / badge de places a droite. */
function ligneCourse(c, d, x0, xr, y, h, a, now){
  let xl = x0;
  if(d.tyre){
    const col = PNEU[d.tyre], flash = d.pitUntil > now && Math.floor(now * 3) % 2 === 0;
    if(flash) c.rect(x0 - 1, y + 1, 7, h - 2, col, a);
    c.text(d.tyre, x0, y + 1, flash ? [0, 0, 0] : col, { f:'f7', k:1, a });
    xl = x0 + 7;
  }
  let fl = xr;
  if(d.ev && d.ev.until > now) fl = badge(c, xr, xl, y, h, d.ev, a);
  else if(d.pos === 1) fl = droite(c, 'TETE', xr, xl, y + 2, DIM, a);
  else if(d.int) fl = droite(c, d.int, xr, xl, y + 2, WHITE, a);
  if(d.stops > 0 && fl - xl >= measure('X0', 'f3', 1) + 2) c.text('X' + d.stops, xl, y + 2, GRIS, { f:'f3', k:1, a });
}

function ligneClassement(c, d, x, y, w, h, a, o){
  if(a <= 0) return;
  const col = lift(d.col);
  const pos = d.pos == null ? '-' : String(d.pos);
  c.text(pos, x + 1 + 11 - measure(pos, 'f7', 1), y + 1, d.pos === 1 ? GOLD : WHITE, { f:'f7', k:1, a });
  c.rect(x + 14, y + 1, 2, h - 2, col, a);
  c.text(d.tla, x + 19, y + 1, d.status === 'retired' ? [150, 150, 160] : WHITE, { f:'f7', k:1, a });
  let xr = x + w - 2;
  const p = PUCE[d.status];
  if(p){
    const cw = measure(p[0], 'f3', 1) + 3;
    xr -= cw; c.rect(xr, y + 1, cw, h - 2, p[1], a);
    c.text(p[0], xr + 2, y + 2, p[1][1] > 150 ? [0, 0, 0] : WHITE, { f:'f3', k:1, a });
    xr -= 2;
  }
  const nx = x + (o.named ? 42 : 40);
  if(o.quali && (d.sec || d.best)) ligneQuali(c, d, nx, xr, y, h, a);
  else if(o.race && d.status !== 'retired' && (d.tyre || d.int || d.stops != null || d.ev)) ligneCourse(c, d, nx, xr, y, h, a, o.now);
  else if(o.named){
    let nm = clean(d.last);
    while(nm.length > 1 && measure(nm, 'f3', 1) > xr - nx) nm = nm.slice(0, -1);
    c.text(nm, nx, y + 2, d.status === 'retired' ? [150, 150, 160] : [205, 205, 220], { f:'f3', k:1, a });
  }
}

function pagesDe(st, L){
  const ds = st.drivers, out = [];
  if(st.status === 'pre') out.push({ info:true });
  if(isRace(st) && st.status === 'live' && L.hdr && find(ds, st.fav) && find(ds, st.fav).pos != null) out.push({ fav:true });
  if(ds.length){
    // Pas de favori epingle : repete apres le 22e, il passait pour un doublon. Il est surligne a sa place.
    const taille = ds.length > L.per ? L.per - 1 : L.per;
    for(let i = 0; i < ds.length; i += taille) out.push({ slice:ds.slice(i, i + taille), pages:ds.length > L.per });
  }
  return out.length ? out : [{ info:true }];
}

/** Page du favori : sa place en grand, l'ecart devant, derriere et avec le leader. */
function pageFav(c, st, L, a){
  const f = find(st.drivers, st.fav);
  if(!f || a <= 0) return;
  const W = c.w, H = c.h, y0 = L.hdr, hh = H - y0, col = lift(f.col), arr = st.drivers.find(d => d.pos === f.pos + 1);
  c.rect(0, y0 + 2, 3, hh - 4, col, a);
  const P = 'P' + f.pos, FP = fit(P, W * 0.24, hh * 0.62);
  c.textC(P, W * 0.14, y0 + (hh - FP.h) / 2, f.pos === 1 ? GOLD : WHITE, { f:FP.f, k:FP.k, a });
  const x0 = Math.round(W * 0.3), k = hh >= 40 ? 2 : 1;
  const xl = Math.round(W * 0.6), kt = hh >= 40 ? 3 : 2;
  c.text(f.tla, x0, y0 + Math.round((hh - 7 * kt) / 2) - 3, WHITE, { f:'f7', k:kt, a });
  if(f.tyre) c.text(f.tyre + (f.stops != null ? ' X' + f.stops : ''), x0, y0 + hh - 5 * k - 3, PNEU[f.tyre] || WHITE, { f:'f3', k:Math.max(1, k), a });
  const xr = W - 4, rh = Math.floor(hh / 3);
  [['DEVANT', f.pos === 1 ? 'TETE' : f.int], ['DERRIERE', arr ? arr.int : ''], ['LEADER', f.pos === 1 ? '-' : f.gap]].forEach(([l, v], i) => {
    const y = y0 + i * rh + Math.floor((rh - 7) / 2);
    c.text(l, xl, y + 1, DIM, { f:'f3', k:1, a });
    const s = v || '--';
    c.text(s, xr - measure(s, 'f7', 1), y, v ? WHITE : GRIS, { f:'f7', k:1, a });
  });
}

function dessinePage(c, st, L, page, now, alpha){
  if(page.info) return infos(c, st, now, L.hdr, alpha(0));
  if(page.fav)  return pageFav(c, st, L, alpha(0));
  for(let s = 0; s < L.per; s++){
    const col = Math.floor(s / L.rows), r = s % L.rows, x = col * L.colW, y = L.oy + r * L.rowH;
    const d = page.slice[s] || null;
    if(d) ligneClassement(c, d, x, y, L.colW, L.rowH, alpha(r), { named:L.named, quali:st.kind === 'quali' || st.kind === 'sq', race:isRace(st), now });
    else if(s === L.per - 1 && page.pages && page.slice.length){
      const a = page.slice[0].pos, b = page.slice[page.slice.length - 1].pos;
      if(a != null && b != null && alpha(r) > 0)
        c.textC('P' + a + '-P' + b, x + L.colW / 2, y + 2, DIM, { f:'f3', k:1, a:alpha(r) });
    }
  }
}

/** Avant le depart : Grand Prix, session, attente. */
function infos(c, st, now, y0, a){
  if(a <= 0) return;
  const W = c.w, H = c.h, hh = H - y0, gp = gpCourt(st);
  const F = fit(gp, W - 12, hh * 0.34);
  if(F.over) ligne(c, gp, 4, W - 5, y0 + 4, 9, WHITE, now, a);
  else ombre(c, gp, W / 2, y0 + 4, F, WHITE, scale(FLAGCOL.GREEN, 0.7), a, 0, W - 1);
  ligne(c, labelSession(st), 4, W - 5, y0 + 11 + (F.over ? 9 : F.h), 7, FLAGCOL.GREEN, now, a);
  const pts = '.'.repeat(1 + Math.floor(now * 2) % 3);
  const reste = st.start ? Math.floor((st.start - Date.now()) / 1000) : 0;
  const txt = reste > 0 && reste < 86400 ? 'DEPART DANS ' + (reste >= 3600 ? Math.floor(reste / 3600) + ':' : '') + String(Math.floor(reste % 3600 / 60)).padStart(2, '0') + ':' + String(reste % 60).padStart(2, '0')
            : 'EN ATTENTE DU DEPART' + pts;
  c.text(txt, Math.round((W - measure(txt, 'f3', 1)) / 2), H - 11, reste > 0 && reste < 600 ? WHITE : DIM, { f:'f3', k:1, a });
  damier(c, 0, H - 4, W, 4, 2, now * 14, a);
}

function entete(c, st, now, L){
  const W = c.w, fc = st.track ? FLAGCOL[st.track] : null, alerte = st.track === 'SC' || st.track === 'VSC' || st.track === 'RED';
  c.rect(0, 0, W, L.hdr - 1, [26, 26, 44]);
  if(fc) c.rect(0, 0, W, L.hdr - 1, fc, 0.2);
  c.rect(0, L.hdr - 1, W, 1, fc || [110, 110, 135], alerte ? 0.65 + 0.35 * Math.sin(now * 8) : 1);

  const dr = etiquette(st), Fr = fit(dr, W * 0.42, 7);
  const rw = Fr.over ? Math.floor(W * 0.42) : measure(dr, Fr.f, Fr.k), xr = W - 3 - rw;
  const colR = st.status === 'suspended' || st.status === 'break' ? FLAGCOL.SC : WHITE;
  if(Fr.over) c.scroll(dr, 2, colR, now, 14, { f:'f3', k:1, x0:xr, x1:W - 3 });
  else c.text(dr, xr, 1 + (7 - Fr.h) / 2, colR, { f:Fr.f, k:Fr.k });

  const badge = { YELLOW:['JAUNE', 'JAUNE'], VSC:['VSC', 'VSC'], SC:['SAFETY CAR', 'SC'], RED:['DRAPEAU ROUGE', 'ROUGE'] }[st.track];
  const large = W >= 192;
  let x1 = xr - 6;
  if(badge && large){
    const lb = badge[0], bw = measure(lb, 'f7', 1) + 6, bx = Math.round((W - bw) / 2);
    const a = alerte ? (Math.floor(now * 2.5) % 2 ? 0.55 : 1) : 1;
    c.rect(bx, 0, bw, L.hdr - 1, fc, a);
    c.text(lb, bx + 3, 1, contr(fc), { f:'f7', k:1, a });
    x1 = Math.min(x1, bx - 6);
  }
  gauche(c, badge && !large ? badge[1] : gpCourt(st), 3, x1, 1, badge && !large ? fc : WHITE, now, 1);
}

function board(c, st, now){
  c.clear();
  const W = c.w, H = c.h;
  if(st.podium && st.podium.length && H >= 16) return podium(c, st.podium, 99, now);
  const L = layout(W, H);
  if(!L) return tiny(c, st, now);

  entete(c, st, now, L);
  const pages = pagesDe(st, L), n = pages.length, k = Math.floor(now / PAGE_T), i = k % n, f = now - k * PAGE_T;
  if(n < 2 || k < 1 || f >= MORPH) return dessinePage(c, st, L, pages[i], now, () => 1);
  // Transition : chaque ligne s'eteint puis la nouvelle s'allume, en cascade.
  const lr = r => clamp((f - r * 0.04) / 0.45, 0, 1);
  dessinePage(c, st, L, pages[(i + n - 1) % n], now, r => lr(r) < 0.5 ? 1 - 2 * lr(r) : 0);
  dessinePage(c, st, L, pages[i], now, r => lr(r) > 0.5 ? 2 * lr(r) - 1 : 0);
}

/* ═══ PETITE DALLE (8 lignes) : un pilote a la fois ═════════════════════ */
function ligneTiny(c, d, y0, a){
  const W = c.w, col = lift(d.col);
  c.rect(0, y0, 2, 7, col, a);
  const pos = d.pos == null ? '-' : String(d.pos), pw = measure(pos, 'f3', 1);
  c.text(pos, 3, y0 + 1, d.pos === 1 ? GOLD : WHITE, { f:'f3', k:1, a });
  c.text(d.tla, 3 + pw + 2, y0, d.status === 'retired' ? [150, 150, 160] : WHITE, { f:'f7', k:1, a });
  if(d.status && PUCE[d.status] && W >= 44) c.text(PUCE[d.status][0], W - 2 - measure(PUCE[d.status][0], 'f3', 1), y0 + 1, PUCE[d.status][1], { f:'f3', k:1, a });
}

function tiny(c, st, now){
  const W = c.w, H = c.h, y0 = Math.floor((H - 8) / 2), TS = 1.8;
  const ds = st.podium ? st.podium : st.drivers, fav = find(ds, st.fav);
  const seq = [{ info:true }];
  ds.forEach((d, i) => { seq.push(d); if(fav && !st.over && i % 5 === 4) seq.push(fav); });
  const s = Math.floor(now / TS) % seq.length, it = seq[s], a = clamp((now % TS) / 0.2, 0, 1);
  const fc = st.track ? FLAGCOL[st.track] : [110, 110, 135];
  c.rect(0, y0 + 7, W, 1, fc, st.track === 'SC' || st.track === 'VSC' ? 0.6 + 0.4 * Math.sin(now * 8) : 1);
  if(it.info) ligne(c, st.over ? 'FIN' : (st.status === 'pre' ? gpCourt(st) : etiquette(st, true)), 1, W - 2, y0, 7, WHITE, now, a);
  else ligneTiny(c, it, y0, a);
}

/* ═══ SCENES ═════════════════════════════════════════════════════════════ */

/** Drapeaux jaune / rouge / vert : le drapeau ondule plein cadre, le titre par-dessus. */
function sceneDrapeau(c, st, item, p){
  const W = c.w, H = c.h, f = item.flag, col = FLAGCOL[f];
  const T = { YELLOW:['YELLOW FLAG', 'PRUDENCE'], RED:['RED FLAG', 'COURSE INTERROMPUE'], GREEN:['GREEN FLAG', 'PISTE LIBRE'] }[f];
  c.clear();
  drapeau(c, col, p, 1);
  const a = clamp(p / 0.3, 0, 1);
  if(H < 16){
    const s = p % 4 < 2 ? T[0].replace(' FLAG', '') : T[1];
    c.rect(0, 0, W, H, [0, 0, 0], 0.45 * a);
    ligne(c, s, 1, W - 2, 0, H, WHITE, p, a);
    return;
  }
  const F = fit(T[0], W * 0.9, H * 0.3), Fs = fit(T[1], W * 0.9, Math.max(7, H * 0.16));
  const hs = Fs.over ? 7 : Fs.h, bloc = F.h + 4 + hs, y = (H - bloc) / 2;
  c.rect(0, y - 4, W, bloc + 8, [0, 0, 0], 0.6 * a);
  ombre(c, T[0], W / 2, y, F, WHITE, scale(col, 0.8), a, 0, W - 1);
  ligne(c, T[1], 2, W - 3, y + F.h + 4, hs, col, p, a);
}

function iconeSC(c, cx, cy, S, t){
  const k = S / 24, dx = (1 - ease(t / 0.8)) * -S * 1.6, x0 = cx - 12 * k + dx, bob = Math.sin(t * 9) * 0.35 * k;
  const y = cy + bob, ar = [205, 210, 222];
  const lum = Math.floor(t * 7) % 2;
  c.disc(x0 + (lum ? 10 : 14) * k, y - 7 * k, 4.5 * k, [255, 120, 0], 0.5 * sinus(t, 14) + 0.15, true);   // halo, sous la caisse
  c.rect(x0 + 6 * k, y - 5 * k, 12 * k, 5 * k, ar);                       // habitacle
  c.rect(x0 + 7.5 * k, y - 4 * k, 9 * k, 3 * k, [70, 120, 190]);          // vitres
  c.rect(x0, y, 24 * k, 4 * k, ar);                                       // caisse
  c.rect(x0, y + 1.6 * k, 24 * k, 0.8 * k, [255, 110, 0]);                // liseré
  c.rect(x0 + 8 * k, y - 6.4 * k, 4 * k, 1.4 * k, lum ? [255, 120, 0] : WHITE);
  c.rect(x0 + 12 * k, y - 6.4 * k, 4 * k, 1.4 * k, lum ? WHITE : [255, 120, 0]);
  for(const wx of [5, 19]){ c.disc(x0 + wx * k, y + 4 * k, 2.4 * k, [20, 20, 24]); c.disc(x0 + wx * k, y + 4 * k, 1.1 * k, [170, 170, 180]); }
}

function iconeVSC(c, cx, cy, S, t){
  const w = S, h = Math.round(S * 0.72), on = Math.floor(t * 3) % 2, x = cx - w / 2, y = cy - h / 2;
  const fond = on ? [255, 170, 0] : [90, 56, 0], txt = on ? [0, 0, 0] : [255, 170, 0];
  c.rect(x, y, w, h, fond); c.rect(x + 1, y + 1, w - 2, h - 2, scale(fond, 0.82));
  if(S >= 16){ const F = fit('VSC', w - 4, h - 4); if(!F.over) c.textC('VSC', cx, cy - F.h / 2, txt, { f:F.f, k:F.k }); }
}

function sceneSC(c, st, item, p){
  const sc = item.flag === 'SC', col = FLAGCOL[item.flag], H = c.h;
  c.clear(scale(col, 0.09 + 0.05 * Math.sin(p * 7)));
  if(H >= 24){ const b = Math.max(2, Math.round(H / 10)); hachures(c, 0, b, p, col); hachures(c, H - b, b, -p, col); }
  compo(c, {
    t:p, col, icone:sc ? iconeSC : iconeVSC,
    lines:sc ? ['SAFETY CAR'] : ['VIRTUAL', 'SAFETY CAR'],
    sub:sc ? (c.w >= 192 ? 'PAS DE DEPASSEMENT' : 'NEUTRALISE') : 'VITESSE REDUITE'
  });
}

function sceneFlag(c, st, item, p){
  return item.flag === 'SC' || item.flag === 'VSC' ? sceneSC(c, st, item, p) : sceneDrapeau(c, st, item, p);
}

/** Depassement du favori : photo qui glisse, « P4 -> P3 », le pilote double. */
function sceneDepassement(c, st, item, p){
  const W = c.w, H = c.h, F = item.fav, P = item.passed, col = lift(F.col), nom = clean(F.last || F.tla);
  c.clear(scale(col, 0.10 + 0.03 * Math.sin(p * 6)));
  if(H < 16){
    const ph = p < 2.4 ? 0 : (p < 4.8 ? 1 : 2);
    c.clear(scale(col, 0.3));
    const s = ph === 0 ? 'DEPASSEMENT' : (ph === 1 ? F.tla + ' P' + item.to : (P ? 'SUR ' + P.tla : F.tla));
    ligne(c, s, 1, W - 2, Math.floor((H - 7) / 2), 7, ph === 1 ? WHITE : col, p);
    return;
  }
  // Traits de vitesse
  const nl = Math.round(W * H / 260);
  for(let i = 0; i < nl; i++){
    const len = 6 + rnd(i, 3) * W * 0.12, span = 1.3 * W + len, sp = (0.8 + rnd(i, 2) * 1.6) * W;
    const x = (rnd(i, 4) * span + p * sp) % span - len;
    c.rect(x, rnd(i, 1) * H, len, 1, i % 3 ? col : WHITE, 0.2 + 0.2 * rnd(i, 5));
  }
  const S = Math.round(Math.min(H - 6, W * 0.24)), px = lerp(-S - 4, 3, ease(p / 0.7));
  photo(c, F, px, (H - S) / 2, S, 1);

  const rz = W >= 192 ? 50 : 0, tx0 = S + 9, tx1 = W - rz - 4, tw = tx1 - tx0 + 1, cx = (tx0 + tx1) / 2;
  const a = clamp((p - 0.25) / 0.3, 0, 1);
  const Ft = fit('DEPASSEMENT', tw, H * 0.26), Fn = fit(nom, tw, H * 0.16);
  // Ligne « P4 -> P3 » : plus grand k qui tient.
  const sa = 'P' + item.from, sb = 'P' + item.to;
  let k = Math.max(1, Math.floor(H * 0.24 / 7));
  const larg = kk => measure(sa, 'f7', kk) + measure(sb, 'f7', kk) + 7 * kk + 4 * kk;
  while(k > 1 && larg(k) > tw) k--;
  const hT = Ft.over ? 5 : Ft.h, hN = Fn.over ? 5 : Fn.h, hC = 7 * k, g = Math.max(2, Math.round(H / 14));
  const bloc = hT + g + hN + g + hC + (rz ? 0 : 6 + g);
  let y = (H - bloc) / 2;
  if(Ft.over) ligne(c, 'DEPASSEMENT', tx0, tx1, y, 5, WHITE, p, a); else ombre(c, 'DEPASSEMENT', cx, y, Ft, WHITE, col, a, tx0, tx1);
  y += hT + g;
  ligne(c, nom, tx0, tx1, y, Fn.over ? 5 : Fn.h, col, p, a);
  y += hN + g;
  const lw = larg(k), lx = Math.round(cx - lw / 2), ca = clamp((p - 0.6) / 0.3, 0, 1);
  const flash = p > 1.0 && p < 1.7 && Math.floor(p * 8) % 2 === 0;
  c.text(sa, lx, y, DIM, { f:'f7', k, a:ca });
  const ax = lx + measure(sa, 'f7', k) + 2 * k;
  fleche(c, ax + Math.round(Math.sin(p * 8) * k * 0.6), y + Math.floor(hC / 2), 7 * k, Math.max(1, k), col, ca);
  c.text(sb, ax + 7 * k + 2 * k, y, flash ? col : WHITE, { f:'f7', k, a:ca });
  y += hC + g;
  if(!rz && P) ligne(c, 'SUR ' + P.tla, tx0, tx1, y, 5, lift(P.col), p, ca);

  if(rz && P){
    const bx = W - rz, bw = rz - 4, slide = ease((p - 0.5) / 0.5), pc = lift(P.col);
    const by = Math.round(H * 0.30) + Math.round(Math.sin(p * 9) * (p > 1.2 ? 0 : 1)), bh = 24;
    const ox = (1 - slide) * (bw + 6);
    c.textC('DOUBLE', bx + bw / 2 + ox, by - 9, DIM, { f:'f3', k:1 });
    c.rect(bx + ox, by, bw, bh, scale(pc, 0.3)); c.rect(bx + ox, by, 2, bh, pc);
    const Fp = fit(P.tla, bw - 8, 14);
    c.textC(P.tla, bx + 1 + bw / 2 + ox, by + (bh - Fp.h) / 2, WHITE, { f:Fp.f, k:Fp.k });
    if(P.pos != null) c.textC('P' + P.pos, bx + bw / 2 + ox, by + bh + 4, [255, 90, 80], { f:'f3', k:1 });
  }
}

/** Podium : trois marches (2-1-3) qui montent, photos, noms, confettis. */
function podium(c, pod, t, tc){
  const W = c.w, H = c.h;
  c.clear();
  if(H < 16) return tinyPodium(c, pod, tc);
  const cw = Math.min(Math.floor(W / 3), 72), x0 = Math.floor((W - 3 * cw) / 2);
  const hs = [0.34, 0.25, 0.17], t0 = [1.0, 0.6, 0.2];
  const sa = clamp(t / 0.5, 0, 1);
  if(x0 >= 6) for(const bx of [0, W - Math.min(8, x0 - 2)]) damier(c, bx, 0, Math.min(8, x0 - 2), H, 4, 0, 0.8 * sa);
  const cols = pod.map(d => lift(d.col));
  if(t > 1.6) confetti(c, tc, cols.concat([GOLD, WHITE]), 11, 0);
  [1, 0, 2].forEach((pl, colIdx) => {
    const d = pod[pl];
    if(!d) return;
    const sx = x0 + colIdx * cw, col = lift(d.col);
    const q = ease((t - t0[pl]) / 0.6), h = Math.round(H * hs[pl] * q), top = H - h;
    c.rect(sx, top, cw - 1, h, col);
    c.rect(sx, top, cw - 1, 1, WHITE, 0.5);
    if(h >= 9) c.textC(String(pl + 1), sx + (cw - 1) / 2, top + 2, contr(col), { f:'f7', k:1 });
    const a = ease((t - t0[pl] - 0.5) / 0.4);
    if(a <= 0) return;
    const nm = d.last, F = fit(nm, cw - 2, 7), ny = top - 9;
    if(F.over) ligne(c, nm, sx, sx + cw - 2, ny, 7, WHITE, tc, a);
    else c.textC(nm, sx + (cw - 1) / 2, ny + (7 - F.h) / 2, WHITE, { f:F.f, k:F.k, a });
    const S = Math.min(cw - 4, ny - 2);
    if(S >= 6){
      if(pl === 0) c.disc(sx + (cw - 1) / 2 - 0.5, ny - 1 - S / 2, S / 2 + 2 + 1.5 * Math.sin(tc * 4), GOLD, 0.35 * a, true);
      photo(c, d, sx + Math.floor((cw - 1 - S) / 2), ny - 1 - S + (1 - a) * -8, S, a);
    }
  });
}

function tinyPodium(c, pod, tc){
  const H = c.h, y0 = Math.floor((H - 8) / 2), n = pod.length;
  if(!n) return;
  const s = Math.floor(tc / 2.2) % n, d = pod[s], a = clamp((tc % 2.2) / 0.2, 0, 1);
  c.rect(0, y0 + 7, c.w, 1, GOLD);
  ligneTiny(c, d, y0, a);
}

function sceneFin(c, st, item, p){
  const W = c.w, H = c.h, pod = item.podium, T0 = 4;
  if(H < 16){
    if(p < 3.5){
      c.clear(); damier(c, 0, 0, W, H, 2, p * 12, 1, 0.8, p);
      c.rect(0, 0, W, H, [0, 0, 0], 0.35);
      ligne(c, 'ARRIVEE', 1, W - 2, Math.floor((H - 7) / 2), 7, WHITE, p);
    } else podium(c, pod, p - 3.5, p);
    return;
  }
  podium(c, pod, Math.max(0, p - T0), p);
  const a = p < T0 ? 1 : clamp(1 - (p - T0) / 0.6, 0, 1);
  if(a <= 0) return;
  const m = Math.round(H * 0.07);
  damier(c, 0, m, W, H - 2 * m, Math.max(3, Math.round(H / 8)), -p * 14, a, H * 0.07, p);
  const F = fit('CHEQUERED FLAG', W * 0.9, H * 0.26), Fs = fit('FIN DE COURSE', W * 0.9, 7);
  const bloc = F.h + 5 + Fs.h, y = (H - bloc) / 2, ba = a * clamp(p / 0.3, 0, 1);
  c.rect(0, y - 4, W, bloc + 8, [0, 0, 0], 0.72 * ba);
  ombre(c, 'CHEQUERED FLAG', W / 2, y, F, WHITE, [90, 90, 100], ba, 0, W - 1);
  c.textC('FIN DE COURSE', W / 2 + 0.5, y + F.h + 5, GOLD, { f:Fs.f, k:Fs.k, a:ba });
}

function scenePole(c, st, item, p){
  const W = c.w, H = c.h, pod = item.podium, d = pod[0], T0 = 3.2;
  if(H < 16){
    if(p < 3) ligne(c, 'POLE ' + d.tla, 1, W - 2, Math.floor((H - 7) / 2), 7, GOLD, p);
    else podium(c, pod, p - 3, p);
    return;
  }
  if(p >= T0) return podium(c, pod, p - T0, p);
  const col = lift(d.col);
  c.clear(scale(col, 0.14 + 0.05 * Math.sin(p * 6)));
  compo(c, {
    t:p, col,
    icone:(cc, cx, cy, S, t) => photo(cc, d, cx - S / 2, cy - S / 2, S, 1),
    lines:W >= 192 ? ['POLE POSITION'] : ['POLE', 'POSITION'], sub:clean(d.last)
  });
}

/** Bandeau generique : photo du pilote (ou pastille), titre en grand, detail dessous. */
function iconeAlerte(col){
  return (c, cx, cy, S, t) => {
    const on = Math.floor(t * 3) % 2 === 0, F = fit('!', S - 4, S - 4);
    c.rect(cx - S / 2, cy - S / 2, S, S, scale(col, on ? 1 : 0.55));
    c.textC('!', cx, cy - F.h / 2, [0, 0, 0], { f:F.f, k:F.k });
  };
}
function sceneBandeau(c, st, item, p){
  const col = lift(item.col), d = item.driver;
  c.clear(scale(col, 0.12 + 0.04 * Math.sin(p * 6)));
  compo(c, { t:p, col, icone:d ? (cc, cx, cy, S) => photo(cc, d, cx - S / 2, cy - S / 2, S, 1) : iconeAlerte(col), lines:[item.titre], sub:item.sous });
}

/** Depart : cinq feux rouges s'allument un a un, puis s'eteignent. */
function sceneFeux(c, st, item, p){
  const W = c.w, H = c.h, n = 5, allumes = Math.min(n, Math.floor(p / 0.55)), out = p >= 3.6;
  c.clear();
  if(H < 16){ ligne(c, out ? 'LIGHTS OUT' : 'FEUX ' + '*'.repeat(allumes), 1, W - 2, Math.floor((H - 7) / 2), 7, out ? FLAGCOL.GREEN : ROUGE, p); return; }
  const r = Math.min(H * 0.15, W / 14), pas = r * 3.2, x0 = W / 2 - (n - 1) * pas / 2, y = H * 0.34;
  for(let i = 0; i < n; i++){
    c.rect(x0 + i * pas - r * 1.2, y - r * 1.6, r * 2.4, r * 3.2, [18, 18, 24]);
    c.disc(x0 + i * pas, y, r, out || i >= allumes ? [60, 8, 10] : ROUGE);
  }
  const T = out ? 'LIGHTS OUT' : 'DEPART', F = fit(T, W * 0.7, H * 0.2);
  ombre(c, T, W / 2, H * 0.68, F, WHITE, scale(out ? FLAGCOL.GREEN : ROUGE, 0.8), clamp(p / 0.3, 0, 1), 0, W - 1);
}

function scene(c, st, item, p){
  if(item.type === 'banner')   return sceneBandeau(c, st, item, p);
  if(item.type === 'lights')   return sceneFeux(c, st, item, p);
  if(item.type === 'flag')     return sceneFlag(c, st, item, p);
  if(item.type === 'overtake') return sceneDepassement(c, st, item, p);
  if(item.type === 'finish')   return sceneFin(c, st, item, p);
  if(item.type === 'pole')     return scenePole(c, st, item, p);
  c.clear();
}

module.exports = { id:'f1', EV, init, merge, accept, start, finish, board, scene, isOver, summary };
