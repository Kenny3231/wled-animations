#!/usr/bin/env node
/* test-ha.js : sources rugby / F1 et pont Home Assistant, sans reseau.
   Realise par domo-lab31 - Kenny3231
   Les etats ci-dessous sont un extrait neutre de vraies donnees reduites. */
'use strict';

const assert = require('assert');
const os = require('os'), path = require('path');
const HA = require('../wled-hub/live/ha.js');
const { ENT } = HA;

const etat = (id, state, attributes) => ({ [ENT[id]]: { state, attributes: attributes || {} } });
const merge = (...o) => Object.assign({}, ...o);

const score = { home_score: 7, away_score: 3, home_name: 'Equipe A', home_color: '#C8102E', home_logo: 'https://exemple.test/a.png',
                away_name: 'Equipe B', away_color: '#75B2DD', away_logo: 'https://exemple.test/b.png' };
const rugbyE = (statut, extra) => merge(
  etat('rugby_statut', statut, { match_id: '100', competition: 'top14', kickoff: '2026-12-05T13:30:00+00:00' }),
  etat('rugby_score', 'unknown', Object.assign({}, score, extra)),
  etat('rugby_en_match', 'off'));

const drv = (tla, nb, pos, extra) => Object.assign({ tla, racing_number: nb, team: 'Ecurie', team_color: '#F47600', current_position: pos,
  laps: { 3: '1:30.000' }, lap_metadata: { 3: {} }, sector_1: 1, status: null }, extra);
const f1E = (statut, extra) => merge(
  etat('f1_statut', statut, { meeting_name: 'Grand Prix Test' }),
  etat('f1_session', 'unknown', { name: 'Race', type: 'Race', session_key: 11431 }),
  etat('f1_piste', 'YELLOW'), etat('f1_tour', '12'),
  etat('f1_positions', 'unknown', { total_laps: 58, drivers: [
    drv('NOR', '1', '2'), drv('VER', '3', '1', { in_pit: true }), drv('HAM', '44', null, { retired: true }), drv('ALO', '14', '3', { status: 'pit_out' })] }),
  etat('f1_liste', '4', { drivers: [{ tla: 'VER', first_name: 'Max', last_name: 'V', headshot_small: 'https://exemple.test/v.png', headshot_large: 'x' }] }),
  extra);

let n = 0;
const t = (nom, f) => { f(); n++; console.log('  ok  ' + nom); };

t('rugby : instantane', () => {
  const m = HA.rugby.instantane(rugbyE('second_half'));
  assert.strictEqual(m.sport, 'rugby');
  assert.deepStrictEqual([m.match.home_name, m.match.home_score, m.match.status, m.match.competition, m.match.kickoff],
                         ['Equipe A', 7, 'second_half', 'top14', '2026-12-05T13:30:00+00:00']);
  assert.strictEqual(m.match.away_logo, 'https://exemple.test/b.png');
  assert.strictEqual(HA.rugby.instantane(rugbyE('no_match')), null);
  assert.strictEqual(HA.rugby.instantane({}), null);
  assert.strictEqual(HA.rugby.instantane(rugbyE('scheduled')).match.status, 'scheduled');   // avant-match
});

t('rugby : en cours / termine', () => {
  assert.ok(HA.rugby.enCours(rugbyE('half_time')));
  assert.ok(!HA.rugby.enCours(rugbyE('scheduled')));
  assert.ok(HA.rugby.enCours(merge(rugbyE('scheduled'), etat('rugby_en_match', 'on'))));
  assert.ok(HA.rugby.termine(rugbyE('finished')));
});

t('rugby : filtre match_id et revoked', () => {
  const e = rugbyE('first_half'), ev = HA.rugby.evenements;
  const d = { type: 'try', side: 'home', match_id: '100', score_home: 5 };
  assert.deepStrictEqual(ev.rugby_live_event(d, e), d);
  assert.strictEqual(ev.rugby_live_event(Object.assign({}, d, { match_id: '999' }), e), null);
  assert.strictEqual(ev.rugby_live_event(d, {}), null);
  const r = ev.rugby_live_event_revoked(d, e);
  assert.strictEqual(r.type, 'revoked'); assert.strictEqual(r.revoked_type, 'try'); assert.strictEqual(r.match_id, '100');
  assert.strictEqual(ev.rugby_live_event_revoked(Object.assign({}, d, { match_id: '1' }), e), null);
});

