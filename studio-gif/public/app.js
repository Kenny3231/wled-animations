/* Studio GIF - la page. Realise par domo-lab31 - Kenny3231
   Traitement d'image : window.Ops (ops.js). Rien n'est envoye a un tiers
   depuis ici : tout passe par les routes locales du serveur. */
import * as gifenc from './vendor/gifenc.esm.js';

const Ops = window.Ops;

/* ═══ Utilitaires ═══════════════════════════════════════════════════════ */
const $ = id => document.getElementById(id);
const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const lire = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch(e){ return d; } };
const ecrire = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} };
const el = (tag, props, ...enfants) => {
  const e = Object.assign(document.createElement(tag), props || {});
  for(const c of enfants) if(c != null) e.append(c);
  return e;
};
const cede = () => new Promise(r => setTimeout(r));
const borne = (v, a, b) => Math.max(a, Math.min(b, v));
const hex2rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const rgb2hex = c => '#' + c.slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('');
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
/** Icone du sprite d'index.html. */
const ico = nom => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', '#i-' + nom); s.append(u);
  return s;
};
/** Bouton a icone : libelle visible (txt) ou seulement en infobulle (titre). */
function boutonIco(nom, txt, titre, fn, classe){
  const b = el('button', { type: 'button', className: classe || (txt ? '' : 'ib'), title: titre || txt }, ico(nom), txt || null);
  if(!txt) b.setAttribute('aria-label', titre);
  b.addEventListener('click', sur(fn));
  return b;
}
const changerIco = (b, nom) => b.querySelector('use').setAttribute('href', '#i-' + nom);

/* Champs numeriques : seuls les chiffres (et - . , si permis) passent au clavier, et a la
   validation la valeur est ramenee dans [min, max] et sur le pas. Phase de capture : les
   gestionnaires « change » de l'appli lisent deja la valeur corrigee.                       */
document.addEventListener('keydown', e => {
  const t = e.target;
  if(t.type !== 'number' || e.ctrlKey || e.metaKey || e.altKey || e.key.length > 1) return;
  const negatif = t.min === '' || +t.min < 0, decimal = t.step === 'any' || !Number.isInteger(+t.step || 1);
  if(!(/\d/.test(e.key) || (e.key === '-' && negatif) || ((e.key === '.' || e.key === ',') && decimal))) e.preventDefault();
}, true);
document.addEventListener('paste', e => {
  const t = e.target;
  if(t.type === 'number' && !/^\s*-?\d*([.,]\d*)?\s*$/.test(e.clipboardData.getData('text'))) e.preventDefault();
}, true);
function bornerChamp(t){
  if(t.value === '') return;                       // champ facultatif laisse vide (« vide = d'origine »)
  let v = +t.value;
  if(!Number.isFinite(v)) v = t.min !== '' ? +t.min : 0;
  if(t.min !== '') v = Math.max(+t.min, v);
  if(t.max !== '') v = Math.min(+t.max, v);
  const pas = +t.step;
  if(t.step !== 'any' && pas > 0){ const base = t.min !== '' ? +t.min : 0; v = +(base + Math.round((v - base) / pas) * pas).toFixed(6); }
  if(String(v) !== t.value) t.value = v;
}
document.addEventListener('change', e => { if(e.target.type === 'number') bornerChamp(e.target); }, true);

function msg(txt, type){
  const m = $('messages');
  m.textContent = txt || ''; m.className = 'messages ' + (type || ''); m.hidden = !txt;
}
function progression(t){ $('progression').textContent = t || ''; }
async function travail(txt, fn){
  progression(txt); await cede();
  try { return await fn(); } finally { progression(''); }
}
/** Enveloppe d'un gestionnaire : toute erreur (serveur ou locale) va dans la zone de messages. */
const sur = fn => async (...a) => {
  try { await fn(...a); }
  catch(e){ msg(e && e.name === 'AbortError' ? 'Annulé.' : ((e && e.message) || String(e)), e && e.name === 'AbortError' ? '' : 'ko'); }
};

/** Helper reseau unique : leve l'erreur {erreur} du serveur. */
async function api(url, o){
  o = o || {};
  const methode = o.method || 'GET', h = Object.assign({}, o.headers);
  if(methode !== 'GET') h['X-Studio'] = '1';
  let body = o.body;
  if(o.json !== undefined){ body = JSON.stringify(o.json); h['Content-Type'] = 'application/json'; }
  const r = await fetch(url, { method: methode, headers: h, body, signal: o.signal });
  if(!r.ok){
    const j = await r.json().catch(() => ({}));
    throw new Error(j.erreur || 'Erreur ' + r.status);
  }
  return o.binaire ? r.arrayBuffer() : r.json();
}
const postJson = (url, json, signal) => api(url, { method: 'POST', json, signal });

/* ═══ Etat ══════════════════════════════════════════════════════════════ */
const MAX_HISTO = 30;
const etat = {
  original: null, projet: null, i: 0, sel: new Set([0]), zone: null,
  outil: 'crayon', avant: false, lecture: false, timer: 0, zoom: null,
  histo: [], refaire: [], plaque: null, prop: null, abort: null, pipette: false,
  onglet: 'couleurs', config: {}, dallesEtat: [], biblio: [], geste: null,
};
let plaqueId = 0;

const instantane = p => ({ w: p.w, h: p.h, frames: p.frames.map(f => ({ data: f.data, delay: f.delay })) });
const courant = () => etat.avant ? etat.original : etat.projet;
/** Indices cibles : la selection, sinon l'image courante. */
const indices = () => etat.projet ? ([...etat.sel].filter(k => k < etat.projet.frames.length).sort((a, b) => a - b).length
  ? [...etat.sel].filter(k => k < etat.projet.frames.length).sort((a, b) => a - b) : [etat.i]) : [];
const tous = () => etat.projet ? etat.projet.frames.map((_, k) => k) : [];

function charger(projet, nom){
  ouvrirEspace('studio');                          // les vues cachees mesurent 0 : on les montre avant de dessiner
  etat.original = instantane(projet);
  etat.projet = instantane(projet);
  etat.histo = []; etat.refaire = []; etat.i = 0; etat.sel = new Set([0]); etat.zone = null;
  etat.avant = false; etat.zoom = null; effacerProp();
  if(etat.lecture) lecture();
  if(nom && !$('bNom').value) $('bNom').value = nom.replace(/\.(gif|mp4|webm|webp|png|apng|mov|mkv|avi)$/i, '').replace(/[^\w\-]+/g, '-').slice(0, 50);
  rendreTout();
  msg(`${nom || 'Animation'} : ${projet.frames.length} image(s), ${projet.w}×${projet.h} px.`, 'ok');
}

function empiler(){
  etat.histo.push(instantane(etat.projet));
  if(etat.histo.length > MAX_HISTO) etat.histo.shift();
  etat.refaire = [];
}
/** Remplace le projet de travail (annulable). opts.sel / opts.i : nouvelle selection. */
function valider(p, opts){
  effacerProp();
  empiler();
  etat.projet = p;
  if(opts && opts.i != null) etat.i = opts.i;
  if(opts && opts.sel) etat.sel = new Set(opts.sel);
  apres();
}
function annuler(){
  if(!etat.projet || !etat.histo.length) return;
  etat.refaire.push(instantane(etat.projet)); etat.projet = etat.histo.pop(); effacerProp(); apres();
}
function retablir(){
  if(!etat.projet || !etat.refaire.length) return;
  etat.histo.push(instantane(etat.projet)); etat.projet = etat.refaire.pop(); effacerProp(); apres();
}
function apres(){
  const p = etat.projet, n = p.frames.length;
  etat.i = borne(etat.i, 0, n - 1);
  etat.sel = new Set([...etat.sel].filter(k => k < n));
  if(!etat.sel.size) etat.sel.add(etat.i);
  const z = etat.zone;
  if(z && (z.x + z.w > p.w || z.y + z.h > p.h)) etat.zone = null;
  rendreTout();
}

/* ═══ Rendu de l'editeur ═══════════════════════════════════════════════ */
const cvs = $('cvs'), cx = cvs.getContext('2d');

/* Zoom de l'editeur : paliers fixes (entiers au-dessus de 1 : pixels nets),
   « ajuster » calcule le plus grand qui tient dans le cadre.          */
const ZOOMS = [0.25, 0.5, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 48];
function zoomActuel(p){
  if(etat.zoom) return etat.zoom;
  const c = $('cadre'), lw = Math.max(64, c.clientWidth - 34), lh = Math.max(64, c.clientHeight - 34);
  const z = Math.min(lw / p.w, lh / p.h);
  return z >= 1 ? borne(Math.floor(z), 1, 32) : Math.max(0.1, Math.floor(z * 100) / 100);
}
const palier = z => ZOOMS.reduce((b, v, k) => Math.abs(Math.log(v / z)) < Math.abs(Math.log(ZOOMS[b] / z)) ? k : b, 0);
/** Change le zoom en gardant sous (cx, cy) — coordonnees ecran — le meme pixel ; sans point : le centre du cadre. */
function zoomer(z, cx, cy){
  const p = courant();
  if(!p) return;
  const cad = $('cadre'), rc = cad.getBoundingClientRect();
  if(cx == null){ cx = rc.left + rc.width / 2; cy = rc.top + rc.height / 2; }
  const r = cvs.getBoundingClientRect(), fx = (cx - r.left) / r.width, fy = (cy - r.top) / r.height;
  etat.zoom = borne(z, 0.1, 48);
  rendreEditeur();
  const r2 = cvs.getBoundingClientRect();
  cad.scrollLeft += r2.left + fx * r2.width - cx;
  cad.scrollTop += r2.top + fy * r2.height - cy;
}
const pasZoom = d => { const p = courant(); if(!p) return; const z = zoomActuel(p), k = palier(z);
  zoomer(ZOOMS[borne(d > 0 ? (ZOOMS[k] > z ? k : k + 1) : (ZOOMS[k] < z ? k : k - 1), 0, ZOOMS.length - 1)]); };

function reglagesCouleurs(){
  return { luminosite: +$('cLum').value / 100, contraste: +$('cCon').value / 100, saturation: +$('cSat').value / 100,
    teinte: +$('cTeinte').value, gamma: +$('cGamma').value };
}
const couleursNeutres = r => !r.luminosite && !r.contraste && !r.saturation && !r.teinte && r.gamma === 1;
function porteeCouleurs(){
  const v = $('cPortee').value;
  return v === 'toutes' ? tous() : v === 'selection' ? indices() : [etat.i];
}
function apercuCouleurs(i, data){
  if(etat.onglet !== 'couleurs') return data;
  const r = reglagesCouleurs();
  if(couleursNeutres(r) || !porteeCouleurs().includes(i)) return data;
  return Ops.ajuster({ w: etat.projet.w, h: etat.projet.h, data }, r).data;
}

