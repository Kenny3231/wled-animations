/* ═══════════════════════════════════════════════════════════════════════
   ha.js — le hub suit Home Assistant et pilote le direct tout seul
   Realise par domo-lab31 - Kenny3231

   Deux couches :
     (a) transport  : client WebSocket de Home Assistant (create/start)
     (b) sources    : fonctions pures (etats HA, reglages) -> message de direct
                      ou null, sans reseau, testees par scripts/test-ha.js

   Ajouter un sport : une entree dans SOURCES (et ses entites dans ENT).
     id          nom du sport, celui de live/index.js
     entites     entites HA a suivre
     evenements  { type d'evenement HA : (data, etats) -> fait de jeu | null }
     instantane  (etats, reglages) -> message {sport, match} | null
     enCours     (etats) -> bool : un direct est a lancer en mode auto
     ident       (etats) -> identifiant du match / de la session
     termine     (etats) -> bool : plus rien a attendre
     libelle     (message) -> texte court pour l'entite « Direct en cours »
     pause       delai minimal entre deux envois (ms), 0 = aucun

   Modes par dalle : off | auto | rugby | f1 | infos (+ `driver`, TLA suivi en F1).
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const fs = require('fs');

/* ═══ IDENTIFIANTS D'ENTITES : a ajuster selon l'installation ═════════ */
const ENT = {
  rugby_score:  'sensor.match_suivi_score',
  rugby_statut: 'sensor.match_suivi_statut_du_match',
  rugby_en_match: 'binary_sensor.match_suivi_en_match',
  f1_statut:    'sensor.f1_session_status',
  f1_session:   'sensor.f1_current_session',
  f1_piste:     'sensor.f1_track_status',
  f1_tour:      'sensor.f1_race_lap_count',
  f1_positions: 'sensor.f1_drivers_driver_positions',
  f1_liste:     'sensor.f1_driver_list',
  f1_pneus:     'sensor.f1_drivers_current_tyres',
  f1_arrets:    'sensor.f1_drivers_arrets_aux_stands',
  f1_prochaine: 'sensor.f1_next_session',
  f1_gp:        'sensor.f1_next_race',
  f1_grille:    'sensor.f1_session_f1_starting_grid',
  f1_pluie:     'sensor.f1_session_rain_risk',
  f1_depass:    'binary_sensor.f1_session_overtake_mode',
  f1_enquetes:  'sensor.f1_officials_investigations_penalties',
  f1_controle:  'sensor.f1_officials_controle_de_course',
  f1_limites:   'sensor.f1_officials_track_limits',
  f1_incident:  'sensor.f1_session_f1_on_track_incident',
  meteo:        'weather.forecast_maison'
};

const MODES = ['off', 'auto', 'rugby', 'f1', 'infos'];
const DRIVER_DEFAUT = 'VER';
const RE_DRIVER = /^[A-Za-z]{3}$/;

/** TLA valide (3 lettres A-Z, mis en majuscules) ou null. */
function valideDriver(v){
  return typeof v === 'string' && RE_DRIVER.test(v) ? v.toUpperCase() : null;
}

const st  = (e, id) => (e[ENT[id]] && e[ENT[id]].state) != null ? String(e[ENT[id]].state) : null;
const att = (e, id) => (e[ENT[id]] && e[ENT[id]].attributes) || {};
const NUL = new Set(['unknown', 'unavailable', 'none', '']);
const bon = v => v != null && !NUL.has(String(v).toLowerCase());
const num = v => { const n = Number(v); return bon(v) && isFinite(n) ? n : null; };

/* ═══ SOURCE RUGBY (integration rugby_live, match suivi) ══════════════ */
const RUGBY_EN_COURS = ['first_half', 'half_time', 'second_half', 'extra_time'];