t('f1 : reduction et statuts pilote', () => {
  const m = HA.f1.instantane(f1E('live'), { driver: 'nor' }).match;
  assert.deepStrictEqual([m.meeting, m.session, m.session_type, m.status, m.track, m.lap, m.total_laps, m.favorite],
                         ['Grand Prix Test', 'Race', 'Race', 'live', 'YELLOW', 12, 58, 'NOR']);
  assert.deepStrictEqual(m.drivers.map(d => d.tla), ['VER', 'NOR', 'ALO', 'HAM']);   // tri par position, sans position en dernier
  const by = Object.fromEntries(m.drivers.map(d => [d.tla, d]));
  assert.strictEqual(by.VER.status, 'pit_in'); assert.strictEqual(by.ALO.status, 'pit_out');
  assert.strictEqual(by.HAM.status, 'retired'); assert.strictEqual(by.NOR.status, '');
  assert.deepStrictEqual([by.VER.first, by.VER.number, by.VER.headshot, by.VER.color], ['Max', '3', 'https://exemple.test/v.png', '#F47600']);
  const txt = JSON.stringify(m);
  for(const mot of ['"laps"', 'lap_metadata', 'sector_1', 'headshot_large']) assert.ok(!txt.includes(mot), mot);
  assert.deepStrictEqual(Object.keys(m.drivers[0]).sort(),
    ['best', 'color', 'first', 'gap', 'headshot', 'int', 'last', 'number', 'pos', 'sec', 'status', 'stops', 'team', 'tla', 'tyre']);
});

t('f1 : piste et tour invalides -> null', () => {
  const m = HA.f1.instantane(f1E('live', merge(etat('f1_piste', 'unavailable'), etat('f1_tour', 'unavailable'))), {}).match;
  assert.strictEqual(m.track, null); assert.strictEqual(m.lap, null); assert.strictEqual(m.favorite, 'VER');
  assert.strictEqual(HA.f1.instantane(f1E('unavailable'), {}), null);
});

t('choix du mode auto', () => {
  const R = rugbyE('second_half'), F = f1E('live');
  assert.strictEqual(HA.choisir('auto', merge(R, F), null).id, 'rugby');
  assert.strictEqual(HA.choisir('auto', merge(rugbyE('scheduled'), F), null).id, 'f1');
  assert.strictEqual(HA.choisir('auto', merge(rugbyE('scheduled'), f1E('finalised')), null), null);
  assert.strictEqual(HA.choisir('auto', merge(rugbyE('finished'), f1E('pre')), { sport: 'rugby', id: '100' }).id, 'rugby');   // session lancee : on la garde
  assert.strictEqual(HA.choisir('auto', rugbyE('finished'), { sport: 'rugby', id: '555' }), null);
  assert.strictEqual(HA.choisir('f1', rugbyE('first_half'), null).id, 'f1');
  assert.strictEqual(HA.choisir('off', rugbyE('first_half'), null), null);
  assert.ok(HA.f1.enCours(f1E('suspended')) && HA.f1.enCours(f1E('break')) && !HA.f1.enCours(f1E('pre')));
});

t('validation driver et reglages', () => {
  assert.strictEqual(HA.valideDriver('ver'), 'VER');
  for(const v of ['VE', 'VERS', 'V3R', '', null, 12, 'V R']) assert.strictEqual(HA.valideDriver(v), null, String(v));
  assert.deepStrictEqual(HA.valideSuivi({ mode: 'f1', driver: 'ham' }), { mode: 'f1', driver: 'HAM' });
  assert.throws(() => HA.valideSuivi({ mode: 'foot' }));
  assert.throws(() => HA.valideSuivi({ driver: 'XX' }));
  assert.strictEqual(HA.valideSuivi({ driver: 'ALO' }, { mode: 'auto', driver: 'VER' }).mode, 'auto');
});

t('pont : instantane, evenement filtre, stop, relance interdite', () => {
  const envoyes = [];
  const p = { id: 'd1', live: null };
  const ha = HA.create({ cfg: {}, panels: () => [p], changed() {}, log() {},
    fichier: path.join(os.tmpdir(), 'wled-test-ha-' + process.pid + '.json'),
    send: (pan, msg) => { envoyes.push(msg); if(msg.stop) pan.live = null; else pan.live = { active: true, sport: msg.sport }; } });
  Object.assign(ha._etats, rugbyE('first_half'));
  ha.setFollow('d1', { mode: 'auto' });
  assert.strictEqual(envoyes.length, 1); assert.strictEqual(envoyes[0].sport, 'rugby');
  ha._toutes(); assert.strictEqual(envoyes.length, 1);                          // inchange : rien
  ha._evenement('rugby_live_event', { type: 'try', match_id: '999' });
  assert.strictEqual(envoyes.length, 1);                                         // autre match : ignore
  ha._evenement('rugby_live_event', { type: 'try', match_id: '100', side: 'home' });
  assert.deepStrictEqual(envoyes[1], { sport: 'rugby', event: { type: 'try', match_id: '100', side: 'home' } });
  Object.assign(ha._etats, rugbyE('finished', { home_score: 12 }));
  ha._toutes();
  assert.strictEqual(envoyes[2].match.status, 'finished');                      // tableau final envoye (session collante)
  p.live = null;                                                                 // le tableau final s'est termine
  ha._toutes(); assert.strictEqual(envoyes.length, 3);                           // pas de relance
  ha.setFollow('d1', { mode: 'off' }); assert.strictEqual(envoyes.length, 3);    // rien a couper
  Object.assign(ha._etats, rugbyE('second_half'));
  ha.setFollow('d1', { mode: 'rugby' });
  ha.setFollow('d1', { mode: 'off' });
  assert.deepStrictEqual(envoyes[envoyes.length - 1], { stop: true });
  try { require('fs').unlinkSync(path.join(os.tmpdir(), 'wled-test-ha-' + process.pid + '.json')); } catch(e) {}
});