function rendreEditeur(){
  const p = courant();
  $('vide').hidden = !!p; $('toile').hidden = !p;
  $('cadre').classList.toggle('avant', etat.avant && !!p);
  if(!p){ $('zoomInfo').textContent = ''; $('eRenduBoite').hidden = true; return; }
  const i = Math.min(etat.i, p.frames.length - 1);
  let data = p.frames[i].data;
  if(!etat.avant) data = apercuCouleurs(i, data);
  if(cvs.width !== p.w || cvs.height !== p.h){ cvs.width = p.w; cvs.height = p.h; }
  cx.putImageData(new ImageData(data, p.w, p.h), 0, 0);
  const z = zoomActuel(p);
  cvs.style.width = p.w * z + 'px'; cvs.style.height = p.h * z + 'px';
  $('zoomInfo').textContent = `${p.w}×${p.h} px · image ${i + 1}/${p.frames.length}${etat.avant ? ' · original' : ''}`;
  $('zValeur').value = (z * 100 >= 10 ? Math.round(z * 100) : (z * 100).toFixed(1)) + ' %';
  $('zCurseur').value = palier(z);
  const r = $('selRect'), zn = etat.avant ? null : etat.zone;
  r.hidden = !zn;
  if(zn){ r.style.left = zn.x * z + 'px'; r.style.top = zn.y * z + 'px'; r.style.width = zn.w * z + 'px'; r.style.height = zn.h * z + 'px'; }
  $('bAvant').setAttribute('aria-pressed', etat.avant);
  rendreRenduEditeur();
}

/* ── frise ── */
const miniTmp = document.createElement('canvas'), miniCtx = miniTmp.getContext('2d');
function dessinerVignette(cv, fr, w, h){
  if(miniTmp.width !== w || miniTmp.height !== h){ miniTmp.width = w; miniTmp.height = h; }
  miniCtx.putImageData(new ImageData(fr.data, w, h), 0, 0);
  const g = cv.getContext('2d');
  g.imageSmoothingEnabled = cv.width < w;
  g.clearRect(0, 0, cv.width, cv.height);
  g.drawImage(miniTmp, 0, 0, cv.width, cv.height);
}
function rendreFrise(){
  const p = etat.projet, box = $('frise');
  box.replaceChildren();
  if(!p){ $('friseInfo').textContent = ''; return; }
  const s = Math.min(96 / p.w, 54 / p.h), tw = Math.max(1, Math.round(p.w * s)), th = Math.max(1, Math.round(p.h * s));
  const frag = document.createDocumentFragment();
  p.frames.forEach((fr, k) => {
    const c = el('canvas', { width: tw, height: th });
    dessinerVignette(c, fr, p.w, p.h);
    const b = el('button', { type: 'button', className: 'vig', title: `Image ${k + 1} · ${fr.delay} ms` }, c, el('span', { textContent: String(k + 1) }));
    b.dataset.k = k;
    frag.append(b);
  });
  box.append(frag);
  marquerFrise();
  const ms = p.frames.reduce((s2, f) => s2 + f.delay, 0);
  $('friseInfo').textContent = `${p.frames.length} image(s) · ${(ms / 1000).toFixed(2)} s`;
}
function marquerFrise(){
  const boutons = $$('.vig', $('frise'));
  boutons.forEach((b, k) => {
    b.setAttribute('aria-pressed', etat.sel.has(k));
    b.classList.toggle('cur', k === etat.i);
  });
  const b = boutons[etat.i], box = $('frise');
  if(b){
    if(b.offsetLeft < box.scrollLeft) box.scrollLeft = b.offsetLeft - 8;
    else if(b.offsetLeft + b.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = b.offsetLeft + b.offsetWidth - box.clientWidth + 8;
  }
}
function majVignette(k){
  const b = $$('.vig', $('frise'))[k], p = etat.projet;
  if(b && p) dessinerVignette(b.firstChild, p.frames[k], p.w, p.h);
}

function rendreTout(){
  rendreEditeur(); rendreFrise(); majZoneUI(); rendreProposition(); lancerApercuTaille(); rendreAtelier();
  $('bAnnuler').disabled = !etat.histo.length; $('bRetablir').disabled = !etat.refaire.length;
}
function majPosition(){ rendreEditeur(); marquerFrise(); rendreProposition(); rendreAtelier(); }
function majZoneUI(){
  const ok = !!etat.zone;
  $('tZone').disabled = !ok; if(!ok) $('tZone').checked = false;
  $('bRecadrer').disabled = !ok;
}

/* ═══ Lecture ═══════════════════════════════════════════════════════════ */
function lecture(){
  clearTimeout(etat.timer);
  if(etat.lecture) etat.lecture = false;
  else if(courant() && courant().frames.length > 1){ etat.lecture = true; boucle(); }
  for(const b of [$('bLecture'), $('aLecture')]){
    b.setAttribute('aria-pressed', etat.lecture); changerIco(b, etat.lecture ? 'pause' : 'play');
    b.setAttribute('aria-label', etat.lecture ? 'Pause' : 'Lecture'); b.title = (etat.lecture ? 'Pause' : 'Lecture') + ' (Espace)';
  }
}
function boucle(){
  const p = courant(), fr = p.frames[Math.min(etat.i, p.frames.length - 1)];
  etat.timer = setTimeout(() => {
    if(!etat.lecture) return;
    const q = courant();
    etat.i = (etat.i + 1) % q.frames.length;
    majPosition(); boucle();
  }, Math.max(20, fr.delay));
}

/* ═══ Outils de dessin ═════════════════════════════════════════════════ */
function coord(e){
  const p = courant(), r = cvs.getBoundingClientRect();
  return [borne(Math.floor((e.clientX - r.left) * p.w / r.width), 0, p.w - 1), borne(Math.floor((e.clientY - r.top) * p.h / r.height), 0, p.h - 1)];
}
function ligne(x0, y0, x1, y1, f){
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let e = dx + dy;
  for(;;){
    f(x0, y0);
    if(x0 === x1 && y0 === y1) break;
    const e2 = 2 * e;
    if(e2 >= dy){ e += dy; x0 += sx; }
    if(e2 <= dx){ e += dx; y0 += sy; }
  }
}
function tampon(fr, w, h, x, y, effacer){
  const n = +$('cTaille').value, d = fr.data, c = hex2rgb($('cCouleur').value), o0 = Math.floor(n / 2);
  for(let j = 0; j < n; j++) for(let i = 0; i < n; i++){
    const px = x - o0 + i, py = y - o0 + j;
    if(px < 0 || py < 0 || px >= w || py >= h) continue;
    const o = (py * w + px) * 4;
    if(effacer){ d[o] = d[o + 1] = d[o + 2] = d[o + 3] = 0; }
    else { d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255; }
  }
}
/** Remplissage 4-connexe de la couleur exacte du pixel (x, y). */
function remplir(fr, w, h, x, y){
  const d = fr.data, c = hex2rgb($('cCouleur').value), o = (y * w + x) * 4;
  const t0 = d[o], t1 = d[o + 1], t2 = d[o + 2], t3 = d[o + 3];
  if(t0 === c[0] && t1 === c[1] && t2 === c[2] && t3 === 255) return;
  const vu = new Uint8Array(w * h), pile = [x, y];
  while(pile.length){
    const cy = pile.pop(), cxx = pile.pop();
    if(cxx < 0 || cy < 0 || cxx >= w || cy >= h) continue;
    const k = cy * w + cxx, q = k * 4;
    if(vu[k] || d[q] !== t0 || d[q + 1] !== t1 || d[q + 2] !== t2 || d[q + 3] !== t3) continue;
    vu[k] = 1; d[q] = c[0]; d[q + 1] = c[1]; d[q + 2] = c[2]; d[q + 3] = 255;
    pile.push(cxx + 1, cy, cxx - 1, cy, cxx, cy + 1, cxx, cy - 1);
  }
}
/** Debut d'une modification de pixels : instantane, puis copie de l'image (l'instantane garde l'ancienne). */
function debutModif(){
  empiler(); effacerProp();
  // Nouvel objet projet : une proposition IA calculee sur l'ancien le verra (iAccepter).
  const p = etat.projet = { ...etat.projet, frames: etat.projet.frames.slice() };
  const fr = p.frames[etat.i] = { ...p.frames[etat.i], data: new Uint8ClampedArray(p.frames[etat.i].data) };
  return fr;
}
function finModif(){
  majVignette(etat.i);
  apercuCache.delete(etat.projet.frames[etat.i].data);
  $('bAnnuler').disabled = false; $('bRetablir').disabled = true;
  lancerApercuTaille();
}
const pixelDe = (p, i, x, y) => { const o = (y * p.w + x) * 4, d = p.frames[Math.min(i, p.frames.length - 1)].data; return [d[o], d[o + 1], d[o + 2], d[o + 3]]; };

cvs.addEventListener('pointerdown', e => {
  const p = courant();
  if(!p || e.button !== 0) return;
  const [x, y] = coord(e);
  if(etat.pipette){
    $('rDe').value = rgb2hex(pixelDe(p, etat.i, x, y)); etat.pipette = false;
    $('rPipette').setAttribute('aria-pressed', false); return;
  }
  if(etat.outil === 'pipette'){ $('cCouleur').value = rgb2hex(pixelDe(p, etat.i, x, y)); return; }
  if(etat.avant){ msg('Repasse en « Après » pour modifier l\'image.', ''); return; }
  if(etat.lecture) lecture();
  cvs.setPointerCapture(e.pointerId);
  const g = etat.geste = { outil: etat.outil, x0: x, y0: y, lx: x, ly: y };
  if(g.outil === 'crayon' || g.outil === 'gomme'){
    g.fr = debutModif(); tampon(g.fr, p.w, p.h, x, y, g.outil === 'gomme'); rendreEditeur();
  } else if(g.outil === 'pot'){
    const fr = debutModif(); remplir(fr, p.w, p.h, x, y); rendreEditeur(); finModif(); etat.geste = null;
  } else if(g.outil === 'selection'){
    etat.zone = { x, y, w: 1, h: 1 }; rendreEditeur();
  }
});
cvs.addEventListener('pointermove', e => {
  const p = courant();
  if(!p) return;
  const [x, y] = coord(e), px = pixelDe(p, etat.i, x, y);
  $('infoPos').textContent = `x ${x}, y ${y} · ${rgb2hex(px)} · alpha ${px[3]}`;
  const g = etat.geste;
  if(!g) return;
  if(g.outil === 'crayon' || g.outil === 'gomme'){
    ligne(g.lx, g.ly, x, y, (a, b) => tampon(g.fr, p.w, p.h, a, b, g.outil === 'gomme'));
    g.lx = x; g.ly = y; rendreEditeur();
  } else if(g.outil === 'selection'){
    const x1 = Math.min(g.x0, x), y1 = Math.min(g.y0, y);
    etat.zone = { x: x1, y: y1, w: Math.abs(x - g.x0) + 1, h: Math.abs(y - g.y0) + 1 }; rendreEditeur();
  }
});
const finGeste = e => {
  const g = etat.geste;
  if(!g) return;
  etat.geste = null;
  if(g.outil === 'crayon' || g.outil === 'gomme') finModif();
  else if(g.outil === 'selection'){
    if(etat.zone.w === 1 && etat.zone.h === 1 && g.lx === g.x0 && g.ly === g.y0) etat.zone = null;
    rendreEditeur(); majZoneUI(); lancerApercuTaille();
  }
};
cvs.addEventListener('pointerup', finGeste);
cvs.addEventListener('pointercancel', finGeste);
cvs.addEventListener('pointerleave', () => { if(!etat.geste) $('infoPos').textContent = ' '; });

/* Molette : defile ; Ctrl/Alt + molette : zoom sous le curseur ;
   bouton du milieu : deplace la vue.                                  */
$('cadre').addEventListener('wheel', e => {
  const p = courant();
  if(!p || !(e.ctrlKey || e.altKey || e.metaKey)) return;
  e.preventDefault();
  const z = zoomActuel(p);
  zoomer(e.deltaY < 0 ? (z < 1 ? z * 1.25 : Math.max(z + 1, Math.round(z * 1.2))) : (z <= 1 ? z / 1.25 : Math.min(z - 1, Math.round(z / 1.2))), e.clientX, e.clientY);
}, { passive: false });
$('cadre').addEventListener('pointerdown', e => {
  if(e.button !== 1) return;
  e.preventDefault();
  const c = $('cadre'), x0 = e.clientX, y0 = e.clientY, sl = c.scrollLeft, st = c.scrollTop;
  c.setPointerCapture(e.pointerId); c.classList.add('panoramique');
  const bouge = ev => { c.scrollLeft = sl - (ev.clientX - x0); c.scrollTop = st - (ev.clientY - y0); };
  const fin = () => { c.classList.remove('panoramique'); c.removeEventListener('pointermove', bouge); c.removeEventListener('pointerup', fin); c.removeEventListener('pointercancel', fin); };
  c.addEventListener('pointermove', bouge); c.addEventListener('pointerup', fin); c.addEventListener('pointercancel', fin);
});
$('zCurseur').max = ZOOMS.length - 1;
$('zCurseur').addEventListener('input', () => zoomer(ZOOMS[+$('zCurseur').value]));
$('zMoins').addEventListener('click', () => pasZoom(-1));
$('zPlus').addEventListener('click', () => pasZoom(1));
$('z1').addEventListener('click', () => zoomer(1));
$('bZoomAuto').addEventListener('click', () => { etat.zoom = null; rendreEditeur(); });
window.addEventListener('resize', () => { if(!etat.zoom) rendreEditeur(); });

$$('[data-outil]').forEach(b => b.addEventListener('click', () => {
  etat.outil = b.dataset.outil;
  $$('[data-outil]').forEach(x => x.setAttribute('aria-pressed', x === b));
}));
$('cTaille').addEventListener('input', () => { $('cTailleV').textContent = $('cTaille').value; });
$('bAnnuler').addEventListener('click', annuler);
$('bRetablir').addEventListener('click', retablir);
$('bLecture').addEventListener('click', lecture);
$('bAvant').addEventListener('click', () => { if(!etat.original) return; etat.avant = !etat.avant; rendreEditeur(); });
$('bRecadrer').addEventListener('click', sur(async () => {
  const z = etat.zone;
  if(!z || !etat.projet) return;
  await travail('calcul…', () => valider(Ops.appliquerPlan(etat.projet, { operations: [{ op: 'recadrer', x: z.x, y: z.y, w: z.w, h: z.h }] }), { }));
  etat.zone = null; etat.zoom = null; rendreTout();
}));
const RACCOURCIS_OUTILS = { b: 'crayon', e: 'gomme', i: 'pipette', g: 'pot', m: 'selection' };
document.addEventListener('keydown', e => {
  const t = e.target, texte = t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !['range', 'color', 'checkbox'].includes(t.type)));
  if(texte || $('dlgReglages').open) return;
  const k = e.key.toLowerCase();
  if(e.ctrlKey || e.metaKey){
    if(k === 'z' && !e.shiftKey){ e.preventDefault(); annuler(); }
    else if(k === 'y' || (k === 'z' && e.shiftKey)){ e.preventDefault(); retablir(); }
    return;
  }
  if(e.altKey) return;
  if(k === 'escape' && $('atelier').classList.contains('plein')){ pleinEcran(false); return; }
  if(espaceActif !== 'studio') return;
  if(RACCOURCIS_OUTILS[k]){ const b = $$('[data-outil]').find(x => x.dataset.outil === RACCOURCIS_OUTILS[k]); if(b) b.click(); }
  else if(k === ' ' && t.tagName !== 'BUTTON'){ e.preventDefault(); lecture(); }
  else if(k === '+' || k === '='){ pasZoom(1); }
  else if(k === '-'){ pasZoom(-1); }
  else if(k === '0'){ etat.zoom = null; rendreEditeur(); }
  else if(k === '1'){ zoomer(1); }
  else if(k === 'delete'){ $('fSuppr').click(); }
  else if(k === 'arrowleft' || k === 'arrowright'){
    if(!etat.projet || t.type === 'range') return;
    e.preventDefault();
    const n = etat.projet.frames.length;
    etat.i = (etat.i + (k === 'arrowleft' ? n - 1 : 1)) % n; etat.sel = new Set([etat.i]); majPosition();
  }
});