const rugby = {
  id: 'rugby',
  pause: 0,
  entites: () => [ENT.rugby_score, ENT.rugby_statut, ENT.rugby_en_match],

  enCours(e){
    const s = st(e, 'rugby_statut');
    return RUGBY_EN_COURS.includes(s) || st(e, 'rugby_en_match') === 'on';
  },
  ident(e){ const a = att(e, 'rugby_statut'); return bon(a.match_id) ? String(a.match_id) : null; },
  termine(e){ return ['finished', 'cancelled', 'postponed'].includes(st(e, 'rugby_statut')); },

  instantane(e){
    const s = att(e, 'rugby_statut'), a = att(e, 'rugby_score');
    const statut = st(e, 'rugby_statut');
    if(!statut || !bon(statut) || statut === 'no_match' || !a.home_name || !a.away_name) return null;
    const m = {
      competition: s.competition || '',
      home_name: a.home_name, home_color: a.home_color || null, home_logo: a.home_logo || null,
      away_name: a.away_name, away_color: a.away_color || null, away_logo: a.away_logo || null,
      home_score: num(a.home_score) || 0, away_score: num(a.away_score) || 0,
      status: statut, kickoff: s.kickoff || null
    };
    if(a.home_abbr) m.home_abbr = a.home_abbr;
    return { sport: 'rugby', match: m };
  },

  // Les faits de jeu ne comptent que pour le match suivi.
  evenements: {
    rugby_live_event: (d, e) => filtre(d, e) ? d : null,
    // Le type d'origine passe dans revoked_type : « revoked » doit rester le type.
    rugby_live_event_revoked: (d, e) =>
      filtre(d, e) ? Object.assign({}, d, { type: 'revoked', revoked_type: d.type }) : null
  },
  libelle: msg => msg.match.home_name + ' - ' + msg.match.away_name
};
function filtre(d, e){
  const id = rugby.ident(e);
  return !!(d && id && d.match_id != null && String(d.match_id) === id);
}

/* ═══ SOURCE F1 (integration f1_sensor) ═══════════════════════════════ */
const F1_EN_COURS = ['live', 'suspended', 'break'];
const F1_TERMINE  = ['finished', 'finalised', 'ended'];
const PISTE = ['CLEAR', 'YELLOW', 'VSC', 'SC', 'RED'];

function statutPilote(d){
  if(d.retired) return 'retired';
  if(d.stopped) return 'stopped';
  if(d.in_pit || d.status === 'pit_in') return 'pit_in';
  if(d.pit_out || d.status === 'pit_out') return 'pit_out';
  return '';
}

/** Secteur du tour en cours : P (meilleur absolu), G (record perso), Y (bouclé), null (pas de temps). */
const secteur = (d, i) => !bon(d['sector_' + i]) ? null
  : d['sector_' + i + '_overall_fastest'] ? 'P' : d['sector_' + i + '_personal_fastest'] ? 'G' : 'Y';

/** Ecart avec le pilote devant : « +1.234 », ou « +1T » pour un tour de retard ; null sinon. */
function ecart(v){
  if(!bon(v)) return null;
  const s = String(v).trim(), l = /^\+?(\d+)\s*L/i.exec(s);
  if(l) return '+' + l[1] + 'T';
  return /^\+?\d+(\.\d+)?$/.test(s) ? '+' + s.replace(/^\+/, '') : null;
}

const LETTRE_PNEU = { S: 'S', M: 'M', H: 'H', I: 'I', W: 'W', SOFT: 'S', MEDIUM: 'M', HARD: 'H', INTERMEDIATE: 'I', WET: 'W' };

/** Temps « 1:23.456 » -> secondes, ou null. */
const secondes = t => { const m = /^(?:(d+):)?(d+(?:.d+)?)$/.exec(String(t || '')); return m ? (m[1] ? +m[1] * 60 : 0) + +m[2] : null; };
/** Meilleur tour de la course : le plus rapide des meilleurs temps des pilotes. */
function meilleurTour(drivers){
  let b = null;
  for(const d of drivers){ const t = secondes(d.best); if(t != null && (!b || t < b.t)) b = { t, tla: d.tla, time: d.best }; }
  return b ? { tla: b.tla, time: b.time } : undefined;
}
const liste = v => Array.isArray(v) ? v : [];
const penalites = e => liste(att(e, 'f1_enquetes').penalties).filter(p => p && RE_DRIVER.test(p.driver || ''))
  .map(p => ({ driver: String(p.driver).toUpperCase(), text: String(p.penalty || '') }));
