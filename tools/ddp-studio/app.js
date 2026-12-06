/* ddp-studio — la page. Realise par domo-lab31 - Kenny3231
   Les dalles sont gardees dans ce navigateur (localStorage). L'apercu
   tourne ici avec le moteur du pack ; l'envoi DDP, lui, est calcule par
   le serveur, qui seul sait emettre de l'UDP. */
'use strict';

const $ = id => document.getElementById(id);
const lire = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch(e){ return d; } };
const ecrire = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} };
const el = (tag, props, ...enfants) => {
  const e = Object.assign(document.createElement(tag), props || {});
  for(const c of enfants) if(c != null) e.append(c);
  return e;
};

let PACKS = [], dalles = lire('ddp-dalles', []), active = lire('ddp-active', 0);
let geo = null, cat = 'all', sel = null, opts = {}, etat = [];

/* ── reglages, gardes d'une visite a l'autre ── */
const REGLAGES = ['fps', 'gamma', 'placement', 'bright', 'rafale', 'pauseUs'];
const reg = lire('ddp-reglages', {});
for(const k of REGLAGES){
  if(reg[k] != null) $(k).value = reg[k];
  $(k).addEventListener('change', () => { reg[k] = $(k).value; ecrire('ddp-reglages', reg); });
}
const majBright = () => { $('brightV').textContent = $('bright').value + ' %'; };
majBright();

async function api(url, corps){
  const r = await fetch(url, corps ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) } : {});
  const j = await r.json().catch(() => ({}));
  if(!r.ok) throw new Error(j.erreur || 'erreur ' + r.status);
  return j;
}
function message(txt, ok){ const m = $('msg'); m.textContent = txt; m.className = 'msg ' + (ok ? 'ok' : 'ko'); }

/* ── dalles ── */
const dalle = () => dalles[active] || null;
const cleDe = d => d.host + ':' + d.port;
function rendreDalles(){
  const box = $('dalles'); box.replaceChildren();
  if(!dalles.length) box.append(el('p', { className: 'vide', textContent: 'Aucune dalle : ajoute la première ci-dessous.' }));
  dalles.forEach((d, i) => {
    const f = etat.find(e => e.cle === cleDe(d));
    const b = el('button', { className: 'dalle', type: 'button' },
      el('span', { className: 'puce' + (f ? ' on' : '') }),
      el('span', {}, el('b', { textContent: d.nom }), el('small', { textContent: `${d.host}:${d.port} · ${d.taille}` }),
         f ? el('span', { className: 'st', textContent: `▶ ${f.name} · ${f.fps} img/s` }) : null),
      el('span', { className: 'suppr', textContent: '×', title: 'Retirer cette dalle de la liste' }));
    b.setAttribute('aria-pressed', i === active);
    b.addEventListener('click', e => {
      if(e.target.closest('.suppr')){
        if(!confirm(`Retirer la dalle « ${d.nom} » de la liste ?`)) return;
        dalles.splice(i, 1); if(active >= dalles.length) active = 0;
        ecrire('ddp-dalles', dalles); ecrire('ddp-active', active); rendreDalles(); majBoutons(); return;
      }
      active = i; ecrire('ddp-active', active);
      rendreDalles(); majBoutons();
    });
    box.append(b);
  });
}
$('ajout').addEventListener('submit', e => {
  e.preventDefault();
  const host = $('aIp').value.trim();
  if(!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return message('Adresse IP attendue, par exemple 192.168.1.50', false);
  dalles.push({ nom: $('aNom').value.trim() || host, host, port: +$('aPort').value || 4048, taille: $('aTaille').value });
  active = dalles.length - 1;
  ecrire('ddp-dalles', dalles); ecrire('ddp-active', active);
  $('aNom').value = ''; $('aIp').value = '';
  rendreDalles(); majBoutons();
});

/* ── catalogue ── */
const pack = () => PACKS.find(p => p.geo === geo);
const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function choisirPack(g){
  geo = g; cat = 'all'; ecrire('ddp-pack', g);
  $('packs').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.geo === g));
  rendreCats();
  const garde = sel && pack().animations.find(a => a.id === sel.id);
  choisir(garde || null);     // meme animation dans l'autre format, s'il l'a
}
function rendreCats(){
  const p = pack(), box = $('cats'); box.replaceChildren();
  for(const c of [{ id: 'all', name: 'Toutes', animations: p.animations.map(a => a.id) }, ...p.categories.filter(c => c.animations.length)]){
    const b = el('button', { type: 'button', textContent: `${c.name} ${c.animations.length}` });
    b.setAttribute('aria-pressed', c.id === cat);
    b.addEventListener('click', () => { cat = c.id; rendreCats(); rendreListe(); });
    box.append(b);
  }
}
function rendreListe(){
  const p = pack(), box = $('liste'); box.replaceChildren();
  const mots = norm($('q').value).split(/\s+/).filter(Boolean);
  const ids = cat === 'all' ? null : new Set(p.categories.find(c => c.id === cat).animations);
  for(const a of p.animations){
    if(ids && !ids.has(a.id)) continue;
    const q = norm([a.id, a.name, a.tag].join(' '));
    if(!mots.every(m => q.includes(m))) continue;
    const b = el('button', { type: 'button', className: 'anim', title: 'Double-clic : envoyer' },
      el('span', { textContent: a.name }), el('small', { textContent: a.id + ' · ' + a.tag }));
    b.setAttribute('aria-pressed', !!sel && sel.id === a.id);
    b.addEventListener('click', () => choisir(a));
    b.addEventListener('dblclick', envoyer);
    box.append(b);
  }
  if(!box.children.length) box.append(el('p', { className: 'vide', textContent: 'Aucune animation ne correspond.' }));
}
$('q').addEventListener('input', rendreListe);

