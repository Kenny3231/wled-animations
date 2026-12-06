#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════
   test-f1.js — tests du direct F1 (wled-hub/live/f1.js)
   Realise par domo-lab31 - Kenny3231

     node scripts/test-f1.js
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const assert = require('assert');
const path   = require('path');
const live   = require(path.join(__dirname, '..', 'wled-hub', 'live'));
const f1     = require(path.join(__dirname, '..', 'wled-hub', 'live', 'f1.js'));

const NOMS = [['NOR', 'Norris', '#F47600'], ['RUS', 'Russell', '#00D7B6'], ['PIA', 'Piastri', '#F47600'],
  ['VER', 'Verstappen', '#4781D7'], ['HAM', 'Hamilton', '#ED1131'], ['LEC', 'Leclerc', '#ED1131'],
  ['ANT', 'Antonelli', '#00D7B6'], ['ALO', 'Alonso', '#229971'], ['GAS', 'Gasly', '#00A1E8'], ['SAI', 'Sainz', '#1868DB'],
  ['ALB', 'Albon', '#1868DB'], ['HUL', 'Hulkenberg', '#01C00E'], ['BEA', 'Bearman', '#9C9FA2'], ['OCO', 'Ocon', '#9C9FA2'],
  ['STR', 'Stroll', '#229971'], ['LAW', 'Lawson', '#6C98FF'], ['LIN', 'Lindblad', '#6C98FF'], ['BOR', 'Bortoleto', '#01C00E'],
  ['COL', 'Colapinto', '#00A1E8'], ['HAD', 'Hadjar', '#4781D7'], ['PER', 'Perez', '#AAAAAA'], ['BOT', 'Bottas', '#AAAAAA']];

/** 22 pilotes dans l'ordre donne ; `ordre` = tableau de TLA, `st` = statuts par TLA. */
function drivers(ordre, st){
  return ordre.map((tla, i) => {
    const n = NOMS.find(x => x[0] === tla);
    return { tla, number:String(i + 1), first:'X', last:n[1], team:'Team', color:n[2], pos:i + 1,
             status:(st && st[tla]) || '', headshot:'' };
  });
}
const TOUS = NOMS.map(n => n[0]);
const swap = (a, i, j) => { const b = a.slice(); [b[i], b[j]] = [b[j], b[i]]; return b; };
const meta = (extra, ordre, st) => Object.assign({
  meeting:'Abu Dhabi Grand Prix', session:'Race', session_type:'Race', status:'live', track:'CLEAR',
  lap:23, total_laps:58, favorite:'VER', drivers:drivers(ordre || TOUS, st)
}, extra);

let n = 0;
const ok = (nom, fn) => { fn(); n++; console.log('  ok  ' + nom); };

/** Rejoue des instantanes sur le module (merge + accept), renvoie les types d'evenements. */
function jouer(etapes){
  const st = f1.init(), vu = [];
  for(const [now, m] of etapes) for(const e of f1.merge(st, m, now, true)){ const it = f1.accept(st, e, now); if(it) vu.push(it); }
  return { st, vu };
}

ok('premier instantane : aucune scene', () => {
  const r = jouer([[0, meta({ track:'SC' })]]);
  assert.deepStrictEqual(r.vu, []);
  assert.strictEqual(r.st.track, 'SC');
});

ok('depassement reel detecte apres confirmation', () => {
  const apres = swap(TOUS, 2, 3);   // VER passe P4 -> P3 (double : PIA)
  const r = jouer([[0, meta()], [1, meta({}, apres)], [2, meta({}, apres)], [4.5, meta({}, apres)]]);
  const o = r.vu.filter(i => i.type === 'overtake');
  assert.strictEqual(o.length, 1);
  assert.strictEqual(o[0].fav.tla, 'VER'); assert.strictEqual(o[0].passed.tla, 'PIA');
  assert.strictEqual(o[0].from, 4); assert.strictEqual(o[0].to, 3);
});