/* ═══ Frise : operations ═══════════════════════════════════════════════ */
$('frise').addEventListener('click', e => {
  const b = e.target.closest('.vig');
  if(!b || !etat.projet) return;
  const k = +b.dataset.k;
  if(e.shiftKey){
    const a = Math.min(etat.i, k), z = Math.max(etat.i, k);
    etat.sel = new Set(); for(let j = a; j <= z; j++) etat.sel.add(j);
  } else if(e.ctrlKey || e.metaKey){
    if(etat.sel.has(k) && etat.sel.size > 1) etat.sel.delete(k); else etat.sel.add(k);
    etat.i = k;
  } else { etat.i = k; etat.sel = new Set([k]); }
  majPosition();
});
$('fDup').addEventListener('click', () => {
  if(!etat.projet) return;
  const idx = indices(), nf = [], sel = [];
  etat.projet.frames.forEach((fr, k) => {
    nf.push(fr);
    if(idx.includes(k)){ sel.push(nf.length); nf.push({ data: fr.data, delay: fr.delay }); }
  });
  const cur = etat.projet.frames[etat.i];
  valider({ ...etat.projet, frames: nf }, { sel, i: nf.indexOf(cur) });
});
$('fSuppr').addEventListener('click', () => {
  if(!etat.projet) return;
  const idx = indices();
  if(idx.length >= etat.projet.frames.length) return msg('Impossible de supprimer toutes les images.', 'ko');
  const nf = etat.projet.frames.filter((_, k) => !idx.includes(k));
  valider({ ...etat.projet, frames: nf }, { i: Math.min(idx[0], nf.length - 1), sel: [Math.min(idx[0], nf.length - 1)] });
});
function deplacer(d){
  if(!etat.projet) return;
  const idx = indices(), s = new Set(idx), a = etat.projet.frames.map((fr, k) => ({ fr, s: s.has(k) }));
  for(const k of (d < 0 ? idx : idx.slice().reverse())){
    const t = k + d;
    if(a[k].s && a[t] && !a[t].s){ const x = a[k]; a[k] = a[t]; a[t] = x; }
  }
  const cur = etat.projet.frames[etat.i], nf = a.map(x => x.fr);
  valider({ ...etat.projet, frames: nf }, { sel: a.flatMap((x, k) => x.s ? [k] : []), i: nf.indexOf(cur) });
}
$('fGauche').addEventListener('click', () => deplacer(-1));
$('fDroite').addEventListener('click', () => deplacer(1));
$('fInverser').addEventListener('click', () => {
  if(!etat.projet) return;
  valider(Ops.appliquerPlan(etat.projet, { operations: [{ op: 'inverser' }] }), { i: etat.projet.frames.length - 1 - etat.i, sel: [etat.projet.frames.length - 1 - etat.i] });
});
$('fAllerRetour').addEventListener('click', () => {
  if(etat.projet) valider(Ops.appliquerPlan(etat.projet, { operations: [{ op: 'allerRetour' }] }));
});
$('fGarder').addEventListener('click', () => {
  if(!etat.projet) return;
  const idx = indices();
  if(idx.length >= etat.projet.frames.length) return msg('Sélectionne d\'abord quelques images (Maj+clic, Ctrl+clic).', '');
  valider({ ...etat.projet, frames: idx.map(k => etat.projet.frames[k]) }, { i: 0, sel: [0] });
});
$('fDelaiOk').addEventListener('click', () => {
  if(!etat.projet) return;
  const ms = borne(Math.round(+$('fDelai').value) || 100, 20, 10000), idx = $('fDelaiTous').checked ? tous() : indices();
  valider({ ...etat.projet, frames: etat.projet.frames.map((fr, k) => idx.includes(k) ? { ...fr, delay: ms } : fr) });
});

/* ═══ Espaces : Bibliotheque / Studio ═══════════════════════════════════ */
let espaceActif = 'studio', sourceActive = 'mes', giphyCharge = false;
function ouvrirEspace(nom){
  if(nom !== 'biblio') nom = 'studio';
  const change = nom !== espaceActif;
  espaceActif = nom; ecrire('studio-espace', nom);
  $$('[data-espace]').forEach(b => b.setAttribute('aria-selected', b.dataset.espace === nom));
  $$('[data-espace-panneau]').forEach(s => { s.hidden = s.dataset.espacePanneau !== nom; });
  if(nom === 'studio' && change) rendreTout();
  if(nom !== 'studio' && etat.lecture) lecture();   // pas d'animation invisible en tache de fond
  if(nom === 'biblio') ouvrirSource(sourceActive);
}
function ouvrirSource(nom){
  sourceActive = nom;
  $$('[data-source]').forEach(b => b.setAttribute('aria-selected', b.dataset.source === nom));
  $$('[data-source-panneau]').forEach(s => { s.hidden = s.dataset.sourcePanneau !== nom; });
  if(nom === 'mes') sur(chargerBiblio)();
  if(nom === 'giphy' && !giphyCharge){ giphyCharge = true; sur(chercherGiphy)(false); }
  if(nom === 'lien') $('uUrl').focus();
  if(nom === 'tenor') $('tnQ').focus();
}
$$('[data-espace]').forEach(b => b.addEventListener('click', () => ouvrirEspace(b.dataset.espace)));
$$('[data-source]').forEach(b => b.addEventListener('click', () => ouvrirSource(b.dataset.source)));

/* ═══ Onglets ═══════════════════════════════════════════════════════════ */
function ouvrirOnglet(nom){
  etat.onglet = nom;
  $$('[data-onglet]').forEach(b => b.setAttribute('aria-selected', b.dataset.onglet === nom));
  $$('[data-panneau]').forEach(s => { s.hidden = s.dataset.panneau !== nom; });
  if(nom === 'biblio') sur(chargerBiblio)();
  if(nom === 'dalles') sur(chargerBiblio)();
  rendreEditeur(); lancerApercuTaille();
}
$$('[data-onglet]').forEach(b => b.addEventListener('click', () => ouvrirOnglet(b.dataset.onglet)));

/* ═══ Onglet Couleurs ═══════════════════════════════════════════════════ */
/* Chaque curseur a son champ chiffre (a la place de l'<output>) : on tape une valeur ou on glisse. */
$$('.curseur').forEach(i => {
  const l = i.closest('label'), n = el('input', { type: 'number', className: 'valeur', min: i.min, max: i.max, step: i.step, value: i.value });
  n.setAttribute('aria-label', l.firstChild.textContent.trim());
  l.querySelector('output').replaceWith(n);
  i.valeur = n;
  n.addEventListener('input', () => {
    if(n.value === '' || !Number.isFinite(+n.value)) return;   // saisie en cours (« - » seul...)
    i.value = borne(+n.value, +i.min, +i.max); rendreEditeur();
  });
  n.addEventListener('change', () => { n.value = i.value; });   // hors bornes : on affiche la valeur retenue
  n.addEventListener('keydown', e => { if(e.key === 'Enter') n.blur(); });
});
function majSortiesCurseurs(){
  $$('.curseur').forEach(i => { if(document.activeElement !== i.valeur) i.valeur.value = i.value; });
}
$$('.curseur').forEach(i => i.addEventListener('input', () => { majSortiesCurseurs(); rendreEditeur(); }));
$('cPortee').addEventListener('change', rendreEditeur);
function reinitCouleurs(){
  $('cLum').value = $('cCon').value = $('cSat').value = $('cTeinte').value = 0; $('cGamma').value = 1;
  majSortiesCurseurs(); rendreEditeur();
}
$('cReinit').addEventListener('click', reinitCouleurs);
$('cAppliquer').addEventListener('click', sur(async () => {
  if(!etat.projet) return;
  const r = reglagesCouleurs();
  if(couleursNeutres(r)) return msg('Aucun réglage à appliquer.', '');
  const idx = porteeCouleurs();
  const q = await travail('calcul…', () => Ops.surImages(etat.projet, f => Ops.ajuster(f, r), idx));
  reinitCouleurs(); valider(q);
}));
$('rPipette').addEventListener('click', () => {
  etat.pipette = !etat.pipette; $('rPipette').setAttribute('aria-pressed', etat.pipette);
  if(etat.pipette) msg('Clique sur l\'image pour prélever la couleur à remplacer.', '');
});
$('rAppliquer').addEventListener('click', sur(async () => {
  if(!etat.projet) return;
  const de = hex2rgb($('rDe').value), vers = hex2rgb($('rVers').value), tol = +$('rTol').value, idx = porteeCouleurs();
  valider(await travail('calcul…', () => Ops.surImages(etat.projet, f => Ops.recolorer(f, de, vers, tol), idx)));
}));