/* ── selection et options ── */
function choisir(a){
  sel = a; opts = {};
  $('selNom').textContent = a ? a.name : 'Choisis une animation dans le catalogue';
  $('selDesc').textContent = a ? a.desc : '';
  const box = $('selOpts'); box.replaceChildren();
  if(a && a.opt){
    opts[a.opt.key] = a.opt.def;
    const s = el('select', {}, ...a.opt.values.map(v => el('option', { value: v, textContent: v, selected: v === a.opt.def })));
    s.addEventListener('change', () => { opts[a.opt.key] = s.value; demarrerApercu(); });
    box.append(el('label', { textContent: a.opt.label }, s));
  }
  if(a && a.texte){
    const t = el('input', { value: lire('ddp-texte', 'BONJOUR'), maxLength: 200 });
    const c = el('input', { type: 'color', value: lire('ddp-couleur', '#ffffff') });
    const maj = () => {
      opts.text = t.value; opts.color = [1, 3, 5].map(i => parseInt(c.value.slice(i, i + 2), 16));
      ecrire('ddp-texte', t.value); ecrire('ddp-couleur', c.value); demarrerApercu();
    };
    t.addEventListener('input', maj); c.addEventListener('input', maj);
    opts.text = t.value; opts.color = [1, 3, 5].map(i => parseInt(c.value.slice(i, i + 2), 16));
    box.append(el('label', { textContent: 'Texte' }, t), el('label', { textContent: 'Couleur' }, c));
  }
  rendreListe(); majBoutons(); demarrerApercu();
}

/* ── envoi ── */
function majBoutons(){
  const d = dalle();
  $('envoyer').disabled = !(d && sel);
  $('envoyer').textContent = d ? `Envoyer sur ${d.nom}` : 'Ajoute une dalle';
  $('arreter').disabled = !d;
}
async function envoyer(){
  const d = dalle(); if(!d || !sel) return;
  try {
    etat = await api('/api/jouer', { host: d.host, port: d.port, dalle: d.taille, geo, id: sel.id, opts,
      fps: +$('fps').value, gamma: +$('gamma').value, placement: $('placement').value,
      bright: $('bright').value / 100, rafale: +$('rafale').value, pauseUs: +$('pauseUs').value });
    message(`« ${sel.name} » part vers ${d.nom} (${d.host}:${d.port})`, true);
    rendreDalles();
  } catch(e){ message(e.message, false); }
}
$('envoyer').addEventListener('click', envoyer);
$('arreter').addEventListener('click', async () => {
  const d = dalle(); if(!d) return;
  try { etat = await api('/api/arreter', { host: d.host, port: d.port }); message(`${d.nom} éteinte`, true); rendreDalles(); }
  catch(e){ message(e.message, false); }
});
// La luminosite s'applique tout de suite a la dalle en cours, sans relancer l'animation.
$('bright').addEventListener('input', () => {
  majBright();
  const d = dalle(); if(!d || !etat.some(e => e.cle === cleDe(d))) return;
  api('/api/lumiere', { host: d.host, port: d.port, bright: $('bright').value / 100 }).catch(() => {});
});

/* ── apercu : le moteur du pack, charge une fois, tourne dans la page ── */
const moteurs = {};
function chargerMoteur(g){
  if(!moteurs[g]) moteurs[g] = new Promise((ok, ko) => {
    const s = el('script', { src: `/moteur/${g}.js` });
    s.onload = () => ok(window.MOTEURS[g]); s.onerror = () => ko(new Error('moteur ' + g + ' introuvable'));
    document.head.append(s);
  });
  return moteurs[g];
}
let apercu = null, jeton = 0;
async function demarrerApercu(){
  apercu = null;
  if(!sel) return;
  const n = ++jeton, id = sel.id, o = { ...opts };
  const L = await chargerMoteur(geo).catch(e => { message(e.message, false); return null; });
  if(!L || n !== jeton) return;          // une autre selection est passee entre-temps
  const cv = $('ecran'); cv.width = L.W; cv.height = L.H;
  const ctx = cv.getContext('2d');
  apercu = { ctx, img: ctx.createImageData(L.W, L.H), inst: L.createInstance(id, o), last: performance.now() };
}
function boucle(now){
  const a = apercu;
  if(a){
    const dt = Math.min(0.1, (now - a.last) / 1000); a.last = now;
    try {
      const buf = a.inst.step(dt), d = a.img.data;
      for(let i = 0, j = 0; i < buf.length; i += 3, j += 4){ d[j] = buf[i]; d[j + 1] = buf[i + 1]; d[j + 2] = buf[i + 2]; d[j + 3] = 255; }
      a.ctx.putImageData(a.img, 0, 0);
    } catch(e){ apercu = null; console.error(e); }
  }
  requestAnimationFrame(boucle);
}
requestAnimationFrame(boucle);

/* ── demarrage ── */
(async () => {
  try { PACKS = await api('/api/packs'); }
  catch(e){ return message('Serveur injoignable : ' + e.message, false); }
  for(const p of PACKS){
    const b = el('button', { type: 'button', textContent: `${p.W} × ${p.H}` });
    b.dataset.geo = p.geo;
    b.addEventListener('click', () => choisirPack(p.geo));
    $('packs').append(b);
  }
  choisirPack(lire('ddp-pack', null) && PACKS.some(p => p.geo === lire('ddp-pack')) ? lire('ddp-pack') : PACKS[PACKS.length - 1].geo);
  rendreDalles(); majBoutons();
  // etat des dalles : une autre page ou un autre appareil a pu lancer un envoi
  const sonder = async () => { try { etat = await api('/api/etat'); rendreDalles(); } catch(e){} };
  sonder(); setInterval(sonder, 3000);
})();
