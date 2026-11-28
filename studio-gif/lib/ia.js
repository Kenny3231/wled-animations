/* ═══════════════════════════════════════════════════════════════════════
   ia.js — aide a la retouche : Claude (plan d'operations), Gemini (pixels)
   Realise par domo-lab31 - Kenny3231
   Appele par server.js, routes /api/ia/claude et /api/ia/gemini.

   Claude ne renvoie que du texte : il regarde l'image et la consigne et
   repond par un plan d'operations deterministes (public/ops.js ->
   appliquerPlan), que la page previsualise avant de l'accepter.
   Gemini (modele image) fabrique les pixels nouveaux : retouche d'une
   image, ou prolongement des bords quand le format de la dalle change.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

/* ═══ CLAUDE ══════════════════════════════════════════════════════════ */
const ENTIER = { type: 'integer' }, NB = { type: 'number' };
const RGB = { type: 'array', items: ENTIER, description: '[r, g, b], 0..255' };
const IMAGES = { type: 'array', items: ENTIER, description: 'indices des images visees (0 = premiere) ; vide = toutes' };
const op = (nom, description, props) => ({ type: 'object', description, additionalProperties: false,
  properties: { op: { type: 'string', enum: [nom] }, ...props }, required: ['op', ...Object.keys(props)] });

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['explication', 'operations'],
  properties: {
    explication: { type: 'string', description: 'ce que fait le plan, en une ou deux phrases, en francais' },
    operations: { type: 'array', items: { anyOf: [
      op('ajuster', 'couleurs : luminosite, contraste, saturation -1..1 (0 = neutre), teinte en degres (0 = neutre), gamma 0.2..5 (1 = neutre)',
        { images: IMAGES, luminosite: NB, contraste: NB, saturation: NB, teinte: NB, gamma: NB }),
      op('recolorer', 'remplace une couleur par une autre ; tolerance = distance RGB 0..441 (40 = proche)',
        { images: IMAGES, de: RGB, vers: RGB, tolerance: NB }),
      op('retourner', 'miroir horizontal (h) ou vertical (v)', { images: IMAGES, axe: { type: 'string', enum: ['h', 'v'] } }),
      op('recadrer', 'garde le rectangle x, y, w, h (pixels de l\'image) sur toutes les images', { x: ENTIER, y: ENTIER, w: ENTIER, h: ENTIER }),
      op('supprimer', 'supprime les images listees', { images: IMAGES }),
      op('garder', 'ne garde que les images debut..fin incluses', { debut: ENTIER, fin: ENTIER }),
      op('vitesse', 'multiplie la vitesse (2 = deux fois plus vite)', { facteur: NB }),
      op('inverser', 'joue l\'animation a l\'envers', {}),
      op('allerRetour', 'ajoute le retour pour une boucle sans saut', {})
    ] } }
  }
};

const SYSTEME = `Tu aides a retoucher des GIF pour des matrices LED (dalles de 32x8 a 256x64 pixels, ou carrees comme 128x128).
Tu recois l'image courante du GIF, sa taille, le nombre d'images et la consigne de l'utilisateur.
Tu ne dessines pas : tu reponds par un plan d'operations que l'outil applique, dans l'ordre.
Coordonnees en pixels de la taille d'origine annoncee, origine en haut a gauche. Indices d'images a partir de 0.
Si la consigne demande d'ajouter ou d'inventer du contenu (objet, texte, decor), aucune operation ne le permet :
dis-le dans l'explication et propose d'utiliser Gemini, avec une liste d'operations vide ou limitee a ce qui est faisable.
Sur une dalle LED, le noir est eteint : privilegie des couleurs franches et un bon contraste.`;

/** Champs numeriques bornes : le plan vient d'un modele, il est verifie comme une entree. */
function nettoyerPlan(plan, n){
  const borne = (v, a, b, d) => Number.isFinite(+v) ? Math.min(b, Math.max(a, +v)) : d;
  const rgb = c => Array.isArray(c) && c.length === 3 ? c.map(v => borne(v, 0, 255, 0) | 0) : [0, 0, 0];
  const images = l => Array.isArray(l) ? [...new Set(l.map(v => v | 0).filter(i => i >= 0 && i < n))] : [];
  const operations = (Array.isArray(plan.operations) ? plan.operations : []).slice(0, 30).map(o => {
    switch(o && o.op){
      case 'ajuster': return { op: 'ajuster', images: images(o.images), luminosite: borne(o.luminosite, -1, 1, 0), contraste: borne(o.contraste, -1, 1, 0),
        saturation: borne(o.saturation, -1, 1, 0), teinte: borne(o.teinte, -360, 360, 0), gamma: borne(o.gamma, 0.2, 5, 1) };
      case 'recolorer': return { op: 'recolorer', images: images(o.images), de: rgb(o.de), vers: rgb(o.vers), tolerance: borne(o.tolerance, 0, 441, 40) };
      case 'retourner': return { op: 'retourner', images: images(o.images), axe: o.axe === 'v' ? 'v' : 'h' };
      case 'recadrer': return { op: 'recadrer', x: borne(o.x, 0, 4096, 0) | 0, y: borne(o.y, 0, 4096, 0) | 0, w: borne(o.w, 1, 4096, 1) | 0, h: borne(o.h, 1, 4096, 1) | 0 };
      case 'supprimer': return { op: 'supprimer', images: images(o.images) };
      case 'garder': return { op: 'garder', debut: borne(o.debut, 0, n - 1, 0) | 0, fin: borne(o.fin, 0, n - 1, n - 1) | 0 };
      case 'vitesse': return { op: 'vitesse', facteur: borne(o.facteur, 0.05, 20, 1) };
      case 'inverser': case 'allerRetour': return { op: o.op };
      default: return null;
    }
  }).filter(Boolean);
  return { explication: String(plan.explication || '').slice(0, 2000), operations };
}