/* ═══ Onglet Taille ═════════════════════════════════════════════════════ */
const PRESETS = [['32x8', '32 × 8 (pack 32x8)'], ['128x64', '128 × 64 (pack 128x64)'], ['256x64', '256 × 64 (pack 256x64)'],
  ['128x128', '128 × 128'], ['64x32', '64 × 32'], ['64x64', '64 × 64'], ['32x32', '32 × 32'], ['16x16', '16 × 16']];
$('tPreset').append(...PRESETS.map(([v, t]) => el('option', { value: v, textContent: t })), el('option', { value: 'perso', textContent: 'Personnalisé' }));
$('tPreset').value = '128x64';

const cible = () => ({ W: borne(parseInt($('tW').value, 10) || 1, 1, 1024), H: borne(parseInt($('tH').value, 10) || 1, 1, 1024) });
function optsTaille(){
  const { W, H } = cible();
  const o = { mode: $('tMode').value, ax: +$('tAx').value, ay: +$('tAy').value, fond: hex2rgb($('tFond').value) };
  if($('tZone').checked && etat.zone) o.zone = { ...etat.zone };
  if(etat.plaque && etat.plaque.w === W && etat.plaque.h === H) o.plaque = etat.plaque;
  return o;
}
$('tPreset').addEventListener('change', () => {
  const v = $('tPreset').value;
  if(v === 'perso') return;
  [$('tW').value, $('tH').value] = v.split('x'); lancerApercuTaille();
});
const surDimension = () => {
  const { W, H } = cible(), k = W + 'x' + H;
  $('tPreset').value = PRESETS.some(p => p[0] === k) ? k : 'perso';
  majPlaqueUI(); lancerApercuTaille();
};
$('tW').addEventListener('input', surDimension); $('tH').addEventListener('input', surDimension);
['tMode', 'tAx', 'tAy', 'tFond', 'tZone'].forEach(id => $(id).addEventListener('input', lancerApercuTaille));

/* apercu anime a la taille cible (calcul a la demande, mis en cache par tableau de pixels) */
const apercuCache = new WeakMap();
let apTimer = 0, apI = 0;
function lancerApercuTaille(){
  clearTimeout(apTimer);
  if(etat.onglet !== 'taille' || !etat.projet) return;
  const p = etat.projet;
  apI %= p.frames.length;
  const fr = p.frames[apI], { W, H } = cible(), o = optsTaille();
  const sig = JSON.stringify([W, H, o.mode, o.ax, o.ay, o.zone || 0, o.fond, o.plaque ? etat.plaque.id : 0, p.w, p.h]);
  let c = apercuCache.get(fr.data);
  if(!c || c.sig !== sig){ c = { sig, img: Ops.adapter({ w: p.w, h: p.h, data: fr.data }, W, H, o) }; apercuCache.set(fr.data, c); }
  const cv = $('tApercu');
  if(cv.width !== W || cv.height !== H){ cv.width = W; cv.height = H; }
  cv.getContext('2d').putImageData(new ImageData(c.img.data, W, H), 0, 0);
  cv.style.width = W * Math.max(1, Math.floor(300 / W)) + 'px';
  apTimer = setTimeout(() => { apI++; lancerApercuTaille(); }, Math.max(20, fr.delay));
}
$('tAppliquer').addEventListener('click', sur(async () => {
  if(!etat.projet) return;
  const { W, H } = cible(), o = optsTaille();
  const q = await travail('calcul…', () => Ops.adapterProjet(etat.projet, W, H, o));
  etat.zone = null; etat.zoom = null; valider(q);
}));

/* plaque de fond (Gemini) */
function majPlaqueUI(){
  const pl = etat.plaque, { W, H } = cible();
  $('tPlaqueBloc').hidden = !pl;
  if(!pl) return;
  const cv = $('tPlaque');
  cv.width = pl.w; cv.height = pl.h;
  cv.getContext('2d').putImageData(new ImageData(pl.data, pl.w, pl.h), 0, 0);
  cv.style.width = pl.w * Math.max(1, Math.floor(300 / pl.w)) + 'px';
  $('tInfo').textContent = pl.w === W && pl.h === H ? 'La plaque sert de fond à toutes les images.' : `La plaque fait ${pl.w}×${pl.h} : elle ne sert que pour cette taille.`;
}
$('tPlaqueRetirer').addEventListener('click', () => { etat.plaque = null; $('tInfo').textContent = ''; majPlaqueUI(); lancerApercuTaille(); });