// Entre les qualifs et la course, f1_sensor garde « ended » : on montre la grille de depart, pas la seance perimee.
t('F1 : grille de depart avant la course', () => {
  const dep = new Date(Date.now() + 3600e3).toISOString();
  const grille = cible => etat('f1_grille', 'provisional', { target_session_name: cible, grid: [
    { grid_position: 1, tla: 'VER' }, { grid_position: 2, tla: 'NOR' }, { grid_position: 3, tla: 'ZZZ' }] });
  const e = cible => merge(f1E('ended'), etat('f1_session', 'unknown', { name: 'Qualifying', type: 'Qualifying', session_key: 1 }),
    etat('f1_liste', '2', { drivers: [{ tla: 'NOR', racing_number: '1' }, { tla: 'VER', racing_number: '3' }] }),
    etat('f1_prochaine', dep), etat('f1_gp', 'Grand Prix Test', { race_name: 'Grand Prix Test', race_start_utc: dep, scheduled_laps: 58 }), grille(cible));
  const m = HA.f1.instantane(e('Race'), {}).match;
  assert.strictEqual(m.status, 'pre'); assert.strictEqual(m.session, 'Race');
  assert.deepStrictEqual(m.drivers.slice(0, 2).map(d => [d.tla, d.pos]), [['VER', 1], ['NOR', 2]]);
  assert.ok(!HA.f1.termine(e('Race')) && !HA.f1.enCours(e('Race')));               // depart dans 1 h : pas encore en auto
  assert.strictEqual(HA.f1.instantane(e('Sprint'), {}).match.status, 'ended');     // grille d'une autre seance : on n'y touche pas
  assert.ok(HA.f1.termine(e('Sprint')));
});

// Avant le depart : ni drapeau ni pastille de stand ; l'heure du depart est transmise.
t('F1 : pas de drapeau avant le depart', () => {
  const m = HA.f1.instantane(merge(f1E('pre'), etat('f1_prochaine', '2026-12-06T13:00:00+00:00')), {}).match;
  assert.strictEqual(m.track, null); assert.strictEqual(m.start, '2026-12-06T13:00:00+00:00');
  assert.ok(m.drivers.every(d => d.status === ''));
  assert.strictEqual(HA.f1.instantane(f1E('live'), {}).match.track, 'YELLOW');   // en course, le drapeau reste
});

t('f1 : penalites, enquetes, limites de piste, meilleur tour, pluie, mode depassement', () => {
  const E = f1E('live', merge(
    etat('f1_enquetes', '2', { penalties: [{ driver: 'ham', penalty: '5 SECOND TIME PENALTY' }, { driver: 'x' }],
      under_investigation: [{ drivers: ['NOR', 'VER'], reason: 'CAUSING A COLLISION' }] }),
    etat('f1_controle', 'x', { message: 'CAR 4 STOPPED', category: 'Other', event_id: 'e1' }),
    etat('f1_limites', '3', { by_driver: { VER: { warning: true, penalty: null }, NOR: { penalty: '5 SECOND TIME PENALTY' } } }),
    etat('f1_pluie', '55'), etat('f1_depass', 'on')));
  const m = HA.f1.instantane(E, {}).match;
  assert.deepStrictEqual(m.penalties, [{ driver: 'HAM', text: '5 SECOND TIME PENALTY' }]);
  assert.deepStrictEqual(m.investigations, [{ drivers: ['NOR', 'VER'], reason: 'CAUSING A COLLISION' }]);
  assert.strictEqual(m.control.id, 'e1');
  assert.deepStrictEqual(m.limits, { VER: { warning: true, penalty: false }, NOR: { warning: false, penalty: true } });
  assert.strictEqual(m.rain, 55); assert.strictEqual(m.overtake_mode, true);
  assert.strictEqual(HA.f1.instantane(f1E('pre'), {}).match.penalties, undefined);   // rien avant le depart
});

console.log('\n  ' + n + ' groupes de tests OK');