const enquetes = e => liste(att(e, 'f1_enquetes').under_investigation).filter(i => i && Array.isArray(i.drivers))
  .map(i => ({ drivers: i.drivers.filter(t => RE_DRIVER.test(t)).map(t => t.toUpperCase()), reason: String(i.reason || '') }));
function controle(e){
  const a = att(e, 'f1_controle');
  return bon(a.message) ? { id: String(a.event_id || a.sequence || a.message), cat: String(a.category || ''), text: String(a.message) } : undefined;
}
function limites(e){
  const o = {};
  for(const [t, v] of Object.entries(att(e, 'f1_limites').by_driver || {}))
    if(RE_DRIVER.test(t) && v) o[t.toUpperCase()] = { warning: !!v.warning, penalty: !!v.penalty };
  return o;
}
function incident(e){
  const a = att(e, 'f1_incident'), s = st(e, 'f1_incident');
  if(!bon(s) || ['off', '0', 'false'].includes(String(s).toLowerCase())) return undefined;
  return { id: String(a.event_id || a.utc || a.message || s), tla: a.driver || a.tla || '', reason: String(a.message || a.reason || a.type || 'VOITURE ARRETEE') };
}

/** VSC reste affiche si la fin n'a pas ete recue (flux decale) : un message posterieur a « VSC DEPLOYED » qui prouve la reprise (fin du VSC, tour supprime, piste libre) l'annule. Le plus recent est en premier. */
function pisteReelle(e, piste){
  if(piste !== 'VSC') return piste;
  const h = liste(att(e, 'f1_controle').history).map(x => String(x && x.message || '').toUpperCase());
  const i = h.findIndex(m => /VSC DEPLOYED|VIRTUAL SAFETY CAR DEPLOYED/.test(m));
  if(i < 0) return h.length >= 5 ? 'CLEAR' : piste;   // deploiement sorti de l'historique (5 messages) : la reprise a eu lieu
  return i > 0 && h.slice(0, i).some(m => /VSC ENDING|TRACK CLEAR|GREEN|DELETED|FASTEST LAP/.test(m)) ? 'CLEAR' : piste;
}