function decoder(url){
  return new Promise((ok, ko) => {
    const im = new Image();
    im.onload = () => {
      const c = el('canvas', { width: im.naturalWidth, height: im.naturalHeight }), g = c.getContext('2d');
      g.drawImage(im, 0, 0);
      ok({ w: c.width, h: c.height, data: g.getImageData(0, 0, c.width, c.height).data });
    };
    im.onerror = () => ko(new Error('Image renvoyée illisible.'));
    im.src = url;
  });
}
/** PNG (data URL) d'une image, agrandie par k au plus proche voisin. */
function pngDe(img, k){
  const c = el('canvas', { width: img.w * k, height: img.h * k }), t = el('canvas', { width: img.w, height: img.h });
  t.getContext('2d').putImageData(new ImageData(img.data, img.w, img.h), 0, 0);
  const g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(t, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}
const facteurIA = (w, h) => Math.max(1, Math.ceil(256 / Math.max(w, h)));

$('tIA').addEventListener('click', sur(async () => {
  if(!etat.projet) return msg('Importe d\'abord une animation.', '');
  if(!etat.config.gemini) return msg('Clé Gemini absente : ouvre les Réglages.', 'ko');
  const p = etat.projet, { W, H } = cible(), o = optsTaille();
  let src = { w: p.w, h: p.h, data: p.frames[etat.i].data };
  if(o.zone) src = Ops.recadrer(src, o.zone.x, o.zone.y, o.zone.w, o.zone.h);
  const k = Math.max(4, Math.ceil(256 / Math.max(W, H))), cw = W * k, ch = H * k;
  const c = el('canvas', { width: cw, height: ch }), g = c.getContext('2d'), t = el('canvas', { width: src.w, height: src.h });
  t.getContext('2d').putImageData(new ImageData(src.data, src.w, src.h), 0, 0);
  const s = Math.min(cw / src.w, ch / src.h), dw = Math.max(1, Math.round(src.w * s)), dh = Math.max(1, Math.round(src.h * s));
  g.imageSmoothingEnabled = false; g.drawImage(t, Math.round((cw - dw) / 2), Math.round((ch - dh) / 2), dw, dh);
  progression('Gemini…');
  try {
    const r = await postJson('/api/ia/gemini', {
      consigne: 'Prolonge l\'image dans les zones transparentes, sans modifier la partie existante, style pixel art lisible sur une matrice LED',
      image: c.toDataURL('image/png'), ratio: W / H });
    const plaque = Ops.adapter(await decoder(r.image), W, H, { mode: 'couvrir' });
    plaque.id = ++plaqueId; etat.plaque = plaque;
  } finally { progression(''); }
  majPlaqueUI(); lancerApercuTaille();
  msg('Plaque de fond générée : elle sera utilisée à « Appliquer la taille ».', 'ok');
}));

/* ═══ Onglet IA ═════════════════════════════════════════════════════════ */
function effacerProp(){
  etat.prop = null;
  $('iResultat').hidden = true;
}
function descOp(op){
  const im = op.images && op.images.length ? ` (images ${op.images.map(k => k + 1).join(', ')})` : ' (toutes les images)';
  const nb = v => (v > 0 ? '+' : '') + Math.round(v * 100) + ' %';
  switch(op.op){
    case 'ajuster': return 'Ajuster : ' + [op.luminosite && 'luminosité ' + nb(op.luminosite), op.contraste && 'contraste ' + nb(op.contraste),
      op.saturation && 'saturation ' + nb(op.saturation), op.teinte && 'teinte ' + op.teinte + '°', op.gamma && op.gamma !== 1 && 'gamma ' + op.gamma].filter(Boolean).join(', ') + im;
    case 'recolorer': return `Recolorer ${rgb2hex(op.de || [0, 0, 0])} → ${rgb2hex(op.vers || [0, 0, 0])} (tolérance ${op.tolerance == null ? 40 : op.tolerance})${im}`;
    case 'retourner': return 'Retourner ' + (op.axe === 'v' ? 'verticalement' : 'horizontalement') + im;
    case 'recadrer': return `Recadrer : x ${op.x}, y ${op.y}, ${op.w}×${op.h} px`;
    case 'supprimer': return 'Supprimer les images ' + (op.images || []).map(k => k + 1).join(', ');
    case 'garder': return `Garder les images ${(op.debut | 0) + 1} à ${(op.fin | 0) + 1}`;
    case 'vitesse': return 'Vitesse × ' + op.facteur;
    case 'inverser': return 'Inverser l\'ordre des images';
    case 'allerRetour': return 'Aller-retour';
    default: return JSON.stringify(op).slice(0, 120);
  }
}
function proposer(prop){
  etat.prop = prop;
  $('iExplication').textContent = prop.explication || '';
  $('iOps').replaceChildren(...(prop.operations || []).map(op => el('li', { textContent: descOp(op) })));
  $('iResultat').hidden = false;
  rendreProposition();
}
function petit(cv, img){
  cv.width = img.w; cv.height = img.h;
  cv.getContext('2d').putImageData(new ImageData(img.data, img.w, img.h), 0, 0);
  cv.style.width = img.w * Math.max(1, Math.floor(150 / img.w)) + 'px';
}
function rendreProposition(){
  const pr = etat.prop, p = etat.projet;
  if(!pr || !p) return;
  const k = pr.index != null ? pr.index : etat.i;
  petit($('iAvant'), { w: p.w, h: p.h, data: p.frames[Math.min(k, p.frames.length - 1)].data });
  const q = pr.projet;
  petit($('iApres'), { w: q.w, h: q.h, data: q.frames[Math.min(k, q.frames.length - 1)].data });
}
$('iAccepter').addEventListener('click', () => {
  if(!etat.prop) return;
  // Retouches faites pendant que l'IA travaillait : la proposition les effacerait.
  if(etat.prop.base && etat.prop.base !== etat.projet) return msg('Le projet a changé pendant le calcul de l\'IA : relance la demande.', 'ko');
  const q = etat.prop.projet;
  valider(q);
});
$('iRejeter').addEventListener('click', effacerProp);
$('iAnnuler').addEventListener('click', () => { if(etat.abort) etat.abort.abort(); });

function consigne(){
  const c = $('iConsigne').value.trim();
  if(!c) throw new Error('Écris d\'abord une consigne.');
  if(!etat.projet) throw new Error('Importe d\'abord une animation.');
  return c;
}
$('iClaude').addEventListener('click', sur(async () => {
  const c = consigne();
  if(!etat.config.claude) return msg('Clé Anthropic absente : ouvre les Réglages.', 'ko');
  const p = etat.projet;
  etat.abort = new AbortController(); $('iAnnuler').hidden = false; $('iProg').textContent = 'Claude réfléchit…';
  try {
    const r = await postJson('/api/ia/claude', { consigne: c, image: pngDe({ w: p.w, h: p.h, data: p.frames[etat.i].data }, facteurIA(p.w, p.h)),
      w: p.w, h: p.h, n: p.frames.length }, etat.abort.signal);
    if(!r || !Array.isArray(r.operations)) throw new Error('Réponse de Claude sans opérations.');
    const q = await travail('calcul…', () => Ops.appliquerPlan(p, r));
    proposer({ projet: q, explication: r.explication, operations: r.operations, base: p });
  } finally { etat.abort = null; $('iAnnuler').hidden = true; $('iProg').textContent = ''; }
}));
$('iGemini').addEventListener('click', sur(async () => {
  const c = consigne();
  if(!etat.config.gemini) return msg('Clé Gemini absente : ouvre les Réglages.', 'ko');
  const p = etat.projet, idx = $('iPortee').value === 'selection' ? indices() : [etat.i];
  if(!confirm(`Gemini va être appelé ${idx.length} fois (une par image). Continuer ?`)) return;
  const frames = p.frames.slice();
  etat.abort = new AbortController(); $('iAnnuler').hidden = false;
  try {
    for(let n = 0; n < idx.length; n++){
      const k = idx[n];
      $('iProg').textContent = `Gemini : image ${n + 1} / ${idx.length}…`;
      const r = await postJson('/api/ia/gemini', { consigne: c, image: pngDe({ w: p.w, h: p.h, data: frames[k].data }, facteurIA(p.w, p.h)), ratio: p.w / p.h }, etat.abort.signal);
      const a = Ops.adapter(await decoder(r.image), p.w, p.h, { mode: 'couvrir' });
      frames[k] = { ...frames[k], data: a.data };
    }
  } finally { etat.abort = null; $('iAnnuler').hidden = true; $('iProg').textContent = ''; }
  proposer({ projet: { ...p, frames }, explication: `Gemini a retouché ${idx.length} image(s).`, operations: null, index: idx[0], base: p });
}));

/* ═══ Import, Giphy, Reglages ═══════════════════════════════════════════ */
function optsImport(){
  const o = {};
  for(const [k, id] of [['fps', 'iFps'], ['debut', 'iDebut'], ['duree', 'iDuree'], ['max', 'iMax']]){
    const v = $(id).value.trim();
    if(v !== '' && Number.isFinite(+v)) o[k] = +v;
  }
  return o;
}
async function importer(file){
  progression('import…');
  try {
    const buf = await api('/api/import?' + new URLSearchParams(optsImport()), { method: 'POST', binaire: true, body: file,
      headers: { 'Content-Type': 'application/octet-stream', 'X-Nom': encodeURIComponent(file.name) } });
    const { meta, projet } = Ops.lireImages(buf);
    charger(projet, meta.nom || file.name);
    if(meta.tronque) msg(`${projet.frames.length} images gardées : l'animation a été tronquée à la limite du serveur.`, '');
  } finally { progression(''); }
}
$('btnImporter').addEventListener('click', () => $('fichier').click());
$('zoneDepot').addEventListener('click', () => $('fichier').click());
$('fichier').addEventListener('change', sur(async () => {
  const f = $('fichier').files[0];
  $('fichier').value = '';
  if(f) await importer(f);
}));
// Glisser un fichier n'importe ou dans la page l'importe.
document.addEventListener('dragover', e => {
  if(![...e.dataTransfer.types].includes('Files')) return;
  e.preventDefault(); $('zoneDepot').classList.add('survol');
});
document.addEventListener('dragleave', e => { if(!e.relatedTarget) $('zoneDepot').classList.remove('survol'); });
document.addEventListener('drop', e => {
  if(![...e.dataTransfer.types].includes('Files')) return;
  e.preventDefault(); $('zoneDepot').classList.remove('survol');
  const f = e.dataTransfer.files[0];
  if(f) sur(importer)(f);
});

/* lien d'un autre site (ou d'une page Giphy) : le serveur le telecharge */
async function importerLien(url){
  url = url.trim();
  if(!/^https?:\/\//i.test(url)) throw new Error('Colle un lien commençant par http:// ou https://.');
  progression('téléchargement…');
  try {
    const buf = await api('/api/url/import', { method: 'POST', json: { url, ...optsImport() }, binaire: true });
    const { meta, projet } = Ops.lireImages(buf);
    charger(projet, meta.nom || 'lien');
    if(meta.tronque) msg(`${projet.frames.length} images gardées : l'animation a été tronquée à la limite du serveur.`, '');
  } finally { progression(''); }
}
$('uForm').addEventListener('submit', e => { e.preventDefault(); sur(importerLien)($('uUrl').value); });

/* Tenor : recherche sur leur site (pas de cle a gerer), import par le lien de la page */
$('tnForm').addEventListener('submit', e => {
  e.preventDefault();
  const q = $('tnQ').value.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  open(q ? `https://tenor.com/search/${encodeURIComponent(q)}-gifs` : 'https://tenor.com', '_blank', 'noopener,noreferrer');
  $('tnUrl').focus();
});
$('tnLienForm').addEventListener('submit', e => { e.preventDefault(); sur(importerLien)($('tnUrl').value); });

const giphy = { q: '', offset: 0, total: 0, type: 'gifs', seq: 0 };
$$('[data-gtype]').forEach(b => b.addEventListener('click', () => {
  giphy.type = b.dataset.gtype;
  $$('[data-gtype]').forEach(x => x.setAttribute('aria-pressed', x === b));
  $('gGrille').classList.toggle('transparents', giphy.type === 'stickers');
  sur(chercherGiphy)(false);
}));
async function chercherGiphy(plus){
  if(!etat.config.giphy){
    $('gInfo').textContent = 'Clé Giphy absente : ajoute-la dans les Réglages.'; return;
  }
  if(!plus){ giphy.q = $('gQ').value.trim(); giphy.offset = 0; $('gGrille').replaceChildren(); }
  $('gInfo').textContent = 'Recherche…';
  const seq = ++giphy.seq, type = giphy.type;
  try {
    const r = await api(`/api/giphy/recherche?q=${encodeURIComponent(giphy.q)}&offset=${giphy.offset}&type=${type}`);
    if(seq !== giphy.seq) return;                  // une recherche plus recente a pris la main
    const liste = r.resultats || [];
    for(const g of liste){
      g.type = type;
      const b = el('button', { type: 'button', className: 'gif', title: g.titre || 'GIF' }, el('img', { src: g.apercu, alt: g.titre || 'GIF Giphy', loading: 'lazy' }));
      b.addEventListener('click', sur(() => importerGiphy(g)));
      $('gGrille').append(b);
    }
    giphy.offset += liste.length; giphy.total = r.total || 0;
    $('gInfo').textContent = liste.length || plus ? '' : 'Aucun résultat.';
    $('gPlus').hidden = !liste.length || (giphy.total && giphy.offset >= giphy.total);
  } catch(e){ if(seq === giphy.seq) $('gInfo').textContent = ''; throw e; }
}
async function importerGiphy(g){
  progression('import…');
  try {
    const buf = await api('/api/giphy/import', { method: 'POST', json: { id: g.id, type: g.type, page: g.page, ...optsImport() }, binaire: true });
    charger(Ops.lireImages(buf).projet, g.titre || 'GIF Giphy');
  } finally { progression(''); }
}
$('gForm').addEventListener('submit', e => { e.preventDefault(); sur(chercherGiphy)(false); });
$('gPlus').addEventListener('click', sur(() => chercherGiphy(true)));

function rendrePastilles(){
  const c = etat.config;
  $('pastilles').replaceChildren(...[['ffmpeg', c.ffmpeg], ['Giphy', c.giphy], ['Claude', c.claude], ['Gemini', c.gemini]].map(([n, ok]) =>
    el('span', { className: 'pastille' + (ok ? ' on' : ''), textContent: n, title: n + (ok ? ' : disponible' : ' : indisponible') })));
  for(const [id, ok] of [['stGiphy', c.giphy], ['stAnthropic', c.claude], ['stGemini', c.gemini]]){
    $(id).textContent = ok ? 'configurée ✓' : 'non configurée'; $(id).className = 'statut' + (ok ? '' : ' non');
  }
}
async function chargerConfig(){
  etat.config = await api('/api/config');
  rendrePastilles();
}
function rubrique(nom){
  $$('[data-rtab]').forEach(b => b.setAttribute('aria-selected', b.dataset.rtab === nom));
  $$('[data-rpanneau]').forEach(s => { s.hidden = s.dataset.rpanneau !== nom; });
}
async function ouvrirReglages(nom){
  rubrique(nom || 'cles');
  if(!$('dlgReglages').open) $('dlgReglages').showModal();
  await chargerConfig();
  $('mClaude').value = etat.config.claudeModel || ''; $('mGemini').value = etat.config.geminiModel || '';
}
$$('[data-rtab]').forEach(b => b.addEventListener('click', () => rubrique(b.dataset.rtab)));
$('btnReglages').addEventListener('click', sur(() => ouvrirReglages('cles')));
$('dConfigurer').addEventListener('click', sur(() => ouvrirReglages('dalles')));
$('btnFermerReglages').addEventListener('click', () => $('dlgReglages').close());
$('dlgReglages').addEventListener('close', finEdition);
async function enregistrerConfig(corps){
  etat.config = await postJson('/api/config', corps);
  rendrePastilles();
  for(const id of ['kGiphy', 'kAnthropic', 'kGemini']) $(id).value = '';
}
$('formReglages').addEventListener('submit', sur(async e => {
  e.preventDefault();
  const corps = {};
  for(const [id, k] of [['kGiphy', 'giphyKey'], ['kAnthropic', 'anthropicKey'], ['kGemini', 'geminiKey']]){
    const v = $(id).value.trim(); if(v) corps[k] = v;
  }
  if($('mClaude').value.trim()) corps.claudeModel = $('mClaude').value.trim();
  if($('mGemini').value.trim()) corps.geminiModel = $('mGemini').value.trim();
  await enregistrerConfig(corps);
  $('dlgReglages').close(); msg('Réglages enregistrés.', 'ok');
  if(etat.config.giphy && giphyCharge && !$('gGrille').children.length) sur(chercherGiphy)(false);
}));
$$('[data-efface]').forEach(b => b.addEventListener('click', sur(async () => {
  if(!confirm('Effacer cette clé du serveur ?')) return;
  await enregistrerConfig({ [b.dataset.efface]: '' });
})));

/* ═══ Onglet Dalles ═════════════════════════════════════════════════════ */
const PROTOS = { ddp: { port: 4048, gamma: 2.2, nom: 'DDP' }, wled: { port: 21324, gamma: 1, nom: 'WLED' } };
let dalles = lire('studio-dalles', []), active = lire('studio-dalle-active', 0), edition = null;
/* Les dalles vivent sur le serveur (DATA/dalles.json) ; le navigateur en garde une copie. */
const sauveDalles = () => {
  ecrire('studio-dalles', dalles); ecrire('studio-dalle-active', active);
  sur(async () => { await postJson('/api/dalles/config', { dalles, active }); })();
};
async function chargerDalles(){
  const c = await api('/api/dalles/config');
  if(c.vide){ if(dalles.length) sauveDalles(); return; }   // premier lancement : on y recopie celles du navigateur
  dalles = c.dalles; active = c.active;
  ecrire('studio-dalles', dalles); ecrire('studio-dalle-active', active);
  rendreDalles();
}
const dalleActive = () => dalles[active] || null;
const memeDalle = (f, d) => f.host === d.host && +f.port === +d.port;

$('dProto').addEventListener('change', () => {
  const pr = PROTOS[$('dProto').value];
  $('dPort').value = pr.port; $('dGamma').value = pr.gamma;
  $('dMapping').disabled = $('dProto').value !== 'wled';
});
function formVersDalle(){
  const host = $('dIp').value.trim();
  if(!IPV4.test(host)) throw new Error('Adresse IP attendue, par exemple 192.168.1.50.');
  const proto = $('dProto').value;
  return { nom: $('dNom').value.trim() || host, host, port: borne(+$('dPort').value || PROTOS[proto].port, 1, 65535), proto,
    w: borne(+$('dW').value || 1, 1, 1024), h: borne(+$('dH').value || 1, 1, 1024), mapping: $('dMapping').value,
    flipX: $('dFlipX').checked, flipY: $('dFlipY').checked, gamma: borne(+$('dGamma').value || 1, 1, 3), lum: borne(+$('dLum').value || 60, 1, 100) };
}
function finEdition(){
  edition = null; $('dForm').reset(); $('dMapping').disabled = true;
  $('dOk').textContent = 'Ajouter'; $('dTitreForm').textContent = 'Ajouter une dalle'; $('dAnnulerEdition').hidden = true;
  $$('.ligne-dalle').forEach(l => l.classList.remove('edition'));
}
$('dForm').addEventListener('submit', e => {
  e.preventDefault();
  sur(async () => {
    const d = formVersDalle();
    if(edition != null) dalles[edition] = d; else { dalles.push(d); active = dalles.length - 1; }
    sauveDalles(); finEdition(); rendreDalles();
  })();
});
$('dAnnulerEdition').addEventListener('click', finEdition);
function editerDalle(i){
  const d = dalles[i];
  edition = i;
  $('dNom').value = d.nom; $('dIp').value = d.host; $('dPort').value = d.port; $('dProto').value = d.proto; $('dW').value = d.w; $('dH').value = d.h;
  $('dMapping').value = d.mapping; $('dMapping').disabled = d.proto !== 'wled'; $('dFlipX').checked = d.flipX; $('dFlipY').checked = d.flipY;
  $('dGamma').value = d.gamma; $('dLum').value = d.lum;
  $('dOk').textContent = 'Enregistrer'; $('dTitreForm').textContent = `Modifier « ${d.nom} »`; $('dAnnulerEdition').hidden = false;
  $$('.ligne-dalle').forEach((l, k) => l.classList.toggle('edition', k === i));
  $('dNom').focus();
}

/** Liste des dalles dans les Reglages : modifier, retirer. */
function rendreConfigDalles(){
  const box = $('dConfig');
  box.replaceChildren();
  if(!dalles.length) box.append(el('p', { className: 'note', textContent: 'Aucune dalle enregistrée : ajoute la première ci-dessous.' }));
  dalles.forEach((d, i) => box.append(el('div', { className: 'ligne-dalle' },
    ico('dalle'),
    el('div', {}, el('b', { textContent: d.nom }), el('small', { textContent: `${d.host}:${d.port} · ${PROTOS[d.proto].nom} · ${d.w}×${d.h} · gamma ${d.gamma} · ${d.lum} %` })),
    boutonIco('crayon', '', 'Modifier', () => editerDalle(i)),
    boutonIco('corbeille', '', 'Retirer', () => {
      if(!confirm(`Retirer la dalle « ${d.nom} » de la liste ?`)) return;
      dalles.splice(i, 1);
      // les index suivants reculent d'un cran : la dalle active et celle de l'atelier restent les memes
      if(i < active) active--; else if(active >= dalles.length) active = 0;
      const [t, v] = at.choix.split(':');
      if(t === 'd' && +v > i) at.choix = 'd:' + (+v - 1);
      sauveDalles(); finEdition(); rendreDalles();
    }))));
}

function rendreDalles(){
  remplirChoixDalles(); rendreAtelier();   // l'atelier propose les memes dalles ; son cadrage ne change qu'avec la taille
  rendreConfigDalles();
  const box = $('dListe');
  box.replaceChildren();
  if(!dalles.length) box.append(el('p', { className: 'note', textContent: 'Aucune dalle : configure la première dans les Réglages.' }));
  dalles.forEach((d, i) => {
    const carte = el('div', { className: 'dalle' + (i === active ? ' active' : '') });
    carte.dataset.i = i;
    const choisir = el('button', { type: 'button', className: 'actif' }, el('b', { textContent: d.nom }),
      el('small', { textContent: `${d.host}:${d.port} · ${PROTOS[d.proto].nom} · ${d.w}×${d.h}` }));
    choisir.setAttribute('aria-pressed', i === active);
    choisir.title = 'Choisir comme dalle active (utilisée par la bibliothèque)';
    choisir.addEventListener('click', () => { active = i; sauveDalles(); rendreDalles(); });
    const sauve = el('select', { className: 'sauve', ariaLabel: 'GIF sauvegardé à jouer' });
    const lum = el('input', { type: 'range', min: 1, max: 100, step: 1, value: d.lum });
    let anti = 0;
    lum.addEventListener('input', () => {
      d.lum = +lum.value; sauveDalles();
      clearTimeout(anti);
      anti = setTimeout(sur(async () => {
        if(etat.dallesEtat.some(f => memeDalle(f, d))) majDalles(await postJson('/api/dalles/lumiere', { host: d.host, port: d.port, lumiere: d.lum / 100 }));
      }), 250);
    });
    carte.append(
      el('div', { className: 'dalle-tete' }, el('span', { className: 'puce' }), choisir,
        boutonIco('reglages', '', 'Modifier cette dalle', () => ouvrirReglages('dalles').then(() => editerDalle(i)))),
      el('div', { className: 'st' }),
      el('div', { className: 'rangee' },
        boutonIco('avant', 'Original', 'Jouer l\'original importé', () => jouer(d, 'original')),
        boutonIco('play', 'Projet', 'Jouer le projet en cours', () => jouer(d, 'edite')),
        boutonIco('stop', '', 'Arrêter cette dalle', () => arreter(d))),
      el('div', { className: 'rangee' }, sauve,
        boutonIco('play', '', 'Jouer le GIF sauvegardé choisi', () => { if(!sauve.value) throw new Error('Aucun GIF sauvegardé.'); return jouer(d, 'sauve', sauve.value); })),
      el('label', { className: 'lum', title: 'Luminosité de la dalle' }, ico('soleil'), lum));
    box.append(carte);
  });
  remplirSauves(); majDalles(etat.dallesEtat);
}
function remplirSauves(){
  $$('.sauve').forEach(s => {
    const v = s.value;
    s.replaceChildren(...etat.biblio.map(b => el('option', { value: b.nom, textContent: b.nom })));
    if(v) s.value = v;
  });
}
function majDalles(liste){
  etat.dallesEtat = Array.isArray(liste) ? liste : [];
  $$('.dalle', $('dListe')).forEach(carte => {
    const d = dalles[+carte.dataset.i], f = d && etat.dallesEtat.find(e => memeDalle(e, d));
    carte.querySelector('.puce').classList.toggle('on', !!f);
    carte.querySelector('.st').textContent = f ? `▶ ${f.etiquette || ''} · ${f.n != null ? f.n : f.images} images${f.erreurs ? ` · ${f.erreurs} erreur(s)` : ''}${f.avertissement ? ` · ⚠ ${f.avertissement}` : ''}` : '';
  });
}
async function jouer(d, quoi, nom){
  let p, etiquette;
  if(quoi === 'original'){ p = etat.original; etiquette = 'original'; }
  else if(quoi === 'edite'){ p = etat.projet; etiquette = 'édité'; }
  else {
    progression('chargement…');
    try { p = Ops.lireImages(await api('/api/bibliotheque/' + encodeURIComponent(nom) + '/images', { binaire: true })).projet; } finally { progression(''); }
    etiquette = nom;
  }
  if(!p) throw new Error('Rien à jouer : importe d\'abord une animation.');
  if(p.w !== d.w || p.h !== d.h){
    const o = optsTaille();
    if(!etat.projet || p.w !== etat.projet.w || p.h !== etat.projet.h) delete o.zone;
    p = await travail('calcul…', () => Ops.adapterProjet(p, d.w, d.h, o));
  }
  await envoyer(d, p, etiquette);
}
/** Envoie un projet deja a la taille de la dalle. */
async function envoyer(d, p, etiquette){
  const corps = Ops.ecrireImagesRGB(p, { host: d.host, port: d.port, protocole: d.proto, gamma: d.gamma, lumiere: d.lum / 100,
    mapping: d.mapping, flipX: d.flipX, flipY: d.flipY, etiquette });
  majDalles(await api('/api/dalles/jouer', { method: 'POST', body: corps, headers: { 'Content-Type': 'application/octet-stream' } }));
}
async function arreter(d){
  majDalles(await postJson('/api/dalles/arreter', { host: d.host, port: d.port }));
}
const surToutes = fn => sur(async () => {
  if(!dalles.length) throw new Error('Aucune dalle enregistrée.');
  const echecs = [];
  for(const d of dalles) try { await fn(d); } catch(e){ echecs.push(`${d.nom} : ${e.message}`); }   // une dalle injoignable n'arrete pas les autres
  if(echecs.length) throw new Error(echecs.join(' · '));
});
$('dToutOriginal').addEventListener('click', surToutes(d => jouer(d, 'original')));
$('dToutEdite').addEventListener('click', surToutes(d => jouer(d, 'edite')));
$('dToutStop').addEventListener('click', surToutes(arreter));

let sondeEchec = false;
async function sonde(){
  if(document.hidden) return;
  try { majDalles(await api('/api/dalles')); sondeEchec = false; $('dEtatServeur').textContent = ''; }
  catch(e){ if(!sondeEchec) $('dEtatServeur').textContent = 'État des dalles indisponible : ' + e.message; sondeEchec = true; }
}

/* ═══ Onglet Bibliotheque ═══════════════════════════════════════════════ */
const octets = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' Mo' : Math.max(1, Math.round(n / 1024)) + ' Ko';
async function chargerBiblio(){
  etat.biblio = await api('/api/bibliotheque');
  const ul = $('bListe');
  ul.replaceChildren();
  if(!etat.biblio.length) ul.append(el('li', { className: 'note', textContent: 'Aucun GIF sauvegardé : retouche une animation dans le Studio puis clique sur Sauvegarder (en haut).' }));
  for(const b of etat.biblio){
    const d = new Date(b.date), url = '/api/bibliotheque/' + encodeURIComponent(b.nom);
    const ouvrir = async () => {
      progression('chargement…');
      try { charger(Ops.lireImages(await api(url + '/images', { binaire: true })).projet, b.nom); } finally { progression(''); }
    };
    const vig = el('button', { type: 'button', className: 'vignette', title: 'Ouvrir dans le Studio' },
      el('img', { src: url + '?v=' + encodeURIComponent(b.date), alt: b.nom, loading: 'lazy' }));
    vig.addEventListener('click', sur(ouvrir));
    const tele = el('a', { href: url, download: /\.gif$/i.test(b.nom) ? b.nom : b.nom + '.gif', title: 'Télécharger' }, ico('download'));
    tele.setAttribute('aria-label', 'Télécharger');
    ul.append(el('li', {}, vig,
      el('div', { className: 'corps' },
        el('div', { className: 'nom', textContent: b.nom }),
        el('div', { className: 'meta', textContent: octets(b.octets) + (isNaN(d) ? '' : ' · ' + d.toLocaleString('fr-FR')) })),
      el('div', { className: 'actions' },
        boutonIco('pinceau', '', 'Ouvrir dans le Studio', ouvrir),
        boutonIco('dalle', '', 'Jouer sur la dalle active', () => {
          const dl = dalleActive();
          if(!dl) throw new Error('Configure d\'abord une dalle (Réglages, Dalles).');
          return jouer(dl, 'sauve', b.nom);
        }),
        tele,
        el('span', { className: 'ressort' }),
        boutonIco('corbeille', '', 'Supprimer', async () => {
          if(!confirm(`Supprimer « ${b.nom} » de la bibliothèque ?`)) return;
          await api(url, { method: 'DELETE' }); await chargerBiblio();
        }))));
  }
  remplirSauves();
}
const encoder = () => travail('encodage…', () => Ops.encoderGIF(etat.projet, gifenc));
$('bSauver').addEventListener('click', sur(async () => {
  const nom = $('bNom').value.trim();
  if(!etat.projet) throw new Error('Rien à sauvegarder.');
  if(!nom){ $('bNom').focus(); throw new Error('Donne un nom au GIF (champ en haut, à côté des espaces).'); }
  const gif = await encoder();
  await api('/api/bibliotheque?nom=' + encodeURIComponent(nom), { method: 'POST', body: gif, headers: { 'Content-Type': 'application/octet-stream' } });
  await chargerBiblio();
  msg(`« ${nom} » sauvegardé dans la bibliothèque.`, 'ok');
}));
$('bNom').addEventListener('keydown', e => { if(e.key === 'Enter') $('bSauver').click(); });
$('bTelecharger').addEventListener('click', sur(async () => {
  if(!etat.projet) throw new Error('Rien à télécharger.');
  const gif = await encoder(), nom = ($('bNom').value.trim() || 'studio-gif').replace(/\.gif$/i, '') + '.gif';
  const url = URL.createObjectURL(new Blob([gif], { type: 'image/gif' }));
  el('a', { href: url, download: nom }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}));
$('bActualiser').addEventListener('click', sur(chargerBiblio));

/* ═══ Atelier de cadrage ════════════════════════════════════════════════
   Trois vues liees : l'original, le travail avec le cadre de la dalle,
   et le rendu simule de la dalle (LED rondes, gamma et luminosite de la
   dalle choisie). Un seul cadrage pour tout le GIF, en LED :
   echelle s = LED par pixel source, (ox, oy) = coin haut-gauche de
   l'image sur la dalle (Ops.placer).                                    */
const at = { cle: null, s: 1, ox: 0, oy: 0, choix: lire('studio-atelier-dalle', 'p:256x64'), glisse: null, vueT: null, pasR: 1 };
const ECH_MIN = 0.05, ECH_MAX = 16;
const echVersCurseur = s => Math.round(1000 * Math.log(s / ECH_MIN) / Math.log(ECH_MAX / ECH_MIN));
const curseurVersEch = v => ECH_MIN * Math.pow(ECH_MAX / ECH_MIN, v / 1000);
$('aEch').min = 0; $('aEch').max = 1000;

function cibleAtelier(){
  const [t, v] = at.choix.split(':');
  const d = t === 'd' ? dalles[+v] : null;
  if(d) return { W: d.w, H: d.h, gamma: d.gamma, lum: d.lum / 100, d, nom: d.nom };
  const [W, H] = (t === 'p' ? v : '256x64').split('x').map(Number);
  return { W, H, gamma: 2.2, lum: 1, d: null, nom: `${W}×${H}` };
}
function remplirChoixDalles(){
  const s = $('aDalle');
  s.replaceChildren(
    ...dalles.map((d, i) => el('option', { value: 'd:' + i, textContent: `${d.nom} (${d.w}×${d.h})` })),
    ...['32x8', '128x64', '256x64', '128x128', '64x32', '64x64'].map(g => el('option', { value: 'p:' + g, textContent: g.replace('x', ' × ') + ' (sans envoi)' })));
  if(![...s.options].some(o => o.value === at.choix)) at.choix = dalles.length ? 'd:0' : 'p:256x64';
  s.value = at.choix;
}
$('aDalle').addEventListener('change', () => { at.choix = $('aDalle').value; ecrire('studio-atelier-dalle', at.choix); at.cle = null; rendreAtelier(); });

/** Cadrage par defaut quand la source ou la dalle change : tout voir, centre. */
function cadrageAJour(p, c){
  const cle = `${p.w}x${p.h}>${c.W}x${c.H}`;
  if(at.cle === cle) return;
  at.cle = cle; at.s = Ops.echelles(p.w, p.h, c.W, c.H).toutVoir; centrer(p, c);
}
function centrer(p, c){ at.ox = Math.round((c.W - p.w * at.s) / 2); at.oy = Math.round((c.H - p.h * at.s) / 2); }
/** Change l'echelle en gardant fixe le point (lx, ly) de la dalle, en LED ; par defaut son centre. */
function echelle(s, p, c, lx, ly){
  s = borne(s, ECH_MIN, ECH_MAX);
  if(lx == null){ lx = c.W / 2; ly = c.H / 2; }
  const mx = (lx - at.ox) / at.s, my = (ly - at.oy) / at.s;
  at.s = s; at.ox = Math.round(lx - mx * s); at.oy = Math.round(ly - my * s);
}
/* Paliers des boutons -/+ : fractions simples sous 1 (une LED pour 2, 3... pixels), entiers au-dessus. */
const PAS_ECH = [1 / 16, 1 / 12, 1 / 10, 1 / 8, 1 / 6, 1 / 5, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 16];
const pasEchelle = (s, d) => d > 0 ? (PAS_ECH.find(v => v > s * 1.001) || ECH_MAX) : ([...PAS_ECH].reverse().find(v => v < s / 1.001) || ECH_MIN);
const atelierCache = () => espaceActif !== 'studio' || $('atelier').classList.contains('replie');

const tmpA = document.createElement('canvas'), tmpACtx = tmpA.getContext('2d');
function dansTmp(w, h, data){ tmpA.width = w; tmpA.height = h; tmpACtx.putImageData(new ImageData(data, w, h), 0, 0); return tmpA; }
const tailleVue = cv => { const v = cv.parentElement; return [Math.max(40, v.clientWidth - 2), Math.max(40, v.clientHeight - 2)]; };
const dpr = () => Math.min(2, window.devicePixelRatio || 1);

function rendreAtelier(){
  const p = etat.projet, o = etat.original;
  $('atelier').classList.toggle('inactif', !p);
  if(!p){ $('aInfo').textContent = 'Importe une animation pour cadrer.'; return; }
  const c = cibleAtelier(), i = Math.min(etat.i, p.frames.length - 1);
  cadrageAJour(p, c);
  $('aEch').value = echVersCurseur(at.s);
  if(document.activeElement !== $('aEchV')) $('aEchV').value = at.s * 100 >= 10 ? Math.round(at.s * 100) : +(at.s * 100).toFixed(1);
  $('aX').value = at.ox; $('aY').value = at.oy;
  const net = at.s >= 1 ? Math.abs(at.s - Math.round(at.s)) < 1e-6 : Math.abs(1 / at.s - Math.round(1 / at.s)) < 1e-6;
  $('aInfo').textContent = `${p.w}×${p.h} px → ${c.nom} · ${net ? 'net' : 'lissé'} · image ${i + 1}/${p.frames.length}`;
  $('aTitreRendu').firstChild.textContent = `Rendu sur la dalle ${c.W}×${c.H} `;
  $('aEnvoyer').disabled = $('aEnvoyerOrig').disabled = $('aStop').disabled = !c.d;
  if(atelierCache()){ rendreRenduEditeur(); return; }   // vues invisibles : rien a dessiner

  // 1 · original
  if(o){
    const fo = o.frames[Math.min(etat.i, o.frames.length - 1)], cv = $('aOrig'), [vw, vh] = tailleVue(cv);
    const k = Math.min(vw / o.w, vh / o.h);
    cv.width = Math.round(o.w * k * dpr()); cv.height = Math.round(o.h * k * dpr());
    cv.style.width = Math.round(o.w * k) + 'px';
    const g = cv.getContext('2d'); g.imageSmoothingEnabled = k < 1; g.clearRect(0, 0, cv.width, cv.height);
    g.drawImage(dansTmp(o.w, o.h, fo.data), 0, 0, cv.width, cv.height);
  }

  // 2 · travail + cadre ; la vue couvre la source ET le cadre (qui peut deborder)
  {
    const fx = -at.ox / at.s, fy = -at.oy / at.s, fw = c.W / at.s, fh = c.H / at.s;
    const x0 = Math.min(0, fx), y0 = Math.min(0, fy), x1 = Math.max(p.w, fx + fw), y1 = Math.max(p.h, fy + fh);
    const cv = $('aTrav'), [vw, vh] = tailleVue(cv), k = Math.min(vw / (x1 - x0), vh / (y1 - y0)), r = dpr();
    cv.width = Math.round((x1 - x0) * k * r); cv.height = Math.round((y1 - y0) * k * r);
    cv.style.width = Math.round((x1 - x0) * k) + 'px';
    at.vueT = { k, x0, y0 };
    const g = cv.getContext('2d'); g.imageSmoothingEnabled = k < 1; g.clearRect(0, 0, cv.width, cv.height);
    g.drawImage(dansTmp(p.w, p.h, p.frames[i].data), (0 - x0) * k * r, (0 - y0) * k * r, p.w * k * r, p.h * k * r);
    const rx = (fx - x0) * k * r, ry = (fy - y0) * k * r, rw = fw * k * r, rh = fh * k * r;
    g.fillStyle = 'rgba(0,0,0,.55)'; g.beginPath(); g.rect(0, 0, cv.width, cv.height); g.rect(rx, ry, rw, rh); g.fill('evenodd');
    g.strokeStyle = '#ff5a36'; g.lineWidth = 2 * r; g.strokeRect(rx, ry, rw, rh);
  }

  // 3 · rendu
  at.pasR = dessinerDalle($('aRendu'), p, p.frames[i].data, c);
  rendreRenduEditeur();
}

/** Rendu simule de la dalle dans `cv` : image `data` (taille du projet p) placee
 *  avec le cadrage de l'atelier, LED rondes, couleurs telles que la dalle les
 *  montrera. Renvoie la taille d'une LED a l'ecran (px CSS). */
function dessinerDalle(cv, p, data, c){
  const img = Ops.placer({ w: p.w, h: p.h, data }, c.W, c.H, at.s, at.ox, at.oy);
  const [vw, vh] = tailleVue(cv), r = dpr();
  const pas = Math.max(1, Math.floor(Math.min(vw / c.W, vh / c.H) * r));
  const g = cv.getContext('2d');
  // dalle : lumiere ~ (v*lum/255)^gamma ; ecran : lumiere ~ (e/255)^2.2  =>  e = 255*(v*lum/255)^(gamma/2.2)
  const lut = new Uint8ClampedArray(256);
  for(let v = 0; v < 256; v++) lut[v] = 255 * Math.pow(v * c.lum / 255, c.gamma / 2.2);
  const d = img.data;
  if(pas < 4){
    const out = new Uint8ClampedArray(d.length);
    for(let j = 0; j < d.length; j += 4){ const a = d[j + 3] / 255; out[j] = lut[d[j] * a | 0]; out[j + 1] = lut[d[j + 1] * a | 0]; out[j + 2] = lut[d[j + 2] * a | 0]; out[j + 3] = 255; }
    cv.width = c.W; cv.height = c.H; g.putImageData(new ImageData(out, c.W, c.H), 0, 0);
  } else {
    cv.width = c.W * pas; cv.height = c.H * pas;
    g.fillStyle = '#000'; g.fillRect(0, 0, cv.width, cv.height);
    const rayon = pas * 0.42;
    for(let y = 0; y < c.H; y++) for(let x = 0; x < c.W; x++){
      const j = (y * c.W + x) * 4, a = d[j + 3] / 255;
      const R = lut[d[j] * a | 0], G = lut[d[j + 1] * a | 0], B = lut[d[j + 2] * a | 0];
      if(R + G + B === 0) continue;
      g.fillStyle = `rgb(${R},${G},${B})`;
      g.beginPath(); g.arc((x + 0.5) * pas, (y + 0.5) * pas, rayon, 0, 6.2832); g.fill();
    }
  }
  cv.style.width = Math.round(c.W * pas / r) + 'px';
  return pas / r;
}

/* Sous l'editeur : la meme dalle, pour l'image en cours de retouche (avec
   l'apercu des couleurs). Un rendu par image d'ecran au plus : le crayon
   appelle rendreEditeur a chaque mouvement.                             */
let renduEditeurDemande = 0;
function rendreRenduEditeur(){
  if(renduEditeurDemande) return;
  renduEditeurDemande = requestAnimationFrame(() => {
    renduEditeurDemande = 0;
    const p = etat.projet;
    $('eRenduBoite').hidden = !p;
    if(!p) return;
    const c = cibleAtelier(), i = Math.min(etat.i, p.frames.length - 1);
    cadrageAJour(p, c);
    dessinerDalle($('eRendu'), p, apercuCouleurs(i, p.frames[i].data), c);
    $('eTitreRendu').textContent = `Rendu sur la dalle ${c.nom} · cadrage de l'atelier · image ${i + 1}/${p.frames.length}`;
  });
}

const avecAtelier = fn => () => { const p = etat.projet; if(!p) return; fn(p, cibleAtelier()); rendreAtelier(); };
$('aEch').addEventListener('input', avecAtelier((p, c) => echelle(curseurVersEch(+$('aEch').value), p, c)));
$('aEchMoins').addEventListener('click', avecAtelier((p, c) => echelle(pasEchelle(at.s, -1), p, c)));
$('aEchPlus').addEventListener('click', avecAtelier((p, c) => echelle(pasEchelle(at.s, 1), p, c)));
$('aEchV').addEventListener('change', avecAtelier((p, c) => { const v = +$('aEchV').value; if(v > 0) echelle(v / 100, p, c); }));
$('aEchV').addEventListener('keydown', e => { if(e.key === 'Enter') $('aEchV').blur(); });
$('aToutVoir').addEventListener('click', avecAtelier((p, c) => { at.s = Ops.echelles(p.w, p.h, c.W, c.H).toutVoir; centrer(p, c); }));
$('aRemplir').addEventListener('click', avecAtelier((p, c) => { at.s = Ops.echelles(p.w, p.h, c.W, c.H).remplir; centrer(p, c); }));
$('aNet').addEventListener('click', avecAtelier((p, c) => echelle(at.s >= 1 ? Math.max(1, Math.round(at.s)) : 1 / Math.max(1, Math.round(1 / at.s)), p, c)));
$('aCentrer').addEventListener('click', avecAtelier(centrer));
$$('[data-pousse]').forEach(b => b.addEventListener('click', avecAtelier(() => {
  const [dx, dy] = b.dataset.pousse.split(',').map(Number); at.ox += dx; at.oy += dy;
})));
$('aX').addEventListener('change', avecAtelier(() => { at.ox = Math.round(+$('aX').value || 0); }));
$('aY').addEventListener('change', avecAtelier(() => { at.oy = Math.round(+$('aY').value || 0); }));
$('aLecture').addEventListener('click', lecture);

/* Glisser : dans le travail on deplace le cadre (l'image part a l'oppose),
   dans le rendu on deplace l'image. Toujours au pixel de dalle pres. */
function glisser(cv, versLed, sousCurseur){
  cv.addEventListener('pointerdown', e => {
    if(!etat.projet || e.button !== 0) return;
    cv.setPointerCapture(e.pointerId);
    at.glisse = { x: e.clientX, y: e.clientY, ox: at.ox, oy: at.oy };
  });
  cv.addEventListener('pointermove', e => {
    const gl = at.glisse; if(!gl) return;
    const [kx, ky] = versLed(e.clientX - gl.x, e.clientY - gl.y);
    const nx = Math.round(gl.ox + kx), ny = Math.round(gl.oy + ky);
    if(nx !== at.ox || ny !== at.oy){ at.ox = nx; at.oy = ny; rendreAtelier(); }
  });
  const fin = () => { at.glisse = null; };
  cv.addEventListener('pointerup', fin); cv.addEventListener('pointercancel', fin);
  // molette : zoom autour du point vise (le meme pixel reste sous le curseur)
  cv.addEventListener('wheel', e => {
    if(!etat.projet) return;
    e.preventDefault();
    const r = cv.getBoundingClientRect(), [lx, ly] = sousCurseur(e.clientX - r.left, e.clientY - r.top);
    echelle(at.s * (e.deltaY < 0 ? 1.1 : 1 / 1.1), etat.projet, cibleAtelier(), lx, ly); rendreAtelier();
  }, { passive: false });
}
glisser($('aTrav'), (dx, dy) => [-dx / at.vueT.k * at.s, -dy / at.vueT.k * at.s],
  (x, y) => [(x / at.vueT.k + at.vueT.x0) * at.s + at.ox, (y / at.vueT.k + at.vueT.y0) * at.s + at.oy]);
glisser($('aRendu'), (dx, dy) => [dx / at.pasR, dy / at.pasR], (x, y) => [x / at.pasR, y / at.pasR]);

/* Atelier : replier, plein ecran, hauteur a la poignee */
function pleinEcran(oui){
  const a = $('atelier'), b = $('aPleinEcran');
  a.classList.toggle('plein', oui);
  changerIco(b, oui ? 'quitter' : 'pleinecran');
  b.title = oui ? 'Quitter le plein écran (Échap)' : 'Plein écran (Échap pour sortir)'; b.setAttribute('aria-label', oui ? 'Quitter le plein écran' : 'Plein écran');
}
function replier(oui){
  $('atelier').classList.toggle('replie', oui);
  $('aReduire').setAttribute('aria-expanded', !oui);
  $('aReduire').title = oui ? 'Déplier l\'atelier' : 'Replier l\'atelier'; $('aReduire').setAttribute('aria-label', $('aReduire').title);
  ecrire('studio-atelier-replie', oui);
  rendreAtelier();
}
const hauteurVues = h => { h = borne(Math.round(h), 120, Math.max(160, innerHeight * 0.8)); $('atelier').style.setProperty('--h-vues', h + 'px'); return h; };
$('aPleinEcran').addEventListener('click', () => pleinEcran(!$('atelier').classList.contains('plein')));
$('aReduire').addEventListener('click', () => replier(!$('atelier').classList.contains('replie')));
{
  const pg = $('aPoignee');
  pg.addEventListener('pointerdown', e => {
    if(e.button !== 0) return;
    pg.setPointerCapture(e.pointerId); pg.classList.add('actif');
    const y0 = e.clientY, h0 = $('aOrig').parentElement.clientHeight;
    const bouge = ev => hauteurVues(h0 + ev.clientY - y0);
    const fin = () => { pg.classList.remove('actif'); ecrire('studio-atelier-h', $('aOrig').parentElement.clientHeight);
      pg.removeEventListener('pointermove', bouge); pg.removeEventListener('pointerup', fin); pg.removeEventListener('pointercancel', fin); };
    pg.addEventListener('pointermove', bouge); pg.addEventListener('pointerup', fin); pg.addEventListener('pointercancel', fin);
  });
  pg.addEventListener('keydown', e => {
    if(e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    ecrire('studio-atelier-h', hauteurVues($('aOrig').parentElement.clientHeight + (e.key === 'ArrowDown' ? 20 : -20)));
  });
  const h = lire('studio-atelier-h', 0);
  if(h) hauteurVues(h);
  if(lire('studio-atelier-replie', false)) replier(true);
  // Toute variation de taille des vues (poignee, plein ecran, fenetre) : un seul rendu par image d'ecran.
  let demande = 0;
  new ResizeObserver(() => { if(!demande) demande = requestAnimationFrame(() => { demande = 0; rendreAtelier(); }); }).observe($('aVues'));
}

async function envoyerAtelier(quoi){
  const p = etat.projet, c = cibleAtelier();
  if(!p) throw new Error('Importe d\'abord une animation.');
  if(!c.d) throw new Error('Choisis une dalle enregistrée (onglet Dalles) pour envoyer.');
  const src = quoi === 'original' ? etat.original : p;
  if(src.w !== p.w || src.h !== p.h) throw new Error('L\'original n\'a plus la taille du travail : ce cadrage ne s\'y applique pas.');
  const q = await travail('calcul…', () => Ops.placerProjet(src, c.W, c.H, at.s, at.ox, at.oy));
  await envoyer(c.d, q, quoi === 'original' ? 'atelier · original' : 'atelier · travail');
  msg(`${quoi === 'original' ? 'Original' : 'Travail'} cadré envoyé à « ${c.nom} ».`, 'ok');
}
$('aEnvoyer').addEventListener('click', sur(() => envoyerAtelier('travail')));
$('aEnvoyerOrig').addEventListener('click', sur(() => envoyerAtelier('original')));
$('aStop').addEventListener('click', sur(async () => { const c = cibleAtelier(); if(c.d) await arreter(c.d); }));
$('aAppliquer').addEventListener('click', sur(async () => {
  const p = etat.projet, c = cibleAtelier();
  if(!p) throw new Error('Importe d\'abord une animation.');
  valider(await travail('calcul…', () => Ops.placerProjet(p, c.W, c.H, at.s, at.ox, at.oy)));
  msg(`Projet ramené à ${c.W}×${c.H} avec ce cadrage (Annuler pour revenir).`, 'ok');
}));
/* ═══ Demarrage ═════════════════════════════════════════════════════════ */
majSortiesCurseurs();
rendreDalles();
rendreEditeur();
$('bAnnuler').disabled = $('bRetablir').disabled = true; majZoneUI();
ouvrirEspace(lire('studio-espace', 'studio'));
sur(chargerConfig)();
sur(chargerDalles)();
if(espaceActif !== 'biblio') sur(chargerBiblio)();   // sinon deja charge par ouvrirSource
setInterval(sonde, 2000);
sonde();