ok('gain non confirme (revenu en place avant 3 s) : rien', () => {
  const apres = swap(TOUS, 2, 3);
  const r = jouer([[0, meta()], [1, meta({}, apres)], [2, meta()], [6, meta()]]);
  assert.strictEqual(r.vu.length, 0);
});

ok('echange du a un arret au stand du double : ignore', () => {
  const apres = swap(TOUS, 2, 3);
  const r = jouer([[0, meta()], [1, meta({}, apres, { PIA:'pit_in' })], [5, meta({}, apres, { PIA:'pit_in' })]]);
  assert.strictEqual(r.vu.length, 0);
});

ok('pas de depassement sous SC ni hors course', () => {
  const apres = swap(TOUS, 2, 3);
  let r = jouer([[0, meta({ track:'SC' })], [1, meta({ track:'SC' }, apres)], [6, meta({ track:'SC' }, apres)]]);
  assert.strictEqual(r.vu.filter(i => i.type === 'overtake').length, 0);
  r = jouer([[0, meta({ session:'Qualifying', session_type:'Qualifying' })],
             [1, meta({ session:'Qualifying', session_type:'Qualifying' }, apres)],
             [6, meta({ session:'Qualifying', session_type:'Qualifying' }, apres)]]);
  assert.strictEqual(r.vu.length, 0);
});

ok('changement de drapeau -> scene ; retour CLEAR -> drapeau vert', () => {
  const r = jouer([[0, meta()], [20, meta({ track:'YELLOW' })], [40, meta({ track:'CLEAR' })], [60, meta({ track:'SC' })]]);
  assert.deepStrictEqual(r.vu.map(i => i.type + ':' + i.flag), ['flag:YELLOW', 'flag:GREEN', 'flag:SC']);
});

ok('meme drapeau dans les 10 s : ignore', () => {
  const r = jouer([[0, meta()], [20, meta({ track:'YELLOW' })], [22, meta({ track:'CLEAR' })], [25, meta({ track:'YELLOW' })]]);
  assert.deepStrictEqual(r.vu.map(i => i.flag), ['YELLOW', 'GREEN']);
});

ok('fin de course : podium avec les 3 bons pilotes', () => {
  const ordre = ['PIA', 'NOR', 'VER'].concat(TOUS.filter(t => !['PIA', 'NOR', 'VER'].includes(t)));
  const r = jouer([[0, meta()], [50, meta({ status:'finished', lap:58 }, ordre)], [55, meta({ status:'finalised' }, ordre)]]);
  assert.strictEqual(r.vu.length, 1);
  assert.strictEqual(r.vu[0].type, 'finish');
  assert.deepStrictEqual(r.vu[0].podium.map(d => d.tla), ['PIA', 'NOR', 'VER']);
  f1.finish(r.st, r.vu[0], 60, true);
  assert.ok(f1.isOver(r.st)); assert.strictEqual(f1.summary(r.st, 60).leader, 'PIA');
});

ok('messages bizarres : aucune exception', () => {
  const st = f1.init();
  for(const m of [{}, { drivers:'x' }, { drivers:[null, 3, {}, { tla:'??' }, { tla:'ABC', pos:'zz', color:'rouge', status:'bof' }] },
                  { track:5, lap:'x', total_laps:1e99, status:{}, favorite:null }, { meeting:{ a:1 }, session:[] }])
    f1.merge(st, m, 1, true);
  assert.ok(Array.isArray(st.drivers));
});

