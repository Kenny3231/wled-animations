#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════
   test-rugby.js — le direct rugby, sans reseau ni dalle
   Realise par domo-lab31 - Kenny3231
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const assert = require('assert');
const path   = require('path');
const live   = require(path.join(__dirname, '..', 'wled-hub', 'live'));

const LOGO = { home:'https://cdn.lnr.fr/test/a.png', away:'https://cdn.lnr.fr/test/b.png' };
const carre = (r, g, b) => ({ w:40, h:40, rgba:new Uint8ClampedArray(40 * 40 * 4).map((_, i) => [r, g, b, 255][i % 4]) });
live.logos.poser(LOGO.home, carre(200, 16, 46));
live.logos.poser(LOGO.away, carre(117, 178, 221));

const MATCH = { competition:'Top 14', home_name:'Toulouse', home_logo:LOGO.home, home_color:'#C8102E',
                away_name:'Racing 92', away_logo:LOGO.away, away_color:'#75B2DD',
                home_score:0, away_score:0, status:'scheduled', kickoff:'2026-12-05T13:30:00+00:00' };

const propre = buf => { for(const v of buf) assert(Number.isFinite(v), 'valeur non finie'); };

for(const [W, H] of [[256, 64], [128, 64], [32, 8]]){
  const s = live.create(W, H, 'rugby');
  s.update({ match:MATCH });
  for(let i = 0; i < 50; i++) propre(s.step(0.04));

  // cartons et remplacements : rien en file, le score ne bouge pas
  for(const type of ['yellow_card', 'red_card', 'substitution'])
    assert.strictEqual(s.update({ event:{ type, side:'home', player:'X' } }).queued, false, type + ' ignore');

  s.update({ match:{ status:'first_half' }, event:{ type:'try', side:'away', player:'Joueur', score_home:0, score_away:5 } });
  assert.strictEqual(s.state().queue + (s.state().playing ? 1 : 0), 1, 'essai en file');
  for(let i = 0; i < 25 * 12; i++) propre(s.step(0.04));
  assert.deepStrictEqual(s.state().score, [0, 5], 'le score monte a la fin de la scene');

  s.update({ event:{ type:'full_time', score_home:0, score_away:5 } });
  for(let i = 0; i < 25 * 12; i++) propre(s.step(0.04));
  assert.strictEqual(s.state().over, true, 'fin du match');
}

// L'heure du coup d'envoi s'affiche avant le match : la dalle n'est pas vide au centre.
const s = live.create(256, 64, 'rugby');
s.update({ match:MATCH });
const b = s.step(0.04);
let allume = 0;
for(let y = 18; y < 48; y++) for(let x = 80; x < 176; x++) if(b[(y * 256 + x) * 3] > 120) allume++;
assert(allume > 100, 'heure du coup d\'envoi visible (' + allume + ' pixels)');

console.log('  test-rugby : OK');

// Capteur de score avant l'evenement : pas de double comptage, pas de score avant la scene.
{
  const s = live.create(256, 64, 'rugby');
  s.update({ match:Object.assign({}, MATCH, { status:'first_half' }) });
  s.step(0.04);
  s.update({ match:{ home_score:5, away_score:0 } });
  assert.deepStrictEqual(s.state().score, [0, 0], 'capteur seul : score differe');
  s.update({ event:{ type:'try', side:'home', player:'X', score_home:5 } });   // score partiel
  for(let i = 0; i < 25 * 12; i++) s.step(0.04);
  assert.deepStrictEqual(s.state().score, [5, 0], 'essai compte une fois');
  s.update({ match:{ home_score:7, away_score:0 } });                          // correction sans evenement
  for(let i = 0; i < 25 * 30; i++) s.step(0.04);
  assert.deepStrictEqual(s.state().score, [7, 0], 'correction appliquee apres 25 s');
  console.log('  test-rugby : score capteur/evenement OK');
}