const f1 = {
  id: 'f1',
  pause: 1000,
  entites: () => [ENT.f1_statut, ENT.f1_session, ENT.f1_piste, ENT.f1_tour, ENT.f1_positions, ENT.f1_liste, ENT.f1_pneus, ENT.f1_arrets, ENT.f1_prochaine, ENT.f1_gp, ENT.f1_grille,
    ENT.f1_pluie, ENT.f1_depass, ENT.f1_enquetes, ENT.f1_controle, ENT.f1_limites, ENT.f1_incident],

  // Entre les qualifs et la course, f1_sensor garde « ended » : la grille prend le relais, tenue 30 min avant le depart en mode auto.
  enCours: e => F1_EN_COURS.includes(st(e, 'f1_statut')) || (grilleAvantCourse(e) && Date.parse(st(e, 'f1_prochaine')) - Date.now() < 30 * 60e3),
  termine: e => F1_TERMINE.includes(st(e, 'f1_statut')) && !grilleAvantCourse(e),
  ident(e){
    const a = att(e, 'f1_session');
    return bon(a.session_key) ? String(a.session_key)
         : bon(a.name) ? String(att(e, 'f1_statut').meeting_name || '') + '|' + a.name : null;
  },

  instantane(e, reglages){
    const statut = st(e, 'f1_statut');
    // Entre deux seances, f1_sensor passe tout en « unavailable » : on annonce la prochaine.
    if(!bon(statut) || grilleAvantCourse(e)) return avantSeance(e, reglages);
    const ses = att(e, 'f1_session'), pos = att(e, 'f1_positions'), liste = att(e, 'f1_liste');
    const noms = {};
    for(const d of liste.drivers || []) if(d && d.tla) noms[d.tla] = d;
    // Les attributs portent des dizaines de champs par pilote (tours, secteurs) : on ne garde que l'utile.
    const pneus = {}, arrets = {};
    for(const d of att(e, 'f1_pneus').drivers || []) if(d && d.tla) pneus[d.tla] = d;
    for(const d of Object.values(att(e, 'f1_arrets').cars || {})) if(d && d.tla) arrets[d.tla] = d;
    const drivers = (pos.drivers || []).filter(d => d && d.tla).map(d => {
      const n = noms[d.tla] || {}, py = pneus[d.tla], ar = arrets[d.tla];
      return {
        sec: [1, 2, 3].map(i => secteur(d, i)), best: bon(d.best_lap_time) ? String(d.best_lap_time) : null,
        int: ecart(d.interval_to_position_ahead), gap: ecart(d.gap_to_leader),
        tyre: py ? LETTRE_PNEU[String(py.compound_short || py.compound || '').toUpperCase()] || null : null,
        stops: ar ? num(ar.count) : null,
        tla: d.tla, number: d.racing_number != null ? String(d.racing_number) : null,
        first: n.first_name || '', last: n.last_name || '',
        team: d.team || '', color: d.team_color || null,
        pos: num(d.current_position), status: statut === 'pre' ? '' : statutPilote(d),   // pas de pastille stand avant le depart
        headshot: n.headshot_small || null
      };
    }).sort((a, b) => (a.pos == null) - (b.pos == null) || a.pos - b.pos);
    const piste = pisteReelle(e, st(e, 'f1_piste'));
    const live = statut !== 'pre';
    return { sport: 'f1', match: Object.assign({
      fastest: live ? meilleurTour(drivers) : undefined,
      penalties: live ? penalites(e) : undefined,
      investigations: live ? enquetes(e) : undefined,
      control: live ? controle(e) : undefined,
      limits: live ? limites(e) : undefined,
      incident: live ? incident(e) : undefined,
      rain: live && bon(st(e, 'f1_pluie')) ? num(st(e, 'f1_pluie')) : undefined,
      overtake_mode: live && ['on', 'off'].includes(st(e, 'f1_depass')) ? st(e, 'f1_depass') === 'on' : undefined
    }, {
      meeting: att(e, 'f1_statut').meeting_name || ses.meeting_name || '',
      session: ses.name || '', session_type: ses.type || '',
      status: statut,
      track: PISTE.includes(piste) && statut !== 'pre' ? piste : null,   // pas de drapeau avant le depart
      lap: num(st(e, 'f1_tour')), start: statut === 'pre' ? st(e, 'f1_prochaine') : undefined,
      total_laps: num(pos.total_laps),
      favorite: valideDriver(reglages && reglages.driver) || DRIVER_DEFAUT,
      drivers
    }) };
  },
  evenements: {},
  libelle: msg => msg.match.meeting + ' ' + msg.match.session
};

/** Nom de la prochaine seance : son heure retrouvee dans le programme du Grand Prix. */
const SEANCES = [['race', 'Race', 'Race'], ['qualifying', 'Qualifying', 'Qualifying'], ['sprint', 'Sprint', 'Sprint'],
                 ['sprint_qualifying', 'Sprint Qualifying', 'Sprint Qualifying'], ['first_practice', 'Practice 1', 'Practice'],
                 ['second_practice', 'Practice 2', 'Practice'], ['third_practice', 'Practice 3', 'Practice']];