ok('rendu 30 s a 25 i/s en 256x64, 128x64 et 32x8 sans NaN ni exception', () => {
  const logos = live.logos;
  const img = { w:20, h:24, rgba:new Uint8ClampedArray(20 * 24 * 4).fill(180) };
  for(const [W, H] of [[256, 64], [128, 64], [32, 8]]){
    const apres = swap(TOUS, 2, 3);
    const dr = o => drivers(o).map(d => Object.assign(d, { headshot:'https://media.formula1.com/x/' + d.tla + '.png' }));
    for(const d of dr(TOUS)) logos.poser(new URL(d.headshot).href, img);
    // Deux sessions de 30 s : drapeaux + depassement, puis fin de course.
    const scripts = [[
      [0, meta({ drivers:dr(TOUS) })], [2, meta({ track:'YELLOW', drivers:dr(TOUS) })], [4, meta({ drivers:dr(apres) })],
      [8, meta({ drivers:dr(apres) })], [10, meta({ track:'SC', drivers:dr(apres) })], [17, meta({ track:'VSC', drivers:dr(apres) })],
      [22, meta({ track:'RED', drivers:dr(apres) })], [25, meta({ track:'CLEAR', drivers:dr(apres) })]
    ], [
      [0, meta({ drivers:dr(TOUS) })], [2, meta({ status:'finished', lap:58, drivers:dr(apres) })]
    ]];
    const vus = new Set();
    for(const script of scripts){
      const s = live.create(W, H, 'f1');
      let k = 0;
      for(let i = 0; i < 30 * 25; i++){
        const t = i / 25;
        while(k < script.length && script[k][0] <= t) s.update({ match:script[k++][1] });
        const buf = s.step(1 / 25);
        if(s.state().playing) vus.add(s.state().playing);
        for(let j = 0; j < buf.length; j++) if(!Number.isFinite(buf[j])) assert.fail(W + 'x' + H + ' NaN, image ' + i);
      }
    }
    ['flag', 'overtake', 'finish'].forEach(t => assert.ok(vus.has(t), W + 'x' + H + ' : scene ' + t + ' jamais jouee'));
  }
});

const HA = require(path.join(__dirname, '..', 'wled-hub', 'live', 'ha.js'));
const etat = (id, state, attributes) => ({ [HA.ENT[id]]: { state, attributes: attributes || {} } });

ok('ha.js : secteurs, meilleur tour, ecart, pneu et arrets joints par TLA', () => {
  const e = Object.assign({},
    etat('f1_statut', 'live', { meeting_name:'GP' }), etat('f1_session', 'x', { name:'Race', type:'Race', session_key:1 }),
    etat('f1_positions', 'x', { drivers:[
      { tla:'VER', racing_number:'3', current_position:'1', sector_1:'20.1', sector_1_overall_fastest:true, sector_2:'30.0', sector_2_personal_fastest:true,
        sector_3:'25.5', best_lap_time:'1:24.902', interval_to_position_ahead:null },
      { tla:'NOR', racing_number:'1', current_position:'2', sector_1:null, interval_to_position_ahead:'+1.234', best_lap_time:null },
      { tla:'HAM', racing_number:'44', current_position:'3', interval_to_position_ahead:'1 LAP' }] }),
    etat('f1_pneus', '3', { drivers:[{ tla:'VER', compound_short:'S' }, { tla:'NOR', compound:'MEDIUM' }] }),
    etat('f1_arrets', '2', { cars:{ 3:{ tla:'VER', count:2 }, 1:{ tla:'NOR', count:0 } } }));
  const by = Object.fromEntries(HA.f1.instantane(e, {}).match.drivers.map(d => [d.tla, d]));
  assert.deepStrictEqual(by.VER.sec, ['P', 'G', 'Y']); assert.strictEqual(by.VER.best, '1:24.902');
  assert.deepStrictEqual([by.VER.tyre, by.VER.stops, by.VER.int], ['S', 2, null]);
  assert.deepStrictEqual(by.NOR.sec, [null, null, null]);
  assert.deepStrictEqual([by.NOR.int, by.NOR.tyre, by.NOR.stops, by.NOR.best], ['+1.234', 'M', 0, null]);
  assert.deepStrictEqual([by.HAM.int, by.HAM.tyre, by.HAM.stops], ['+1T', null, null]);
  assert.ok(HA.f1.entites().includes(HA.ENT.f1_pneus) && HA.f1.entites().includes(HA.ENT.f1_arrets));
});

