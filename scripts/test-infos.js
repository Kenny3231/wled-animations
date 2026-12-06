#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════
   test-infos.js — tests du mode « infos » (wled-hub/live/infos.js + source ha)
   Realise par domo-lab31 - Kenny3231

     node scripts/test-infos.js
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const assert = require('assert');
const os = require('os'), path = require('path');
const live  = require(path.join(__dirname, '..', 'wled-hub', 'live'));
const infos = require(path.join(__dirname, '..', 'wled-hub', 'live', 'infos.js'));
const HA    = require(path.join(__dirname, '..', 'wled-hub', 'live', 'ha.js'));
const { ENT } = HA;

let n = 0;
const t = (nom, f) => { f(); n++; console.log('  ok  ' + nom); };

const BASE = Date.parse('2026-12-05T10:15:30Z');
const PLEIN = {
  weather:{ state:'rainy', temperature:8.7, humidity:82, wind_speed:14 },
  rugby:{ team_name:'Equipe A', opponent_name:'Equipe B', team_color:'#C8102E', opponent_color:'#75B2DD',
          kickoff:'2026-12-05T13:30:00+00:00', competition:'top14' },
  f1:{ race_name:'Abu Dhabi Grand Prix', circuit_name:'Yas Marina', race_start:'2026-12-06T13:00:00Z',
       session_start:'2026-12-06T13:00:00Z', session:'race' }
};

function rend(W, H, match, secondes){
  const s = live.create(W, H, 'infos');
  s.st.wall = now => BASE + now * 1000;               // heure murale fixee
  if(match !== undefined) s.update({ match });
  let buf;
  for(let i = 0; i < Math.round(secondes * 20); i++) buf = s.step(0.05);
  assert.strictEqual(buf.length, W * H * 3);
  for(const v of buf) assert.ok(Number.isFinite(v) && v >= -0.01 && v <= 1020, 'valeur de pixel ' + v);
  return s;
}
const pages = s => s.state().pages;

t('rendu 30 s sur 256x64, 128x64 et 32x8, avec et sans donnees', () => {
  for(const [W, H] of [[256, 64], [128, 64], [32, 8]]){
    assert.deepStrictEqual(pages(rend(W, H, PLEIN, 30)), ['horloge', 'meteo', 'match', 'f1']);
    assert.deepStrictEqual(pages(rend(W, H, {}, 30)), ['horloge']);
    assert.deepStrictEqual(pages(rend(W, H, undefined, 30)), ['horloge']);
  }
});

t('pages omises : meteo seule, match passe, course passee', () => {
  assert.deepStrictEqual(pages(rend(128, 64, { weather:PLEIN.weather }, 1)), ['horloge', 'meteo']);
  const vieux = Object.assign({}, PLEIN.rugby, { kickoff:'2026-12-05T08:00:00Z' });
  assert.deepStrictEqual(pages(rend(128, 64, { rugby:vieux }, 1)), ['horloge']);
  const course = Object.assign({}, PLEIN.f1, { race_start:'2026-11-01T13:00:00Z', session_start:'2026-11-01T13:00:00Z' });
  assert.deepStrictEqual(pages(rend(128, 64, { f1:course }, 1)), ['horloge']);
  const sansSeance = { f1:Object.assign({}, PLEIN.f1, { session_start:null, session:'' }) };
  assert.deepStrictEqual(pages(rend(128, 64, sansSeance, 1)), ['horloge', 'f1']);
});