/** Grille de depart { TLA: position } si elle vise la prochaine seance (course ou sprint), sinon null. */
function grilleDe(e, nomSeance){
  const g = att(e, 'f1_grille'), cible = String(g.target_session_name || '').toLowerCase();
  if(!Array.isArray(g.grid) || !nomSeance || cible !== nomSeance.toLowerCase()) return null;
  const m = {};
  for(const d of g.grid) if(d && d.tla && num(d.grid_position) != null) m[d.tla] = num(d.grid_position);
  return Object.keys(m).length ? m : null;
}
/** Qualifs finies (statut « ended » encore affiche) et depart a venir : on montre la grille, pas la seance perimee. */
function grilleAvantCourse(e){
  if(!F1_TERMINE.includes(st(e, 'f1_statut')) || !/qualifying/i.test(att(e, 'f1_session').type || '')) return false;
  const t = Date.parse(st(e, 'f1_prochaine')), gp = att(e, 'f1_gp');
  const s = SEANCES.find(([k]) => Date.parse(gp[k + '_start_utc']) === t);
  return t > Date.now() && !!s && !!grilleDe(e, s[1]);
}
function avantSeance(e, reglages){
  const debut = st(e, 'f1_prochaine'), gp = att(e, 'f1_gp'), liste = att(e, 'f1_liste').drivers || [];
  if(!bon(debut) || !liste.length) return null;
  const t = Date.parse(debut);
  const s = SEANCES.find(([k]) => Date.parse(gp[k + '_start_utc']) === t) || [null, '', ''];
  const grille = grilleDe(e, s[1]);
  return { sport: 'f1', match: {
    meeting: gp.race_name || '', session: s[1], session_type: s[2], status: 'pre', track: null,
    lap: null, total_laps: num(gp.scheduled_laps), start: debut,
    favorite: valideDriver(reglages && reglages.driver) || DRIVER_DEFAUT,
    drivers: liste.filter(d => d && d.tla).map(d => ({
      tla: d.tla, number: d.racing_number != null ? String(d.racing_number) : null,
      first: d.first_name || '', last: d.last_name || '', team: d.team || '', color: d.team_color || null,
      pos: grille && grille[d.tla] != null ? grille[d.tla] : null, status: '', headshot: d.headshot_small || null }))
      .sort((a, b) => (a.pos == null) - (b.pos == null) || a.pos - b.pos)
  } };
}

/* ═══ SOURCE INFOS (ecran d'accueil : heure, meteo, prochain match, prochaine F1) ═══
   Jamais choisie par le mode auto. La session meurt apres 6 h sans message (index.js) :
   evaluer() renvoie donc l'instantane au moins toutes les RENVOI_INFOS ms. */
const RENVOI_INFOS = 3600e3;

const infos = {
  id: 'infos',
  pause: 5000,
  renvoi: RENVOI_INFOS,
  entites: () => [ENT.meteo, ENT.rugby_statut, ENT.f1_gp, ENT.f1_prochaine, ENT.f1_statut],
  enCours: () => false,
  termine: () => false,
  ident: () => 'infos',
  instantane(e){
    // Seance finie (statut « ended ») dont le capteur n'a pas encore avance : on ne la propose plus.
    const fini = F1_TERMINE.includes(st(e, 'f1_statut')), passe = x => fini && Date.parse(x) <= Date.now();
    const m = {}, w = e[ENT.meteo], r = att(e, 'rugby_statut'), g = att(e, 'f1_gp');
    let s = st(e, 'f1_prochaine'), d = st(e, 'f1_gp');
    if(passe(s)) s = null;
    if(passe(d)) d = null;
    if(w && w.state != null){
      const a = w.attributes || {};
      m.weather = { state: w.state, temperature: num(a.temperature), humidity: num(a.humidity), wind_speed: num(a.wind_speed) };
    }
    if(bon(r.team_name) && bon(r.opponent_name) && bon(r.kickoff)){
      m.rugby = { team_name: r.team_name, opponent_name: r.opponent_name, team_logo: r.team_logo || null, opponent_logo: r.opponent_logo || null,
                  team_color: r.team_color || null, opponent_color: r.opponent_color || null, kickoff: r.kickoff, competition: r.competition || '' };
    }
    if(bon(g.race_name) && (bon(s) || bon(d))){
      const t = Date.parse(s), k = SEANCES.find(([c]) => Date.parse(g[c + '_start_utc']) === t);
      m.f1 = { race_name: g.race_name, circuit_name: g.circuit_name || '', race_start: bon(d) ? d : null,
               session_start: bon(s) ? s : null, session: k ? k[0] : '' };
    }
    return { sport: 'infos', match: m };   // l'horloge ne vient jamais de HA : meme sans donnees, le message est valide
  },
  evenements: {},
  libelle: () => 'infos'
};