ok('parseDrivers borne les nouveaux champs', () => {
  const st = f1.init();
  f1.merge(st, { drivers:[{ tla:'VER', pos:1, sec:['P', 'ZZ', 5, 'G'], best:'<b>x', int:'+1.2;rm', tyre:'XL', stops:'77' }] }, 0, true);
  const d = st.drivers[0];
  assert.deepStrictEqual([d.sec, d.best, d.int, d.tyre, d.stops], [['P', null, null], '', '', '', 9]);
});

ok('badges places gagnees/perdues : rien au 1er instantane, puis ~8 s, puis disparus', () => {
  const apres = swap(TOUS, 2, 3), st = f1.init();
  f1.merge(st, meta(), 0, true);
  assert.ok(st.drivers.every(d => !d.ev));
  f1.merge(st, meta({}, apres), 1, true);
  const by = () => Object.fromEntries(st.drivers.map(d => [d.tla, d]));
  assert.deepStrictEqual([by().VER.ev.up, by().VER.ev.n, by().PIA.ev.up], [true, 1, false]);
  f1.merge(st, meta({}, apres), 5, true);       // meme ordre : le badge reste
  assert.ok(by().VER.ev);
  f1.merge(st, meta({}, apres), 9.5, true);     // apres 1 + 8 s : disparu
  assert.ok(!by().VER.ev && !by().PIA.ev);
});

ok('badges : pas pour un pilote au stand ; arret detecte (arrets ou pneu)', () => {
  const avec = (o, extra) => drivers(o).map(d => Object.assign(d, extra(d)));
  const st = f1.init();
  f1.merge(st, meta({ drivers:avec(TOUS, d => ({ tyre:'S', stops:0 })) }), 0, true);
  const apres = swap(TOUS, 2, 3);
  f1.merge(st, meta({ drivers:avec(apres, d => ({ tyre:d.tla === 'NOR' ? 'H' : 'S', stops:d.tla === 'VER' ? 1 : 0, status:d.tla === 'PIA' ? 'pit_in' : '' })) }), 1, true);
  const by = Object.fromEntries(st.drivers.map(d => [d.tla, d]));
  assert.ok(by.PIA.status === 'pit_in' && !by.PIA.ev);
  assert.ok(by.VER.pitUntil > 1 && by.NOR.pitUntil > 1 && !by.RUS.pitUntil);
});

ok('rendu qualifs et course (secteurs, pneus, badges) sans exception en 256x64, 128x64, 32x8', () => {
  const qual = meta({ session:'Qualifying', session_type:'Qualifying' });
  qual.drivers.forEach((d, i) => Object.assign(d, { sec:['P', 'G', i % 2 ? null : 'Y'], best:'1:24.90' + (i % 10) }));
  const plus = d => ({ tyre:'SMHIW'[d.pos % 5], stops:d.pos % 4, int:d.pos > 1 ? '+' + d.pos + '.234' : '' });
  const course = meta({}); course.drivers.forEach(d => Object.assign(d, plus(d)));
  const apres = meta({}, swap(TOUS, 2, 3)); apres.drivers.forEach(d => Object.assign(d, plus(d)));
  for(const [W, H] of [[256, 64], [128, 64], [32, 8]]) for(const msgs of [[qual], [course, apres]]){
    const s = live.create(W, H, 'f1');
    for(const m of msgs){ s.update({ match:m }); for(let i = 0; i < 25 * 3; i++){
      const buf = s.step(1 / 25);
      for(let j = 0; j < buf.length; j++) if(!Number.isFinite(buf[j])) assert.fail(W + 'x' + H + ' NaN');
    } }
  }
});