t('entrees bizarres : ni exception ni NaN', () => {
  const folles = [
    { weather:'pluie', rugby:42, f1:[1, 2] },
    { weather:{ state:'unavailable', temperature:'unknown' }, rugby:{}, f1:{} },
    { weather:{ state:'x'.repeat(500), temperature:1e99, humidity:-5, wind_speed:NaN }, rugby:null, f1:null },
    { weather:{ state:'sunny', temperature:'abc' }, rugby:{ team_name:{}, opponent_name:[], kickoff:'demain' } },
    { weather:{ state:'snowy', temperature:-45.26, humidity:150, wind_speed:'12' } },
    { rugby:{ team_name:'A', opponent_name:'B', kickoff:'2026-12-05T20:00:00Z', team_color:'zzz', team_logo:{ x:1 }, opponent_logo:'http://evil.test/x.png' } },
    { rugby:{ team_name:'\u0000\u001f', opponent_name:'<b>' + 'Z'.repeat(300), kickoff:1e300 } },
    { f1:{ race_name:'Grand Prix de la Tres Longue Ville Inconnue', circuit_name:'C'.repeat(200), race_start:'2026-12-05T11:00:00Z', session:'../../x' } },
    { f1:{ race_name:'GP', race_start:NaN, session_start:{} } },
    { weather:{ state:'lightning-rainy', temperature:30.04, humidity:0, wind_speed:0 }, f1:PLEIN.f1, rugby:PLEIN.rugby },
    { weather:{ state:'exceptional', temperature:0 } }, { weather:{ state:'windy-variant', temperature:-0.04 } },
  ];
  for(const [W, H] of [[256, 64], [128, 64], [32, 8]]) for(const m of folles) rend(W, H, m, 25);
  const s = live.create(64, 16, 'infos');                  // taille quelconque
  s.update({ match:PLEIN }); for(let i = 0; i < 400; i++) s.step(0.1);
  assert.throws(() => live.create(32, 8, 'infos').update({ match:'x' }), /objet attendu/);
});

t('toutes les conditions meteo dessinent', () => {
  for(const c of ['sunny', 'clear-night', 'cloudy', 'partlycloudy', 'rainy', 'pouring', 'snowy', 'snowy-rainy', 'hail',
                  'fog', 'windy', 'windy-variant', 'lightning', 'lightning-rainy', 'exceptional', 'inconnue-xyz'])
    for(const [W, H] of [[256, 64], [32, 8]]) rend(W, H, { weather:{ state:c, temperature:8.7 } }, 12);
});

t('contrat du sport : pas d\'evenements, ne finit jamais, merge renvoie []', () => {
  const st = infos.init();
  assert.deepStrictEqual(infos.merge(st, PLEIN), []);
  assert.strictEqual(infos.accept(st, { type:'try' }, 0), null);
  assert.strictEqual(infos.isOver(st), false);
  assert.strictEqual(infos.id, 'infos');
  assert.ok(live.sports().includes('infos'));
  const s = rend(128, 64, PLEIN, 1);
  assert.strictEqual(s.state().over, false); assert.strictEqual(s.state().active, true);
});

t('page courante : horloge d\'abord, puis une page toutes les 8 s, indicateur de page', () => {
  const a = Float32Array.from(rend(128, 64, PLEIN, 2).main.buf), b = Float32Array.from(rend(128, 64, PLEIN, 10).main.buf);
  assert.notDeepStrictEqual(a, b);
  const y = 64 - 3, i = (x => (y * 128 + x) * 3);
  const blancs = x => a[i(x)] > 200 && a[i(x)] === a[i(x) + 1];
  assert.ok([...Array(128).keys()].some(blancs), 'point d\'indicateur actif visible');
});

/* ─── source Home Assistant ─── */
const etat = (id, state, attributes) => ({ [ENT[id]]: { state, attributes: attributes || {} } });
const merge = (...o) => Object.assign({}, ...o);

t('source ha infos : instantane reduit, jamais en cours ni termine', () => {
  const e = merge(
    etat('meteo', 'cloudy', { temperature: 8.7, humidity: '82', wind_speed: 14, forecast: [{ big: 1 }], friendly_name: 'Maison' }),
    etat('rugby_statut', 'scheduled', { team_name: 'Equipe A', opponent_name: 'Equipe B', team_logo: 'https://exemple.test/a.png',
      opponent_logo: null, team_color: '#C8102E', opponent_color: '#75B2DD', kickoff: '2026-12-05T13:30:00+00:00', competition: 'top14', match_id: '1' }),
    etat('f1_gp', '2026-12-06T13:00:00+00:00', { race_name: 'Abu Dhabi Grand Prix', circuit_name: 'Yas Marina',
      qualifying_start_utc: '2026-12-05T14:00:00+00:00', race_start_utc: '2026-12-06T13:00:00+00:00' }),
    etat('f1_prochaine', '2026-12-05T14:00:00+00:00'));
  const m = HA.infos.instantane(e);
  assert.strictEqual(m.sport, 'infos');
  assert.deepStrictEqual(m.match.weather, { state: 'cloudy', temperature: 8.7, humidity: 82, wind_speed: 14 });
  assert.deepStrictEqual([m.match.rugby.team_name, m.match.rugby.kickoff], ['Equipe A', '2026-12-05T13:30:00+00:00']);
  assert.deepStrictEqual([m.match.f1.race_name, m.match.f1.session, m.match.f1.race_start], ['Abu Dhabi Grand Prix', 'qualifying', '2026-12-06T13:00:00+00:00']);
  assert.ok(!JSON.stringify(m).includes('forecast') && !JSON.stringify(m).includes('friendly_name'));
  assert.deepStrictEqual(HA.infos.instantane({}), { sport: 'infos', match: {} });
  assert.deepStrictEqual(HA.infos.instantane(etat('rugby_statut', 'no_match', {})).match, {});
  assert.strictEqual(HA.infos.enCours(e), false); assert.strictEqual(HA.infos.termine(e), false); assert.strictEqual(HA.infos.ident(e), 'infos');
  // le message passe tel quel dans le sport
  const s = live.create(128, 64, 'infos'); s.update({ match: m.match });
  assert.deepStrictEqual(s.state().pages.slice(0, 2), ['horloge', 'meteo']);
});