/** Un sport = une entree ici. L'ordre fixe la priorite du mode auto. */
const SOURCES = { rugby, f1, infos };

/** Source a utiliser selon le mode. `collant` = {sport, id} de la session deja lancee par le pont :
    en auto, on la garde jusqu'au bout meme quand le capteur « en cours » retombe. */
function choisir(mode, e, collant){
  if(SOURCES[mode]) return SOURCES[mode];
  if(mode !== 'auto') return null;
  for(const s of Object.values(SOURCES)) if(s.enCours(e)) return s;
  const s = collant && SOURCES[collant.sport];
  return s && s.ident(e) === collant.id ? s : null;
}

/** Reglages valides {mode, driver} a partir d'une demande partielle ; leve une Error sinon. */
function valideSuivi(j, courant){
  const r = Object.assign({ mode: 'off', driver: DRIVER_DEFAUT }, courant);
  if(j.mode !== undefined){
    if(!MODES.includes(j.mode)) throw new Error('mode : ' + MODES.join(', ') + ' attendu');
    r.mode = j.mode;
  }
  if(j.driver !== undefined){
    const d = valideDriver(j.driver);
    if(!d) throw new Error('driver : 3 lettres A-Z attendues (ex. VER)');
    r.driver = d;
  }
  return r;
}

/* ═══ CONTROLEUR : reglages par dalle + pont etats -> direct ══════════ */
/*  opts : { cfg, panels:()=>[Panel], send:(panel,msg)=>any, changed:(panel)=>void,
             fichier, log, WS }                                           */