const bandeaux = r => r.vu.filter(i => i.type === 'banner').map(i => i.titre);

ok('penalite, enquete, direction de course : un bandeau chacun, une seule fois', () => {
  const x = { penalties:[{ driver:'HAM', text:'5 SECOND TIME PENALTY' }], investigations:[{ drivers:['NOR', 'PIA'], reason:'CAUSING A COLLISION' }],
              control:{ id:'7', cat:'Other', text:'CAR 12 STOPPED ON TRACK' } };
  const r = jouer([[0, meta()], [10, meta(x)], [20, meta(x)]]);
  assert.deepStrictEqual(bandeaux(r).sort(), ['DIRECTION DE COURSE', 'ENQUETE', 'PENALITE HAM']);
  assert.strictEqual(r.vu.find(i => i.titre === 'PENALITE HAM').sous, '5 SECONDES');
});

ok('depart : feux seulement a la transition pre -> live', () => {
  const r = jouer([[0, meta({ status:'pre', track:null })], [5, meta()]]);
  assert.strictEqual(r.vu.filter(i => i.type === 'lights').length, 1);
  assert.strictEqual(jouer([[0, meta()], [5, meta()]]).vu.filter(i => i.type === 'lights').length, 0);
});

ok('meilleur tour, dernier tour, pluie, mode depassement', () => {
  const r = jouer([[0, meta({ rain:10, overtake_mode:false })],
    [30, meta({ fastest:{ tla:'NOR', time:'1:25.1' }, lap:58, rain:60, overtake_mode:true })]]);
  const b = bandeaux(r);
  for(const t of ['MEILLEUR TOUR', 'DERNIER TOUR', 'RISQUE DE PLUIE', 'MODE DEPASSEMENT']) assert.ok(b.includes(t), t);
});

ok('favori : abandon et arret aux stands', () => {
  const ds = (st, stops, tyre) => { const m = meta({}, TOUS, { VER:st }); m.drivers.forEach(d => { d.stops = d.tla === 'VER' ? stops : 0; d.tyre = d.tla === 'VER' ? tyre : 'M'; }); return m; };
  let r = jouer([[0, ds('', 0, 'M')], [10, ds('', 1, 'H')]]);
  assert.ok(bandeaux(r).includes('ARRET VER'));
  r = jouer([[0, ds('', 0, 'M')], [10, ds('retired', 0, 'M')]]);
  assert.ok(bandeaux(r).includes('ABANDON VER'));
});

ok('rendu : bandeau, feux et page favori sans NaN', () => {
  const m = meta({}); m.drivers.forEach(d => Object.assign(d, { int:'+1.2', gap:'+' + d.pos + '.5', tyre:'M', stops:1 }));
  for(const [W, H] of [[256, 64], [128, 64], [32, 8]]){
    const s = live.create(W, H, 'f1');
    s.update({ match:m });
    for(let i = 0; i < 25; i++) s.step(1 / 25);
    s.update({ match:Object.assign({}, m, { penalties:[{ driver:'HAM', text:'5 SECOND' }] }) });
    for(let i = 0; i < 25 * 8; i++){ const buf = s.step(1 / 25); for(let j = 0; j < buf.length; j++) if(!Number.isFinite(buf[j])) assert.fail(W + 'x' + H + ' NaN'); }
  }
});

ok('favori : entree aux stands, et premier arret (stops absent -> 1)', () => {
  const ds = (st, stops) => { const m = meta({}, TOUS, { VER:st }); m.drivers.forEach(d => { d.stops = d.tla === 'VER' ? stops : null; d.tyre = 'H'; }); return m; };
  const r = jouer([[0, ds('', null)], [10, ds('pit_in', null)], [20, ds('', 1)]]);
  assert.deepStrictEqual(bandeaux(r), ['VER AUX STANDS', 'ARRET VER']);
});

console.log('\n  %d tests F1 passes', n);