t('mode auto : n\'elit jamais infos ; infos accepte par valideSuivi', () => {
  const e = merge(etat('meteo', 'sunny', { temperature: 20 }), etat('rugby_statut', 'second_half', { match_id: '1' }));
  assert.strictEqual(HA.choisir('auto', e, null).id, 'rugby');
  assert.strictEqual(HA.choisir('auto', etat('meteo', 'sunny', { temperature: 20 }), null), null);
  assert.strictEqual(HA.choisir('infos', {}, null).id, 'infos');
  assert.ok(HA.MODES.includes('infos'));
  assert.strictEqual(HA.valideSuivi({ mode: 'infos' }).mode, 'infos');
  assert.throws(() => HA.valideSuivi({ mode: 'info' }));
});

t('pont : infos envoye, renvoye chaque heure, coupe en repassant en auto', () => {
  const realNow = Date.now, vraisTimers = { st: global.setTimeout, ct: global.clearTimeout };
  const envoyes = [], pendants = []; let horloge = 1e12;
  Date.now = () => horloge;
  global.setTimeout = (f, ms) => { const h = { f, ms, at: horloge + ms, unref(){} }; pendants.push(h); return h; };
  global.clearTimeout = h => { const i = pendants.indexOf(h); if(i >= 0) pendants.splice(i, 1); };
  const fichier = path.join(os.tmpdir(), 'wled-test-infos-' + process.pid + '.json');
  try {
    const p = { id: 'd1', live: null };
    const ha = HA.create({ cfg: {}, panels: () => [p], changed() {}, log() {}, fichier,
      send: (pan, msg) => { envoyes.push(msg); pan.live = msg.stop ? null : { active: true, sport: msg.sport }; } });
    Object.assign(ha._etats, etat('meteo', 'sunny', { temperature: 20 }));
    ha.setFollow('d1', { mode: 'infos' });
    assert.strictEqual(envoyes.length, 1); assert.strictEqual(envoyes[0].sport, 'infos');
    ha._toutes(); assert.strictEqual(envoyes.length, 1);                       // inchange : rien
    assert.strictEqual(ha.direct(p), 'infos : infos');
    const renvoi = pendants.find(h => h.ms === 3600e3);
    assert.ok(renvoi, 'minuteur de renvoi horaire arme');
    horloge += 3600e3; pendants.splice(pendants.indexOf(renvoi), 1); renvoi.f();
    assert.strictEqual(envoyes.length, 2);                                     // meme message, renvoye
    assert.ok(pendants.some(h => h.ms === 3600e3), 'minuteur re-arme');
    ha.setFollow('d1', { mode: 'auto' });
    assert.deepStrictEqual(envoyes[envoyes.length - 1], { stop: true });       // infos ne reste pas sous auto
    assert.ok(!pendants.some(h => h.ms === 3600e3), 'minuteur coupe');
    ha.setFollow('d1', { mode: 'infos' }); ha.setFollow('d1', { mode: 'off' });
    assert.deepStrictEqual(envoyes[envoyes.length - 1], { stop: true });
    assert.ok(!pendants.some(h => h.ms === 3600e3));
  } finally {
    Date.now = realNow; global.setTimeout = vraisTimers.st; global.clearTimeout = vraisTimers.ct;
    try { require('fs').unlinkSync(fichier); } catch(e) {}
  }
});

console.log('\n  ' + n + ' groupes de tests OK');