function create(opts){
  const log = opts.log || console.log;
  const cfg = opts.cfg || {};
  const WS  = opts.WS || globalThis.WebSocket;
  const regl = new Map();     // id dalle -> {mode, driver}
  const ctx  = new Map();     // id dalle -> etat du pont (session lancee, dernier envoi...)
  const etats = {};           // entity_id -> {state, attributes}, entites utiles seulement
  const suivies = new Set(Object.values(SOURCES).flatMap(s => s.entites()));
  const evts = {};            // type d'evenement HA -> [source]
  for(const s of Object.values(SOURCES)) for(const t of Object.keys(s.evenements || {})) (evts[t] = evts[t] || []).push(s);

  try {
    const j = JSON.parse(fs.readFileSync(opts.fichier, 'utf8'));
    for(const [id, r] of Object.entries(j)) regl.set(id, valideSuivi(r));
  } catch(e){ /* premier demarrage */ }
  const sauve = () => {
    try { fs.writeFileSync(opts.fichier, JSON.stringify(Object.fromEntries(regl), null, 2)); }
    catch(e){ log('[ha] sauvegarde reglages : ' + e.message); }
  };

  const get = id => regl.get(id) || { mode: 'off', driver: DRIVER_DEFAUT };
  const cx  = id => { if(!ctx.has(id)) ctx.set(id, { sport: null, t: 0 }); return ctx.get(id); };
  const actif = p => !!(p.live && p.live.active);

  function envoyer(p, msg){
    try { opts.send(p, msg); return true; }
    catch(e){ log('[ha] ' + p.id + ' : direct refuse : ' + e.message); return false; }
  }

  /** Recalcule ce que la dalle doit afficher et l'envoie si cela a change. */
  function evaluer(p, forcer){
    const f = get(p.id);
    if(f.mode === 'off') return;
    const c = cx(p.id), vivant = actif(p);
    if(c.sport && !vivant){ c.sport = null; c.cle = null; }   // session finie d'elle-meme
    const src = forcer || choisir(f.mode, etats, c.sport ? { sport: c.sport, id: c.id } : null);
    if(!src) return;
    const msg = src.instantane(etats, f);
    if(!msg) return;
    const id = src.ident(etats), cleFin = src.id + ':' + id;
    // Match ou course deja termine pour cette dalle : on ne relance pas.
    if(src.termine(etats) && c.fini === cleFin && !vivant) return;
    const cle = JSON.stringify(msg.match);
    if(vivant && c.sport === src.id && c.cle === cle && !(src.renvoi && Date.now() - c.t >= src.renvoi)) return;
    const attente = c.t + src.pause - Date.now();
    if(vivant && c.sport === src.id && attente > 0){
      if(!c.timer) c.timer = setTimeout(() => { c.timer = null; evaluer(p); }, attente);
      return;
    }
    if(!envoyer(p, msg)) return;
    c.sport = src.id; c.id = id; c.cle = cle; c.t = Date.now(); c.libelle = src.libelle(msg);
    clearTimeout(c.rt); c.rt = null;
    if(src.renvoi){ c.rt = setTimeout(() => { c.rt = null; evaluer(p); }, src.renvoi); if(c.rt.unref) c.rt.unref(); }   // garde la session en vie (silence max 6 h)
    if(src.termine(etats)) c.fini = cleFin;
    opts.changed(p);
  }
  const toutes = () => { for(const p of opts.panels()) evaluer(p); };

  function evenement(type, data){
    for(const src of evts[type] || []) for(const p of opts.panels()){
      const f = get(p.id);
      if(f.mode === 'off' || (f.mode !== 'auto' && f.mode !== src.id)) continue;
      const fait = src.evenements[type](data, etats);
      if(!fait) continue;
      // En auto, un evenement tardif (match fini) ne prend pas la place d'un autre direct en cours.
      const c = cx(p.id);
      if(f.mode === 'auto' && c.sport && c.sport !== src.id && actif(p)) continue;
      evaluer(p, src);                  // l'instantane d'abord (les logos avant le premier fait), meme si le capteur « en cours » n'a pas encore suivi
      if(cx(p.id).sport === src.id) envoyer(p, { sport: src.id, event: fait });
    }
  }

  /* ─── reglages ─── */
  function setFollow(id, j){
    const r = valideSuivi(j, get(id));
    const avant = get(id).mode;
    regl.set(id, r); sauve();
    const p = opts.panels().find(x => x.id === id), c = cx(id);
    if(p){
      if(r.mode === 'off'){
        // On ne coupe que ce que le pont a lance.
        if(c.sport && actif(p)) envoyer(p, { stop: true });
        c.sport = null; c.cle = null;
        clearTimeout(c.timer); c.timer = null; clearTimeout(c.rt); c.rt = null;
      } else {
        // Changer de sport coupe le direct que le pont avait lance pour l'autre.
        if(r.mode !== avant && c.sport && c.sport !== r.mode && (r.mode !== 'auto' || c.sport === 'infos') && actif(p)){
          envoyer(p, { stop: true }); c.sport = null; clearTimeout(c.rt); c.rt = null;
        }
        if(r.mode !== avant) c.fini = null;   // le choix explicite de l'utilisateur relance
        c.cle = null; evaluer(p);
      }
      opts.changed(p);
    }
    return r;
  }
  function forget(id){ const c = ctx.get(id); if(c){ clearTimeout(c.timer); clearTimeout(c.rt); } ctx.delete(id); regl.delete(id); sauve(); }

  /** Texte de l'entite « Direct en cours » : « rugby : A - B », ou « Aucun ». */
  function direct(p){
    const c = ctx.get(p.id);
    return c && c.sport && actif(p) ? c.sport + ' : ' + c.libelle : 'Aucun';
  }

  /* ─── transport WebSocket ─── */
  let ws = null, delai = 2000, retry = null, ping = null, pong = null, arrete = false, connecte = false;
  let n = 0;

  function cible(){
    const tok = process.env.SUPERVISOR_TOKEN;
    if(tok && (cfg.ha_url == null || cfg.ha_url === '')) return { url: 'ws://supervisor/core/websocket', token: tok };
    if(cfg.ha_url && cfg.ha_token){
      const m = String(cfg.ha_url).trim().replace(/\/+$/, '').match(/^(https?):\/\/(.+)$/i);
      if(m) return { url: (m[1].toLowerCase() === 'https' ? 'wss://' : 'ws://') + m[2] + '/api/websocket', token: String(cfg.ha_token) };
    }
    return null;
  }

  const nettoyer = () => { clearInterval(ping); clearTimeout(pong); ping = pong = null; };
  function perdu(raison){
    nettoyer();
    if(connecte) log('[ha] connexion perdue (' + raison + ')');
    connecte = false; ws = null;
    if(arrete) return;
    clearTimeout(retry);
    retry = setTimeout(connecter, delai);
    delai = Math.min(60000, delai * 2);
  }

  function connecter(){
    const t = cible();
    if(!t || !WS) return;
    let sock;
    try { sock = new WS(t.url); } catch(e){ return perdu('ouverture'); }
    ws = sock;
    const tx = o => { try { sock.send(JSON.stringify(o)); } catch(e){ /* coupure : onclose suit */ } };
    let idEtats = 0;
    sock.onmessage = ev => {
      let m; try { m = JSON.parse(ev.data); } catch(e){ return; }
      if(m.type === 'auth_required') return tx({ type: 'auth', access_token: t.token });
      if(m.type === 'auth_invalid'){ log('[ha] jeton refuse par Home Assistant'); return sock.close(); }
      if(m.type === 'auth_ok'){
        connecte = true; delai = 2000;
        log('[ha] connecte a Home Assistant');
        idEtats = ++n; tx({ id: idEtats, type: 'get_states' });
        tx({ id: ++n, type: 'subscribe_events', event_type: 'state_changed' });
        for(const type of Object.keys(evts)) tx({ id: ++n, type: 'subscribe_events', event_type: type });
        ping = setInterval(() => {
          tx({ id: ++n, type: 'ping' });
          clearTimeout(pong);
          pong = setTimeout(() => { try { sock.close(); } catch(e){} }, 10000);
        }, 30000);
        return;
      }
      if(m.type === 'pong') return clearTimeout(pong);
      if(m.type === 'result' && m.id === idEtats && m.success){
        for(const s of m.result || []) if(suivies.has(s.entity_id)) etats[s.entity_id] = { state: s.state, attributes: s.attributes || {} };
        return toutes();
      }
      if(m.type !== 'event' || !m.event) return;
      const e = m.event;
      if(e.event_type === 'state_changed'){
        const d = e.data || {};
        if(!suivies.has(d.entity_id)) return;
        if(d.new_state) etats[d.entity_id] = { state: d.new_state.state, attributes: d.new_state.attributes || {} };
        else delete etats[d.entity_id];
        toutes();
      } else if(evts[e.event_type]) evenement(e.event_type, e.data || {});
    };
    sock.onclose = () => perdu('fermee');
    sock.onerror = () => { /* le detail (URL, jeton) n'est jamais journalise ; onclose suit */ };
  }

  function start(){
    const t = cible();
    if(!t){ log('[ha] inactif : ni SUPERVISOR_TOKEN ni ha_url + ha_token'); return false; }
    if(!WS){ log('[ha] inactif : WebSocket absent (Node 22 ou plus requis)'); return false; }
    arrete = false; connecter(); return true;
  }
  function stop(){ arrete = true; clearTimeout(retry); nettoyer(); try { ws && ws.close(); } catch(e){} }

  return {
    start, stop, setFollow, forget, direct,
    getFollow: get, refresh: evaluer,
    get connecte(){ return connecte; },
    // Pour les tests : injecter etats / evenements sans reseau.
    _etats: etats, _evenement: evenement, _toutes: toutes
  };
}

module.exports = { ENT, MODES, SOURCES, rugby, f1, infos, valideDriver, valideSuivi, choisir, create };