async function claude(cle, modele, o){
  if(!cle) throw new Error('cle Anthropic absente (Reglages)');
  const png = base64Png(o.image);
  const n = Math.max(1, o.n | 0);
  const Anthropic = require('@anthropic-ai/sdk');      // ici : les tests du depot chargent ce module sans le SDK
  const client = new Anthropic({ apiKey: cle });
  let rep;
  try {
    rep = await client.beta.messages.create({
      model: modele, max_tokens: 16000,
      // Un refus des classifieurs est rejoue cote serveur sur le modele de repli recommande.
      betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEME,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } },
        // La page agrandit les petites images pour qu'elles soient lisibles : les coordonnees restent celles d'origine.
        { type: 'text', text: `Image d'origine ${o.w | 0}x${o.h | 0} pixels, ${n} image(s) dans l'animation. L'image jointe peut etre agrandie pour la lisibilite : donne toujours x, y, w, h dans la taille d'origine ${o.w | 0}x${o.h | 0}.\nConsigne : ${String(o.consigne || '').slice(0, 2000)}` }
      ] }]
    });
  } catch(e){
    if(e instanceof Anthropic.AuthenticationError) throw new Error('cle Anthropic refusee');
    if(e instanceof Anthropic.RateLimitError) throw new Error('Claude : trop de requetes, reessayer dans un instant');
    if(e instanceof Anthropic.APIError) throw new Error(`Claude : ${e.status || ''} ${e.message}`.trim());
    throw e;
  }
  if(rep.stop_reason === 'refusal') throw new Error('Claude a refuse cette demande');
  const texte = rep.content.filter(b => b.type === 'text').map(b => b.text).join('');
  let plan;
  try { plan = JSON.parse(texte); } catch(e){ throw new Error('reponse de Claude illisible' + (rep.stop_reason === 'max_tokens' ? ' (coupee)' : '')); }
  return nettoyerPlan(plan, n);
}

/* ═══ GEMINI ══════════════════════════════════════════════════════════
   API REST generateContent ; le modele reste reglable (GEMINI_MODEL),
   les noms changent souvent. Le format demande est le plus proche de la
   dalle parmi ceux du modele ; la page recadre ensuite.               */
const FORMATS = ['1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9'];
function formatProche(ratio){
  const r = Number(ratio) > 0 ? Math.log(Number(ratio)) : 0;
  return FORMATS.reduce((best, f) => {
    const [a, b] = f.split(':').map(Number), d = Math.abs(Math.log(a / b) - r);
    return d < best.d ? { f, d } : best;
  }, { f: '1:1', d: Infinity }).f;
}

async function gemini(cle, modele, o){
  if(!cle) throw new Error('cle Gemini absente (Reglages)');
  if(!/^[\w.-]{1,80}$/.test(modele)) throw new Error('nom de modele Gemini invalide');
  const png = base64Png(o.image);
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modele}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cle },
    signal: AbortSignal.timeout(180000),
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [
        { text: String(o.consigne || '').slice(0, 2000) + '\nImage destinee a une matrice LED basse resolution : contours nets, couleurs franches, fond noir si vide.' },
        { inline_data: { mime_type: 'image/png', data: png } }
      ] }],
      generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: formatProche(o.ratio) } }
    })
  });
  const j = await r.json().catch(() => ({}));
  if(!r.ok) throw new Error('Gemini : ' + ((j.error && j.error.message) || 'erreur ' + r.status).slice(0, 300));
  const parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
  const img = parts.map(p => p.inlineData || p.inline_data).find(Boolean);
  const texte = parts.filter(p => p.text).map(p => p.text).join(' ').slice(0, 1000);
  if(!img) throw new Error('Gemini n\'a pas renvoye d\'image' + (texte ? ' : ' + texte.slice(0, 200) : ''));
  return { image: `data:${img.mimeType || img.mime_type || 'image/png'};base64,${img.data}`, texte };
}

function base64Png(url){
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(url || ''));
  if(!m) throw new Error('image PNG attendue (data URL)');
  if(m[1].length > 15e6) throw new Error('image trop grande');
  return m[1];
}

module.exports = { claude, gemini, nettoyerPlan, formatProche, SCHEMA };
