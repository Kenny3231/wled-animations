/* ═══════════════════════════════════════════════════════════════════════
   wled-animations.js — bibliotheque d'animations pour dalle WLED 128x64
   Realise par domo-lab31 - Kenny3231

   Buffer 128x64 en Float32 (R,G,B par pixel, index = (y*128+x)*3).
   Meme contrat que le pack 32x8 : chaque animation expose
   render(buf, t, dt, state, opts), du calcul pur, aucune E/S.

   Ce pack n'est pas un agrandissement du 32x8 : 8192 LEDs permettent du
   vrai dessin. Le moteur apporte donc, en plus des polices pixel :
     - une police vectorielle lissee, a toute taille (vtext)
     - des formes anti-crenelees : segments, polygones, disques, anneaux,
       arcs, rectangles arrondis, ellipses
     - du bruit de valeur periodique (boucles GIF exactes), un bloom
   Toutes les animations declarent un `clip` ; celles faites avec P()
   bouclent exactement (tout derive de p = t % C, aleatoire par rnd()).
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const W = 128, H = 64;
const TAU = 6.283185307179586;

const clamp = (v,a,b) => v<a?a:(v>b?b:v);
const lerp  = (a,b,t) => a+(b-a)*t;
const mix   = (c1,c2,t) => [lerp(c1[0],c2[0],t), lerp(c1[1],c2[1],t), lerp(c1[2],c2[2],t)];
const scale = (c,k) => [c[0]*k, c[1]*k, c[2]*k];
const smooth = (a,b,v) => { const t=clamp((v-a)/(b-a),0,1); return t*t*(3-2*t); };
const easeOut   = q => 1-Math.pow(1-clamp(q,0,1),3);
const easeIn    = q => Math.pow(clamp(q,0,1),3);
const easeInOut = q => { q=clamp(q,0,1); return q<.5 ? 4*q*q*q : 1-Math.pow(-2*q+2,3)/2; };
/** Bosse 0 -> 1 -> 0 sur [a,b], avec montee et descente de duree f. */
const fenetre = (p,a,b,f) => clamp(Math.min((p-a)/f, (b-p)/f), 0, 1);

function newBuf(){ return new Float32Array(W*H*3); }

function clear(b, r=0, g=0, bl=0){
  for(let i=0;i<b.length;i+=3){ b[i]=r; b[i+1]=g; b[i+2]=bl; }
}
function setPx(b,x,y,r,g,bl,a=1){
  x=Math.round(x); y=Math.round(y);
  if(x<0||x>=W||y<0||y>=H||a<=0) return;
  const i=(y*W+x)*3;
  if(a>=1){ b[i]=r; b[i+1]=g; b[i+2]=bl; }
  else{ b[i]+=(r-b[i])*a; b[i+1]+=(g-b[i+1])*a; b[i+2]+=(bl-b[i+2])*a; }
}
function addPx(b,x,y,r,g,bl,k=1){
  x=Math.round(x); y=Math.round(y);
  if(x<0||x>=W||y<0||y>=H||k<=0) return;
  const i=(y*W+x)*3;
  b[i]+=r*k; b[i+1]+=g*k; b[i+2]+=bl*k;
}
/** Pose ou ajoute selon `add` : la brique commune de toutes les formes. */
function putPx(b,x,y,col,a,add){
  if(add) addPx(b,x,y,col[0],col[1],col[2],a);
  else    setPx(b,x,y,col[0],col[1],col[2],a);
}
/** Voile de fondu (0 = noir, 1 = intact) sur toute la dalle. */
function voile(b,k){ if(k<1) for(let i=0;i<b.length;i++) b[i]*=Math.max(0,k); }

/** Remplit la dalle pixel par pixel : fn(x,y) -> [r,g,b]. */
function fill(b, fn){
  for(let y=0;y<H;y++) for(let x=0;x<W;x++){
    const c=fn(x,y), i=(y*W+x)*3;
    b[i]=c[0]; b[i+1]=c[1]; b[i+2]=c[2];
  }
}
/** Degrade vertical de c0 (haut) a c1 (bas). */
function vgrad(b, c0, c1){
  for(let y=0;y<H;y++){
    const c=mix(c0,c1,y/(H-1));
    for(let x=0;x<W;x++){ const i=(y*W+x)*3; b[i]=c[0]; b[i+1]=c[1]; b[i+2]=c[2]; }
  }
}

/* ═══ HASARD ET OSCILLATEURS ═════════════════════════════════════════ */

/** Pseudo-aleatoire deterministe dans [0,1) a partir de deux entiers. */
function rnd(a,b){
  let n=((a|0)*374761393+(b|0)*668265263)|0;
  n=Math.imul(n^(n>>>13),1274126177);
  return ((n^(n>>>16))>>>0)/4294967296;
}
/* Oscillateur cale sur le cycle : exactement `n` periodes par cycle `C`.
   sin(t*3) aurait une periode sans rapport avec le cycle et le GIF
   sauterait au raccord ; osc() garde tout periodique sur C. */
function osc(t, C, n){ return Math.sin((t % C) / C * TAU * n); }
/** Phase 0..1 d'un motif de periode ~per, repete un nombre entier de fois par cycle. */
function cyc(p,C,per){ const n=Math.max(1,Math.round(C/per)); return (p/C*n)%1; }
/** Duree arrondie au 0,2 s : un nombre entier d'images a 20, 25 et 50 fps. */
const q02 = s => Math.max(0.2,Math.round(s*5)/5);

/** Teinte -> RGB 0-255. h, s, v dans 0..1. */
function hsv(h, s, v){
  h = ((h % 1) + 1) % 1;
  const i = Math.floor(h * 6), f = h * 6 - i;
  const p = v * (1 - s), q = v * (1 - f * s), u = v * (1 - (1 - f) * s);
  let r, g, b;
  switch(i % 6){
    case 0: r=v; g=u; b=p; break;
    case 1: r=q; g=v; b=p; break;
    case 2: r=p; g=v; b=u; break;
    case 3: r=p; g=q; b=v; break;
    case 4: r=u; g=p; b=v; break;
    default:r=v; g=p; b=q;
  }
  return [r*255, g*255, b*255];
}
const hex = c => '#'+c.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('');
const sansAccents = s => s.normalize('NFD').replace(/[̀-ͯ]/g,'');

/* ═══ BRUIT DE VALEUR ════════════════════════════════════════════════
   noise3(x,y,z,pz) est periodique en z de periode pz (entier) : avec
   z = p/C*pz, une flamme ou un plasma bouclent exactement sur C.        */
const fade5 = t => t*t*t*(t*(t*6-15)+10);
function lat(x,y,z,s){ return rnd(x*7919 + z*104729 + s, y*15485863 + z*31337); }
function noise3(x, y, z, pz, s=0){
  const xi=Math.floor(x), yi=Math.floor(y), zi=Math.floor(z);
  const fx=fade5(x-xi), fy=fade5(y-yi), fz=fade5(z-zi);
  const P=pz|0, z0=P>0?((zi%P)+P)%P:zi, z1=P>0?(z0+1)%P:zi+1;
  const a=lerp(lerp(lat(xi,yi,z0,s),lat(xi+1,yi,z0,s),fx), lerp(lat(xi,yi+1,z0,s),lat(xi+1,yi+1,z0,s),fx), fy);
  const c=lerp(lerp(lat(xi,yi,z1,s),lat(xi+1,yi,z1,s),fx), lerp(lat(xi,yi+1,z1,s),lat(xi+1,yi+1,z1,s),fx), fy);
  return lerp(a,c,fz);
}
function noise2(x, y, s=0){ return noise3(x, y, 0, 0, s); }
/** Somme de `oct` octaves, dans [0,1). La periode en z double avec l'octave. */
function fbm3(x, y, z, pz, oct=3, s=0){
  let v=0, a=0.5, n=0, f=1;
  for(let o=0;o<oct;o++){ v+=a*noise3(x*f, y*f, z*f, pz*f, s+o*101); n+=a; a*=0.5; f*=2; }
  return v/n;
}

/* ═══ POLICES PIXEL (petits textes nets) ═════════════════════════════ */
const F3 = {
 'A':['010','101','111','101','101'], 'B':['110','101','110','101','110'],
 'C':['011','100','100','100','011'], 'D':['110','101','101','101','110'],
 'E':['111','100','110','100','111'], 'F':['111','100','110','100','100'],
 'G':['011','100','101','101','011'], 'H':['101','101','111','101','101'],
 'I':['111','010','010','010','111'], 'J':['001','001','001','101','010'],
 'K':['101','101','110','101','101'], 'L':['100','100','100','100','111'],
 'M':['101','111','111','101','101'], 'N':['101','111','111','111','101'],
 'O':['010','101','101','101','010'], 'P':['110','101','110','100','100'],
 'Q':['010','101','101','011','001'], 'R':['110','101','110','101','101'],
 'S':['011','100','010','001','110'], 'T':['111','010','010','010','010'],
 'U':['101','101','101','101','111'], 'V':['101','101','101','101','010'],
 'W':['101','101','111','111','101'], 'X':['101','101','010','101','101'],
 'Y':['101','101','010','010','010'], 'Z':['111','001','010','100','111'],
 '0':['111','101','101','101','111'], '1':['010','110','010','010','111'],
 '2':['110','001','010','100','111'], '3':['110','001','010','001','110'],
 '4':['101','101','111','001','001'], '5':['111','100','110','001','110'],
 '6':['011','100','110','101','010'], '7':['111','001','010','010','010'],
 '8':['010','101','010','101','010'], '9':['010','101','011','001','110'],
 ' ':['000','000','000','000','000'], '-':['000','000','111','000','000'],
 '.':['000','000','000','000','010'], '!':['010','010','010','000','010'],
 ':':['000','010','000','010','000'], '#':['101','111','101','111','101'],
 '+':['000','010','111','010','000'], '/':['001','001','010','100','100'],
 '%':['101','001','010','100','101'], '?':['110','001','010','000','010'],
 "'":['010','010','000','000','000'], ',':['000','000','000','010','100'],
 '°':['010','101','010','000','000'], '=':['000','111','000','111','000'],
};
const F7 = {
 '0':['01110','10001','10011','10101','11001','10001','01110'],
 '1':['00100','01100','00100','00100','00100','00100','01110'],
 '2':['01110','10001','00001','00010','00100','01000','11111'],
 '3':['11111','00010','00100','00010','00001','10001','01110'],
 '4':['00010','00110','01010','10010','11111','00010','00010'],
 '5':['11111','10000','11110','00001','00001','10001','01110'],
 '6':['00110','01000','10000','11110','10001','10001','01110'],
 '7':['11111','00001','00010','00100','01000','01000','01000'],
 '8':['01110','10001','10001','01110','10001','10001','01110'],
 '9':['01110','10001','10001','01111','00001','00010','01100'],
 'A':['01110','10001','10001','11111','10001','10001','10001'],
 'B':['11110','10001','10001','11110','10001','10001','11110'],
 'C':['01110','10001','10000','10000','10000','10001','01110'],
 'D':['11110','10001','10001','10001','10001','10001','11110'],
 'E':['11111','10000','10000','11110','10000','10000','11111'],
 'F':['11111','10000','10000','11110','10000','10000','10000'],
 'G':['01110','10001','10000','10111','10001','10001','01111'],
 'H':['10001','10001','10001','11111','10001','10001','10001'],
 'I':['01110','00100','00100','00100','00100','00100','01110'],
 'J':['00111','00010','00010','00010','00010','10010','01100'],
 'K':['10001','10010','10100','11000','10100','10010','10001'],
 'L':['10000','10000','10000','10000','10000','10000','11111'],
 'M':['10001','11011','10101','10101','10001','10001','10001'],
 'N':['10001','10001','11001','10101','10011','10001','10001'],
 'O':['01110','10001','10001','10001','10001','10001','01110'],
 'P':['11110','10001','10001','11110','10000','10000','10000'],
 'Q':['01110','10001','10001','10001','10101','10010','01101'],
 'R':['11110','10001','10001','11110','10100','10010','10001'],
 'S':['01111','10000','10000','01110','00001','00001','11110'],
 'T':['11111','00100','00100','00100','00100','00100','00100'],
 'U':['10001','10001','10001','10001','10001','10001','01110'],
 'V':['10001','10001','10001','10001','10001','01010','00100'],
 'W':['10001','10001','10001','10101','10101','10101','01010'],
 'X':['10001','10001','01010','00100','01010','10001','10001'],
 'Y':['10001','10001','01010','00100','00100','00100','00100'],
 'Z':['11111','00001','00010','00100','01000','10000','11111'],
 'É':['00010','11111','10000','11110','10000','10000','11111'],
 '!':['00100','00100','00100','00100','00100','00000','00100'],
 '.':['00000','00000','00000','00000','00000','01100','01100'],
 ':':['00000','01100','01100','00000','01100','01100','00000'],
 '-':['00000','00000','00000','11111','00000','00000','00000'],
 '+':['00000','00100','00100','11111','00100','00100','00000'],
 '/':['00001','00010','00010','00100','01000','01000','10000'],
 '#':['01010','11111','01010','01010','01010','11111','01010'],
 '%':['11001','11010','00010','00100','01000','01011','10011'],
 '?':['01110','10001','00001','00110','00100','00000','00100'],
 "'":['00100','00100','00000','00000','00000','00000','00000'],
 ' ':['00000','00000','00000','00000','00000','00000','00000'],
};

/** Largeur d'un texte en police 3x5 (espace final compris), a l'echelle sc. */
const tw3 = (s, sc=1) => String(s).length*4*sc;
/** Largeur d'encre d'un texte en police 5x7, a l'echelle sc. */
const tw7 = (s, sc=1) => (String(s).length*6-1)*sc;

/* Texte pixel. o : { s echelle entiere, a alpha, add, x0, x1 (decoupe) }.
   `col` est une couleur ou une fonction (x,y) -> couleur. Renvoie le x de fin. */
function textPix(b, font, gw, gh, adv, str, x, y, col, o){
  const s=o.s||1, a=o.a==null?1:o.a, x0=o.x0==null?0:o.x0, x1=o.x1==null?W-1:o.x1;
  const fn=typeof col==='function';
  let cx=Math.round(x); y=Math.round(y);
  for(const ch of String(str).toUpperCase()){
    const g=font[ch] || font[sansAccents(ch)] || font[' '];
    if(cx+gw*s>=x0 && cx<=x1) for(let r=0;r<gh;r++) for(let c=0;c<gw;c++){
      if(g[r][c]!=='1') continue;
      for(let dy=0;dy<s;dy++) for(let dx=0;dx<s;dx++){
        const px=cx+c*s+dx, py=y+r*s+dy;
        if(px<x0||px>x1) continue;
        putPx(b,px,py,fn?col(px,py):col,a,o.add);
      }
    }
    cx+=adv*s;
  }
  return cx;
}
function text3(b, str, x, y, col, o={}){ return textPix(b,F3,3,5,4,str,x,y,col,o); }
function text7(b, str, x, y, col, o={}){ return textPix(b,F7,5,7,6,str,x,y,col,o); }

/** Pixels allumes d'un texte (pour halos et effets), police 3x5 ou 5x7. */
function cellsOf(font, gw, gh, adv, str, x, y, sc){
  const out=[]; let cx=Math.round(x); y=Math.round(y); sc=sc||1;
  for(const ch of String(str).toUpperCase()){
    const g=font[ch] || font[sansAccents(ch)] || font[' '];
    for(let r=0;r<gh;r++) for(let c=0;c<gw;c++) if(g[r][c]==='1')
      for(let dy=0;dy<sc;dy++) for(let dx=0;dx<sc;dx++) out.push([cx+c*sc+dx, y+r*sc+dy]);
    cx+=adv*sc;
  }
  return out;
}
const cells3 = (s,x,y,sc) => cellsOf(F3,3,5,4,s,x,y,sc);
const cells7 = (s,x,y,sc) => cellsOf(F7,5,7,6,s,x,y,sc);

/** Halo autour d'une liste de pixels [x,y]. */
function haloOf(b, cells, col, k){
  for(const [x,y] of cells){
    addPx(b,x-1,y,col[0],col[1],col[2],k); addPx(b,x+1,y,col[0],col[1],col[2],k);
    addPx(b,x,y-1,col[0],col[1],col[2],k); addPx(b,x,y+1,col[0],col[1],col[2],k);
  }
}

/** Sprite en chaines : une lettre par pixel, `pal` lettre -> couleur, echelle s. */
function sprite(b, rows, x0, y0, pal, a=1, s=1){
  x0=Math.round(x0); y0=Math.round(y0);
  for(let r=0;r<rows.length;r++){
    const row=rows[r];
    for(let c=0;c<row.length;c++){
      const col=pal[row[c]];
      if(!col) continue;
      for(let dy=0;dy<s;dy++) for(let dx=0;dx<s;dx++)
        setPx(b, x0+c*s+dx, y0+r*s+dy, col[0],col[1],col[2], a);
    }
  }
}

/* ═══ POLICE VECTORIELLE ═════════════════════════════════════════════
   Chaque glyphe est un jeu de traits sur une grille de 4 de large et 6 de
   haut (hauteur des capitales), y vers le bas. Les traits sont rendus en
   segments epais anti-crenelés : le texte est lisse a toutes les tailles,
   de 7 a 60 pixels. « w2| » en tete change la largeur du glyphe.        */
const VF = {
 'A':'0,6 2,0 4,6|0.75,4 3.25,4',
 'B':'0,6 0,0 2.7,0 3.5,0.4 3.8,1.1 3.8,1.9 3.5,2.6 2.7,3 0,3|2.7,3 3.6,3.4 4,4.2 4,4.9 3.6,5.6 2.8,6 0,6',
 'C':'4,1 3.4,0.25 2.4,0 1.6,0 0.6,0.4 0.1,1.4 0,3 0.1,4.6 0.6,5.6 1.6,6 2.4,6 3.4,5.75 4,5',
 'D':'0,0 0,6 2,6 3.2,5.6 3.8,4.6 4,3 3.8,1.4 3.2,0.4 2,0 0,0',
 'E':'4,0 0,0 0,6 4,6|0,3 3,3',
 'F':'4,0 0,0 0,6|0,3 3,3',
 'G':'4,1 3.4,0.25 2.4,0 1.6,0 0.6,0.4 0.1,1.4 0,3 0.1,4.6 0.6,5.6 1.6,6 2.6,6 3.5,5.7 4,5 4,3.4 2.4,3.4',
 'H':'0,0 0,6|4,0 4,6|0,3 4,3',
 'I':'w2|0,0 2,0|1,0 1,6|0,6 2,6',
 'J':'4,0 4,4.6 3.6,5.6 2.6,6 1.4,6 0.4,5.6 0,4.6',
 'K':'0,0 0,6|4,0 0,3.8|1.3,2.7 4,6',
 'L':'0,0 0,6 4,6',
 'M':'w4.6|0,6 0,0 2.3,3.8 4.6,0 4.6,6',
 'N':'0,6 0,0 4,6 4,0',
 'O':'2,0 1,0.3 0.3,1.2 0,3 0.3,4.8 1,5.7 2,6 3,5.7 3.7,4.8 4,3 3.7,1.2 3,0.3 2,0',
 'P':'0,6 0,0 2.8,0 3.6,0.4 4,1.2 4,2.2 3.6,3 2.8,3.4 0,3.4',
 'Q':'2,0 1,0.3 0.3,1.2 0,3 0.3,4.8 1,5.7 2,6 3,5.7 3.7,4.8 4,3 3.7,1.2 3,0.3 2,0|2.5,4.4 4.1,6.3',
 'R':'0,6 0,0 2.8,0 3.6,0.4 4,1.2 4,2.1 3.6,2.9 2.8,3.3 0,3.3|2.2,3.3 4,6',
 'S':'4,1 3.4,0.25 2.4,0 1.6,0 0.6,0.3 0.1,1 0.1,1.9 0.6,2.6 1.6,3 2.4,3 3.4,3.4 3.9,4.1 3.9,5 3.4,5.7 2.4,6 1.6,6 0.6,5.75 0,5',
 'T':'0,0 4,0|2,0 2,6',
 'U':'0,0 0,4.4 0.4,5.5 1.2,6 2.8,6 3.6,5.5 4,4.4 4,0',
 'V':'0,0 2,6 4,0',
 'W':'w4.8|0,0 1.1,6 2.4,2 3.7,6 4.8,0',
 'X':'0,0 4,6|4,0 0,6',
 'Y':'0,0 2,3 4,0|2,3 2,6',
 'Z':'0,0 4,0 0,6 4,6',
 '0':'2,0 0.9,0.35 0.2,1.4 0,3 0.2,4.6 0.9,5.65 2,6 3.1,5.65 3.8,4.6 4,3 3.8,1.4 3.1,0.35 2,0',
 '1':'0.8,1.2 2.4,0 2.4,6|0.8,6 4,6',
 '2':'0.1,1.2 0.6,0.4 1.6,0 2.6,0 3.5,0.4 3.9,1.2 3.9,2 3.4,2.9 0,6 4,6',
 '3':'0.2,0.8 1,0.1 2.6,0 3.5,0.4 3.9,1.1 3.9,1.9 3.4,2.6 2.4,2.9 1.4,2.9|2.4,2.9 3.5,3.3 4,4.1 4,5 3.5,5.7 2.6,6 1.2,6 0.4,5.6 0,5',
 '4':'3,6 3,0 0,4.2 4,4.2',
 '5':'3.8,0 0.4,0 0.1,2.8 1.2,2.4 2.4,2.4 3.4,2.8 4,3.7 4,4.9 3.5,5.7 2.5,6 1.3,6 0.4,5.6 0,5',
 '6':'3.6,0.4 2.6,0 1.6,0 0.7,0.5 0.2,1.5 0,3 0,4.5 0.4,5.5 1.3,6 2.7,6 3.6,5.5 4,4.6 4,3.8 3.6,2.9 2.7,2.5 1.3,2.5 0.4,2.9 0,3.6',
 '7':'0,0 4,0 1.6,6',
 '8':'2,2.9 0.9,2.6 0.3,2 0.3,1 0.9,0.25 2,0 3.1,0.25 3.7,1 3.7,2 3.1,2.6 2,2.9 0.8,3.3 0.1,4.1 0.1,5 0.7,5.7 2,6 3.3,5.7 3.9,5 3.9,4.1 3.2,3.3 2,2.9',
 '9':'4,2.4 3.6,3.1 2.7,3.5 1.3,3.5 0.4,3.1 0,2.2 0,1.4 0.4,0.5 1.3,0 2.7,0 3.6,0.5 4,1.5 4,3 3.8,4.5 3.3,5.5 2.4,6 1.4,6 0.4,5.6',
 ' ':'w2.4|',
 '.':'w0.6|0.3,5.7 0.3,6',
 ',':'w0.8|0.5,5.5 0.5,6 0,7',
 '!':'w0.6|0.3,0 0.3,4|0.3,5.8 0.3,6',
 '?':'0.2,1 0.8,0.2 2,0 3.2,0.2 3.8,1 3.8,1.9 3.2,2.7 2,3.3 2,4.2|2,5.8 2,6',
 ':':'w0.6|0.3,1.7 0.3,1.9|0.3,5.7 0.3,5.9',
 '-':'w3|0.2,3.2 2.8,3.2',
 '+':'0.4,3 3.6,3|2,1.4 2,4.6',
 '/':'4,0 0,6',
 "'":'w0.6|0.3,0 0.3,1.6',
 '#':'1.4,0.4 0.8,5.6|3.4,0.4 2.8,5.6|0,2 4,2|0,4 4,4',
 '%':'4,0.2 0,5.8|0.9,0.4 0.9,1.4|3.1,4.6 3.1,5.6',
 '(':'w1.8|1.8,0 0.6,1.2 0,3 0.6,4.8 1.8,6',
 ')':'w1.8|0,0 1.2,1.2 1.8,3 1.2,4.8 0,6',
 '°':'w1.6|0.8,0 1.6,0.8 0.8,1.6 0,0.8 0.8,0',
 '*':'2,1 2,5|0.3,2 3.7,4|3.7,2 0.3,4',
 '<':'4,0.8 0,3 4,5.2',
 '>':'0,0.8 4,3 0,5.2',
 '=':'0.4,2.2 3.6,2.2|0.4,3.8 3.6,3.8',
 '_':'0,6 4,6',
 '&':'4,6 0.6,2 0.6,0.9 1.4,0 2.4,0 3,0.8 2.8,1.8 0.4,3.6 0,4.6 0.6,5.7 1.8,6 3,5.4 4,3.8',
};
/* Accents (marque combinante NFD) : traits ajoutes au-dessus ou au-dessous. */
const VACC = { '́':'1.6,-0.6 2.8,-1.7', '̀':'1.2,-1.7 2.4,-0.6',
  '̂':'1,-0.7 2,-1.7 3,-0.7', '̈':'1.2,-1.1 1.2,-0.9|2.8,-1.1 2.8,-0.9', '̧':'2,6 2.2,6.9 1.3,7.4' };
const VCACHE = {};
function vglyph(ch){
  if(VCACHE[ch]) return VCACHE[ch];
  const d=ch.normalize('NFD'), base=d[0], marks=d.slice(1);
  let src=VF[base]; if(src==null) src=VF[' '];
  let w=4;
  const m=/^w([\d.]+)\|/.exec(src);
  if(m){ w=parseFloat(m[1]); src=src.slice(m[0].length); }
  const strokes=[];
  const parse=s=>{ for(const st of s.split('|')){ const pts=st.trim().split(/\s+/).filter(Boolean).map(p=>p.split(',').map(Number));
    if(pts.length) strokes.push(pts.length===1?[pts[0],pts[0]]:pts); } };
  if(src) parse(src);
  for(const k of marks) if(VACC[k]) parse(VACC[k]);
  return (VCACHE[ch]={w,strokes});
}
/** Largeur d'un texte vectoriel de hauteur `size` (pixels). Memes options que vtext. */
function vtextW(str, size, o={}){
  const u=size/6, sp=o.sp==null?1.4:o.sp;
  let w=0, n=0;
  for(const ch of String(str).toUpperCase()){ w+=vglyph(ch).w+sp; n++; }
  return n ? (w-sp)*u + Math.max(1,size*0.16) : 0;
}
/* Texte vectoriel lisse. (x,y) = coin haut-gauche des capitales, `size` =
   hauteur des capitales en pixels.
   o : { th epaisseur du trait (defaut size*0.16), a, add, slant (italique,
         0.2 = penche de 20 %), sp interlettre, x0/x1/y0/y1 decoupe }
   `col` est une couleur ou une fonction (x,y) -> couleur. Renvoie x de fin. */
function vtext(b, str, x, y, size, col, o={}){
  const u=size/6, th=o.th==null?Math.max(1,size*0.16):o.th, r=th/2;
  const sp=o.sp==null?1.4:o.sp, sl=o.slant||0, a=o.a==null?1:o.a;
  const cx0=o.x0==null?0:o.x0, cx1=o.x1==null?W-1:o.x1;
  const cy0=Math.max(0,o.y0==null?0:o.y0), cy1=Math.min(H-1,o.y1==null?H-1:o.y1);
  const fn=typeof col==='function';
  const r0=Math.max(1,size*0.16)/2;      // origine fixe : un trait plus epais deborde des deux cotes
  let cx=x+r0;
  for(const ch of String(str).toUpperCase()){
    const g=vglyph(ch);
    const gw=g.w*u;
    if(cx+gw+r+sl*size >= cx0-1 && cx-r <= cx1+1 && g.strokes.length){
      const segs=[];
      let mx0=1e9,my0=1e9,mx1=-1e9,my1=-1e9;
      for(const st of g.strokes){
        for(let i=0;i<st.length-1;i++){
          const ax=cx+st[i][0]*u+sl*(6-st[i][1])*u, ay=y+st[i][1]*u;
          const bx=cx+st[i+1][0]*u+sl*(6-st[i+1][1])*u, by=y+st[i+1][1]*u;
          segs.push(ax,ay,bx,by);
          mx0=Math.min(mx0,ax,bx); mx1=Math.max(mx1,ax,bx); my0=Math.min(my0,ay,by); my1=Math.max(my1,ay,by);
        }
      }
      const X0=Math.max(cx0,0,Math.floor(mx0-r-1)), X1=Math.min(cx1,W-1,Math.ceil(mx1+r+1));
      const Y0=Math.max(cy0,Math.floor(my0-r-1)), Y1=Math.min(cy1,Math.ceil(my1+r+1));
      for(let py=Y0;py<=Y1;py++) for(let px=X0;px<=X1;px++){
        let d=1e9;
        for(let i=0;i<segs.length;i+=4){ const e=segDist(px,py,segs[i],segs[i+1],segs[i+2],segs[i+3]); if(e<d) d=e; }
        const k=clamp(r+0.5-d,0,1);
        if(k>0) putPx(b,px,py,fn?col(px,py):col,k*a,o.add);
      }
    }
    cx+=(g.w+sp)*u;
  }
  return cx-sp*u+r0;
}

/* ═══ FORMES ANTI-CRENELEES ══════════════════════════════════════════ */

/** Distance du point (px,py) au segment [a,b]. */
function segDist(px,py,ax,ay,bx,by){
  const dx=bx-ax, dy=by-ay, l=dx*dx+dy*dy;
  const t=l>0?clamp(((px-ax)*dx+(py-ay)*dy)/l,0,1):0;
  const ex=px-ax-dx*t, ey=py-ay-dy*t;
  return Math.sqrt(ex*ex+ey*ey);
}
/** Segment epais (bouts ronds), largeur w. */
function line(b, x0, y0, x1, y1, w, col, a=1, add=false){
  const r=w/2;
  const X0=Math.max(0,Math.floor(Math.min(x0,x1)-r-1)), X1=Math.min(W-1,Math.ceil(Math.max(x0,x1)+r+1));
  const Y0=Math.max(0,Math.floor(Math.min(y0,y1)-r-1)), Y1=Math.min(H-1,Math.ceil(Math.max(y0,y1)+r+1));
  for(let y=Y0;y<=Y1;y++) for(let x=X0;x<=X1;x++){
    const k=clamp(r+0.5-segDist(x,y,x0,y0,x1,y1),0,1);
    if(k>0) putPx(b,x,y,col,k*a,add);
  }
}
/** Ligne brisee epaisse ; pts = [x0,y0,x1,y1,...]. Joints sans double couche. */
function polyline(b, pts, w, col, a=1, add=false){
  const r=w/2;
  let mx0=1e9,my0=1e9,mx1=-1e9,my1=-1e9;
  for(let i=0;i<pts.length;i+=2){ mx0=Math.min(mx0,pts[i]); mx1=Math.max(mx1,pts[i]); my0=Math.min(my0,pts[i+1]); my1=Math.max(my1,pts[i+1]); }
  const X0=Math.max(0,Math.floor(mx0-r-1)), X1=Math.min(W-1,Math.ceil(mx1+r+1));
  const Y0=Math.max(0,Math.floor(my0-r-1)), Y1=Math.min(H-1,Math.ceil(my1+r+1));
  for(let y=Y0;y<=Y1;y++) for(let x=X0;x<=X1;x++){
    let d=1e9;
    for(let i=0;i<pts.length-2;i+=2){ const e=segDist(x,y,pts[i],pts[i+1],pts[i+2],pts[i+3]); if(e<d) d=e; }
    const k=clamp(r+0.5-d,0,1);
    if(k>0) putPx(b,x,y,col,k*a,add);
  }
}
/** Polygone plein, bords lisses ; pts = [x0,y0,x1,y1,...]. `col` peut etre une fonction (x,y). */
function poly(b, pts, col, a=1, add=false){
  const n=pts.length;
  let mx0=1e9,my0=1e9,mx1=-1e9,my1=-1e9;
  for(let i=0;i<n;i+=2){ mx0=Math.min(mx0,pts[i]); mx1=Math.max(mx1,pts[i]); my0=Math.min(my0,pts[i+1]); my1=Math.max(my1,pts[i+1]); }
  const X0=Math.max(0,Math.floor(mx0-1)), X1=Math.min(W-1,Math.ceil(mx1+1));
  const Y0=Math.max(0,Math.floor(my0-1)), Y1=Math.min(H-1,Math.ceil(my1+1));
  const fn=typeof col==='function';
  for(let y=Y0;y<=Y1;y++) for(let x=X0;x<=X1;x++){
    let ins=false, d=1e9;
    for(let i=0,j=n-2;i<n;j=i,i+=2){
      const xi=pts[i], yi=pts[i+1], xj=pts[j], yj=pts[j+1];
      if((yi>y)!==(yj>y) && x<(xj-xi)*(y-yi)/(yj-yi)+xi) ins=!ins;
      const e=segDist(x,y,xi,yi,xj,yj); if(e<d) d=e;
    }
    const k=ins?clamp(0.5+d,0,1):clamp(0.5-d,0,1);
    if(k>0) putPx(b,x,y,fn?col(x,y):col,k*a,add);
  }
}
/** Disque aux bords adoucis. `col` peut etre une fonction (x,y). */
function disc(b, cx, cy, r, col, a, add){
  const A=a==null?1:a, fn=typeof col==='function';
  const Y0=Math.max(0,Math.floor(cy-r-1)), Y1=Math.min(H-1,Math.ceil(cy+r+1));
  const X0=Math.max(0,Math.floor(cx-r-1)), X1=Math.min(W-1,Math.ceil(cx+r+1));
  for(let y=Y0; y<=Y1; y++) for(let x=X0; x<=X1; x++){
    const k=clamp(r+0.5-Math.hypot(x-cx,y-cy),0,1)*A;
    if(k>0) putPx(b,x,y,fn?col(x,y):col,k,add);
  }
}
/** Anneau de rayon r, demi-epaisseur w, bords adoucis. */
function ring(b, cx, cy, r, w, col, a, add){
  const A=a==null?1:a;
  const Y0=Math.max(0,Math.floor(cy-r-w-1)), Y1=Math.min(H-1,Math.ceil(cy+r+w+1));
  const X0=Math.max(0,Math.floor(cx-r-w-1)), X1=Math.min(W-1,Math.ceil(cx+r+w+1));
  for(let y=Y0; y<=Y1; y++) for(let x=X0; x<=X1; x++){
    const k=clamp(w+0.5-Math.abs(Math.hypot(x-cx,y-cy)-r),0,1)*A;
    if(k>0) putPx(b,x,y,col,k,add);
  }
}
/** Arc d'anneau de a0 a a1 (radians, 0 = a droite, sens horaire a l'ecran), demi-epaisseur w. */
function arc(b, cx, cy, r, w, a0, a1, col, a=1, add=false){
  const span=a1-a0;
  const Y0=Math.max(0,Math.floor(cy-r-w-1)), Y1=Math.min(H-1,Math.ceil(cy+r+w+1));
  const X0=Math.max(0,Math.floor(cx-r-w-1)), X1=Math.min(W-1,Math.ceil(cx+r+w+1));
  for(let y=Y0; y<=Y1; y++) for(let x=X0; x<=X1; x++){
    const d=Math.hypot(x-cx,y-cy);
    let k=clamp(w+0.5-Math.abs(d-r),0,1);
    if(k<=0) continue;
    const an=(((Math.atan2(y-cy,x-cx)-a0)%TAU)+TAU)%TAU;
    if(an>span) k*=clamp(0.5-Math.min(an-span, TAU-an)*d,0,1);   // bouts nets
    if(k>0) putPx(b,x,y,col,k*a,add);
  }
}
/** Ellipse pleine (approximation de distance, suffisante a cette echelle). */
function ellipse(b, cx, cy, rx, ry, col, a=1, add=false){
  const fn=typeof col==='function', m=Math.min(rx,ry), e=1+0.5/m;   // le bord adouci deborde de rx*0.5/m sur le grand axe
  const Y0=Math.max(0,Math.floor(cy-ry*e-1)), Y1=Math.min(H-1,Math.ceil(cy+ry*e+1));
  const X0=Math.max(0,Math.floor(cx-rx*e-1)), X1=Math.min(W-1,Math.ceil(cx+rx*e+1));
  for(let y=Y0; y<=Y1; y++) for(let x=X0; x<=X1; x++){
    const q=Math.hypot((x-cx)/rx,(y-cy)/ry);
    const k=clamp((1-q)*m+0.5,0,1);
    if(k>0) putPx(b,x,y,fn?col(x,y):col,k*a,add);
  }
}
/** Rectangle plein aux bords fractionnaires lisses. */
function rect(b, x, y, w, h, col, a=1, add=false){
  const fn=typeof col==='function';
  const X0=Math.max(0,Math.floor(x)), X1=Math.min(W-1,Math.ceil(x+w)-1);
  const Y0=Math.max(0,Math.floor(y)), Y1=Math.min(H-1,Math.ceil(y+h)-1);
  for(let py=Y0;py<=Y1;py++){
    const ky=clamp(Math.min(py+1,y+h)-Math.max(py,y),0,1);
    for(let px=X0;px<=X1;px++){
      const k=ky*clamp(Math.min(px+1,x+w)-Math.max(px,x),0,1);
      if(k>0) putPx(b,px,py,fn?col(px,py):col,k*a,add);
    }
  }
}
/** Rectangle aux coins arrondis de rayon r ; lineW > 0 ne trace que le contour. */
function rrect(b, x, y, w, h, r, col, a=1, add=false, lineW=0){
  const fn=typeof col==='function';
  const cx=x+w/2-0.5, cy=y+h/2-0.5, hx=w/2-r, hy=h/2-r;
  const X0=Math.max(0,Math.floor(x-1)), X1=Math.min(W-1,Math.ceil(x+w));
  const Y0=Math.max(0,Math.floor(y-1)), Y1=Math.min(H-1,Math.ceil(y+h));
  for(let py=Y0;py<=Y1;py++) for(let px=X0;px<=X1;px++){
    const qx=Math.abs(px-cx)-hx, qy=Math.abs(py-cy)-hy;
    const d=Math.hypot(Math.max(qx,0),Math.max(qy,0))+Math.min(Math.max(qx,qy),0)-r;
    const k=lineW>0 ? clamp(lineW/2+0.5-Math.abs(d+lineW/2),0,1) : clamp(0.5-d,0,1);
    if(k>0) putPx(b,px,py,fn?col(px,py):col,k*a,add);
  }
}
/** Etoile a n branches, rayons r1 (pointes) et r2 (creux), rotation rot. */
function star(b, cx, cy, r1, r2, n, rot, col, a=1, add=false){
  const pts=[];
  for(let i=0;i<n*2;i++){ const an=rot-Math.PI/2+i*Math.PI/n, r=i%2?r2:r1; pts.push(cx+Math.cos(an)*r, cy+Math.sin(an)*r); }
  poly(b,pts,col,a,add);
}
/** Lueur additive gaussienne de rayon caracteristique r, intensite k. */
function glow(b, cx, cy, r, col, k=1){
  const R=r*2.6;
  const Y0=Math.max(0,Math.floor(cy-R)), Y1=Math.min(H-1,Math.ceil(cy+R));
  const X0=Math.max(0,Math.floor(cx-R)), X1=Math.min(W-1,Math.ceil(cx+R));
  const i2=1/(r*r);
  for(let y=Y0;y<=Y1;y++) for(let x=X0;x<=X1;x++){
    const d2=(x-cx)*(x-cx)+(y-cy)*(y-cy);
    const f=Math.exp(-d2*i2)*k;
    if(f>0.004){ const i=(y*W+x)*3; b[i]+=col[0]*f; b[i+1]+=col[1]*f; b[i+2]+=col[2]*f; }
  }
}

/* Bloom : flou des zones vives ajoute par-dessus, comme la diffusion d'une
   vraie dalle. Flou en boite separable, deux passes, cout fixe. */
const BLOOM_A = new Float32Array(W*H*3), BLOOM_B = new Float32Array(W*H*3);
function bloom(b, k=0.5, r=2, seuil=60){
  const A=BLOOM_A, B=BLOOM_B, n=2*r+1, st=W*3;
  for(let i=0;i<b.length;i++){ const v=b[i]-seuil; A[i]=v>0?v:0; }
  for(let y=0;y<H;y++) for(let c=0;c<3;c++){              // horizontal A -> B
    let s=0; const o=y*st+c;
    for(let x=-r;x<=r;x++) s+=A[o+clamp(x,0,W-1)*3];
    for(let x=0;x<W;x++){
      B[o+x*3]=s/n;
      s+=A[o+clamp(x+r+1,0,W-1)*3]-A[o+clamp(x-r,0,W-1)*3];
    }
  }
  for(let x=0;x<W;x++) for(let c=0;c<3;c++){              // vertical B -> A
    let s=0; const o=x*3+c;
    for(let y=-r;y<=r;y++) s+=B[o+clamp(y,0,H-1)*st];
    for(let y=0;y<H;y++){
      A[o+y*st]=s/n;
      s+=B[o+clamp(y+r+1,0,H-1)*st]-B[o+clamp(y-r,0,H-1)*st];
    }
  }
  for(let i=0;i<b.length;i++) b[i]+=A[i]*k;
}

/* ── Defilement de texte ──────────────────────────────────────────────
   Le texte part juste a droite de la zone et sort completement a gauche :
   la distance vaut largeur du texte + largeur de la zone. Passer TOUJOURS
   par ces helpers, jamais par un modulo improvise (texte tronque).
   tW : largeur du texte (tw3, tw7 ou vtextW).                           */
function scrollSpan(tW, x0, x1){ return tW + (x1 - x0 + 1); }
function scrollLoop(tW, x0, x1, t, speed){
  return x1 + 1 - ((t * speed) % scrollSpan(tW, x0, x1));
}
function scrollOnce(tW, x0, x1, q, dur){
  return x1 + 1 - clamp(q / dur, 0, 1) * scrollSpan(tW, x0, x1);
}

/* ═══════════════════════════════════════════════════════════
   LES ANIMATIONS
   Chaque lot ci-dessous est un bloc { } : ses constantes et ses
   fonctions lui restent propres, aucune collision entre lots.
   ═══════════════════════════════════════════════════════════ */

const ANIMS = [];

/** Declaration d'une animation periodique sur C secondes, boucle exacte.
    `extra` complete ou remplace des champs (opt, clip, init...). */
function P(id,name,tag,desc,fx,C,cols,render,extra){
  ANIMS.push(Object.assign({id,name,tag,desc,fx,speed:'Cycle '+String(C).replace('.',',')+' s',cols,render,
              clip:{seconds:C,exact:true}}, extra||{}));
}

/* ═════ REFERENCE — feux de depart, message libre, composition ═════
   Realise par domo-lab31 - Kenny3231
   Les trois animations ecrites avec le moteur : elles servent d'etalon
   de qualite au reste du pack. */
(()=>{

/* ── Feux de depart F1 : le portique a cinq colonnes ── */
const XS=[16,40,64,88,112];
function portique(b,lit,k){
  for(let i=0;i<5;i++){
    const x=XS[i];
    rrect(b,x-10,3,20,44,5,[18,19,24],k);
    rrect(b,x-10,3,20,44,5,[52,54,64],k,false,1.2);
    for(const cy of [15,35]){
      if(i<lit){
        disc(b,x,cy,7.2,(px,py)=>mix([255,214,190],[226,12,8],clamp(Math.hypot(px-x+1.5,py-cy+1.5)/7.5,0,1)),k);
        glow(b,x,cy,9,[255,24,10],0.55*k);
      } else {
        disc(b,x,cy,7.2,[34,6,6],k);
        arc(b,x,cy,5.2,0.7,3.6,4.9,[80,24,24],0.8*k);
      }
    }
  }
  rect(b,0,48,W,2,[30,32,40],k);                 // la poutre du portique
}
P('f1lights','Feux de départ F1','LIGHTS OUT',
  "Le vrai portique à cinq colonnes : les feux rouges s'allument un par un avec leur halo, la tension tient, puis extinction — LIGHTS OUT surgit et la grille s'élance en traînées de vitesse.",
  'Séquence + halo + extinction + traînées',7.6,
  [['#ff1410','Rouge feu'],['#ffd6be','Cœur chaud'],['#ffffff','Traînées']],
  function(b,t){
    const C=7.6, p=t%C;
    vgrad(b,[4,4,8],[10,6,6]);
    const lit = p<5.85 ? clamp(Math.floor((p-0.55)/0.95)+1,0,5) : 0;
    const k = p<5.85 ? 1 : 1-fenetre(p,5.85,C,0.12);   // la course efface le portique
    portique(b,lit,k);
    for(let x=0;x<W;x+=16) rect(b,x+4,56,8,2,[60,60,70],k);   // le pas de la grille
    if(p>=5.85){
      const e=p-5.85, f=fenetre(p,5.85,C,0.5);
      for(let n=0;n<14;n++){
        const y=4+n*4.3, sp=150+rnd(n,3)*120;
        const hx=((e*sp+rnd(n,7)*160)%190)-30;
        const l=26+rnd(n,9)*30;
        line(b,hx-l,y,hx,y,1.6,[255,140,80],0.25*f,true);
        line(b,hx-l*0.4,y,hx,y,1.2,[255,255,255],0.8*f,true);
      }
      const q=easeOut((e-0.1)/0.35);
      const s=14*q, tw=vtextW('LIGHTS OUT',s);
      if(q>0){
        vtext(b,'LIGHTS OUT',64-tw/2,24-s/2,s,[255,40,20],{a:0.35*f,th:s*0.36,add:true});
        vtext(b,'LIGHTS OUT',64-tw/2,24-s/2,s,[255,255,255],{a:f});
      }
      const w2=vtextW('AND AWAY WE GO',7);
      vtext(b,'AND AWAY WE GO',64-w2/2,42,7,[255,200,60],{a:f*clamp((e-0.5)/0.3,0,1),th:1.3});
    }
    bloom(b,0.45,2,80);
  });

/* ── Message libre : le texte vient des options (Home Assistant, Node-RED).
   scrollLoop garantit que le message defile ENTIEREMENT a toute longueur. */
ANIMS.push({
  id:'message', name:'Message libre', tag:'HOME ASSISTANT',
  desc:"Fait défiler n'importe quel texte envoyé depuis Home Assistant ou Node-RED, en grands caractères lisses avec un léger halo. Couleur et vitesse réglables.",
  fx:'Défilement paramétrable', speed:'Selon la longueur',
  cols:[['#ffffff','Texte'],['#43d8ff','Accent'],['#000000','Fond']],
  clip:{seconds:8, exact:false},
  render(b,t,dt,st,o){
    const TXT=String((o&&o.text)||'HELLO')+'     ';
    const col=(o&&o.color)||[255,255,255];
    const spd=(o&&o.speed)||32;
    clear(b,0,0,0);
    const S=26, tW=vtextW(TXT,S);
    const x=scrollLoop(tW,0,W-1,t,spd), y=(H-S)/2;
    vtext(b,TXT,x,y,S,col,{th:S*0.42,a:0.16,add:true});
    vtext(b,TXT,x,y,S,col);
  }
});

/* ═══ Composition : fond + icones LaMetric agrandies + texte ═══════════
   Les icones LaMetric font 8x8 : sur 64 lignes elles sont agrandies au
   plus proche voisin (x6, 48 px), le pixel art reste net. Le texte
   occupe les espaces qui restent, et defile dedans s'il est trop long.
     aucune icone   une zone, toute la dalle
     une icone      a gauche ou a droite -> une zone ; au centre -> deux
     deux icones    chacune au centre de sa moitie, pas de texte
     trois icones   x5 (40 px), reparties sur la largeur, pas de texte   */
function zonesCompose(cote, nb){
  const n=Math.max(0,Math.min(3,nb|0)), S=48;
  if(n===0) return {S, icones:[], zones:[[0,W-1]]};
  if(n===1){
    if(cote==='left')  return {S, icones:[6],      zones:[[60,W-1]]};
    if(cote==='right') return {S, icones:[W-54],   zones:[[0,W-61]]};
    const gx=(W-S)>>1;
    return {S, icones:[gx], zones:[[0,gx-3],[gx+S+3,W-1]]};
  }
  if(n===2) return {S, icones:[8,72], zones:[]};
  return {S:40, icones:[2,44,86], zones:[]};
}
function couleurFond(o,x,y,t){
  const mode=o.bgMode||'none';
  if(mode==='none') return null;
  const de=o.bg||[0,0,0];
  if(mode==='solid') return de;
  const vers=o.bgTo||[0,0,0];
  const axe=o.bgAxis==='v' ? y/(H-1) : x/(W-1);
  const u=((axe+(o.bgAnim||0)*t)%1+1)%1;
  if(mode==='rainbow') return hsv(u,1,(o.bgV==null?0.55:o.bgV));
  const v=u<0.5?u*2:(1-u)*2;              // aller-retour : pas de saut a la boucle
  return mix(de,vers,o.bgAnim?v:u);
}
function reglagesTexte(o,z){
  if(z===1 && (o.text2Mode||o.text2Color||o.text2To||o.text2Anim!=null))
    return {mode:o.text2Mode||'solid', de:o.text2Color||[255,255,255], vers:o.text2To||[0,180,255], anim:o.text2Anim||0};
  return {mode:o.textMode||'solid', de:o.textColor||[255,255,255], vers:o.textTo||[0,180,255], anim:o.textAnim||0};
}
function couleurTexte(o,z,x,t,x0,x1){
  const r=reglagesTexte(o,z);
  if(r.mode==='solid') return r.de;
  const u=(((clamp((x-x0)/Math.max(1,x1-x0),0,1)+r.anim*t)%1)+1)%1;
  return r.mode==='rainbow' ? hsv(u,1,1) : mix(r.de,r.vers,u);
}
function dessineIcone(b,ic,x0,S,t){
  const fr=ic.frames; if(!fr||!fr.length) return;
  let idx=0;
  if(fr.length>1){
    let total=0; for(const f of fr) total+=(f.delai||100);
    let reste=((t*1000)%total+total)%total;
    for(let i=0;i<fr.length;i++){ reste-=(fr[i].delai||100); if(reste<0){ idx=i; break; } }
  }
  const d=fr[idx].rgba, iw=ic.w||8, ih=ic.h||8;
  const s=Math.max(1,Math.floor(S/Math.max(iw,ih)));
  const ox=x0+((S-iw*s)>>1), oy=(H-ih*s)>>1;
  for(let y=0;y<ih;y++) for(let x=0;x<iw;x++){
    const k=(y*iw+x)*4, a=d[k+3]/255;
    if(a<=0.004) continue;
    rect(b,ox+x*s,oy+y*s,s,s,[d[k],d[k+1],d[k+2]],a);
  }
}
ANIMS.push({
  id:'compose', name:'Composition', tag:'ICONE + TEXTE',
  desc:"Fond uni, dégradé ou arc-en-ciel, une à trois icônes LaMetric agrandies en pixel art net, et du texte lisse dans l'espace restant. Tout se règle depuis la carte Lovelace.",
  fx:'Fond, icône et texte superposés', speed:'Selon la longueur du texte',
  cols:[['#ffffff','Texte'],['#43d8ff','Dégradé'],['#101018','Fond']],
  clip:{seconds:8, exact:false},
  render(b,t,dt,st,o){
    o=o||{};
    const brut=Array.isArray(o.icons)?o.icons:(o.icon?[o.icon]:[]);
    const ics=brut.filter(i=>i&&i.frames&&i.frames.length);
    const spd=o.speed||28;
    const modeF=o.bgMode||'none';
    if(modeF==='none'||modeF==='solid'){ const c=couleurFond(o,0,0,t)||[0,0,0]; clear(b,c[0],c[1],c[2]); }
    else fill(b,(x,y)=>couleurFond(o,x,y,t));
    const z=zonesCompose(o.iconSide||'left',ics.length);
    for(let k=0;k<ics.length;k++) dessineIcone(b,ics[k],z.icones[k],z.S,t);
    const textes=[o.text==null?'':String(o.text), o.text2==null?'':String(o.text2)];
    for(let i=0;i<z.zones.length;i++){
      const txt=(textes[i]||'').trim(); if(!txt) continue;
      const x0=z.zones[i][0], x1=z.zones[i][1], large=x1-x0+1;
      const S=z.zones.length>1?14:18, y=(H-S)/2;
      const col=px=>couleurTexte(o,i,px,t,x0,x1);
      const w=vtextW(txt,S);
      if(w<=large) vtext(b,txt,x0+(large-w)/2,y,S,col,{x0,x1});
      else { const boucle=txt+'   '; vtext(b,boucle,scrollLoop(vtextW(boucle,S),x0,x1,t,spd),y,S,col,{x0,x1}); }
    }
  }
});

})();

/* ═════ F1 — 27 animations ═════
   Realise par domo-lab31 - Kenny3231 */
(()=>{

/* ── Petits outils locaux ── */
const px=(b,x,y,c,k=1)=>{ const i=(y*W+x)*3; b[i]=c[0]*k; b[i+1]=c[1]*k; b[i+2]=c[2]*k; };
const ctr=(b,s,cx,y,size,col,o)=>vtext(b,s,cx-vtextW(s,size)/2,y,size,col,o);
const lueur=(b,s,cx,y,size,gc,a)=>vtext(b,s,cx-vtextW(s,size)/2,y,size,gc,{th:size*0.42,a:a==null?0.25:a,add:true});
const fin=(b,p,C,f)=>voile(b,fenetre(p,0,C,f||0.3));
function damier(b,sq,off,c1,c2,k){
  for(let y=0;y<H;y++){ const ry=Math.floor(y/sq);
    for(let x=0;x<W;x++){ const c=((Math.floor((x+off)/sq)+ry)&1)?c2:c1; const i=(y*W+x)*3; b[i]=c[0]*k; b[i+1]=c[1]*k; b[i+2]=c[2]*k; } }
}
/* Traits de vitesse horizontaux, periodiques : n passages par cycle. */
function traits(b,p,C,nb,col,a,len,yMin,yMax,n0){
  for(let k=0;k<nb;k++){
    const n=(n0||3)+(k%4), u=((p/C)*n+rnd(k,1))%1;
    const x=u*(W+len*2)-len, y=yMin+rnd(k,2)*(yMax-yMin), l=len*(0.5+rnd(k,3)*0.5);
    line(b,x-l,y,x,y,1.2,col,a*(0.4+rnd(k,4)*0.6),true);
  }
}

/* ── La monoplace F1 2026 de profil (vers la droite) ──
   (x,y) = coin arriere gauche au niveau du sol, s = echelle (1 = 69 px). */
function roue(b,cx,cy,r,rot,tyre){
  disc(b,cx,cy,r,[15,15,18]);
  ring(b,cx,cy,r*0.82,Math.max(0.5,r*0.06),tyre,0.9);
  disc(b,cx,cy,r*0.6,[122,128,140]);
  disc(b,cx,cy,r*0.47,[40,42,50]);
  for(let i=0;i<5;i++){ const a=rot+i*TAU/5; line(b,cx,cy,cx+Math.cos(a)*r*0.5,cy+Math.sin(a)*r*0.5,Math.max(0.8,r*0.13),[176,182,194]); }
  disc(b,cx,cy,r*0.15,[214,218,226]);
}
function monoplace(b,x,y,s,liv,acc,rot,tyre){
  tyre=tyre||[225,6,0];
  const X=v=>x+v*s, Y=v=>y+(v-17.5)*s;
  const T=a=>a.map((v,i)=>i%2?Y(v):X(v));
  const hi=scale(liv,1.2), lo=scale(liv,0.5), dk=scale(liv,0.55);
  ellipse(b,X(34),Y(17.5),38*s,1.7*s,[0,0,0],0.5);
  poly(b,T([1,1.4, 10.5,1.4, 10.5,9, 8.4,12.6, 3,12.6]),dk);                       // aileron arriere
  poly(b,T([7,8, 10.5,8, 12.5,13.2, 8.5,13.2]),[26,28,34]);
  poly(b,T([0,2.6, 11,1.8, 11,3.6, 0,4.4]),acc);
  poly(b,T([0,5.6, 11,5, 11,6.6, 0,7.2]),hi);
  poly(b,T([6,14, 62,14, 64,15.4, 6,15.4]),[14,14,18]);                           // plancher
  poly(b,T([9,14.4, 9,10.4, 14,7.6, 21,6, 25,3.8, 29,3.8, 31,6.6, 37,8, 44,9.2, 54,11, 63,12.4, 68,13.1, 68,14.6]),
    (qx,qy)=>mix(hi,lo,clamp((qy-Y(3.8))/(10.8*s),0,1)));
  poly(b,T([12,12, 31,9.2, 31,10.6, 12,13.4]),acc,0.95);                          // bande de livree
  poly(b,T([26,4.6, 29,4.6, 29.4,6.4, 26,6.4]),[10,10,14]);                        // entree d'air
  ellipse(b,X(34.4),Y(8.4),4.2*s,1.7*s,[8,8,12]);                                  // baquet
  disc(b,X(34.6),Y(6.6),2.3*s,acc);                                                // casque
  ellipse(b,X(35.8),Y(6.7),1.2*s,0.8*s,[10,12,20]);
  polyline(b,T([31.2,8.4, 32.4,5.4, 37.6,4.7, 39.2,8.8]),Math.max(1,1.1*s),[185,190,200]);   // halo
  line(b,X(37.6),Y(4.7),X(38.9),Y(8.6),Math.max(1,0.9*s),[185,190,200]);
  roue(b,X(17.5),Y(11.5),6*s,rot,tyre);
  roue(b,X(52.5),Y(12.3),5.2*s,rot*1.15,tyre);
  poly(b,T([51,15.2, 69,14.8, 69,16.6, 51,16.9]),[22,24,30]);                      // aileron avant
  poly(b,T([52,15.9, 68,15.5, 68,16.2, 52,16.4]),acc);
  poly(b,T([64.4,12.6, 69.4,12.6, 69.4,16.9, 64.4,16.9]),dk);
}

/* ── Max Verstappen : le 3 sur le soleil Red Bull ── */
P('max','Max Verstappen','RED BULL RACING',
  "Le numéro géant sur un soleil jaune, un halo rouge Red Bull qui pulse, le nom qui défile en grand en bas, et un balayage en damier qui traverse la dalle à chaque tour.",
  'Soleil + halo pulsant + défilement + wipe damier',12,
  [['#0e1f4a','Navy RBR'],['#ffffff','Chiffre'],['#e10600','Halo rouge']],
  function(b,t,dt,st,o){
    const C=12, p=t%C, num=(o&&o.num)||'3';
    vgrad(b,[8,16,48],[3,6,22]);
    const pul=0.88+0.12*osc(t,C,6);
    disc(b,64,25,31,[255,190,0],0.12*pul,true);
    ring(b,64,25,31+3*pul,1.2,[255,200,40],0.35,true);
    const sw=(p/C)*(W+H*1.2+80)-40;
    for(let y=0;y<H;y++) for(let x=0;x<W;x++){
      const d=x+y*1.2-sw; if(d>-28&&d<28){ const sh=Math.exp(-d*d/110), i=(y*W+x)*3; b[i]+=22*sh; b[i+1]+=40*sh; b[i+2]+=90*sh; }
    }
    const S=num.length>1?40:46, w=vtextW(num,S), x=64-w/2, y=25-S/2;
    vtext(b,num,x,y,S,[225,10,0],{th:S*0.5,a:0.3*pul,add:true});
    vtext(b,num,x,y,S,[255,70,40],{th:S*0.32,a:0.3,add:true});
    vtext(b,num,x,y,S,[255,255,255],{th:S*0.2});
    rect(b,0,48,W,1.5,[225,10,0],0.9);
    const NOM='MAX VERSTAPPEN  -  RED BULL RACING   ', tW=vtextW(NOM,10);
    vtext(b,NOM,scrollLoop(tW,0,W-1,p,scrollSpan(tW,0,W-1)/C),51,10,[255,238,205]);
    if(p>C-1.8){
      const wx=(p-(C-1.8))/1.8*(W+40)-20;
      for(let xx=Math.max(0,Math.floor(wx-18));xx<=Math.min(W-1,Math.floor(wx));xx++) for(let yy=0;yy<H;yy++){
        const c=((Math.floor(xx/5)+Math.floor(yy/5))&1)?245:8; px(b,xx,yy,[c,c,c+4]);
      }
      for(let yy=0;yy<H;yy++) addPx(b,Math.round(wx+1),yy,255,255,255,0.9);
    }
    bloom(b,0.3,2,90);
  },{opt:{key:'num',label:'N°',values:['3','33','1'],def:'3'}});

/* ── Red Bull Racing : la voiture traverse, puis le nom ── */
{
  const PASS=3.6, TT='RED BULL RACING   ', S=20, tW=vtextW(TT,S);
  const D=q02(scrollSpan(tW,0,W-1)/40), C=Math.round((PASS+D)*5)/5;
  P('rbr','Red Bull Racing','F1 CAR',
    "La monoplace bleu nuit traverse la dalle à pleine vitesse, roues qui tournent, traînées et étincelles sous le fond plat — puis le nom de l'écurie défile en grandes lettres.",
    'Monoplace + traînées + étincelles + titre',C,
    [['#2048b4','Carrosserie'],['#e10600','Rouge RBR'],['#ffc400','Jaune casque']],
    function(b,t){
      const p=t%C;
      vgrad(b,[2,4,16],[8,14,40]);
      rect(b,0,52,W,12,[26,28,36]); rect(b,0,52,W,1,[70,74,90]);
      const off=((p/C)*Math.round(C*2.5)%1)*24;
      for(let x=-24;x<W+24;x+=24) rect(b,x+off,58,12,2,[96,98,112]);
      if(p<PASS){
        const cx=-100+(p/PASS)*(W+140), cy=54, fr=Math.floor(p*25);
        for(let k=0;k<7;k++){ const y=cy-3-k*2.6; line(b,cx-70,y,cx,y,1.4,[60,110,255],(0.1+0.2*rnd(k,fr%6))*(1-k/9),true); }
        monoplace(b,cx,cy,1.35,[32,64,176],[225,6,0],p*24,[255,210,0]);
        for(let s=0;s<5;s++) if(rnd(fr,s)<0.6) addPx(b,cx+10+rnd(fr,s+9)*60,cy+1,255,150+rnd(fr,s+20)*90,30,0.95);
        glow(b,cx+96,cy-12,6,[255,200,120],0.35);
      } else {
        const q=p-PASS, x=scrollOnce(tW,0,W-1,q,D), y=18;
        vtext(b,TT,x,y,S,[225,10,0],{th:S*0.42,a:0.3,add:true});
        vtext(b,TT,x,y,S,[255,255,255],{th:S*0.2});
        for(let i=0;i<5;i++) addPx(b,(x+tW*0.3+i*40)%W,y+S+4,255,200,0,0.5);
      }
      bloom(b,0.3,2,100);
      voile(b,Math.min(clamp(p/0.25,0,1),clamp((C-p)/0.3,0,1)));
    });
}

/* ── DRS : l'aileron arriere qui s'ouvre ── */
function aileronDRS(b,x,y,open){
  const g=mix([150,156,170],[40,255,120],open);
  poly(b,[x+2,y+8, x+46,y+8, x+46,y+38, x+30,y+46, x+2,y+46],[18,22,30],0.85);
  line(b,x+2,y+8,x+2,y+46,2,[60,66,80]);
  rrect(b,x+4,y+30,42,5,2,[150,156,170]);
  const L=40, a=0.5*open, hx=x+44, hy=y+18;
  line(b,hx,hy,hx-L*Math.cos(a),hy-L*Math.sin(a),5,g);
  disc(b,hx,hy,2.4,[230,234,240]);
  if(open>0.4) for(let i=0;i<3;i++){
    const k=open*0.5, xx=x+48-((i*14+0)%42);
    polyline(b,[xx,y+22,xx-6,y+25,xx,y+28],1.4,[60,255,140],k,true);
  }
}
P('drs','DRS activé','F1',
  "Le fond vert pulse sous des chevrons qui filent, l'aileron arrière dessiné de profil ouvre son volet, et « DRS » s'allume en grand avec la mention ENABLED.",
  'Aileron animé + chevrons + pulse',8,
  [['#00c853','Vert DRS'],['#7bffb0','Chevrons'],['#ffffff','Texte']],
  function(b,t){
    const C=8, p=t%C;
    const pul=0.45+0.55*Math.abs(osc(t,C,4));
    vgrad(b,[0,10+22*pul,6+10*pul],[0,3,2]);
    for(let i=0;i<8;i++){
      const x=((i*24+(p/C)*72)%(W+48))-24;
      polyline(b,[x,-4,x+16,32,x,68],5,[40,220,100],0.22,true);
    }
    const open=easeInOut(fenetre(p,0.8,C-0.8,1.0));
    aileronDRS(b,3,6,open);
    const on=open>0.5?1:0.35;
    vtext(b,'DRS',58,9,26,[40,255,120],{th:10,a:0.28*on,add:true});
    vtext(b,'DRS',58,9,26,[255,255,255],{a:0.4+0.6*on,th:4.6});
    ctr(b,'ENABLED',91,46,10,[190,255,215],{a:0.3+0.7*on,th:1.8});
    rect(b,56,41,66,1.5,[60,255,140],0.35+0.5*on);
    bloom(b,0.35,2,70);
    fin(b,p,C,0.25);
  });

/* ── Arret au stand : BOX BOX puis le chrono ── */
function voitureDessus(b,x,y,s,liv,acc,wc){
  const X=v=>x+v*s, Y=v=>y+v*s, T=a=>a.map((v,i)=>i%2?Y(v):X(v));
  rect(b,X(-33),Y(-9),6*s,18*s,acc);
  rect(b,X(24),Y(-12),6*s,24*s,scale(liv,0.6));
  for(const [wx,wy,ww,wh,k] of [[10,-17,11,7,0],[10,10,11,7,1],[-20,-17.5,13,7.5,2],[-20,10,13,7.5,3]]){
    rrect(b,X(wx),Y(wy),ww*s,wh*s,1.6*s,[16,16,20]);
    disc(b,X(wx+ww/2),Y(wy+wh/2),2.6*s,wc[k]);
    glow(b,X(wx+ww/2),Y(wy+wh/2),5*s,wc[k],0.55);
  }
  poly(b,T([-28,-4, -12,-7, 2,-4.5, 25,-1.6, 25,1.6, 2,4.5, -12,7, -28,4]),(qx,qy)=>mix(scale(liv,1.15),scale(liv,0.6),clamp((qy-Y(-7))/(14*s),0,1)));
  poly(b,T([-12,-1.4, 22,-0.7, 22,0.7, -12,1.4]),acc,0.9);
  disc(b,X(-3),Y(0),3.2*s,acc);
  disc(b,X(-3),Y(0),1.6*s,[10,12,20]);
}
P('pitstop','Arrêt au stand','BOX BOX',
  "« BOX BOX BOX » traverse la dalle en grandes lettres jaunes, puis la monoplace vue de dessus passe aux mains des mécaniciens : chaque roue vire du rouge au vert pendant que le chrono grimpe.",
  'Défilement + voiture de dessus + chrono + feux de roues',10,
  [['#ffd400','Jaune stand'],['#ffffff','Chrono'],['#e10600','Roues']],
  function(b,t){
    const C=10, p=t%C;
    vgrad(b,[22,14,0],[6,3,0]);
    for(let x=0;x<W;x+=16) rect(b,x+((p*20)%16)-16,60,8,2,[120,90,0],0.7);
    if(p<3.8){
      const TXT='BOX BOX BOX   ', S=26, tW=vtextW(TXT,S), x=scrollOnce(tW,0,W-1,p,3.8), y=19;
      vtext(b,TXT,x,y,S,[255,200,0],{th:S*0.4,a:0.28,add:true});
      vtext(b,TXT,x,y,S,[255,214,0],{th:S*0.2});
      rect(b,0,10,W,2,[255,200,0],0.5); rect(b,0,52,W,2,[255,200,0],0.5);
    } else {
      const q=p-4.2, val=clamp(q/3.2,0,1)*2.41;
      const wc=[0,1,2,3].map(i=>{ const done=q>0.9+i*0.55; return done?[0,230,110]:(Math.floor(q*9+i)%2?[255,20,10]:[110,10,6]); });
      voitureDessus(b,34,34,0.78,[30,70,200],[255,210,0],wc);
      const s=val.toFixed(2);
      if(q<=3.4||Math.floor(q*10)%2){
        const col=q>3.3?[0,255,130]:[255,255,255];
        vtext(b,s,60,19,26,col,{th:4.6});
        lueur(b,s,60+vtextW(s,26)/2,19,26,[255,200,0],q>3.3?0.3:0.12);
      }
      text7(b,'SEC',60,52,[255,200,0]);
      text7(b,q>3.3?'GO!':'PIT',100,52,q>3.3?[0,255,130]:[255,80,60]);
    }
    bloom(b,0.35,2,90);
    voile(b,Math.min(clamp((C-p)/0.3,0,1),clamp(p/0.2,0,1)));
  });

/* ── Podium ── */
function pilote(b,cx,by,suit,casque,lev,tro){
  const arm=(sx,sy)=>line(b,cx+sx*4,by-13,cx+sx*(6+lev*3),by-13-sy,2.2,suit);
  rrect(b,cx-5,by-14,10,14,3,suit);
  arm(-1,lev*10); arm(1,lev*10);
  if(!lev){ line(b,cx-5,by-12,cx-7,by-5,2.2,suit); line(b,cx+5,by-12,cx+7,by-5,2.2,suit); }
  disc(b,cx,by-18,4.6,casque); ellipse(b,cx+1.4,by-18,2.6,1.6,[12,14,24]);
  if(tro){ const ty=by-33; poly(b,[cx-4,ty,cx+4,ty,cx+3,ty+6,cx+1,ty+8,cx-1,ty+8,cx-3,ty+6],[255,215,0]); rect(b,cx-2,ty+8,4,3,[255,215,0]); glow(b,cx,ty+3,6,[255,230,120],0.6); }
}
P('podium','Podium','P1 P2 P3',
  "Les trois marches montent l'une après l'autre sous les projecteurs, les pilotes y prennent place — le vainqueur brandit sa coupe — puis les confettis tombent sur la scène.",
  'Marches + pilotes + projecteurs + confettis',10,
  [['#ffd700','Or'],['#c0c0c0','Argent'],['#cd7f32','Bronze']],
  function(b,t){
    const C=10, p=t%C;
    vgrad(b,[10,10,26],[2,2,8]);
    for(const [cx,col] of [[24,[210,215,235]],[64,[255,235,160]],[104,[225,150,80]]])
      poly(b,[cx-3,0,cx+3,0,cx+24,64,cx-24,64],col,0.07,true);
    const steps=[{x:4,w:40,h:26,c:[200,204,216],n:'2',d:1.0,su:[255,128,0],ca:[255,170,60]},
                 {x:44,w:40,h:36,c:[255,205,30],n:'1',d:0.3,su:[30,64,176],ca:[230,20,10]},
                 {x:84,w:40,h:18,c:[205,127,50],n:'3',d:1.7,su:[225,10,10],ca:[255,214,0]}];
    for(const s of steps){
      const g=easeOut((p-s.d)/0.9), h=s.h*g; if(h<=0.2) continue;
      rect(b,s.x,64-h,s.w,h,(qx,qy)=>mix(scale(s.c,0.95),scale(s.c,0.5),clamp((qy-(64-h))/Math.max(1,h),0,1)));
      rect(b,s.x,64-h,s.w,2.4,scale(s.c,1.25)); rect(b,s.x,64-h,1.2,h,scale(s.c,1.2),0.6);
      if(p>s.d+0.9) ctr(b,s.n,s.x+s.w/2,64-h+8,16,[20,16,24],{th:3.4,a:0.9*clamp((p-s.d-0.9)/0.3,0,1)});
      if(p>s.d+0.9){ const pop=easeOut((p-s.d-0.9)/0.4); const lev=s.n==='1'?pop:0; pilote(b,s.x+s.w/2,64-h-pop*0,s.su,s.ca,lev,s.n==='1'&&pop>0.5); }
    }
    const a=fenetre(p,3.4,C-0.5,0.6);
    if(a>0) for(let k=0;k<90;k++){
      const ph=((p/C)*3+rnd(k,1))%1, x=rnd(k,2)*W+Math.sin(ph*TAU*2+k)*4, y=ph*(H+10)-5;
      rect(b,x,y,2.4,1.5,hsv(rnd(k,3),0.8,1),a*0.95);
    }
    bloom(b,0.3,2,110);
    fin(b,p,C,0.35);
  });

/* ── Gommes : les trois composes ── */
function pneu(b,cx,cy,r,rot,col,lettre){
  disc(b,cx,cy,r,[16,16,20]);
  for(let i=0;i<28;i++){ const a=rot+i*TAU/28, c=Math.cos(a), s=Math.sin(a);
    line(b,cx+c*(r-3.4),cy+s*(r-3.4),cx+c*(r-0.6),cy+s*(r-0.6),1.8,[40,40,48]); }
  ring(b,cx,cy,r*0.74,2.0,col);
  ring(b,cx,cy,r*0.74,3.4,col,0.25,true);
  disc(b,cx,cy,r*0.56,[116,122,134]);
  disc(b,cx,cy,r*0.46,[42,44,52]);
  for(let i=0;i<6;i++){ const a=rot*0.5+i*TAU/6; line(b,cx,cy,cx+Math.cos(a)*r*0.5,cy+Math.sin(a)*r*0.5,2.2,[160,166,180]); }
  disc(b,cx,cy,r*0.3,[12,12,16]);
  ctr(b,lettre,cx,cy-r*0.2,r*0.4,col,{th:2.6});
}
P('tyres','Gommes','COMPOUND',
  "Les trois composés défilent tour à tour : un pneu vu de face avec sa bande de couleur, ses rainures et ses cinq branches qui tournent, le nom du mélange en grand et trois pastilles pour situer le choix.",
  'Pneu animé + libellés + pastilles',9,
  [['#e10600','Tendre'],['#ffd400','Medium'],['#f0f0f0','Dur']],
  function(b,t){
    const C=9, p=t%C;
    const set=[{c:[236,16,8],l:'S',n:'TENDRE',s:'GRIP MAXI'},{c:[255,212,0],l:'M',n:'MEDIUM',s:'EQUILIBRE'},{c:[240,240,246],l:'H',n:'DUR',s:'ENDURANCE'}];
    const i=Math.floor(p/3), s=set[i], q=p%3, k=fenetre(q,0,3,0.4), slide=(1-easeOut(q/0.7))*40;
    vgrad(b,[8,8,14],[3,3,6]);
    glow(b,30,32,28,s.c,0.18*k);
    rect(b,0,60,W,4,[22,22,28]);
    pneu(b,30-slide,32,26,p*TAU/C*4,s.c,s.l);
    const x=63+slide*0.6;
    vtext(b,s.n,x,17,10,s.c,{th:3.2,a:k});
    vtext(b,s.n,x,17,10,s.c,{th:7,a:0.2*k,add:true});
    vtext(b,s.s,x,36,6,[200,204,216],{th:1.2,a:k});
    rect(b,x,31,58*easeOut(q/0.8),1.5,s.c,k);
    for(let j=0;j<3;j++){ const on=j===i; disc(b,68+j*14,52,on?4.4:3,set[j].c,on?1:0.35); if(on) ring(b,68+j*14,52,6.5,0.7,[255,255,255],k*0.8); }
    bloom(b,0.25,2,100);
    fin(b,p,C,0.25);
  });

/* ── Secteurs ── */
P('sectors','Secteurs','TIMING',
  "Trois colonnes de chronométrage : chaque secteur se remplit, s'éclaire en violet, vert ou jaune et affiche son temps et son écart, avant le tour complet.",
  'Barres de progression + temps + écarts',7,
  [['#b026ff','Violet'],['#00e676','Vert'],['#ffd400','Jaune']],
  function(b,t){
    const C=7, p=t%C;
    vgrad(b,[8,8,18],[2,2,8]);
    const res=[[176,38,255],[0,230,118],[255,212,0]], tm=['27.842','31.205','28.119'], dl=['-0.213','-0.087','+0.142'];
    for(let s=0;s<3;s++){
      const x0=3+s*42, st=0.4+s*1.7, g=clamp((p-st)/1.5,0,1), done=p>st+1.5;
      ctr(b,'S'+(s+1),x0+19,4,10,[220,224,236],{th:1.8});
      rrect(b,x0,19,38,15,4,[14,14,24]);
      rrect(b,x0,19,38,15,4,[70,74,96],1,false,1);
      const col=done?res[s]:[120,132,170];
      if(g>0){ const w=38*g; rrect(b,x0+1,20,Math.max(2,w-2),13,3,(qx)=>mix(scale(col,0.7),col,clamp((qx-x0)/38,0,1))); }
      if(done){ const f=0.35+0.3*Math.abs(osc(t,C,6)); glow(b,x0+19,26,22,col,f*0.5); text7(b,tm[s],x0+1,40,[255,255,255]); text3(b,dl[s],x0+9,52,col); }
    }
    bloom(b,0.35,2,90);
    fin(b,p,C,0.3);
  });

/* ── Lights out ── */
P('lightsout','Lights out','AWAY WE GO',
  "La réplique culte du départ défile en grandes lettres blanches cernées de noir sur un damier sombre qui glisse en sens inverse, sous une lueur rouge.",
  'Damier + défilement + lueur',14,
  [['#ffffff','Texte'],['#2a2a30','Damier'],['#0a0a0c','Fond']],
  function(b,t){
    const C=14, p=t%C;
    damier(b,8,(p/C)*32,[30,30,36],[8,8,10],1);
    for(let i=0;i<5;i++){ disc(b,34+i*15,6,3.6,[60,6,6]); ring(b,34+i*15,6,3.6,0.6,[100,100,110],0.5); }
    const TXT='LIGHTS OUT AND AWAY WE GO   ', S=18, tW=vtextW(TXT,S), x=scrollLoop(tW,0,W-1,p,scrollSpan(tW,0,W-1)/C), y=24;
    vtext(b,TXT,x,y,S,[255,30,10],{th:S*0.5,a:0.2,add:true});
    vtext(b,TXT,x,y,S,[0,0,0],{th:S*0.34,a:0.9});
    vtext(b,TXT,x,y,S,[255,255,255]);
    rect(b,0,52,W,1.5,[225,10,10],0.7);
    bloom(b,0.3,2,110);
  });

/* ── Radio equipe ── */
P('teamradio','Radio équipe','RADIO',
  "Un casque radio clignote à gauche, le message de l'équipe défile en grand, et le spectre audio danse en barres colorées tout en bas.",
  'Casque + défilement + égaliseur',8,
  [['#00d1ff','Barres'],['#ffffff','Texte'],['#0a2540','Fond']],
  function(b,t){
    const C=8, p=t%C;
    vgrad(b,[4,14,34],[2,6,18]);
    for(let i=0;i<42;i++){
      const ph=p/C*TAU;
      const v=0.5+0.5*(0.6*Math.sin(i*0.7+ph*3)+0.4*Math.sin(i*1.9-ph*5))*Math.sin(i*0.21+ph*2);
      const h=3+Math.abs(v)*20, x=2+i*3;
      for(let y=63;y>63-h;y--){ const u=(63-y)/22, c=mix([0,140,255],[170,250,255],u); rect(b,x,y,2.2,1,c,0.95); }
    }
    for(let i=0;i<3;i++) arc(b,27,20,14+i*4,0.7,-0.9,0.9,[0,209,255],0.5-i*0.14,true);
    arc(b,17,22,13,1.6,Math.PI,TAU,[170,176,190]);
    rrect(b,8,20,6,12,2.4,[210,214,226]); rrect(b,21,20,6,12,2.4,[210,214,226]);
    line(b,14,34,19,38,1.3,[170,176,190]); disc(b,20,38.5,1.6,[0,209,255]);
    const rec=Math.floor(p*2)%2;
    disc(b,38,6,2.2,[255,40,40],rec?1:0.25); text7(b,'TEAM RADIO',44,3,[0,209,255]);
    const TXT='SIMPLY LOVELY   ', S=18, tW=vtextW(TXT,S), x=scrollLoop(tW,36,W-1,p,scrollSpan(tW,36,W-1)/C);
    vtext(b,TXT,x,14,S,[0,209,255],{th:S*0.4,a:0.22,add:true,x0:36,x1:W-1});
    vtext(b,TXT,x,14,S,[255,255,255],{x0:36,x1:W-1});
    bloom(b,0.3,2,80);
  });

/* ── Champion du monde ── */
function coupe(b,cx,cy,k,t,C){
  const g=(qx,qy)=>mix([255,236,120],[200,130,10],clamp((qx-(cx-16))/32,0,1)*0.6+clamp((qy-(cy-26))/50,0,1)*0.4);
  arc(b,cx-15,cy-16,6,1.5,Math.PI*0.5,Math.PI*1.5,[230,170,20]);
  arc(b,cx+15,cy-16,6,1.5,-Math.PI*0.5,Math.PI*0.5,[230,170,20]);
  poly(b,[cx-14,cy-26, cx+14,cy-26, cx+13,cy-13, cx+9,cy-4, cx+3,cy+2, cx-3,cy+2, cx-9,cy-4, cx-13,cy-13],g);
  rect(b,cx-2.5,cy+2,5,11,g); rrect(b,cx-12,cy+13,24,7,2,g); rrect(b,cx-8,cy+10,16,4,1.5,g);
  const sw=((t/C)*3%1)*60-20;
  for(let y=cy-26;y<cy+20;y++) for(let x=cx-14;x<=cx+14;x++){ const d=x+y*0.6-(cx-14)-sw; if(Math.abs(d)<4) addPx(b,x,y,255,250,200,0.5*(1-Math.abs(d)/4)*k); }
  line(b,cx-9,cy-23,cx-8,cy-12,1.8,[255,250,220],0.5);
}
P('champion','Champion du monde','TITLE',
  "La coupe d'or dessinée en vectoriel scintille à gauche sous des rayons qui tournent, des étoiles s'allument autour, et « WORLD CHAMPION » traverse la dalle en grand.",
  'Coupe + rayons + étoiles + défilement',9,
  [['#ffd700','Or'],['#fff3b0','Éclat'],['#ffffff','Texte']],
  function(b,t){
    const C=9, p=t%C;
    vgrad(b,[22,14,2],[6,3,0]);
    for(let i=0;i<10;i++){ const a=p/C*TAU/ 1+i*TAU/10; polyline(b,[34,32,34+Math.cos(a)*70,32+Math.sin(a)*70],5,[255,200,40],0.07,true); }
    glow(b,34,28,26,[255,190,40],0.5*(0.8+0.2*osc(t,C,5)));
    coupe(b,34,32,1,p,C);
    for(let k=0;k<8;k++){
      const ph=(cyc(p,C,1.5)+k/8)%1, a=k*2.4, r=22+rnd(k,1)*14, x=34+Math.cos(a)*r, y=30+Math.sin(a)*r*0.9, f=Math.sin(ph*Math.PI);
      star(b,x,y,2+3*f,0.6+0.6*f,4,ph*2,[255,248,200],f,true);
    }
    const TXT='WORLD CHAMPION   ', S=18, tW=vtextW(TXT,S), x=scrollLoop(tW,66,W-1,p,scrollSpan(tW,66,W-1)/C);
    vtext(b,TXT,x,23,S,[255,200,30],{th:S*0.4,a:0.25,add:true,x0:66,x1:W-1});
    vtext(b,TXT,x,23,S,[255,244,196],{x0:66,x1:W-1});
    bloom(b,0.4,2,90);
  });

/* ── Position en piste ── */
P('gridpos','Position en piste','F1',
  "La position grimpe de P20 à P1 en très grand ; chaque gain claque en vert avec une flèche et allume la case correspondante sur la grille du bas.",
  'Compteur géant + grille de 20 cases + éclat',9,
  [['#ffffff','Position'],['#00e676','Gain'],['#0a1a3c','Fond']],
  function(b,t){
    const C=9, p=t%C;
    vgrad(b,[6,14,40],[2,4,16]);
    const n=Math.max(1,20-Math.floor(p/0.45)), ph=(p%0.45)/0.45, gain=ph<0.35&&n<20;
    const f=gain?1-ph/0.35:0, s='P'+n, S=38;
    if(gain) glow(b,64,24,34,[0,230,118],0.5*f);
    const col=mix([255,255,255],[0,230,118],f);
    vtext(b,s,64-vtextW(s,S)/2,6,S,col,{th:6.4});
    if(gain){ const y=4-ph*6; poly(b,[104,y+12, 112,y+2, 120,y+12],[0,230,118],f); }
    text7(b,'GRID',4,4,[120,140,200]);
    for(let i=0;i<20;i++){
      const cur=i===n-1, passed=i>n-1;
      rrect(b,4+i*6,53,5,8,1.4,cur?[255,255,255]:(passed?[0,120,64]:[28,34,60]));
      if(cur) glow(b,6.5+i*6,57,6,gain?[0,230,118]:[255,255,255],0.7);
    }
    bloom(b,0.3,2,100);
    fin(b,p,C,0.25);
  });

/* ── Meilleur tour ── */
function chrono(b,cx,cy,r,hand,col){
  rect(b,cx-3,cy-r-6,6,4,[190,194,206]); rect(b,cx-1.5,cy-r-3,3,3,[190,194,206]);
  disc(b,cx,cy,r,[16,4,30]); ring(b,cx,cy,r,2,[214,218,230]); ring(b,cx,cy,r-5,0.8,col,0.6);
  for(let i=0;i<12;i++){ const a=i*TAU/12; line(b,cx+Math.cos(a)*(r-4),cy+Math.sin(a)*(r-4),cx+Math.cos(a)*(r-7.5),cy+Math.sin(a)*(r-7.5),i%3?1:1.8,[230,232,244]); }
  const a=hand-Math.PI/2; line(b,cx,cy,cx+Math.cos(a)*(r-8),cy+Math.sin(a)*(r-8),2,col); disc(b,cx,cy,3,[230,232,244]);
}
P('fastlap','Meilleur tour','F1',
  "Le violet du meilleur tour baigne la dalle : un chronomètre dessiné tourne à gauche, « FASTEST LAP » s'inscrit en grand et le temps grimpe jusqu'à 1:27.341 avant l'éclat final.",
  'Chronomètre + texte + temps qui grimpe',9,
  [['#b026ff','Violet'],['#ffffff','Texte'],['#1a0030','Fond']],
  function(b,t){
    const C=9, p=t%C, pul=0.4+0.6*Math.abs(osc(t,C,4));
    vgrad(b,[46+34*pul,0,84+40*pul],[10,0,22]);
    const sw=(p/C)*(W+H+60)-30;
    for(let y=0;y<H;y++) for(let x=0;x<W;x++){ const d=x+y*0.9-sw; if(d>-14&&d<14){ const sh=Math.exp(-d*d/36)*0.5, i=(y*W+x)*3; b[i]+=120*sh; b[i+1]+=30*sh; b[i+2]+=200*sh; } }
    const g=clamp(p/5,0,1), tt=g*87.341, m=Math.floor(tt/60), sec=tt-m*60;
    chrono(b,25,34,20,g*TAU*3,[210,120,255]);
    vtext(b,'FASTEST',53,10,10.5,[255,255,255],{th:1.9});
    vtext(b,'LAP',53,25,24,[220,150,255],{th:9,a:0.3,add:true});
    vtext(b,'LAP',53,25,24,[255,255,255],{th:4.2});
    const s=m+':'+(sec<10?'0':'')+sec.toFixed(3);
    text7(b,s,53,54,g>=1?[255,255,255]:[230,190,255]);
    if(g>=1){ const f=Math.exp(-(p-5)*1.6); glow(b,64,32,50,[190,80,255],0.5*f); }
    bloom(b,0.35,2,90);
    fin(b,p,C,0.25);
  });

/* ── Voiture de securite ── */
function voitureSC(b,x,y,s,gauche,k){
  const X=v=>x+v*s, Y=v=>y+(v-22)*s, T=a=>a.map((v,i)=>i%2?Y(v):X(v));
  ellipse(b,X(36),Y(22),40*s,1.8*s,[0,0,0],0.5);
  poly(b,T([2,17, 2,12.5, 10,11, 20,9.5, 30,6.2, 44,5.8, 54,8.5, 66,11, 71,14, 71,17.4, 2,17.4]),(qx,qy)=>mix([226,230,238],[88,92,104],clamp((qy-Y(5.8))/(12*s),0,1)));
  poly(b,T([31,7.2, 43,6.8, 51,9.2, 34,9.6]),[20,34,60]);
  poly(b,T([33,7.8, 38,7.6, 36,9.2]),[70,100,150],0.7);
  poly(b,T([5,13.6, 70,13.6, 70,14.8, 5,14.8]),[0,196,170],0.8);
  rrect(b,X(35),Y(3.4),12*s,2.6*s,1,[30,30,36]);
  const l=gauche>0?[255,190,0]:[90,60,0], r=gauche>0?[90,60,0]:[255,190,0];
  rrect(b,X(35.4),Y(3.6),5*s,2.2*s,0.8,l); rrect(b,X(41.6),Y(3.6),5*s,2.2*s,0.8,r);
  const lx=gauche>0?X(37.9):X(44.1);
  glow(b,lx,Y(4.6),14*s,[255,190,0],0.9*k);
  for(const [wx,wy] of [[16,17],[56,17]]){ disc(b,X(wx),Y(wy),5.2*s,[14,14,18]); disc(b,X(wx),Y(wy),3*s,[150,156,168]); disc(b,X(wx),Y(wy),1.2*s,[40,42,50]); }
  return lx;
}
P('safetycar','Voiture de sécurité','F1',
  "La voiture de sécurité roule sur la piste, sa rampe de gyrophares ambre claque à gauche puis à droite en inondant la dalle de lumière, pendant que « SAFETY CAR » défile en haut.",
  'Voiture + gyrophares alternés + défilement',8,
  [['#ffd400','Jaune'],['#ffffff','Texte'],['#2a2000','Fond']],
  function(b,t){
    const C=8, p=t%C, ph=Math.floor(p*4)%2, fl=1-((p*4)%1)*0.5;
    vgrad(b,[24+20*fl*0.3,18,0],[8,6,0]);
    rect(b,0,50,W,14,[30,30,36]); rect(b,0,50,W,1.2,[110,100,40]);
    const off=((p/C)*Math.round(C*2.5)%1)*24;
    for(let x=-24;x<W+24;x+=24) rect(b,x+off,58,12,2,[120,110,50],0.8);
    const lx=voitureSC(b,9,56,1.5,ph?1:-1,fl);
    poly(b,[lx,32, lx+(ph?-70:70),20, lx+(ph?-70:70),70],[255,190,0],0.1*fl,true);
    const TXT='SAFETY CAR   ', S=16, tW=vtextW(TXT,S), x=scrollLoop(tW,0,W-1,p,scrollSpan(tW,0,W-1)/C);
    vtext(b,TXT,x,6,S,[255,190,0],{th:S*0.4,a:0.25,add:true});
    vtext(b,TXT,x,6,S,[255,255,255],{th:S*0.2});
    bloom(b,0.35,2,100);
  });

/* ── Les drapeaux : une toile qui ondule, accrochee a sa hampe ── */
function drapeau(b,p,C,fn,lab,labCol){
  for(let x=9;x<124;x++){
    const u=(x-9)/114, ph=u*TAU*1.3-(p/C)*TAU*2, yo=Math.sin(ph)*5*(0.25+0.75*u);
    const sh=0.8+0.22*Math.cos(ph+0.5);
    const top=4+yo, bot=44+yo;
    for(let y=Math.max(0,Math.floor(top));y<=Math.min(H-1,Math.ceil(bot));y++){
      const cov=clamp(y+1-top,0,1)*clamp(bot-y,0,1);
      if(cov<=0) continue;
      const c=fn(u,(y-top)/(bot-top));
      setPx(b,x,y,c[0]*sh,c[1]*sh,c[2]*sh,cov);
    }
  }
  rect(b,4,1,4,62,(qx,qy)=>[150-(qx-4)*30,154-(qx-4)*30,166-(qx-4)*30]);
  disc(b,6,2,2.6,[220,224,236]);
  if(lab){ const S=lab.length>16?7:8; ctr(b,lab,66,52,S,labCol,{th:S*0.2}); }
}
P('redflag','Drapeau rouge','F1',
  "Le drapeau rouge ondule sur toute la largeur, accroché à sa hampe, avec ses plis ombrés : séance interrompue.",
  'Toile ondulante + plis + libellé',6,
  [['#e10600','Rouge'],['#7a0300','Ombre'],['#000000','Fond']],
  function(b,t){
    const C=6, p=t%C;
    vgrad(b,[8,2,2],[2,0,0]);
    drapeau(b,p,C,(u,v)=>[225-30*v,6,0],'SESSION INTERROMPUE',[255,120,100]);
    bloom(b,0.25,2,100);
  });
P('greenflag','Drapeau vert','F1',
  "Le drapeau vert ondule en plis lumineux : la piste est dégagée, on peut repartir à l'attaque.",
  'Toile ondulante + plis + libellé',6,
  [['#00c853','Vert'],['#00381a','Ombre'],['#000000','Fond']],
  function(b,t){
    const C=6, p=t%C;
    vgrad(b,[0,8,3],[0,2,1]);
    drapeau(b,p,C,(u,v)=>[0,200-40*v,83-20*v],'PISTE DEGAGEE',[120,255,170]);
    bloom(b,0.25,2,100);
  });
P('blueflag','Drapeau bleu','F1',
  "Le drapeau bleu ondule : une voiture plus rapide arrive, il faut laisser passer.",
  'Toile ondulante + plis + libellé',6,
  [['#0066ff','Bleu'],['#001a40','Ombre'],['#000000','Fond']],
  function(b,t){
    const C=6, p=t%C;
    vgrad(b,[2,6,16],[0,1,4]);
    drapeau(b,p,C,(u,v)=>[0,90-20*v,255-50*v],'LAISSEZ PASSER',[130,180,255]);
    bloom(b,0.25,2,100);
  });

/* ── Drapeau a damier ── */
P('chequered','Drapeau à damier','F1',
  "Le damier ondule sur toute la largeur, plis ombrés et reflets, un éclat d'or balaie la toile : la course est finie.",
  'Toile à damier + plis + éclat',6,
  [['#ffffff','Blanc'],['#000000','Noir'],['#ffd400','Éclat']],
  function(b,t){
    const C=6, p=t%C;
    vgrad(b,[10,10,14],[2,2,4]);
    drapeau(b,p,C,(u,v)=>(((Math.floor(u*14)+Math.floor(v*7))&1)?[238,238,244]:[8,8,10]),'FIN DE COURSE',[255,212,0]);
    const sx=((p/C)%1)*(W+40)-20;
    for(let y=0;y<H;y++) addPx(b,sx+y*0.3,y,255,212,0,0.25);
    bloom(b,0.3,2,110);
  });

/* ── Jauge de carburant ── */
P('fuelgauge','Jauge de carburant','F1',
  "Un cadran en demi-cercle dont l'aiguille descend, le niveau se vide du vert au rouge, le pourcentage défile à droite et RÉSERVE clignote sur les derniers litres.",
  'Cadran + aiguille + pourcentage + alerte',9,
  [['#00e676','Plein'],['#ff3b30','Réserve'],['#141820','Fond']],
  function(b,t){
    const C=9, p=t%C, g=1-clamp(p/7.5,0,1)*0.93, low=g<0.22;
    vgrad(b,[8,10,18],[3,4,8]);
    const cx=38, cy=54, r=32, ang=Math.PI+g*Math.PI;
    const Z=[[Math.PI,Math.PI*1.22,[255,59,48]],[Math.PI*1.22,Math.PI*1.5,[255,212,0]],[Math.PI*1.5,TAU,[0,230,118]]];
    for(const [a0,a1,c] of Z){
      arc(b,cx,cy,r,4,a0,a1,c,0.2);
      const e=Math.min(a1,ang); if(e>a0) arc(b,cx,cy,r,4,a0,e,c,1);
    }
    for(let i=0;i<=10;i++){ const a=Math.PI+i*Math.PI/10, c=Math.cos(a), s=Math.sin(a); line(b,cx+c*(r-7),cy+s*(r-7),cx+c*(r-12),cy+s*(r-12),1.2,[190,196,210]); }
    const wob=Math.sin(p/C*TAU*9)*0.012, a2=ang+wob;
    line(b,cx,cy,cx+Math.cos(a2)*(r-9),cy+Math.sin(a2)*(r-9),2.6,[255,255,255]);
    disc(b,cx,cy,4.4,[220,224,236]); disc(b,cx,cy,2,[30,34,44]);
    text7(b,'E',cx-r-3,cy-12,[255,90,80]); text7(b,'F',cx+r-2,cy-12,[0,230,118]);
    const col=low?[255,59,48]:(g<0.5?[255,212,0]:[0,230,118]);
    const blink=!low||Math.floor(p*6)%2;
    vtext(b,Math.round(g*100)+'%',76,10,15,col,{th:2.6,a:blink?1:0.3});
    text7(b,'FUEL',76,34,[160,168,190]);
    if(low){ const on=Math.floor(p*3)%2; vtext(b,'RESERVE',76,48,7,[255,59,48],{th:1.4,a:on?1:0.25}); glow(b,cx,cy-10,30,[255,40,30],0.25*(on?1:0.3)); }
    bloom(b,0.3,2,90);
    fin(b,p,C,0.25);
  });

/* ── Radar ── */
P('speedtrap','Radar','F1',
  "Le compteur monte jusqu'à 340 km/h en très grands chiffres, les traînées s'allongent et s'accélèrent, et la barre de vitesse se remplit avant le flash du radar.",
  'Compteur + traînées + barre + flash',8,
  [['#ffffff','Chiffres'],['#43d8ff','Traînées'],['#06101c','Fond']],
  function(b,t){
    const C=8, p=t%C, g=smooth(0.3,5.4,p);
    vgrad(b,[2,8,18],[1,3,8]);
    traits(b,p,C,34,[67,216,255],0.2+0.7*g,10+g*60,2,62,3);
    const v=Math.round(g*340), s=String(v), S=32, nx=100-vtextW(s,S);
    const fl=p>5.4?Math.exp(-(p-5.4)*2.4):0;
    text7(b,'SPEED TRAP',4,3,[67,216,255]);
    vtext(b,s,nx,11,S,[67,216,255],{th:S*0.36,a:0.2+0.2*fl,add:true});
    vtext(b,s,nx,11,S,[255,255,255],{th:5.4});
    text7(b,'KM/H',100,44,[120,200,255]);
    for(let i=0;i<40;i++){ const on=i<g*40, c=i<28?[40,170,255]:(i<35?[255,255,255]:[255,70,60]); rect(b,4+i*3,54,2,6,on?c:[16,26,44],on?1:1); }
    if(fl>0.02){ voile(b,1); for(let i=0;i<b.length;i++) b[i]+=90*fl; }
    bloom(b,0.3,2,100);
    fin(b,p,C,0.3);
  });

/* ── Rapport engage ── */
P('gearshift','Rapport engagé','F1',
  "Le rapport engagé s'affiche en géant et passe de 1 à 8 ; la barre de régime se remplit du vert au rouge et claque au changement, avec la rangée des huit rapports en bas.",
  'Rapport géant + barre de régime + flash',8,
  [['#ffffff','Rapport'],['#00e676','Régime'],['#ff3b30','Zone rouge']],
  function(b,t){
    const C=8, p=t%C, n=Math.min(8,1+Math.floor(p/C*8)), q=(p/C*8)%1;
    vgrad(b,[8,8,16],[2,2,6]);
    const pop=q<0.12?1+0.08*(1-q/0.12):1, S=44*pop;
    text7(b,'GEAR',6,2,[150,158,180]);
    vtext(b,String(n),22-vtextW(String(n),S)/2,7,S,[255,255,255],{th:7});
    if(q<0.12) vtext(b,String(n),22-vtextW(String(n),S)/2,7,S,[0,230,118],{th:10,a:0.3*(1-q/0.12),add:true});
    for(let i=0;i<23;i++){
      const u=i/22, on=u<=q, c=u>0.82?[255,59,48]:(u>0.6?[255,212,0]:[0,230,118]);
      rect(b,52+i*3,10,2.2,22,on?c:scale(c,0.1));
      if(on&&i===Math.floor(q*22)) glow(b,53+i*3,21,7,c,0.6);
    }
    text7(b,Math.round(7000+q*5000)+' RPM',52,36,[200,206,222]);
    for(let i=1;i<=8;i++){
      const on=i===n, x=56+(i-1)*9;
      vtext(b,String(i),x,50,8,on?[255,255,255]:[90,96,120],{th:on?1.8:1.2});
      if(on) rect(b,x-1,61,6,1.6,[0,230,118]);
    }
    if(q>0.93){ for(let i=0;i<b.length;i++) b[i]+=70; }
    bloom(b,0.3,2,90);
    fin(b,p,C,0.2);
  });

/* ── Rev lights ── */
P('revlights','Rev lights','F1',
  "La rampe de quinze LED du volant, dessinée en vrai avec ses halos, s'allume en vert, jaune puis rouge au rythme du compte-tours, et vire au bleu clignotant au moment du shift.",
  'Rampe de LED + compte-tours + flash bleu',4,
  [['#00e676','Vert'],['#ffd400','Jaune'],['#ff3b30','Rouge']],
  function(b,t){
    const C=4, p=t%C, q=p/C, n=Math.round(q*15), sh=q>0.9&&Math.floor(p*16)%2;
    vgrad(b,[6,6,12],[1,1,4]);
    rrect(b,4,5,120,54,12,[14,14,22]); rrect(b,4,5,120,54,12,[50,54,72],1,false,1.4);
    for(let k=0;k<15;k++){
      const x=12+k*7.43, on=k<n, c=sh?[110,70,255]:(k<5?[0,230,118]:(k<10?[255,212,0]:[255,59,48]));
      disc(b,x,17,3.3,on||sh?c:scale(c,0.1));
      if(on||sh) glow(b,x,17,6,c,0.6);
    }
    if(q>0.9&&sh) ctr(b,'SHIFT',64,30,18,[150,120,255],{th:3.2});
    else { const rpm=4000+Math.round(q*8200), s=String(rpm).replace(/(\d)(\d{3})$/,'$1 $2'); ctr(b,s,64,31,18,[255,255,255],{th:3}); }
    text7(b,'RPM',56,52,[130,138,164]);
    bloom(b,0.35,2,80);
  });

/* ── Tour en cours ── */
P('laptimer','Tour en cours','F1',
  "Un damier sombre glisse en fond derrière un grand panneau de bord : le numéro de tour avance, la barre de course se remplit et le chrono du tour défile.",
  'Damier + compteur de tours + barre',9,
  [['#ffffff','Texte'],['#2a2a30','Damier'],['#000000','Fond']],
  function(b,t){
    const C=9, p=t%C;
    damier(b,8,(p/C)*16,[26,26,32],[6,6,8],1);
    const lap=12+Math.floor(p/1.5), q=p%1.5, flash=q<0.25?1-q/0.25:0;
    rrect(b,10,8,108,48,8,[6,8,14],0.88); rrect(b,10,8,108,48,8,[200,206,224],0.6,false,1.2);
    vtext(b,'LAP',18,11,8,[170,178,200],{th:1.6});
    const s=lap+'/58';
    vtext(b,s,64-vtextW(s,21)/2,23,21,[255,255,255],{th:3.8});
    if(flash>0) vtext(b,s,64-vtextW(s,21)/2,23,21,[255,212,0],{th:8,a:0.4*flash,add:true});
    rrect(b,18,47,92,4,2,[30,34,52]); rrect(b,18,47,Math.max(3,92*lap/58),4,2,[255,212,0]);
    const sec=(p*13.7)%90, tt=Math.floor(sec/60)+':'+(sec%60<10?'0':'')+(sec%60).toFixed(1);
    text7(b,tt,82,13,[0,230,118]);
    bloom(b,0.25,2,110);
    fin(b,p,C,0.25);
  });

/* ── Depassement ── */
P('overtake','Dépassement','F1',
  "Deux monoplaces vues de profil roulent roue contre roue : la bleue, sur la ligne extérieure, déborde la rouge et la dépasse sur fond de tribunes et de vibreurs qui défilent.",
  'Deux monoplaces + parallaxe + vibreurs',8,
  [['#2f6fff','Attaquant'],['#e10600','Attaqué'],['#000308','Piste']],
  function(b,t){
    const C=8, p=t%C;
    vgrad(b,[6,10,30],[22,18,34]);
    const o1=((p/C)*Math.round(C*3)%1)*12;
    for(let x=-12;x<W+12;x+=12) rect(b,x+o1,10,7,5,[40,44,70],0.8);
    rect(b,0,15,W,2,[60,64,96],0.6);
    rect(b,0,34,W,30,[26,28,36]);
    for(let x=-16;x<W+16;x+=16) rect(b,x+(((p/C)*Math.round(C*5))%1)*16,43,8,1.6,[80,82,100],0.7);
    for(let x=-12;x<W+12;x+=12){ const c=((Math.floor((x+((p/C)*Math.round(C*5)%1)*12)/12))&1)?[225,20,20]:[240,240,244]; rect(b,x+((p/C)*Math.round(C*5)%1)*12,60,12,4,c); }
    const bx=lerp(-95,142,smooth(0.3,6.7,p)), rx=28+3*osc(t,C,2);
    const near=Math.abs(bx-rx)<44;
    monoplace(b,bx,42,0.85,[40,100,255],[255,255,255],(p/C)*TAU*40,[255,214,0]);
    for(let k=0;k<4;k++) line(b,bx-30-k*8,30+k*2.4,bx,30+k*2.4,1.2,[80,140,255],0.3,true);
    monoplace(b,rx,58,1.2,[218,12,8],[255,214,0],(p/C)*TAU*40,[240,240,246]);
    if(near){ const f=Math.floor(p*10)%2?1:0.55; ctr(b,'OVERTAKE!',64,22,11,[255,255,255],{th:2.2,a:f}); lueur(b,'OVERTAKE!',64,22,11,[255,80,40],0.4*f); }
    bloom(b,0.25,2,110);
    fin(b,p,C,0.2);
  });

/* ── Course sous la pluie ── */
P('rainrace','Course sous la pluie','F1',
  "La pluie tombe en biais sur la piste détrempée, les phares se reflètent en longues traînées, des anneaux naissent dans les flaques et une monoplace passe en soulevant son panache d'eau.",
  'Pluie + reflets + flaques + gerbes',8,
  [['#8fc6ff','Pluie'],['#1a3050','Piste'],['#ffffff','Gerbes']],
  function(b,t){
    const C=8, p=t%C;
    vgrad(b,[8,14,28],[26,40,66]);
    rect(b,0,34,W,30,(qx,qy)=>mix([18,26,42],[8,12,22],(qy-34)/30));
    rect(b,0,33,W,1.2,[90,110,150],0.6);
    for(let i=0;i<9;i++){ const x=8+i*15+rnd(i,1)*8, c=i%2?[255,200,120]:[255,255,255];
      glow(b,x,32,3,c,0.8); line(b,x,34,x+rnd(i,2)*2-1,52,2.4,c,0.14+0.08*Math.sin(p/C*TAU*3+i),true); }
    for(let k=0;k<9;k++){ const ph=((p/C)*2+rnd(k,5))%1; ring(b,6+rnd(k,6)*116,40+rnd(k,7)*20,1+ph*6,0.6,[150,180,230],(1-ph)*0.6,true); }
    const cx=-80+smooth(1.0,5.6,p)*(W+120);
    if(p>0.9&&p<5.8){
      for(let k=0;k<30;k++){ const ph=((p*4)+rnd(k,1))%1, x=cx+8-ph*46-rnd(k,2)*8, y=56-ph*rnd(k,3)*16-rnd(k,4)*3;
        disc(b,x,y,1.4+ph*2.4,[200,220,255],(1-ph)*0.45,true); }
      monoplace(b,cx,58,0.8,[38,86,200],[255,200,0],p*22,[40,170,70]);
      poly(b,[cx+56,46, cx+120,38, cx+120,54],[255,240,200],0.12,true);
      glow(b,cx+54,48,4,[255,240,200],0.9);
    }
    for(let k=0;k<130;k++){
      const ph=((p/C)*5+rnd(k,1))%1, x=rnd(k,2)*(W+40)-ph*14, y=ph*(H+16)-8;
      line(b,x,y,x-3,y-8,0.9,[150,200,255],0.55,true);
    }
    bloom(b,0.25,2,110);
  });

/* ── Limiteur de stand ── */
P('pitlimiter','Limiteur de stand','F1',
  "Le panneau 80 km/h cerclé de rouge palpite, les bandes de danger orange et noir défilent en haut et en bas, et PIT LIMITER clignote : le limiteur est enclenché.",
  'Panneau + bandes de danger + clignotement',6,
  [['#ff8c00','Orange'],['#ffffff','Texte'],['#1a0e00','Fond']],
  function(b,t){
    const C=6, p=t%C, f=Math.floor(p*4)%2;
    vgrad(b,f?[52,22,0]:[16,8,0],[8,3,0]);
    const off=((p/C)*Math.round(C*3)%1)*16;
    for(const y0 of [0,57]) for(let x=-24;x<W+24;x+=16){
      const xx=x+off; poly(b,[xx,y0+7,xx+8,y0+7,xx+16,y0,xx+8,y0],[255,140,0]);
      poly(b,[xx+8,y0+7,xx+16,y0+7,xx+24,y0,xx+16,y0],[10,6,0]);
    }
    const r=24*(f?1.04:1);
    disc(b,32,32,r+3,[255,140,0],f?0.35:0.12,true);
    disc(b,32,32,r,[245,245,248]); ring(b,32,32,r-4,3.4,[225,10,10]);
    ctr(b,'80',32,23,18,[10,10,14],{th:3.6});
    vtext(b,'PIT',68,11,24,[255,140,0],{th:9,a:0.28*(f?1:0.4),add:true});
    vtext(b,'PIT',68,11,24,[255,255,255],{th:4.6,a:f?1:0.55});
    vtext(b,'LIMITER',66,40,9,[255,170,40],{th:1.7,a:f?1:0.55});
    text7(b,'80 KM/H',66,52,[255,255,255]);
    bloom(b,0.3,2,90);
  });

/* ── Championnat constructeurs ── */
P('constructors','Championnat','F1',
  "Six colonnes d'écuries montent à leurs couleurs avec leur total de points qui compte, reflets sur chaque barre, et une couronne dorée vient se poser sur le leader.",
  'Barres comparées + points + couronne',8,
  [['#2f6fff','Red Bull'],['#e10600','Ferrari'],['#c0c0c0','Autres']],
  function(b,t){
    const C=8, p=t%C;
    vgrad(b,[6,6,16],[2,2,8]);
    vtext(b,'CONSTRUCTEURS',124-vtextW('CONSTRUCTEURS',7),3,7,[200,206,226],{th:1.3});
    const T=[['RBR',640,[47,111,255]],['FER',540,[225,6,0]],['MER',420,[0,210,140]],['HAA',300,[240,240,245]],['MCL',210,[255,140,0]],['ALP',120,[190,100,255]]];
    rect(b,4,57,120,1.2,[70,74,96]);
    T.forEach(([n,pts,c],i)=>{
      const g=easeOut((p-0.3-i*0.25)/1.3), h=pts/640*36*g, x=9+i*20;
      if(h>0.3){
        rect(b,x,57-h,14,h,(qx,qy)=>mix(scale(c,1.1),scale(c,0.45),clamp((qy-(57-h))/Math.max(1,h),0,1)));
        rect(b,x,57-h,14,1.6,scale(c,1.3)); rect(b,x+1.5,57-h,2,h,[255,255,255],0.25);
        text7(b,String(Math.round(pts*g)),x+7-tw7(String(Math.round(pts*g)))/2,57-h-9,[255,255,255]);
      }
      text3(b,n,x+7-tw3(n)/2+1,59,c);
    });
    const cg=smooth(2.2,3.2,p);
    if(cg>0){ const x=9+7, y=57-36-18-(1-cg)*8; poly(b,[x-6,y+8,x-7,y,x-3,y+4,x,y-2,x+3,y+4,x+7,y,x+6,y+8],[255,212,40],cg); glow(b,x,y+4,7,[255,220,80],0.5*cg); }
    bloom(b,0.3,2,100);
    fin(b,p,C,0.3);
  });

/* ── Panneau de stand ── */
P('pitboard','Panneau de stand','F1',
  "Le panneau de stand noir cerclé de blanc, tenu au bord de la piste, affiche P1 et l'écart qui fond ; une monoplace file derrière en soufflant le panneau.",
  'Panneau + écart + monoplace de passage',8,
  [['#ffffff','Chiffres'],['#00e676','Écart'],['#101418','Panneau']],
  function(b,t){
    const C=8, p=t%C;
    vgrad(b,[18,22,30],[8,10,14]);
    rect(b,0,0,W,12,[40,46,58]); for(let x=0;x<W;x+=16) rect(b,x,0,2,12,[24,28,36]);
    rect(b,0,50,W,14,[30,32,38]); rect(b,0,50,W,1.2,[110,116,130]);
    for(let x=-24;x<W+24;x+=24) rect(b,x+((p/C)*Math.round(C*3)%1)*24,58,12,2,[100,104,118],0.8);
    const bob=Math.sin(p/C*TAU*2)*1.2;
    rect(b,62,50,4,14,[110,116,130]);
    const y0=12+bob;
    rrect(b,10,y0,108,40,5,[8,10,14]); rrect(b,10,y0,108,40,5,[236,238,244],1,false,2);
    vtext(b,'P1',20,y0+8,24,[255,255,255],{th:4.2});
    const gap='+'+(2.4-clamp(p/C,0,1)*1.9).toFixed(1);
    vtext(b,gap,72,y0+8,16,[0,230,118],{th:2.8});
    text3(b,'GAP',72,y0+29,[150,160,180]); text3(b,'LAP 12',90,y0+29,[150,160,180]);
    if(p>5.2&&p<7.4){ const q=(p-5.2)/2.2, x=-90+q*(W+150); for(let k=0;k<5;k++) line(b,x-30-k*10,50+k*2,x,50+k*2,1.2,[200,210,230],0.25,true); monoplace(b,x,60,0.72,[200,10,10],[255,214,0],p*20); }
    bloom(b,0.25,2,110);
    fin(b,p,C,0.25);
  });

})();

/* ═════ F1 2026 — 21 pilotes et 11 ecuries (32 animations) ═════
   Realise par domo-lab31 - Kenny3231
   Grille 2026 : Verstappen court avec le 3 (animation `max`), Norris porte
   le 1 de champion du monde. c1 livree, c2 fond, c3 accent, tx couleur du
   nom de l'ecurie dans les textes. */
(()=>{

const EC26={
  mclaren: {n:'MCLAREN',      ab:'MCL', full:'MCLAREN F1 TEAM',  c1:[255,128,0],   c2:[14,12,14], c3:[90,200,255], tx:[255,140,20]},
  ferrari: {n:'FERRARI',      ab:'FER', full:'SCUDERIA FERRARI', c1:[225,10,10],   c2:[34,0,2],   c3:[255,214,0],  tx:[255,214,0]},
  redbull: {n:'RED BULL',     ab:'RBR', full:'RED BULL RACING',  c1:[30,65,170],   c2:[5,10,34],  c3:[230,20,10],  tx:[255,40,30]},
  mercedes:{n:'MERCEDES',     ab:'MER', full:'MERCEDES-AMG',     c1:[190,198,206], c2:[8,10,12],  c3:[0,215,190],  tx:[0,225,200]},
  aston:   {n:'ASTON MARTIN', ab:'AMR', full:'ASTON MARTIN',     c1:[0,120,90],    c2:[0,26,20],  c3:[200,255,0],  tx:[200,255,0]},
  alpine:  {n:'ALPINE',       ab:'ALP', full:'ALPINE F1 TEAM',   c1:[20,110,240],  c2:[3,12,38],  c3:[255,95,185], tx:[255,110,190]},
  williams:{n:'WILLIAMS',     ab:'WIL', full:'WILLIAMS RACING',  c1:[30,100,255],  c2:[2,10,36],  c3:[0,225,255],  tx:[0,225,255]},
  rb:      {n:'RACING BULLS', ab:'RB',  full:'RACING BULLS',     c1:[225,230,240], c2:[14,22,60], c3:[60,110,255], tx:[90,140,255]},
  haas:    {n:'HAAS',         ab:'HAA', full:'HAAS F1 TEAM',     c1:[225,228,232], c2:[16,16,18], c3:[230,20,40],  tx:[255,40,50]},
  audi:    {n:'AUDI',         ab:'AUD', full:'AUDI F1 TEAM',     c1:[175,180,188], c2:[10,10,12], c3:[245,35,45],  tx:[255,50,55]},
  cadillac:{n:'CADILLAC',     ab:'CAD', full:'CADILLAC F1 TEAM', c1:[230,230,236], c2:[6,6,8],    c3:[205,175,95], tx:[225,195,110]},
};
const NOMS26={mclaren:'McLaren',ferrari:'la Scuderia Ferrari',redbull:'Red Bull Racing',mercedes:'Mercedes-AMG',
  aston:'Aston Martin',alpine:'Alpine',williams:'Williams',rb:'Racing Bulls',haas:'Haas',audi:'Audi',cadillac:'Cadillac'};
const PILOTES26=[
  ['norris','Lando','Norris','1','mclaren'],       ['piastri','Oscar','Piastri','81','mclaren'],
  ['leclerc','Charles','Leclerc','16','ferrari'],  ['hamilton','Lewis','Hamilton','44','ferrari'],
  ['hadjar','Isack','Hadjar','6','redbull'],
  ['russell','George','Russell','63','mercedes'],  ['antonelli','Kimi','Antonelli','12','mercedes'],
  ['alonso','Fernando','Alonso','14','aston'],     ['stroll','Lance','Stroll','18','aston'],
  ['gasly','Pierre','Gasly','10','alpine'],        ['colapinto','Franco','Colapinto','43','alpine'],
  ['albon','Alex','Albon','23','williams'],        ['sainz','Carlos','Sainz','55','williams'],
  ['lawson','Liam','Lawson','30','rb'],            ['lindblad','Arvid','Lindblad','41','rb'],
  ['ocon','Esteban','Ocon','31','haas'],           ['bearman','Oliver','Bearman','87','haas'],
  ['hulkenberg','Nico','Hülkenberg','27','audi'],  ['bortoleto','Gabriel','Bortoleto','5','audi'],
  ['perez','Sergio','Pérez','11','cadillac'],      ['bottas','Valtteri','Bottas','77','cadillac'],
];
const titre=s=>s.toLowerCase().replace(/(^|[\s-])\S/g,m=>m.toUpperCase());
const px=(b,x,y,c,k=1)=>{ const i=(y*W+x)*3; b[i]=c[0]*k; b[i+1]=c[1]*k; b[i+2]=c[2]*k; };
const ctr=(b,s,cx,y,size,col,o)=>vtext(b,s,cx-vtextW(s,size)/2,y,size,col,o);
const clair=(c,k)=>mix(c,[255,255,255],k);

/* Traits de vitesse periodiques, couleur de livree. */
function traits(b,p,C,nb,col,a,len,x0,yMin,yMax,n0){
  for(let k=0;k<nb;k++){
    const n=(n0||3)+(k%4), u=((p/C)*n+rnd(k,1))%1;
    const x=x0+u*(W-x0+len*2)-len, y=yMin+rnd(k,2)*(yMax-yMin), l=len*(0.5+rnd(k,3)*0.5);
    line(b,x-l,y,x,y,1.2,col,a*(0.4+rnd(k,4)*0.6),true);
  }
}

/* ── La monoplace F1 2026 de profil (copie du lot F1) ── */
function roue(b,cx,cy,r,rot,tyre){
  disc(b,cx,cy,r,[15,15,18]);
  ring(b,cx,cy,r*0.82,Math.max(0.5,r*0.06),tyre,0.9);
  disc(b,cx,cy,r*0.6,[122,128,140]);
  disc(b,cx,cy,r*0.47,[40,42,50]);
  for(let i=0;i<5;i++){ const a=rot+i*TAU/5; line(b,cx,cy,cx+Math.cos(a)*r*0.5,cy+Math.sin(a)*r*0.5,Math.max(0.8,r*0.13),[176,182,194]); }
  disc(b,cx,cy,r*0.15,[214,218,226]);
}
function monoplace(b,x,y,s,liv,acc,rot,tyre){
  tyre=tyre||[225,6,0];
  const X=v=>x+v*s, Y=v=>y+(v-17.5)*s;
  const T=a=>a.map((v,i)=>i%2?Y(v):X(v));
  const hi=scale(liv,1.2), lo=scale(liv,0.5), dk=scale(liv,0.55);
  ellipse(b,X(34),Y(17.5),38*s,1.7*s,[0,0,0],0.5);
  poly(b,T([1,1.4, 10.5,1.4, 10.5,9, 8.4,12.6, 3,12.6]),dk);
  poly(b,T([7,8, 10.5,8, 12.5,13.2, 8.5,13.2]),[26,28,34]);
  poly(b,T([0,2.6, 11,1.8, 11,3.6, 0,4.4]),acc);
  poly(b,T([0,5.6, 11,5, 11,6.6, 0,7.2]),hi);
  poly(b,T([6,14, 62,14, 64,15.4, 6,15.4]),[14,14,18]);
  poly(b,T([9,14.4, 9,10.4, 14,7.6, 21,6, 25,3.8, 29,3.8, 31,6.6, 37,8, 44,9.2, 54,11, 63,12.4, 68,13.1, 68,14.6]),
    (qx,qy)=>mix(hi,lo,clamp((qy-Y(3.8))/(10.8*s),0,1)));
  poly(b,T([12,12, 31,9.2, 31,10.6, 12,13.4]),acc,0.95);
  poly(b,T([26,4.6, 29,4.6, 29.4,6.4, 26,6.4]),[10,10,14]);
  ellipse(b,X(34.4),Y(8.4),4.2*s,1.7*s,[8,8,12]);
  disc(b,X(34.6),Y(6.6),2.3*s,acc);
  ellipse(b,X(35.8),Y(6.7),1.2*s,0.8*s,[10,12,20]);
  polyline(b,T([31.2,8.4, 32.4,5.4, 37.6,4.7, 39.2,8.8]),Math.max(1,1.1*s),[185,190,200]);
  line(b,X(37.6),Y(4.7),X(38.9),Y(8.6),Math.max(1,0.9*s),[185,190,200]);
  roue(b,X(17.5),Y(11.5),6*s,rot,tyre);
  roue(b,X(52.5),Y(12.3),5.2*s,rot*1.15,tyre);
  poly(b,T([51,15.2, 69,14.8, 69,16.6, 51,16.9]),[22,24,30]);
  poly(b,T([52,15.9, 68,15.5, 68,16.2, 52,16.4]),acc);
  poly(b,T([64.4,12.6, 69.4,12.6, 69.4,16.9, 64.4,16.9]),dk);
}

/* ═══ Un pilote : numero geant a gauche (halo a l'accent de l'ecurie), la
   monoplace aux couleurs de la livree qui roule en place sur un sol qui
   defile, et une bande de nom qui traverse en entier. ═══ */
const SP=11;
for(const [id,prenom,nom,num,ek] of PILOTES26){
  const e=EC26[ek];
  const NOM=sansAccents(prenom+' '+nom).toUpperCase()+'  -  ', ET=e.n+'   ';
  const tW=vtextW(NOM,SP)+vtextW(ET,SP), span=scrollSpan(tW,0,W-1), C=q02(span/34), v=span/C;
  const S=num.length>1?38:42, nw=vtextW(num,S), nx=33-nw/2, ny=3+(42-S)/2;
  P(id,prenom+' '+nom,e.n+' #'+num,
    `Le ${num} en géant avec un halo aux couleurs de ${NOMS26[ek]}, la monoplace de la livrée qui roule en place au-dessus d'une bande où le nom du pilote défile en entier.`,
    'Numéro + monoplace + défilement',C,
    [[hex(e.c1),'Livrée'],[hex(e.c3),'Accent'],['#ffffff','Numéro']],
    function(b,t){
      const p=t%C, pul=0.86+0.14*osc(t,C,Math.round(C/1.4));
      vgrad(b,mix(e.c2,e.c1,0.2),scale(e.c2,0.45));
      poly(b,[70,0,128,0,128,46,38,46],e.c1,0.14);
      line(b,72,0,40,46,3,e.c3,0.35,true);
      traits(b,p,C,16,e.c1,0.5,24,64,8,40,3);
      // sol
      rect(b,0,40,W,6,[20,20,26]); rect(b,0,40,W,1,clair(e.c1,0.2),0.8);
      const off=((p/C)*Math.round(C*2.2)%1)*20;
      for(let x=-20;x<W+20;x+=20) rect(b,x+off,43,10,1.6,[100,100,116],0.8);
      // numero : halo, contour, remplissage degrade
      vtext(b,num,nx,ny,S,e.c3,{th:S*0.5,a:0.3*pul,add:true});
      vtext(b,num,nx,ny,S,e.c3,{th:S*0.16+3,a:0.9});
      vtext(b,num,nx,ny,S,(qx,qy)=>mix([255,255,255],clair(e.c1,0.45),clamp((qy-ny)/S,0,1)),{th:S*0.16+1});
      // monoplace
      monoplace(b,64,41+osc(t,C,Math.round(C*0.9))*0.4,0.88,e.c1,e.c3,(p/C)*TAU*40);
      // bande de nom
      rect(b,0,47,W,17,scale(e.c2,0.7)); rect(b,0,47,W,1.6,e.c1); rect(b,0,48.6,W,0.8,e.c3,0.8);
      const x=scrollLoop(tW,0,W-1,p,v), x2=vtext(b,NOM,x,51,SP,[255,255,255]);
      vtext(b,ET,x2,51,SP,e.tx);
      bloom(b,0.3,2,110);
      voile(b,fenetre(p,0,C,0.3));
    });
}

/* ═══ Une ecurie : la monoplace traverse en grand dans ses traînées, puis
   le nom de l'equipe defile en grand au-dessus de ses deux pilotes. ═══ */
const ECURIES26=[
  ['mclaren','McLaren','mclaren'],['ferrari','Scuderia Ferrari','ferrari'],
  ['mercedes','Mercedes-AMG','mercedes'],['astonmartin','Aston Martin','aston'],
  ['alpine','Alpine','alpine'],['williams','Williams Racing','williams'],
  ['racingbulls','Racing Bulls','rb'],['haas','Haas F1 Team','haas'],
  ['audi','Audi F1 Team','audi'],['cadillac','Cadillac F1 Team','cadillac'],
];
const PASS=3.4, ST=18;
for(const [id,nom,ek] of ECURIES26){
  const e=EC26[ek], duo=PILOTES26.filter(q=>q[4]===ek);
  const TT=e.full+'   ', tW=vtextW(TT,ST);
  const D=q02(scrollSpan(tW,0,W-1)/38), C=Math.round((PASS+D)*5)/5;
  const noms=duo.map(q=>sansAccents(q[2]).toUpperCase());
  P(id,nom,'F1 2026',
    `La monoplace aux couleurs de ${NOMS26[ek]} traverse la dalle en grand dans ses traînées, puis le nom de l'équipe défile au-dessus de ses deux pilotes : ${duo.map(q=>'#'+q[3]+' '+titre(sansAccents(q[2]))).join(' et ')}.`,
    'Monoplace + traînées + titre + pilotes',C,
    [[hex(e.c1),'Livrée'],[hex(e.c3),'Accent'],[hex(e.c2),'Fond']],
    function(b,t){
      const p=t%C;
      vgrad(b,mix(e.c2,e.c1,0.22),scale(e.c2,0.4));
      if(p<PASS){
        rect(b,0,52,W,12,[20,20,26]); rect(b,0,52,W,1.2,clair(e.c1,0.2),0.8);
        const off=((p/PASS)*7%1)*24;
        for(let x=-24;x<W+24;x+=24) rect(b,x+off,58,12,2,[100,100,116],0.8);
        const cx=-110+(p/PASS)*(W+160), cy=54, fr=Math.floor(p*25);
        for(let k=0;k<8;k++){ const y=cy-3-k*3; line(b,cx-90,y,cx,y,1.5,e.c1,(0.1+0.25*rnd(k,fr%7))*(1-k/10),true); }
        monoplace(b,cx,cy,1.55,e.c1,e.c3,(p/PASS)*TAU*10);
        for(let s=0;s<6;s++) if(rnd(fr,s)<0.6) addPx(b,cx+10+rnd(fr,s+9)*70,cy+1,255,150+rnd(fr,s+20)*90,30,0.95);
        voile(b,Math.min(clamp(p/0.2,0,1),clamp((PASS-p)/0.2,0,1)));
      } else {
        const q=p-PASS;
        traits(b,q,D,10,e.c1,0.35,24,0,6,30,2);
        const x=scrollOnce(tW,0,W-1,q,D);
        vtext(b,TT,x,7,ST,e.c1,{th:ST*0.42,a:0.28,add:true});
        vtext(b,TT,x,7,ST,(qx,qy)=>mix([255,255,255],clair(e.c1,0.5),clamp((qy-7)/ST,0,1)),{th:ST*0.2});
        rect(b,0,29,W,1.4,e.c1,0.9); rect(b,0,30.6,W,0.8,e.c3,0.8);
        for(let i=0;i<2;i++){
          const x0=3+i*63, sh=((q/D)%1)*(W+30)-15;
          rrect(b,x0,33,59,29,4,scale(e.c2,1.2),0.9); rrect(b,x0,33,59,29,4,e.c1,0.6,false,1);
          rect(b,x0+1,34,4,27,e.c1);
          vtext(b,duo[i][3],x0+10,37,14,[255,255,255],{th:2.4});
          vtext(b,duo[i][3],x0+10,37,14,e.c3,{th:6,a:0.2,add:true});
          vtext(b,noms[i],x0+10,55,6.4,e.tx,{th:1.2});
          for(let yy=36;yy<62;yy++) for(let xx=x0+1;xx<x0+58;xx++){ const d=xx+yy*0.5-sh; if(d>-6&&d<6) addPx(b,xx,yy,255,255,255,0.08*(1-Math.abs(d)/6)); }
        }
        voile(b,Math.min(clamp(q/0.25,0,1),clamp((D-q)/0.3,0,1)));
      }
      bloom(b,0.3,2,110);
    });
}

/* ═══ La grille 2026 : onze cartes d'ecurie, deux numeros chacune, qui
   defilent entre les livrees. ═══ */
{
  const ordre=['mclaren','ferrari','redbull','mercedes','aston','alpine','williams','rb','haas','audi','cadillac'];
  const CW=40, cartes=[null].concat(ordre);
  const TOT=cartes.length*CW, span=scrollSpan(TOT,0,W-1), C=q02(span/44), v=span/C;
  P('grille2026','Grille F1 2026','F1 2026',
    "Onze cartes d'écurie défilent à leurs couleurs avec leur sigle et leurs deux numéros en grand : les vingt-deux voitures de la saison, de McLaren à Cadillac.",
    'Cartes d’écurie + numéros en défilement',C,
    [['#ff8000','McLaren'],['#e10a0a','Ferrari'],['#1e41aa','Red Bull']],
    function(b,t){
      const p=t%C;
      vgrad(b,[8,8,14],[2,2,5]);
      const sx=scrollLoop(TOT,0,W-1,p,v);
      cartes.forEach((ek,i)=>{
        const x=sx+i*CW; if(x>W||x+CW<0) return;
        if(!ek){
          rrect(b,x,2,CW-3,60,4,[14,14,22]);
          ctr(b,'F1',x+(CW-3)/2,10,18,[255,255,255],{th:3.4});
          ctr(b,'2026',x+(CW-3)/2,34,9,[230,30,30],{th:1.8});
          text7(b,'GRILLE',x+3,50,[150,156,176]);
          return;
        }
        const e=EC26[ek], nums=(ek==='redbull'?['3']:[]).concat(PILOTES26.filter(q=>q[4]===ek).map(q=>q[3]));
        rrect(b,x,2,CW-3,60,4,(qx,qy)=>mix(mix(e.c2,e.c1,0.25),scale(e.c2,0.6),(qy-2)/60));
        rect(b,x+1,3,CW-5,4,e.c1);
        text7(b,e.ab,x+(CW-3)/2-tw7(e.ab)/2,10,e.tx);
        nums.slice(0,2).forEach((n,k)=>{ const cy=21+k*21; ctr(b,n,x+(CW-3)/2,cy,14,[255,255,255],{th:2.4}); vtext(b,n,x+(CW-3)/2-vtextW(n,14)/2,cy,14,e.c3,{th:5.4,a:0.18,add:true}); });
        rect(b,x+6,38,CW-15,1,e.c3,0.6);
        rect(b,x+1,58,CW-5,3,e.c1);
      });
      bloom(b,0.25,2,110);
    });
}

})();

/* ═════ RUGBY — 13 clubs du Top 14, deux generiques, dix animations ═════
   Realise par domo-lab31 - Kenny3231
   Le Stade Toulousain a sa propre animation (`stade`). Chaque club a un
   motif a lui pour que deux clubs aux memes couleurs ne se confondent pas :
   volcans d'Auvergne, avirons de Bayonne, senyera catalane, hermine
   bretonne, tour Eiffel... Phase A : motif plein cadre et sigle en grand.
   Phase B : le nom defile entre deux liseres. */
(()=>{

const titre=s=>s.toLowerCase().replace(/(^|[\s-])\S/g,m=>m.toUpperCase());
const ctr=(b,s,cx,y,size,col,o)=>vtext(b,s,cx-vtextW(s,size)/2,y,size,col,o);
const mc=(a,b,t)=>[lerp(a[0],b[0],t),lerp(a[1],b[1],t),lerp(a[2],b[2],t)];
const lum=c=>c[0]+c[1]+c[2];
const fin=(b,p,C,f)=>voile(b,fenetre(p,0,C,f||0.3));

/* Ballon ovale oriente selon ang (rayon long L). */
function ballon(b,x,y,L,ang){
  const ca=Math.cos(ang), sa=Math.sin(ang), n=16, pts=[];
  for(let i=0;i<n;i++){
    const a=i*TAU/n, c=Math.cos(a), s=Math.sin(a);
    const ex=Math.sign(c)*Math.pow(Math.abs(c),0.8)*L, ey=Math.sign(s)*Math.pow(Math.abs(s),1.15)*L*0.56;
    pts.push(x+ex*ca-ey*sa, y+ex*sa+ey*ca);
  }
  poly(b,pts,(qx,qy)=>mix([250,244,232],[176,166,150],clamp(((qx-x)*-sa+(qy-y)*ca)/(L*0.6)*0.5+0.5,0,1)));
  polyline(b,pts.concat(pts.slice(0,2)),0.9,[96,86,74],0.8);
  line(b,x-L*0.45*ca,y-L*0.45*sa,x+L*0.45*ca,y+L*0.45*sa,0.9,[96,86,74],0.9);
  for(let k=-2;k<=2;k++){ const qx=x+k*L*0.17*ca, qy=y+k*L*0.17*sa; line(b,qx-sa*L*0.13,qy+ca*L*0.13,qx+sa*L*0.13,qy-ca*L*0.13,0.8,[96,86,74],0.9); }
}

/* ═════ Les motifs des clubs (plein cadre 128x64) ═════ */
const TOUR=(()=>{ const L=[[-13,64],[-10.5,54],[-7,44],[-4.6,35],[-3,27],[-1.8,18],[-1,9],[-0.4,2]], pts=[];
  for(const [dx,y] of L) pts.push(100+dx,y); for(let i=L.length-1;i>=0;i--) pts.push(100-L[i][0],L[i][1]); return pts; })();
const HERM=[0,-6, 3.4,-0.4, 1.4,0.4, 3.2,5.4, 0,3, -3.2,5.4, -1.4,0.4, -3.4,-0.4];
const MOTIFS14={
  /* UBB : chevrons blancs qui avancent sur le bordeaux */
  chevrons(b,p,c1,c2){
    fill(b,(x,y)=>{
      const v=(((x+Math.abs(y-32)*1.15-p*24)%26)+26)%26, k=smooth(0,1.4,v)*(1-smooth(7,8.4,v))*0.85;
      return [lerp(c1[0],c2[0],k)*0.9,lerp(c1[1],c2[1],k)*0.9,lerp(c1[2],c2[2],k)*0.9];
    });
  },
  /* Toulon : diagonale rouge et noir qui bat au rythme du pilou-pilou */
  pilou(b,p,c1,c2){
    const bt=p%0.85, beat=Math.exp(-bt*5), kk=0.55+0.45*beat;
    fill(b,(x,y)=>{ const a=clamp(0.5-((x+y*1.4)-109)/1.6,0,1), c=mc(c2,c1,a); return [c[0]*kk,c[1]*kk,c[2]*kk]; });
    ring(b,64,32,(bt/0.85)*72,2.2,c1,0.55*beat,true);
    ring(b,64,32,(bt/0.85)*50,1.2,[255,255,255],0.25*beat,true);
  },
  /* Clermont : chaine des Puys bleue sur ciel jaune, fumee qui s'eleve */
  volcans(b,p,c1,c2){
    vgrad(b,scale(c1,1.05),mc(c1,[255,110,0],0.5));
    disc(b,100,16,9,[255,250,200],0.8); glow(b,100,16,14,[255,230,120],0.6);
    const cone=(cx,h,w,c)=>{ poly(b,[cx-w,64,cx-w*0.17,64-h,cx-w*0.07,64-h+3,cx+w*0.07,64-h+3,cx+w*0.17,64-h,cx+w,64],c); };
    cone(24,34,34,mc(c2,c1,0.5)); cone(100,30,32,mc(c2,c1,0.5));
    cone(62,42,40,scale(c2,0.85)); cone(8,24,24,scale(c2,0.6)); cone(120,22,22,scale(c2,0.6));
    for(let k=0;k<6;k++){ const u=((p*0.35+k/6)%1); disc(b,62+Math.sin(u*6+k)*3.5,22-u*20,2+u*6,[210,210,220],(1-u)*0.5); }
    glow(b,62,23,4,[255,140,40],0.7);
  },
  /* La Rochelle : houle noire sur le jaune, ecume a la crete */
  vagues(b,p,c1,c2){
    vgrad(b,scale(c1,1.05),scale(c1,0.8));
    for(let j=0;j<4;j++){
      const base=26+j*9, am=3+j*0.8, col=mc([40,34,6],c2,j/3);
      for(let x=0;x<W;x++){
        const cr=base+am*Math.sin(x*(0.07+j*0.01)-p*(2.6+j*0.5)+j*1.7)+am*0.4*Math.sin(x*0.17+p*2+j);
        for(let y=Math.max(0,Math.floor(cr));y<H;y++) setPx(b,x,y,col[0],col[1],col[2],y===Math.floor(cr)?1-(cr-Math.floor(cr)):1);
        addPx(b,x,Math.round(cr),255,255,255,0.4);
      }
    }
  },
  /* Racing 92 : cerceaux ciel et blanc qui descendent */
  cerceaux(b,p,c1,c2){
    fill(b,(x,y)=>{
      const v=(((y-p*15)%16)+16)%16, k=smooth(7.3,8.7,v)*(1-smooth(15.3,16,v))+ (v<0.7?smooth(0,0.7,0.7-v):0);
      const c=mc(c1,c2,clamp(k,0,1)), sh=0.8+0.2*Math.cos((x-64)/64*1.3);
      return [c[0]*sh,c[1]*sh,c[2]*sh];
    });
  },
  /* Stade Francais : ciel rose, tour Eiffel qui scintille sous un projecteur */
  eiffel(b,p,c1,c2){
    vgrad(b,scale(c1,1.1),mc(c1,c2,0.7));
    const a=Math.sin(p*1.6)*0.5, ex=100+Math.sin(a)*80, ey=3-Math.cos(a)*80;
    poly(b,[99,3,101,3,ex+8,ey,ex-8,ey],[255,255,235],0.16,true);
    poly(b,TOUR,c2);
    rect(b,92.5,44,15,1.6,scale(c2,1.5)); rect(b,96.7,27,6.6,1.4,scale(c2,1.5)); rect(b,98.4,14,3.2,1.2,scale(c2,1.5));
    for(const [x0,y0,x1,y1] of [[89,54,106,44],[111,54,94,44],[93,44,103,35],[107,44,97,35],[96,35,103.5,27],[104,35,96.5,27]])
      line(b,x0,y0,x1,y1,0.8,scale(c2,2.2),0.7);
    arc(b,100,64,9,1.1,Math.PI,TAU,scale(c1,0.5),0.8);
    const f=Math.floor(p*10);
    for(let k=0;k<10;k++) if(rnd(f,k)<0.7){ const y=rnd(f,k+30)*58, w=1+(y/64)*11; glow(b,100+(rnd(f,k+50)*2-1)*w*0.85,y,2.2,[255,255,220],0.9); }
  },
  /* Castres : rayons blancs qui tournent sur le bleu */
  rayons(b,p,c1,c2){
    fill(b,(x,y)=>{
      const a=Math.atan2(y-32,x-64)/TAU+0.5, u=(((a*14+p*0.45)%1)+1)%1;
      const k=smooth(0,0.08,u)*(1-smooth(0.42,0.5,u)), r=clamp(Math.hypot(x-64,(y-32)*1.6)/80,0,1), v=1-0.4*r;
      return [lerp(c1[0],c2[0],k*0.9)*v,lerp(c1[1],c2[1],k*0.9)*v,lerp(c1[2],c2[2],k*0.9)*v];
    });
  },
  /* Pau : Pyrenees enneigees sur fond vert, en lent travelling */
  pyrenees(b,p,c1,c2){
    vgrad(b,mc(c1,[120,200,220],0.35),scale(c1,0.5));
    const L=[[38,17,2.2],[48,14,5],[58,10,9]];
    L.forEach(([base,am,sp],j)=>{
      const rock=scale(mc([70,92,96],c1,0.35),0.65+j*0.15), neige=0.5-j*0.1;
      for(let x=0;x<W;x++){
        const u=x+p*sp+j*40;
        const h=am*(0.55*Math.abs(Math.sin(u*0.05+j*2))+0.3*Math.abs(Math.sin(u*0.11+1+j))+0.15*Math.abs(Math.sin(u*0.23)));
        const top=base-h, sd=(5.5-j*1.3)*(0.4+h/am);
        for(let y=Math.max(0,Math.floor(top));y<H;y++){
          const cov=y===Math.floor(top)?1-(top-y):1, sn=(y-top)<sd;
          setPx(b,x,y,sn?245-j*14:rock[0],sn?248-j*10:rock[1],sn?252-j*6:rock[2],cov);
        }
      }
    });
  },
  /* Bayonne : deux avirons croises qui rament sur l'eau */
  avirons(b,p,c1,c2){
    vgrad(b,scale(c1,1.2),scale(c1,0.55));
    for(let y=40;y<H;y+=3) for(let x=0;x<W;x+=2){ const k=0.5+0.5*Math.sin(x*0.3+y*0.5-p*4); addPx(b,x,y,255,255,255,0.05+0.07*k); }
    const sw=Math.sin(p*3.2)*0.05;
    for(const s of [1,-1]){
      const x0=64-s*58, y0=32-sw*60, x1=64+s*58, y1=32+sw*60-s*26+26*0 ;
      const ax=64-62, bx=64+62;
      const ya=s>0?58:6, yb=s>0?6:58;
      line(b,ax,ya+sw*40*s,bx,yb-sw*40*s,3.2,[235,225,200]);
      const ux=(bx-ax), uy=(yb-ya-sw*80*s), l=Math.hypot(ux,uy);
      line(b,bx-ux/l*18,yb-sw*40*s-uy/l*18,bx,yb-sw*40*s,9,c2);
      line(b,bx-ux/l*16,yb-sw*40*s-uy/l*16,bx-ux/l*3,yb-sw*40*s-uy/l*3,3,scale(c1,0.7),0.8);
    }
  },
  /* Lyon : bandes diagonales rouge, blanc, noir */
  diagonale(b,p,c1,c2){
    fill(b,(x,y)=>{
      const v=(((x+y*1.2-p*24)%54)+54)%54;
      const c=v<28?c1:(v<34?[236,236,236]:c2), e=Math.min(Math.abs(v-28),Math.abs(v-34),v,54-v);
      const s=0.82+0.18*smooth(0,1.5,e);
      return [c[0]*s,c[1]*s,c[2]*s];
    });
  },
  /* Montpellier : rayures verticales bleu et blanc qui ondulent */
  bandes(b,p,c1,c2){
    fill(b,(x,y)=>{
      const v=(((x+Math.sin(y*0.14+p*3)*3-p*14)%20)+20)%20, k=smooth(9.5,11,v)*(1-smooth(19,20,v))+(v<1?1-v:0);
      const c=mc(c1,c2,clamp(k,0,1)), sh=0.8+0.2*Math.sin(v/20*TAU+1.5);
      return [c[0]*sh,c[1]*sh,c[2]*sh];
    });
  },
  /* Perpignan : la senyera catalane, or et sang, qui flotte */
  senyera(b,p,c1,c2){
    clear(b,0,0,0);
    for(let x=0;x<W;x++){
      const ph=x*0.09-p*3.6, yo=Math.sin(ph)*3+Math.sin(x*0.2+p*2.2)*1.3, sh=0.82+0.2*Math.cos(ph);
      for(let y=0;y<H;y++){
        const v=clamp((y-yo)/(64/9),0,8.99), c=(Math.floor(v)&1)?c1:c2;
        setPx(b,x,y,c[0]*sh,c[1]*sh,c[2]*sh);
      }
    }
  },
  /* Vannes : hermines bretonnes qui glissent sur le blanc */
  hermine(b,p,c1,c2){
    vgrad(b,[246,246,250],[226,230,240]);
    const off=p*9;
    for(let j=0;j<5;j++) for(let i=0;i<8;i++){
      const x=(((i*22+(j&1?11:0)+off)%176)+176)%176-22, y=(((j*18+off*0.5)%90)+90)%90-9;
      if(x<-12||x>W+12||y<-9||y>H+9) continue;
      poly(b,HERM.map((v,k)=>k%2?y+v*1.5:x+v*1.5),[12,14,24]);
    }
  },
};
const CLUBS14=[
  {id:'ubb',nom:'Union Bordeaux-Bègles',sigle:'UBB',txt:'UNION BORDEAUX-BEGLES',
   c1:[125,0,45],c2:[240,240,240],sig:[255,255,255],bgB:[60,0,22],txB:[255,255,255],m:'chevrons',
   motif:'des chevrons blancs qui avancent sur le bordeaux'},
  {id:'toulon',nom:'RC Toulon',sigle:'RCT',txt:'RC TOULON - PILOU PILOU',
   c1:[215,10,20],c2:[10,10,12],sig:[255,255,255],bgB:[10,8,8],txB:[255,40,40],m:'pilou',
   motif:'une diagonale rouge et noir qui bat au rythme du pilou-pilou'},
  {id:'clermont',nom:'ASM Clermont Auvergne',sigle:'ASM',txt:'ASM CLERMONT AUVERGNE',
   c1:[255,200,0],c2:[0,50,140],sig:[255,255,255],bgB:[0,36,105],txB:[255,205,0],m:'volcans',
   motif:'la chaîne des Puys bleue sur un ciel jaune, fumerolles et soleil'},
  {id:'larochelle',nom:'Stade Rochelais',sigle:'SR',txt:'STADE ROCHELAIS',
   c1:[255,205,0],c2:[10,10,12],sig:[10,10,12],bgB:[8,8,10],txB:[255,205,0],m:'vagues',
   motif:'une houle noire à quatre plans sur le jaune, écume à la crête'},
  {id:'racing92',nom:'Racing 92',sigle:'R92',txt:'RACING 92 - CIEL ET BLANC',
   c1:[110,185,240],c2:[245,248,252],sig:[10,30,90],bgB:[8,24,70],txB:[120,195,245],m:'cerceaux',
   motif:'des cerceaux ciel et blanc qui descendent'},
  {id:'stadefrancais',nom:'Stade Français Paris',sigle:'SF',txt:'STADE FRANCAIS PARIS',
   c1:[235,60,150],c2:[10,25,95],sig:[255,255,255],bgB:[10,20,80],txB:[255,90,170],m:'eiffel',
   motif:'la tour Eiffel qui scintille sous un projecteur, sur un ciel rose'},
  {id:'castres',nom:'Castres Olympique',sigle:'CO',txt:'CASTRES OLYMPIQUE',
   c1:[0,75,175],c2:[245,245,250],sig:[255,255,255],bgB:[0,36,96],txB:[255,255,255],m:'rayons',
   motif:'des rayons blancs qui tournent sur le bleu'},
  {id:'pau',nom:'Section Paloise',sigle:'SP',txt:'SECTION PALOISE',
   c1:[0,130,65],c2:[245,245,245],sig:[255,255,255],bgB:[0,52,26],txB:[255,255,255],m:'pyrenees',
   motif:'les Pyrénées enneigées en trois plans, sur fond vert'},
  {id:'bayonne',nom:'Aviron Bayonnais',sigle:'AB',txt:'AVIRON BAYONNAIS',
   c1:[90,175,235],c2:[250,250,252],sig:[10,40,95],bgB:[10,36,86],txB:[110,190,245],m:'avirons',
   motif:'deux avirons croisés qui rament sur l\'eau'},
  {id:'lyon',nom:'Lyon OU',sigle:'LOU',txt:'LYON OLYMPIQUE UNIVERSITAIRE',
   c1:[205,10,30],c2:[10,10,12],sig:[255,255,255],bgB:[10,10,12],txB:[255,255,255],m:'diagonale',
   motif:'des bandes diagonales rouge, blanc et noir'},
  {id:'montpellier',nom:'Montpellier HR',sigle:'MHR',txt:'MONTPELLIER HERAULT RUGBY',
   c1:[25,70,165],c2:[245,245,250],sig:[255,255,255],bgB:[10,28,78],txB:[255,255,255],m:'bandes',
   motif:'des rayures bleu et blanc qui ondulent'},
  {id:'perpignan',nom:'USA Perpignan',sigle:'USAP',txt:'USA PERPIGNAN - SANG ET OR',
   c1:[170,0,20],c2:[255,190,0],sig:[255,255,255],bgB:[56,0,8],txB:[255,195,0],m:'senyera',
   motif:'la senyera catalane, sang et or, qui flotte'},
  {id:'vannes',nom:'RC Vannes',sigle:'RCV',txt:'RUGBY CLUB VANNETAIS',
   c1:[25,75,205],c2:[245,245,250],sig:[25,75,205],bgB:[10,30,90],txB:[255,255,255],m:'hermine',
   motif:'des hermines bretonnes qui glissent sur le blanc'},
];
/* ═════ Generique Top 14 : les quatorze clubs en barres, le titre, la saison ═════ */
{
  const COUL=[[[210,10,20],[12,12,14]]].concat(CLUBS14.map(k=>[k.c1,k.c2]));
  const T='SAISON 2026-2027   ', SC2=14, tW=vtextW(T,SC2);
  const A1=2.0, A2=2.4, D=q02(scrollSpan(tW,0,W-1)/38), C=Math.round((A1+A2+D)*5)/5;
  const barres=(b,p,k)=>COUL.forEach(([c1,c2],i)=>{
    const h=easeOut((p-i*0.07)/0.7)*44, x=5+i*8.6;
    if(h<=0.3) return;
    for(let y=64-h;y<64;y+=1){
      const c=(Math.floor((64-y)/4)&1)?c2:c1, a=clamp(64-y+0.0,0,1);
      rect(b,x,y,7.4,1,[c[0]*k,c[1]*k,c[2]*k],a);
    }
    rect(b,x,64-h,7.4,1.6,[255,255,255],0.5*k); rect(b,x+1,64-h,1.6,h,[255,255,255],0.2*k);
  });
  P('top14','Générique Top 14','TOP 14',
    "Les quatorze clubs de la saison 2026-2027 montent en barres rayées à leurs couleurs, « TOP14 » s'allume en grand sous un reflet d'or qui le traverse, puis la saison défile.",
    'Barres + titre doré + défilement',C,
    [['#d4a017','Or'],['#ffffff','Titre'],['#0a0a14','Fond']],
    function(b,t){
      const p=t%C;
      vgrad(b,[6,6,20],[2,2,8]);
      if(p<A1) barres(b,p,1);
      else if(p<A1+A2){
        const q=p-A1, sw=-30+q/A2*(W+60);
        barres(b,99,0.3);
        const S=26, x=64-vtextW('TOP14',S)/2, y=14;
        vtext(b,'TOP14',x,y,S,[255,200,60],{th:S*0.5,a:0.25,add:true});
        vtext(b,'TOP14',x,y,S,[20,14,4],{th:S*0.2+3.5,a:0.9});
        vtext(b,'TOP14',x,y,S,(qx,qy)=>{ const d=qx+qy*0.4-sw, g=Math.exp(-d*d/160); return mix([255,255,255],[255,200,70],clamp(g,0,1)*0.9+0.1*(1-clamp(g,0,1))*0); },{th:S*0.2});
        ctr(b,'2026-2027',64,50,8,[212,160,23],{th:1.5,a:clamp(q/0.6,0,1)});
      } else {
        const q=p-A1-A2;
        COUL.forEach(([c1,c2],i)=>{ for(const y0 of [0,58]){ rect(b,5+i*8.6,y0,7.4,6,c1); rect(b,5+i*8.6,y0+2,7.4,2,c2); } });
        const x=scrollOnce(tW,0,W-1,q,D);
        vtext(b,T,x,24,SC2,[255,200,60],{th:SC2*0.4,a:0.22,add:true});
        vtext(b,T,x,24,SC2,[255,224,130],{th:SC2*0.2});
        voile(b,clamp((D-q)/0.3,0,1));
      }
      voile(b,fenetre(p,0,C,0.2)); bloom(b,0.25,2,120);
    });
}

/* ═════ Generique Champions Cup : nuit etoilee, la coupe monte puis se range ═════ */
function coupe(b,cx,cy,s,sweep){
  const g=(qx,qy)=>mix([255,236,120],[198,128,10],clamp((qx-(cx-16*s))/(32*s),0,1)*0.6+clamp((qy-(cy-26*s))/(50*s),0,1)*0.4);
  arc(b,cx-15*s,cy-16*s,6*s,1.5*s,Math.PI*0.5,Math.PI*1.5,[230,170,20]);
  arc(b,cx+15*s,cy-16*s,6*s,1.5*s,-Math.PI*0.5,Math.PI*0.5,[230,170,20]);
  poly(b,[cx-14*s,cy-26*s,cx+14*s,cy-26*s,cx+13*s,cy-13*s,cx+9*s,cy-4*s,cx+3*s,cy+2*s,cx-3*s,cy+2*s,cx-9*s,cy-4*s,cx-13*s,cy-13*s],g);
  rect(b,cx-2.5*s,cy+2*s,5*s,11*s,g); rrect(b,cx-12*s,cy+13*s,24*s,7*s,2*s,g); rrect(b,cx-8*s,cy+10*s,16*s,4*s,1.5*s,g);
  for(let y=cy-26*s;y<cy+20*s;y++) for(let x=cx-14*s;x<=cx+14*s;x++){ const d=x+y*0.6-(cx-14*s)-sweep*s; if(Math.abs(d)<4*s) addPx(b,x,y,255,250,200,0.5*(1-Math.abs(d)/(4*s))); }
  line(b,cx-9*s,cy-23*s,cx-8*s,cy-12*s,1.8*s,[255,250,220],0.5);
}
{
  const T='CHAMPIONS CUP   ', S3=16, tW=vtextW(T,S3), A1=3.2, X0=54;
  const D=q02(scrollSpan(tW,X0,W-1)/36), C=Math.round((A1+D)*5)/5;
  P('championscup','Générique Champions Cup','RUGBY EUROPE',
    "Nuit étoilée bleu nuit : la coupe d'or monte au centre sous un reflet, se range à gauche, et « Champions Cup » défile à ses côtés en grandes lettres dorées.",
    'Étoiles + coupe + défilement',C,
    [['#e6b422','Or'],['#1a1446','Nuit'],['#ffffff','Étoiles']],
    function(b,t){
      const p=t%C;
      vgrad(b,[4,4,26],[16,12,56]);
      for(let i=0;i<70;i++){ const k=0.2+0.8*Math.max(0,Math.sin((cyc(p,C,1.6)+rnd(i,3))*TAU)); addPx(b,rnd(i,1)*W,rnd(i,2)*H,190*k,190*k,255*k,1); }
      const rise=easeOut(p/1.1), mv=easeInOut((p-2.3)/0.8);
      const cx=lerp(64,26,mv), cy=lerp(70,34,rise), s=lerp(1.25,1,mv);
      glow(b,cx,cy-10,30*s,[255,200,60],0.35*rise);
      for(let i=0;i<8;i++){ const a=p*0.5+i*TAU/8; polyline(b,[cx,cy-8,cx+Math.cos(a)*70,cy-8+Math.sin(a)*70],4,[255,210,80],0.06*rise,true); }
      coupe(b,cx,cy,s,cyc(p,C,2.2)*60-20);
      if(p>=A1){ const q=p-A1, x=scrollOnce(tW,X0,W-1,q,D);
        vtext(b,T,x,24,S3,[255,200,60],{th:S3*0.4,a:0.22,add:true,x0:X0,x1:W-1});
        vtext(b,T,x,24,S3,[255,222,120],{x0:X0,x1:W-1}); }
      voile(b,fenetre(p,0,C,0.3)); bloom(b,0.3,2,110);
    });
}

const PH14=3.2, SC=14;
for(const k of CLUBS14){
  const T=k.txt+'   ', tW=vtextW(T,SC), D=q02(scrollSpan(tW,0,W-1)/48), C=Math.round((PH14+D)*5)/5;
  const w30=vtextW(k.sigle,30), SS=30*Math.min(1,106/w30), sx=64-vtextW(k.sigle,SS)/2, sy=32-SS/2;
  const out=lum(k.sig)>380?scale(k.bgB,0.7):[246,246,250];
  P(k.id,k.nom,'TOP 14',
    `Le sigle ${k.sigle} en grand, cerné, sur ${k.motif}, puis « ${titre(k.txt)} » qui défile entre deux liserés aux couleurs du club.`,
    'Motif plein cadre + sigle + défilement',C,
    [[hex(k.c1),'Couleur 1'],[hex(k.c2),'Couleur 2'],[hex(k.bgB),'Fond']],
    function(b,t){
      const p=t%C;
      if(p<PH14){
        MOTIFS14[k.m](b,p,k.c1,k.c2);
        vtext(b,k.sigle,sx,sy,SS,out,{th:SS*0.16+5,a:0.85});
        vtext(b,k.sigle,sx,sy,SS,k.sig,{th:SS*0.2});
        voile(b,Math.min(clamp(p/0.3,0,1),clamp((PH14-p)/0.2,0,1)));
      } else {
        const q=p-PH14, off=(q*18)%32;
        vgrad(b,scale(k.bgB,1.5),scale(k.bgB,0.7));
        for(const y0 of [0,56]) for(let x=-32;x<W+32;x+=32){
          const xx=x+off;
          poly(b,[xx,y0+8,xx+16,y0+8,xx+24,y0,xx+8,y0],k.c1); poly(b,[xx+16,y0+8,xx+32,y0+8,xx+40,y0,xx+24,y0],k.c2);
        }
        const x=scrollOnce(tW,0,W-1,q,D);
        vtext(b,T,x,25,SC,k.txB,{th:SC*0.4,a:0.2,add:true});
        vtext(b,T,x,25,SC,k.txB,{th:SC*0.2});
        voile(b,Math.min(clamp(q/0.2,0,1),clamp((D-q)/0.3,0,1)));
      }
      bloom(b,0.2,2,130);
    });
}

/* ═════ RUGBY / STADE TOULOUSAIN ═════ */
{
  const A=2.8, T='STADE TOULOUSAIN   ', S2=18, tW=vtextW(T,S2);
  const D=q02(scrollSpan(tW,0,W-1)/42), C=Math.round((A+D)*5)/5;
  const lis=(b,off)=>{ for(const y0 of [0,57]) for(let x=-32;x<W+32;x+=32){ const xx=x+off;
    poly(b,[xx,y0+7,xx+16,y0+7,xx+24,y0,xx+8,y0],[210,10,30]); poly(b,[xx+16,y0+7,xx+32,y0+7,xx+40,y0,xx+24,y0],[16,0,4]); } };
  P('stade','Stade Toulousain','ROUGE ET NOIR',
    "Le monogramme ST en grand sur des ondes rouges concentriques qui pulsent, entre deux liserés rouge et noir façon maillot, puis le nom du club défile en lettres rouges et blanches.",
    'Monogramme + ondes + liserés + défilement',C,
    [['#d20a1e','Rouge ST'],['#ffffff','Texte'],['#000000','Noir']],
    function(b,t){
      const p=t%C;
      clear(b,3,0,1);
      lis(b,(p*14)%32);
      if(p<A){
        for(let k=0;k<3;k++){ const u=((p*0.55+k/3)%1); ring(b,64,32,u*84,2.2,[210,10,30],(1-u)*0.8,true); ring(b,64,32,u*84,6,[210,10,30],(1-u)*0.2,true); }
        const pul=0.85+0.15*osc(t,C,6), S=36, x=64-vtextW('ST',S)/2, y=14;
        vtext(b,'ST',x,y,S,[210,10,30],{th:S*0.5,a:0.35*pul,add:true});
        vtext(b,'ST',x,y,S,[0,0,0],{th:S*0.2+4,a:0.8});
        vtext(b,'ST',x,y,S,[255,255,255],{th:S*0.2});
        voile(b,Math.min(clamp(p/0.25,0,1),clamp((A-p)/0.2,0,1)));
      } else {
        const q=p-A, x=scrollOnce(tW,0,W-1,q,D);
        vtext(b,T,x,24,S2,[190,6,24],{th:S2*0.42,a:0.4,add:true});
        vtext(b,T,x,24,S2,[255,252,252],{th:S2*0.2});
        voile(b,Math.min(clamp(q/0.2,0,1),clamp((D-q)/0.3,0,1)));
      }
      bloom(b,0.25,2,110);
    });
}

/* ── Essai : la chandelle franchit la ligne, ESSAI ! eclate ── */
P('essai','Essai','RUGBY',
  "La nuit sur le stade : le ballon ovale décrit sa chandelle, franchit la ligne d'en-but et s'écrase derrière les poteaux — « ESSAI ! » éclate en grand sur un flash rouge, avec ondes et confettis.",
  'Ballon + trajectoire + flash + confettis',9,
  [['#ffffff','Ballon'],['#d20a1e','Rouge ST'],['#0a0a0a','Fond']],
  function(b,t){
    const C=9, p=t%C;
    vgrad(b,[6,8,24],[18,14,36]);
    for(let i=0;i<48;i++){ const x=2+(i%24)*5.3, y=8+Math.floor(i/24)*5; disc(b,x,y,1.4,mix([60,60,90],[200,200,230],rnd(i,Math.floor(p*3))),0.8); }
    rect(b,0,34,W,2,[24,26,44]);
    glow(b,16,4,9,[255,250,220],0.6); glow(b,112,4,9,[255,250,220],0.6);
    for(let y=36;y<H;y++) for(let x=0;x<W;x++){ const st=(Math.floor((x+y*0.7)/12)&1)?1:0.82, g=0.55+0.45*(y-36)/28; const i=(y*W+x)*3; b[i]=14*st*g; b[i+1]=74*st*g; b[i+2]=28*st*g; }
    rect(b,92,36,2,28,[236,238,244]);                                  // ligne d'en-but
    rect(b,114,18,2.6,46,[236,238,244]); rect(b,104,18,2.6,46,[236,238,244]);    // poteaux
    rect(b,104,31,12.6,2.4,[236,238,244]);
    if(p<4.2){
      const u=p/4.2, e=u, x0=8, y0=54, cx=64, cy=-30, x1=100, y1=56;
      const bx=(1-e)*(1-e)*x0+2*e*(1-e)*cx+e*e*x1, by=(1-e)*(1-e)*y0+2*e*(1-e)*cy+e*e*y1;
      const dx=2*(1-e)*(cx-x0)+2*e*(x1-cx), dy=2*(1-e)*(cy-y0)+2*e*(y1-cy), ang=Math.atan2(dy,dx);
      for(let k=1;k<9;k++){ const ee=Math.max(0,e-k*0.03); disc(b,(1-ee)*(1-ee)*x0+2*ee*(1-ee)*cx+ee*ee*x1,(1-ee)*(1-ee)*y0+2*ee*(1-ee)*cy+ee*ee*y1,2.6-k*0.2,[200,205,230],0.3-k*0.03,true); }
      ellipse(b,bx,57,6*(1-clamp((57-by)/70,0,1)*0.5),1.3,[0,0,0],0.4*(1-clamp((57-by)/70,0,1)));
      ballon(b,bx,by,7.5,ang);
    } else {
      const q=p-4.2, f=easeOut(q/0.35)*(q>3.4?clamp((4.2-q)/0.8,0,1):1);
      if(q<0.35){ for(let i=0;i<b.length;i++) b[i]+=70*(1-q/0.35); }
      ballon(b,100,57-Math.abs(Math.sin(q*9))*8*Math.exp(-q*2.4),7.5,0.2+q*3);
      for(let y=0;y<H;y++) for(let x=0;x<W;x++){ const d=Math.hypot((x-64)/1.6,y-30)/50; const i=(y*W+x)*3; const g=f*Math.max(0,1-d)*0.8; b[i]=b[i]*(1-f*0.5)+210*g; b[i+1]=b[i+1]*(1-f*0.5)+10*g; b[i+2]=b[i+2]*(1-f*0.5)+30*g; }
      for(let k=0;k<3;k++) ring(b,64,30,q*60-k*10,1.8,[255,255,255],Math.max(0,0.7-q*0.22)*(q>k*0.1?1:0),true);
      const S=20*easeOut(q/0.4);
      if(S>1){ ctr(b,'ESSAI !',64,30-S/2,S,[255,40,50],{th:S*0.45,a:0.3*f,add:true}); ctr(b,'ESSAI !',64,30-S/2,S,[255,255,255],{th:S*0.2,a:f}); }
      for(let k=0;k<60;k++){ const u=((q*0.4+rnd(k,1))%1), x=rnd(k,2)*W, y=u*(H+10)-5; rect(b,x,y,2.4,1.5,k%2?[255,255,255]:[225,20,40],f*0.9); }
    }
    bloom(b,0.25,2,120);
    fin(b,p,C,0.3);
  });

/* ── Tableau d'affichage ── */
P('scoreboard','Tableau d\'affichage','RUGBY',
  "Le grand tableau du stade : TOULOUSE contre les visiteurs, chrono au centre, scores en gros chiffres à trame de LED ; l'essai transformé fait grimper le score de sept points dans un flash rouge.",
  'Scores géants + chrono + points qui montent',10,
  [['#d20a1e','Rouge ST'],['#ffffff','Score'],['#000000','Noir']],
  function(b,t){
    const C=10, p=t%C, hit=p>=5.2, fl=hit&&p<6.2?1-(p-5.2)/1.0:0;
    vgrad(b,[8,8,12],[2,2,4]);
    for(const y0 of [0,58]) for(let x=-32;x<W+32;x+=32){ const xx=x+((p*12)%32);
      poly(b,[xx,y0+6,xx+16,y0+6,xx+24,y0,xx+8,y0],[210,10,30]); poly(b,[xx+16,y0+6,xx+32,y0+6,xx+40,y0,xx+24,y0],[20,0,4]); }
    const mn=62+Math.floor(p/C*3), tt=mn+':'+(Math.floor(p*6)%60<10?'0':'')+(Math.floor(p*6)%60);
    ctr(b,tt,64,10,9,[255,200,60],{th:1.6});
    for(const [x0,nom,sc,col] of [[6,'TOULOUSE',hit?31:24,[210,10,30]],[70,'VISITEURS',17,[60,70,100]]]){
      rrect(b,x0,20,52,32,5,[6,6,10]); rrect(b,x0,20,52,32,5,col,0.9,false,1.4);
      const s=String(sc), big=x0===6&&fl>0;
      if(big) glow(b,x0+26,36,30,[255,40,50],0.7*fl);
      ctr(b,s,x0+26,24,24,[255,255,255],{th:4});
      for(let y=21;y<51;y+=2) rect(b,x0+2,y,48,0.7,[0,0,0],0.35);
      text7(b,nom,x0+26-tw7(nom)/2,55,[170,176,196]);
    }
    ctr(b,'-',64,24,16,[200,200,210],{th:3});
    if(hit&&fl>0){ vtext(b,'+7',46,6,10,[255,220,60],{th:2,a:fl}); }
    bloom(b,0.25,2,120);
    fin(b,p,C,0.3);
  });

/* ── Haka ── */
function haka(b,x,yb,s,k,bras){
  const y0=yb-26*s, c=[6,6,10], rim=[190,28,40];
  poly(b,[x-6.6*s,yb,x-5.6*s,y0+8.4*s,x+5.6*s,y0+8.4*s,x+6.6*s,yb],rim,0.8);
  disc(b,x,y0+3.6*s,5*s,rim,0.8);
  poly(b,[x-6*s,yb,x-5*s,y0+9*s,x+5*s,y0+9*s,x+6*s,yb],c);
  disc(b,x,y0+4*s,4.4*s,c);
  line(b,x-5*s,y0+11*s,x-9*s,y0+(bras?-1:14)*s,3*s,c); line(b,x+5*s,y0+11*s,x+9*s,y0+(bras?-1:14)*s,3*s,c);
}
P('haka','Haka','RUGBY',
  "Le haka frappe en rythme : une ligne de silhouettes noires bondit sur chaque appui sous les projecteurs rouges, la terre résonne en ondes, et « KA MATE » claque en grand, bras levés.",
  'Silhouettes + ondes + percussion',6,
  [['#000000','Noir'],['#e8e8f0','Frappe'],['#1a1a20','Fond']],
  function(b,t){
    const C=6, p=t%C, bt=(p*6)%1, hit=Math.exp(-bt*7);
    vgrad(b,[18,0,4],[150,18,24]);
    for(let i=0;i<4;i++){ const x=16+i*32; poly(b,[x-2,0,x+2,0,x+14,64,x-14,64],[255,200,170],0.05+0.04*hit,true); }
    for(let i=0;i<3;i++) arc(b,64,26,6+i*7,1,i*1.3,i*1.3+4.4,[255,255,255],0.06+0.05*hit,true);
    for(let k=0;k<2;k++){ const u=((p*6+k*0.5)%1); ring(b,64,64,u*60,1.6,[255,200,160],(1-u)*0.3*hit,true); }
    for(let i=0;i<8;i++){ const j=Math.round(Math.max(0,hit*2.6)), yb=66-j-(i&1?3:0); haka(b,10+i*15.5,yb,1.5,hit,(Math.floor(p*6)+i)%2); }
    const sh=hit*1.2*(Math.floor(p*12)%2?1:-1), S=17+hit*2;
    ctr(b,'KA MATE',64+sh,7,S,[255,60,40],{th:S*0.4,a:0.3,add:true});
    ctr(b,'KA MATE',64+sh,7,S,[255,255,255],{th:S*0.2});
    bloom(b,0.25,2,110);
  });

/* ── Drop ── */
P('dropgoal','Drop','RUGBY',
  "Au crépuscule, le ballon s'envole en chandelle depuis le milieu de terrain, passe au-dessus de la barre entre les poteaux — le drapeau se lève et « DROP ! » clignote en rouge et blanc.",
  'Trajectoire + poteaux + drapeaux',8,
  [['#ffffff','Ballon'],['#d20a1e','Poteaux'],['#04120a','Pelouse']],
  function(b,t){
    const C=8, p=t%C;
    vgrad(b,[10,18,60],[255,120,50]);
    disc(b,22,40,14,[255,210,140],0.5); glow(b,22,40,22,[255,160,80],0.6);
    for(let y=44;y<H;y++) for(let x=0;x<W;x++){ const st=(Math.floor((x+y*0.6)/12)&1)?1:0.8, g=0.55+0.45*(y-44)/20; const i=(y*W+x)*3; b[i]=8*st*g; b[i+1]=64*st*g; b[i+2]=24*st*g; }
    const post=[236,238,244], red=[210,10,30];
    rect(b,87,10,3,54,post); rect(b,111,10,3,54,post); rect(b,87,36,27,3,red);
    const e=clamp(p/4.2,0,1), x0=6, y0=54, cx=70, cy=-26, x1=122, y1=40;
    const bx=(1-e)*(1-e)*x0+2*e*(1-e)*cx+e*e*x1, by=(1-e)*(1-e)*y0+2*e*(1-e)*cy+e*e*y1;
    const dx=2*(1-e)*(cx-x0)+2*e*(x1-cx), dy=2*(1-e)*(cy-y0)+2*e*(y1-cy), ang=Math.atan2(dy,dx);
    if(p<4.6){
      for(let k=1;k<9;k++){ const ee=Math.max(0,e-k*0.028); disc(b,(1-ee)*(1-ee)*x0+2*ee*(1-ee)*cx+ee*ee*x1,(1-ee)*(1-ee)*y0+2*ee*(1-ee)*cy+ee*ee*y1,2.4-k*0.2,[255,230,200],0.3-k*0.03,true); }
      ballon(b,bx,by,7,ang);
    }
    const g=clamp((p-3.5)/0.4,0,1);
    if(g>0){ glow(b,100,30,18,[255,255,255],0.5*Math.exp(-(p-3.5)*1.6));
      for(const fx of [88.5,112.5]){ const fy=10-g*0; rect(b,fx,4,0.8,6,[220,220,230]); poly(b,[fx+0.8,4,fx+7,6,fx+0.8,8],[245,245,250],g); } }
    if(p>4.4){ const on=Math.floor(p*7)%2, S=22;
      ctr(b,'DROP !',64,12,S,on?[255,255,255]:[255,50,60],{th:S*0.2});
      ctr(b,'DROP !',64,12,S,[255,60,60],{th:S*0.45,a:0.3,add:true}); }
    bloom(b,0.25,2,130);
    fin(b,p,C,0.3);
  });

/* ── Melee ── */
function pack(b,cx,dir,col,col2,push){
  // dir=+1 : pack tourne vers la droite
  const rows=[[1,[22,32,42]],[2,[27,37]],[3,[22,32,42]]], k=1.55;
  rows.forEach(([r,ys])=>ys.forEach(y0=>{
    const x=cx-dir*(r-1)*9.5*k+push, y=(y0-32)*k+32;
    ellipse(b,x,y,5.2*k,6.8*k,col); ellipse(b,x,y,2.4*k,6.4*k,col2,0.55);
    disc(b,x+dir*3.8*k,y,2.9*k,[232,188,150]);
  }));
}
P('melee','Mêlée','RUGBY',
  "Vue du dessus, les deux paquets d'avants se font face sur la pelouse : huit rouges contre huit sombres, la poussée fait avancer l'un puis l'autre autour du ballon, dans la poussière.",
  'Deux paquets + poussée + poussière',7,
  [['#d20a1e','Toulouse'],['#1a1a20','Adversaire'],['#04120a','Pelouse']],
  function(b,t){
    const C=7, p=t%C, push=Math.sin(p/C*TAU*2)*5;
    for(let y=0;y<H;y++) for(let x=0;x<W;x++){ const st=(Math.floor(x/16)&1)?1:0.86; const i=(y*W+x)*3; b[i]=12*st; b[i+1]=84*st; b[i+2]=30*st; }
    rect(b,63,0,2,64,[220,230,220],0.5); rect(b,31,0,1.4,64,[220,230,220],0.3); rect(b,95,0,1.4,64,[220,230,220],0.3);
    ellipse(b,64+push,32,4.6,3,[250,244,232]);
    pack(b,60,1,[205,10,30],[255,255,255],push);
    pack(b,68,-1,[46,46,58],[160,160,180],push);
    // les demis de melee
    disc(b,64+push*0.7,57,4.4,[205,10,30]); ellipse(b,64+push*0.7,59,5.6,3,[205,10,30]);
    for(let k=0;k<14;k++){ const u=((p/C)*2+rnd(k,1))%1, x=64+push+(rnd(k,2)-0.5)*26, y=32+(rnd(k,3)-0.5)*30-u*8;
      disc(b,x,y,1.2+u*2.6,[200,190,150],(1-u)*0.35,true); }
    text7(b,'MELEE',4,4,[255,255,255]);
    bloom(b,0.2,2,150);
    fin(b,p,C,0.3);
  });

/* ── Chrono de match ── */
P('matchclock','Chrono de match','RUGBY',
  "Le chronomètre géant du stade file de la 60e à la 80e minute sur un fond sombre, entre deux liserés rouge et noir, avec la barre de la seconde mi-temps qui se remplit en bas.",
  'Chrono géant + barre de mi-temps',8,
  [['#ffffff','Chrono'],['#d20a1e','Liseré'],['#000000','Fond']],
  function(b,t){
    const C=8, p=t%C, tot=3600+Math.floor(p/C*1200+1e-6);
    vgrad(b,[6,6,10],[0,0,0]);
    for(const y0 of [0,58]) for(let x=-32;x<W+32;x+=32){ const xx=x+((p*16)%32);
      poly(b,[xx,y0+6,xx+16,y0+6,xx+24,y0,xx+8,y0],[210,10,30]); poly(b,[xx+16,y0+6,xx+32,y0+6,xx+40,y0,xx+24,y0],[20,0,4]); }
    const mm=Math.floor(tot/60), ss=Math.floor(((((p/C)*20+1e-6)%1))*60), s=mm+':'+(ss<10?'0':'')+ss;
    text7(b,'2E MI-TEMPS',64-tw7('2E MI-TEMPS')/2,10,[170,176,196]);
    const S=27; vtext(b,s,64-vtextW(s,S)/2,20,S,[255,255,255],{th:4.6});
    vtext(b,s,64-vtextW(s,S)/2,20,S,[255,60,70],{th:11,a:0.12,add:true});
    rrect(b,12,53,104,3,1.5,[26,26,36]); rrect(b,12,53,Math.max(3,104*(p/C)),3,1.5,[210,10,30]);
    for(let i=0;i<=4;i++) rect(b,12+i*26-0.5,51,1,2,[150,150,170]);
    bloom(b,0.25,2,120);
    fin(b,p,C,0.3);
  });

/* ── Carton ── */
function carte(b,cx,cy,col,ang){
  const w=17, h=24, c=Math.cos(ang), s=Math.sin(ang), pts=[];
  for(const [x,y] of [[-w,-h],[w,-h],[w,h],[-w,h]]) pts.push(cx+x*c-y*s, cy+x*s+y*c);
  poly(b,pts.map(v=>v+3),[0,0,0],0.4);
  poly(b,pts,(qx,qy)=>mix(scale(col,1.15),scale(col,0.8),clamp((qy-(cy-h))/(2*h),0,1)));
  polyline(b,pts.concat(pts.slice(0,2)),1,scale(col,0.55),0.9);
  line(b,cx-w*0.6*c+h*0.6*s,cy-w*0.6*s-h*0.6*c,cx-w*0.3*c-h*0.1*s,cy-w*0.3*s+h*0.1*c,2.2,[255,255,255],0.4);
}
P('carton','Carton','RUGBY',
  "L'arbitre brandit le carton jaune puis le rouge : la carte tombe du haut du cadre, rebondit en se balançant, un flash éclaire la dalle et le texte CARTON JAUNE ou ROUGE s'inscrit à droite.",
  'Carton qui tombe + flash + libellé',6,
  [['#ffd400','Jaune'],['#d20a1e','Rouge'],['#000000','Fond']],
  function(b,t){
    const C=6, p=t%C, j=p<3, q=j?p:p-3, col=j?[255,212,0]:[210,10,30];
    vgrad(b,[10,10,14],[0,0,0]);
    poly(b,[34,0,6,64,62,64],col,0.06,true);
    const fall=q<0.5?easeIn(q/0.5):1, bounce=q>=0.5?Math.exp(-(q-0.5)*5)*Math.abs(Math.sin((q-0.5)*9))*8:0;
    const cy=lerp(-30,34,fall)-bounce, ang=Math.sin(q*3)*0.1*Math.exp(-q*0.8);
    glow(b,34,34,30,col,0.35*clamp((q-0.4)/0.3,0,1));
    carte(b,34,cy,col,ang);
    if(q>0.45&&q<0.75) for(let i=0;i<b.length;i++) b[i]+=60*(1-(q-0.45)/0.3);
    const a=clamp((q-0.6)/0.4,0,1);
    vtext(b,'CARTON',62,14,10.5,[255,255,255],{th:2,a});
    vtext(b,j?'JAUNE':'ROUGE',62,32,13,col,{th:2.8,a});
    vtext(b,j?'JAUNE':'ROUGE',62,32,13,col,{th:7,a:0.25*a,add:true});
    rect(b,62,29,58*a,1.5,col,0.9);
    text7(b,j?'10 MIN':'FIN',62,52,[200,204,220]);
    bloom(b,0.3,2,110);
    fin(b,p%3+0.0,3,0.2);
  });

/* ── Bouclier de Brennus ── */
P('brennus','Bouclier de Brennus','RUGBY',
  "Le bouclier de bois et de métal doré brille sous les projecteurs : cadre ouvragé, rivets, médaillon central, et un reflet qui glisse lentement sur toute sa surface.",
  'Bouclier vectoriel + reflets + projecteurs',8,
  [['#d4a017','Bois doré'],['#fff3b0','Reflet'],['#12000a','Fond']],
  function(b,t){
    const C=8, p=t%C, cx=64, cy=26, rx=40, ry=22;
    vgrad(b,[24,2,12],[6,0,4]);
    poly(b,[18,0,30,0,52,60,28,60],[255,240,200],0.07,true); poly(b,[110,0,98,0,76,60,100,60],[255,240,200],0.07,true);
    ellipse(b,cx+2,cy+3,rx+2,ry+2,[0,0,0],0.5);
    ellipse(b,cx,cy,rx,ry,(qx,qy)=>mix([255,226,120],[150,104,10],clamp((qx-(cx-rx))/(2*rx)*0.6+clamp((qy-(cy-ry))/(2*ry),0,1)*0.5,0,1)));
    ellipse(b,cx,cy,rx-4,ry-3.4,(qx,qy)=>{ const g=Math.sin(qx*0.9+Math.sin(qy*0.2)*2)*0.5+0.5; return mix([74,28,14],[112,52,26],g); });
    for(let i=0;i<20;i++){ const a=i*TAU/20; disc(b,cx+Math.cos(a)*(rx-2),cy+Math.sin(a)*(ry-1.7),1,[255,244,190]); }
    rrect(b,cx-20,cy-10,40,21,4,[220,170,30]); rrect(b,cx-20,cy-10,40,21,4,[255,240,170],1,false,1);
    ctr(b,'1892',cx,cy-8,7,[60,30,6],{th:1.3});
    text7(b,'TOP 14',cx-tw7('TOP 14')/2,cy+3,[60,30,6]);
    star(b,cx-26,cy,4,1.6,5,0,[255,230,130]); star(b,cx+26,cy,4,1.6,5,0,[255,230,130]);
    const sw=((p/C)%1)*150-40;
    for(let y=cy-ry-1;y<=cy+ry+1;y++) for(let x=cx-rx-1;x<=cx+rx+1;x++){
      const q=Math.hypot((x-cx)/rx,(y-cy)/ry); if(q>1) continue;
      const d=x-sw+y*0.9-(cx-rx), g=Math.exp(-d*d/60); if(g>0.02) addPx(b,x,y,255,243,176,0.6*g);
    }
    vtext(b,'BOUCLIER DE BRENNUS',64-vtextW('BOUCLIER DE BRENNUS',6.5)/2,54,6.5,[255,226,120],{th:1.2});
    for(let k=0;k<6;k++){ const f=Math.max(0,Math.sin((cyc(p,C,1.3)+k/6)*TAU)); glow(b,cx+(rnd(k,1)-0.5)*70,cy+(rnd(k,2)-0.5)*40,2.4,[255,244,190],f); }
    bloom(b,0.3,2,120);
    fin(b,p,C,0.3);
  });

/* ── Ola ── */
P('supporters','Ola','RUGBY',
  "La ola parcourt les tribunes : trois rangs de supporters en rouge, noir et blanc se lèvent l'un après l'autre, bras en l'air, sous les projecteurs.",
  'Vague de supporters + bras levés',6,
  [['#d20a1e','Rouge'],['#ffffff','Bras'],['#0a0a0c','Tribune']],
  function(b,t){
    const C=6, p=t%C;
    vgrad(b,[8,8,16],[2,2,6]);
    glow(b,8,0,16,[255,250,225],0.5); glow(b,120,0,16,[255,250,225],0.5);
    const SK=[[236,190,150],[200,150,112],[160,110,80],[240,200,170]], SH=[[210,10,30],[245,245,250],[26,26,34],[210,10,30]];
    for(let r=0;r<4;r++){
      const y=22+r*12, n=16-(r&1);
      rect(b,0,y+6,W,1.5,[20,20,30],0.8);
      for(let i=0;i<n;i++){
        const x=4+i*8+(r&1?4:0), ph=(((x/W)-(p/C))%1+1)%1, up=Math.pow(Math.max(0,Math.sin(ph*Math.PI*2.4)),1.4)*(ph<0.42?1:0);
        const k=Math.floor(rnd(i,r+7)*4), sh=SH[(i+r)%4], skin=SK[k];
        const yy=y-up*3;
        rrect(b,x-3.5,yy,7,8,2,sh);
        line(b,x-3,yy+2,x-4.5,yy+2-up*10,2,skin); line(b,x+3,yy+2,x+4.5,yy+2-up*10,2,skin);
        disc(b,x,yy-3,3.2,skin);
        if((i+r)%3===0) rect(b,x-3,yy+1.4,6,1.2,[245,245,250],0.9);
      }
    }
    bloom(b,0.2,2,130);
  });

})();

/* ═════ IRON MAN — 12 animations ═════
   Realise par domo-lab31 - Kenny3231
   Casque rouge et or en formes vectorielles, reacteur Arc, repulseurs,
   vol, assemblage de l'armure et HUD de J.A.R.V.I.S. */
(()=>{
  const RED=[190,22,24], GOLD=[236,178,40], CY=[120,225,255], EYE=[215,248,255];

  /* ── Casque : demi-contours cote droit, repere local x=0 axe, y 0..48 ── */
  const mir=h=>{ const r=[]; for(const q of h) r.push(q[0],q[1]); for(let i=h.length-1;i>=0;i--) r.push(-h[i][0],h[i][1]); return r; };
  const SHELL=mir([[0,0],[9,.5],[15,4],[18,12],[18.5,26],[16.5,36],[12,44],[6,48],[0,48.6]]);
  const FACE_R=[[0,7],[8,7.5],[12.5,11],[14,18],[14,27],[12,35],[9,41],[5,45],[0,46]];
  const FACE_L=FACE_R.map(q=>[-q[0],q[1]]);
  const FR=FACE_R.flat(), FL=FACE_L.flat();
  const EYE_R=[1.4,21.2,11.4,16.2,13,20,10.6,24,2.4,25.4];
  const EYE_L=[-1.4,21.2,-11.4,16.2,-13,20,-10.6,24,-2.4,25.4];
  const CROWN=mir([[0,2],[6,2.6],[10,5],[11,7.5],[0,7]]);
  const CHEEK_R=[14.4,12,17.6,13,18,26,16,35,12.4,42,13,30];
  const CHEEK_L=CHEEK_R.map((v,i)=>i%2?v:-v);
  const PIECES=['shell','crown','cheekL','cheekR','faceL','faceR','eyeL','eyeR'];

  const shade=(c,l,dk)=>{ const k=clamp(l,0,1); return [lerp(c[0]*dk,Math.min(255,c[0]*1.25+50),k),lerp(c[1]*dk,Math.min(255,c[1]*1.25+40),k),lerp(c[2]*dk,Math.min(255,c[2]*1.25+30),k)]; };
  /* o : eye 0..1, lift 0..1 (plaque relevee), pal {R,G}, off(nom)->[dx,dy], a, k par piece */
  function casque(b,cx,top,s,o){
    o=o||{};
    const R=(o.pal&&o.pal.R)||RED, G=(o.pal&&o.pal.G)||GOLD, eye=o.eye||0, lift=o.lift||0, off=o.off||(()=>[0,0]);
    const a=o.a==null?1:o.a;
    const T=(pts,n)=>{ const [dx,dy]=off(n); const r=new Array(pts.length); for(let i=0;i<pts.length;i+=2){ r[i]=cx+pts[i]*s+dx; r[i+1]=top+pts[i+1]*s+dy; } return r; };
    const hl=(px,py)=>{ const u=(px-cx)/(18*s), v=(py-top)/(48*s); return .5+.5*Math.exp(-((u+.4)*(u+.4)+(v-.3)*(v-.3))*5)-.2*v; };
    const al=n=>a*(o.alpha?o.alpha(n):1);
    poly(b,T(SHELL,'shell'),(px,py)=>shade(R,hl(px,py),.28),al('shell'));
    poly(b,T(CROWN,'crown'),(px,py)=>shade(G,hl(px,py),.4),al('crown'));
    poly(b,T(CHEEK_R,'cheekR'),(px,py)=>shade(R,hl(px,py)*.8,.2),al('cheekR'));
    poly(b,T(CHEEK_L,'cheekL'),(px,py)=>shade(R,hl(px,py)*.8,.2),al('cheekL'));
    const ly=-lift*15*s;
    if(lift>.02){ poly(b,T(mir(FACE_R),'inside').map((v,i)=>i%2?v+0:v),[16,4,4],a); disc(b,cx,top+26*s,6*s,[30,60,90],.45*a,true); }
    const fo=n=>{ const d=off(n); return [d[0],d[1]+ly]; };
    const TF=(pts,n)=>{ const [dx,dy]=fo(n); const r=new Array(pts.length); for(let i=0;i<pts.length;i+=2){ r[i]=cx+pts[i]*s+dx; r[i+1]=top+pts[i+1]*s+dy; } return r; };
    poly(b,TF(FR,'faceR'),(px,py)=>shade(G,hl(px,py+ly*-1),.38),al('faceR'));
    poly(b,TF(FL,'faceL'),(px,py)=>shade(G,hl(px,py-ly)*.96,.36),al('faceL'));
    const [fx,fy]=fo('faceR'), lw=Math.max(.8,.7*s);
    if(al('faceR')>.6){
      line(b,cx+fx,top+7*s+fy,cx+fx,top+46*s+fy,lw,[110,66,10],.7*a);            // axe de la plaque
      for(const sg of [-1,1]) for(const yy of [28,31,34]) line(b,cx+sg*8.5*s+fx,top+yy*s+fy,cx+sg*12.5*s+fx,top+(yy-1.5)*s+fy,lw,[110,66,10],.75*a);
      line(b,cx-5*s+fx,top+40*s+fy,cx+5*s+fx,top+40*s+fy,lw,[110,66,10],.65*a);
    }
    const ec=[lerp(25,EYE[0],eye),lerp(40,EYE[1],eye),lerp(48,EYE[2],eye)];
    poly(b,TF(EYE_R,'eyeR'),ec,al('eyeR')); poly(b,TF(EYE_L,'eyeL'),ec,al('eyeL'));
    if(eye>.04 && al('eyeR')>.5){ const [ex,ey]=fo('eyeR'); for(const sg of [-1,1]) glow(b,cx+sg*7*s+ex,top+21*s+ey,3.3*s,[90,200,255],.85*eye); }
  }

  const bgRadial=(b,cx,cy,r,c0,c1)=>fill(b,(x,y)=>mix(c0,c1,clamp(Math.hypot((x-cx)*.8,y-cy)/r,0,1)));

  /* ── 1. Iron Man ── */
  {
    const C=9;
    P('ironman','Iron Man','MARVEL',
      "Le casque s'allume en clignotant, la plaque faciale se relève puis se referme d'un coup sec ; « IRON MAN » prend la place en or, balayé par un reflet.",
      'Casque vectoriel + plaque mobile + reflet',C,
      [['#be1618','Rouge'],['#ecb228','Or'],['#d7f8ff','Yeux']],
      function(b,t){
        const p=t%C;
        bgRadial(b,36,30,70,[34,8,8],[6,2,3]);
        let eye=0, lift=0;
        if(p<1.3) eye=rnd(Math.floor(p*14),7)<p/1.3?1:.1;
        else if(p<8.4) eye=.93+.07*osc(t,C,6);
        else eye=1-clamp((p-8.4)/.5,0,1);
        if(p>=4&&p<4.7) lift=easeOut((p-4)/.7);
        else if(p>=4.7&&p<5.9) lift=1;
        else if(p>=5.9&&p<6.15) lift=1-easeIn((p-5.9)/.25);
        casque(b,36,12,1.05,{eye:p>=4.7&&p<5.9?.55:eye,lift});
        if(p>=6.15&&p<6.4) fill(b,(x,y)=>{ const i=(y*W+x)*3, k=.3*(1-(p-6.15)/.25)*Math.exp(-Math.pow((x-36)/40,2)); return [b[i]+255*k,b[i+1]+220*k,b[i+2]+170*k]; });
        // texte
        const sw=cyc(p,C,3), r0=0.35+.65*fenetre(p,0.6,8.6,.5);
        const sheen=px=>{ const d=px-(60+sw*90); const g=Math.exp(-d*d/90); return mix([205,140,30],[255,240,170],g); };
        vtext(b,'IRON',70,8,18,[255,70,30],{th:7,a:.18*r0,add:true});
        vtext(b,'IRON',70,8,18,sheen,{th:3.2,a:r0});
        vtext(b,'MAN',70,32,18,[255,70,30],{th:7,a:.18*r0,add:true});
        vtext(b,'MAN',70,32,18,sheen,{th:3.2,a:r0});
        rect(b,70,56,58,1,[190,22,24],.9*r0);
        text3(b,'MARK  III',70,58,[255,160,110],{a:r0});
        bloom(b,.4,2,90);
      });
  }

  /* ── 2. Réacteur Arc ── */
  {
    const C=6, CX=64, CY2=32;
    const BOBINES=[]; for(let k=0;k<10;k++){ const a=k/10*TAU; BOBINES.push([Math.cos(a),Math.sin(a)]); }
    P('arcreactor','Réacteur Arc','MARVEL',
      "Le réacteur de Stark en gros plan : boîtier métallique, dix bobines de cuivre, triangle central et cœur bleu qui pulse, avec la lumière qui inonde la dalle.",
      'Réacteur détaillé + pulsation + anneaux',C,
      [['#7fe9ff','Cœur'],['#0aa6d6','Anneaux'],['#d08a42','Cuivre']],
      function(b,t){
        const p=t%C, pul=.8+.2*Math.sin(p/C*TAU*3), rot=p/C*TAU;
        fill(b,(x,y)=>{ const d=Math.hypot((x-CX)*.55,y-CY2); const g=Math.exp(-d*d/700)*pul; return [4+8*g,10+70*g,18+110*g]; });
        disc(b,CX,CY2,29,[22,26,32]);                                         // boîtier
        ring(b,CX,CY2,28,1.6,[110,122,135]);
        ring(b,CX,CY2,25.5,.8,[40,46,56]);
        for(let k=0;k<10;k++){                                                 // bobines de cuivre
          const [c,s]=BOBINES[k];
          const x0=CX+c*13, y0=CY2+s*13, x1=CX+c*23, y1=CY2+s*23;
          line(b,x0,y0,x1,y1,5.2,[96,52,22]);
          line(b,x0,y0,x1,y1,3.4,[205,128,60]);
          line(b,x0-s*1.1,y0+c*1.1,x1-s*1.1,y1+c*1.1,.9,[250,190,120],.7);
          disc(b,CX+c*24,CY2+s*24,1.1,[160,170,185]);
        }
        ring(b,CX,CY2,12.5,1.5,[40,170,215],.85*pul,true);
        ring(b,CX,CY2,12.5,.7,[160,240,255],.9*pul,true);
        const tri=[]; for(let k=0;k<3;k++){ const a=-Math.PI/2+k*TAU/3; tri.push(CX+Math.cos(a)*10,CY2+Math.sin(a)*10); }
        poly(b,tri,[30,150,205],.5*pul,true);
        polyline(b,[...tri,tri[0],tri[1]],1.4,[190,248,255],.95*pul,true);
        glow(b,CX,CY2,8,[100,220,255],1.1*pul);
        disc(b,CX,CY2,4.6,[235,252,255],1);
        for(let k=0;k<12;k++){ const a=rot+k/12*TAU; addPx(b,CX+Math.cos(a)*16.5,CY2+Math.sin(a)*16.5,200,250,255,.7*pul); }
        arc(b,CX,CY2,31.5,.8,rot,rot+1.1,[120,225,255],.8*pul,true);
        arc(b,CX,CY2,31.5,.8,rot+Math.PI,rot+Math.PI+1.1,[120,225,255],.8*pul,true);
        vtext(b,'STARK',4,29,7,[120,200,230],{a:.7,th:1.2});
        vtext(b,'IND.',99,29,7,[120,200,230],{a:.7,th:1.2});
        bloom(b,.5,3,70);
      });
  }

  /* ── 3. Répulseur ── */
  {
    const C=4, HX=26, HY=32;
    const DOIGTS=[[10,9],[18,5],[26,4],[34,6]];
    P('repulsor','Répulseur','MARVEL',
      "La paume du gantelet se charge en anneau, l'énergie converge sur le répulseur, puis le rayon traverse toute la dalle avec son onde de choc avant de refroidir.",
      'Charge + rayon + onde de choc + étincelles',C,
      [['#78dcff','Cyan'],['#ffffff','Cœur'],['#be1618','Gantelet']],
      function(b,t){
        const p=t%C;
        vgrad(b,[4,8,16],[2,3,8]);
        const ch=p<1.6?easeInOut(p/1.6):p<2.4?1:Math.max(0,1-(p-2.4)/1.4);
        const fl=.85+.15*rnd(Math.floor(p*25),3);
        // rayon d'abord (derriere la main)
        if(p>=1.6&&p<2.8){
          const q=p-1.6, front=HX+clamp(q/.16,0,1)*110, f=fenetre(p,1.6,2.8,.3)*fl;
          for(const [hh,col,a] of [[11,[40,140,255],.35],[7,[110,210,255],.6],[3.6,[220,248,255],.95]]){
            poly(b,[HX+6,HY-hh*.45,front,HY-hh,front+4,HY,front,HY+hh,HX+6,HY+hh*.45],col,a*f,true);
          }
          if(q>.1) ring(b,HX+110*clamp((q-.16)/.16,0,1)+8,HY,(q-.16)*70,1.5,[180,235,255],.6*f*Math.max(0,1-q*.9),true);
          for(let k=0;k<9;k++){ const f2=Math.floor(p*25); const x=HX+10+rnd(f2,k)*100, y=HY+(rnd(f2,k+9)-.5)*34; line(b,x,y,x+4,y+(rnd(f2,k+5)-.5)*4,1,[255,255,255],.8*f,true); }
        }
        // gantelet de face
        for(const [dx,dh] of DOIGTS){ rrect(b,HX-17+dx*.78,HY-24-dh*.4+4,7,18+dh*.4,3.2,(px,py)=>mix([120,10,12],[222,40,34],clamp((HX-px+14)/30+.2,0,1))); rect(b,HX-17+dx*.78,HY-14,7,1.4,[236,178,40],.9); }
        rrect(b,HX-20,HY-17,40,36,9,(px,py)=>mix([230,52,42],[110,8,10],clamp((py-HY+17)/36+(px-HX)/90,0,1)));
        rrect(b,HX-20,HY-17,40,36,9,[236,178,40],.9,false,1.4);
        poly(b,[HX-21,HY-4,HX-33,HY-10,HX-34,HY+4,HX-22,HY+6],[150,16,18]);
        rrect(b,HX-20,HY+19,40,7,2,[236,178,40]);
        ring(b,HX,HY,13,1.3,[236,178,40]);
        disc(b,HX,HY,11.3,[14,18,28]);
        ring(b,HX,HY,9,.8,[60,120,170],.9);
        const cr=2+7*ch;
        disc(b,HX,HY,cr,[110*ch+30,220*ch+30,255],1,true);
        disc(b,HX,HY,cr*.55,[255,255,255],ch,true);
        glow(b,HX,HY,6+14*ch,[110,215,255],1.1*ch);
        ring(b,HX,HY,11+(p<1.6?(1-cyc(p,1.6,.8))*9:0),.9,[130,225,255],.8*ch*(p<1.6?1:0),true);
        if(p<1.7) for(let k=0;k<10;k++){ const q=(p*1.5+k/10)%1, a=k*2.4+k*.7; const rr=34*(1-q); line(b,HX+Math.cos(a)*rr,HY+Math.sin(a)*rr*.75,HX+Math.cos(a)*(rr-3),HY+Math.sin(a)*(rr-3)*.75,1.2,[130,225,255],.9*q,true); }
        bloom(b,.45,2,80);
      });
  }

  /* ── 4. Unibeam ── */
  {
    const C=5, RX=26, RY=32;
    P('unibeam','Unibeam','MARVEL',
      "Le réacteur de poitrine monte en puissance et pulse de plus en plus vite, puis libère un rayon géant qui fait trembler toute la dalle.",
      'Charge + rayon plein écran + secousse',C,
      [['#ffffff','Cœur'],['#64d2ff','Rayon'],['#be1618','Armure']],
      function(b,t){
        const p=t%C, f25=Math.floor(p*25);
        const tir=p>=2&&p<3.5, sh=tir?[(rnd(f25,1)-.5)*3,(rnd(f25,2)-.5)*3]:[0,0];
        const ch=p<2?easeIn(p/2):p<3.5?1:Math.max(0,1-(p-3.5)/1.4);
        const pu=p<2?.55+.45*Math.abs(Math.sin(p*p*8)):1;
        vgrad(b,[8,6,12],[3,3,8]);
        if(tir){
          const q=p-2, f=fenetre(p,2,3.5,.18)*(.88+.12*rnd(f25,2));
          for(const [hh,col,a] of [[34,[30,110,230],.4],[22,[90,200,255],.6],[11,[210,245,255],.95]]){
            poly(b,[RX+4,RY-hh*.3,128,RY-hh*1.7,128,RY+hh*1.7,RX+4,RY+hh*.3],col,a*f,true);
          }
          for(let k=0;k<12;k++) line(b,RX+10+rnd(f25,k)*110,RY+(rnd(f25,k+7)-.5)*60,RX+16+rnd(f25,k)*110,RY+(rnd(f25,k+7)-.5)*60,1,[255,255,255],.7,true);
        }
        const ox=sh[0], oy=sh[1];
        // plastron
        poly(b,[ox-12,oy+2,ox+16,oy+1,ox+60,oy+10,ox+64,oy+54,ox+16,oy+66,ox-12,oy+66],(px,py)=>mix([210,48,40],[104,8,12],clamp((py-oy)/64*.7+(px-ox)/90,0,1)));
        poly(b,[ox-12,oy+22,ox+14,oy+14,ox+36,oy+20,ox+36,oy+44,ox+14,oy+52,ox-12,oy+46],(px,py)=>mix([250,208,80],[150,95,12],clamp((py-oy-14)/38,0,1)),.95);
        line(b,ox+36,oy+20,ox+60,oy+10,1.4,[110,66,10]); line(b,ox+36,oy+44,ox+64,oy+54,1.4,[110,66,10]);
        ring(b,ox+RX-8,oy+RY,15,1.6,[236,178,40]);
        disc(b,ox+RX-8,oy+RY,13.4,[16,22,34]);
        for(let k=0;k<10;k++){ const a=k/10*TAU; line(b,ox+RX-8+Math.cos(a)*7,oy+RY+Math.sin(a)*7,ox+RX-8+Math.cos(a)*12,oy+RY+Math.sin(a)*12,2.4,[100,200,235],.5+.5*ch,false); }
        disc(b,ox+RX-8,oy+RY,5+4*ch,[150,235,255],.35+.65*pu*ch+.1,true);
        disc(b,ox+RX-8,oy+RY,2.5+3*ch,[255,255,255],ch,true);
        glow(b,ox+RX-8,oy+RY,8+16*ch,[110,215,255],1.2*ch*pu);
        ring(b,ox+RX-8,oy+RY,17+8*ch*(1-pu),1,[110,215,255],.6*ch,true);
        text3(b,'UNIBEAM',58,58,[255,190,120],{a:.6});
        if(p>3.5) voile(b,1-0);
        bloom(b,.5,2,80);
      });
  }

  /* ── 5. Vol de nuit ── */
  {
    const C=6;
    const couche=(n,seed,hMin,hMax)=>{ const r=[]; let x=0; while(x<W){ const w=6+Math.floor(rnd(x,seed)*9), h=hMin+rnd(x,seed+1)*(hMax-hMin); r.push([x,w,h]); x+=w; } return r; };
    const L1=couche(0,11,10,26), L2=couche(0,23,18,40);
    const FEN=(u,y,seed)=>rnd(u*7+seed,y)<.32;
    function ville(b,L,off,base,dark,lit,seed){
      for(let rep=-1;rep<=1;rep++) for(const [x0,w,h] of L){
        const x=x0-off+rep*W;
        if(x>W||x+w<0) continue;
        rect(b,x,H-h,w,h+1,dark);
        if(lit>0) for(let wy=H-h+3;wy<H-1;wy+=4) for(let wx=x+1.5;wx<x+w-1;wx+=3) if(FEN(Math.floor(wx-x+x0),Math.floor(wy),seed)) rect(b,wx,wy,1.6,2,[255,205,100],lit);
      }
    }
    function figure(b,x,y,s){
      const X=(v)=>x+v*s, Y=(v)=>y+v*s;
      glow(b,X(-26),Y(5),5*s,[150,220,255],1);
      glow(b,X(-23),Y(1),4*s,[150,220,255],.8);
      line(b,X(-8),Y(1),X(-24),Y(7),4.2*s,[160,18,20]); line(b,X(-8),Y(-1),X(-22),Y(1),4.2*s,[190,26,26]);
      disc(b,X(-24),Y(7),2.2*s,[236,178,40]); disc(b,X(-22),Y(1),2.2*s,[236,178,40]);
      disc(b,X(-24),Y(7),1.4*s,[230,250,255],1,true); disc(b,X(-22),Y(1),1.4*s,[230,250,255],1,true);
      poly(b,[X(-9),Y(-5),X(6),Y(-7),X(9),Y(0),X(6),Y(6),X(-9),Y(5)],(px,py)=>mix([230,50,40],[120,10,12],clamp((py-y)/(14*s)+.5,0,1)));
      poly(b,[X(-4),Y(-4),X(2),Y(-5),X(2),Y(4),X(-4),Y(3)],[236,178,40],.85);
      disc(b,X(1),Y(0),1.6*s,[190,248,255],1,true);
      line(b,X(5),Y(-4),X(22),Y(-9),4*s,[190,26,26]);                       // bras tendu
      disc(b,X(23),Y(-9.5),2.6*s,[236,178,40]); disc(b,X(23),Y(-9.5),1.5*s,[190,248,255],1,true);
      glow(b,X(24),Y(-9.5),3.5*s,[130,220,255],.8);
      ellipse(b,X(12),Y(-4),4.6*s,4.2*s,[200,30,28]);                       // casque
      poly(b,[X(10),Y(-6),X(16),Y(-5),X(15),Y(0),X(11),Y(0)],[236,178,40]);
      line(b,X(12),Y(-3.2),X(15.5),Y(-3.2),1.1*s,[225,248,255],1,true);
    }
    P('ironflight','Vol de nuit','MARVEL',
      "Iron Man file dans le ciel nocturne au-dessus de la ville, les propulseurs de ses bottes et de ses mains tirant une longue traînée, tandis que les deux plans de gratte-ciel défilent en parallaxe.",
      'Vol + traînée + parallaxe + fenêtres',C,
      [['#be1618','Armure'],['#bfe6ff','Propulseurs'],['#ffd064','Fenêtres']],
      function(b,t){
        const p=t%C;
        vgrad(b,[2,4,16],[26,22,44]);
        for(let k=0;k<46;k++){ const tw=.35+.65*Math.abs(Math.sin(p/C*TAU*(2+k%3)+k)); addPx(b,rnd(k,40)*W,rnd(k,41)*34,200*tw,210*tw,255*tw,.9); }
        disc(b,104,12,6,[235,235,220],.85); disc(b,106,11,5,[24,22,44],.5);
        ville(b,L2,p/C*W*1,0,[10,10,24],.9,5);
        ville(b,L1,p/C*W*2,0,[4,4,12],1,9);
        const fx=22+34*easeInOut(cyc(p,C,C)*1)+0, fy=24+5*osc(t,C,2);
        const px0=64+22*Math.sin(p/C*TAU), py0=24+5*Math.sin(p/C*TAU*2+1);
        for(let q=1;q<26;q++){ const f=Math.pow(.88,q); const a=q*1.0;
          disc(b,px0-q*3.2-26,py0+6+Math.sin(q*.5+p*TAU*2)*1.1+q*.18,2.4*f+.3,[190,235,255],.55*f,true); }
        figure(b,px0,py0,1.25);
        bloom(b,.4,2,100);
      });
  }

  /* ── 6. Assemblage de l'armure ── */
  {
    const C=6;
    const ORIG={shell:[-70,-6],crown:[0,-46],cheekL:[-80,40],cheekR:[80,40],faceL:[-90,10],faceR:[90,10],eyeL:[-40,-60],eyeR:[40,-60]};
    P('suitup','Assemblage de l\'armure','MARVEL',
      "Les plaques rouges et or arrivent de partout dans un halo, s'emboîtent une à une en casque, les yeux s'allument, puis l'armure se disperse à nouveau.",
      'Plaques en vol + emboîtement + éclat',C,
      [['#be1618','Rouge'],['#ecb228','Or'],['#d7f8ff','Yeux']],
      function(b,t){
        const p=t%C;
        bgRadial(b,64,32,80,[24,8,10],[4,3,8]);
        for(let x=0;x<W;x+=8) line(b,x,0,x,H,.4,[40,20,24],.5);
        const kk=n=>{ const i=PIECES.indexOf(n); return p<3.2?easeOut((p-.2-i*.16)/1.5):p<4.9?1:1-easeIn((p-4.9-i*.06)/.9); };
        const eye=p>3.0&&p<4.7?clamp((p-3.0)/.3,0,1):0;
        const flash=fenetre(p,2.9,3.5,.12)*.5+fenetre(p,4.6,4.9,.15)*.25;
        const off=n=>{ const k=kk(n), o=ORIG[n]; return [o[0]*(1-k),o[1]*(1-k)]; };
        casque(b,64,8,1.12,{eye,off,alpha:n=>clamp(kk(n)*1.4,0,1)});
        // lignes de vitesse des plaques
        for(const n of PIECES){ const k=kk(n); if(k>.02&&k<.98){ const o=off(n); line(b,64,32,64+o[0],32+o[1],.8,[255,190,90],.35*(1-k),true); glow(b,64+o[0]*.96,32+o[1]*.96,4,[255,170,60],.7*(1-k)); } }
        if(flash>0) glow(b,64,34,34,[255,210,150],flash*1.6);
        text3(b,'MARK  85',4,58,[255,150,100],{a:.8});
        if(p>3.2&&p<4.8) text3(b,'SUIT UP',108,58,[200,240,255],{a:.9});
        bloom(b,.4,2,90);
      });
  }

  /* ── 7. J.A.R.V.I.S. ── */
  {
    const C=8, CX=32, CY2=32;
    const LIGNES=['EN LIGNE','ARMURE MK85','REACTEUR 100','PROPULSEURS','ARMEMENT PRET','SCAN ENVIRON'];
    P('jarvis','J.A.R.V.I.S.','MARVEL',
      "L'interface de l'armure : réticule circulaire à arcs tournants, ligne de balayage, journal système qui s'écrit ligne à ligne et onde de voix sous le nom de l'IA.",
      'HUD + balayage + journal + onde vocale',C,
      [['#3cc8ff','HUD'],['#ffffff','Texte'],['#020a14','Fond']],
      function(b,t){
        const p=t%C, rot=p/C*TAU;
        fill(b,(x,y)=>{ const e=Math.hypot(x-64,(y-32)*1.5)/80; return [2,8+8*(1-e),18+16*(1-e)]; });
        for(let x=0;x<W;x+=8) line(b,x,0,x,H,.4,[20,70,100],.35);
        for(let y=0;y<H;y+=8) line(b,0,y,W,y,.4,[20,70,100],.35);
        // reticule
        ring(b,CX,CY2,27,.8,[40,150,200],.7);
        arc(b,CX,CY2,24,1.4,rot,rot+1.7,[60,200,255],.95,true); arc(b,CX,CY2,24,1.4,rot+Math.PI,rot+Math.PI+1.7,[60,200,255],.95,true);
        arc(b,CX,CY2,19,.9,-rot*1.6,-rot*1.6+2.6,[140,230,255],.85,true);
        ring(b,CX,CY2,14,.6,[60,170,220],.7);
        arc(b,CX,CY2,10,1.6,rot*2.2,rot*2.2+.9,[200,245,255],.95,true);
        for(let k=0;k<36;k++){ const a=k/36*TAU, l=k%3===0?4:2; line(b,CX+Math.cos(a)*27,CY2+Math.sin(a)*27,CX+Math.cos(a)*(27-l),CY2+Math.sin(a)*(27-l),.7,[90,200,255],.8,true); }
        line(b,CX-6,CY2,CX+6,CY2,.8,[200,245,255],.9,true); line(b,CX,CY2-6,CX,CY2+6,.8,[200,245,255],.9,true);
        disc(b,CX,CY2,2,[255,255,255],.7+.3*Math.sin(p/C*TAU*8),true);
        const sy=cyc(p,C,2)*H; line(b,0,sy,W,sy,1.2,[60,190,255],.3,true);
        // titre + journal
        const TS=8, tw=vtextW('J.A.R.V.I.S.',TS);
        vtext(b,'J.A.R.V.I.S.',66,7,TS,[60,200,255],{th:3.4,a:.2,add:true});
        vtext(b,'J.A.R.V.I.S.',66,7,TS,[200,245,255],{th:1.4});
        line(b,66,20,66+tw,20,.8,[60,190,255],.8,true);
        for(let i=0;i<LIGNES.length;i++){
          const st=.6+i*1.05, q=(p-st)*22; if(q<=0) continue;
          const s=LIGNES[i], n=Math.min(s.length,Math.floor(q));
          text3(b,'> '+s.slice(0,n),66,24+i*5.6,n===s.length?[120,220,255]:[255,255,255]);
          if(n===s.length) disc(b,124,26+i*5.6,1.2,[80,255,160],.9,true);
        }
        for(let i=0;i<24;i++){ const h=1+4.5*Math.abs(Math.sin(p/C*TAU*(3+i%4)+i*.9))*Math.abs(Math.sin(i*.35+p/C*TAU)); rect(b,66+i*2.5,63-h,1.6,h,[60,200,255],.85,true); }
        bloom(b,.35,2,90);
      });
  }

  /* ── 8. I am Iron Man ── */
  {
    const T='I AM IRON MAN', S=22, TW=vtextW(T,S), SNAP=2.2, D=q02(scrollSpan(TW,0,W-1)/50), C=Math.round((D+SNAP)*5)/5;
    const PIERRES=[[170,60,255],[60,140,255],[255,40,40],[255,140,20],[40,230,90],[255,220,40]];
    P('iamironman','I am Iron Man','MARVEL',
      "La réplique qui a tout commencé défile en or sur le rouge du réacteur ; puis le claquement de doigts : éclair blanc et six éclats aux couleurs des Pierres.",
      'Défilement + éclair + éclats',C,
      [['#ffc832','Or'],['#ffffff','Éclair'],['#aa3cff','Pierres']],
      function(b,t){
        const p=t%C;
        if(p<D){
          fill(b,(x,y)=>{ const d=Math.hypot((x-64)*.6,y-32); const g=Math.exp(-d*d/500); return [42+40*g,5+8*g,6+32*g]; });
          const x=scrollOnce(TW,0,W-1,p,D), y=(H-S)/2;
          const sheen=px=>mix([215,150,30],[255,238,170],.5+.5*Math.sin(px*.12));
          vtext(b,T,x,y,S,[255,60,20],{th:S*.4,a:.22,add:true});
          vtext(b,T,x,y,S,sheen,{th:S*.2});
          disc(b,64,32,18,[120,200,255],.12,true);
          ring(b,64,32,14,.8,[120,200,255],.25,true);
        } else {
          const q=(p-D)/SNAP, k=easeOut(q*1.4);
          clear(b,2,2,6);
          disc(b,64,32,k*70,[255,255,255],Math.max(0,1-q*1.5),true);
          PIERRES.forEach((c,i)=>{
            const a=i/6*TAU+.5, r=4+q*58;
            for(let m=0;m<6;m++){ const r2=r-m*3; if(r2>0) disc(b,64+Math.cos(a)*r2*1.5,32+Math.sin(a)*r2*.8,3-m*.4,c,Math.max(0,1-q*1.05)*(1-m*.14),true); }
            glow(b,64+Math.cos(a)*r*1.5,32+Math.sin(a)*r*.8,5,c,.7*Math.max(0,1-q));
          });
          const w=vtextW('SNAP',12);
          vtext(b,'SNAP',64-w/2,26,12,[255,255,255],{a:clamp(q*3,0,1)*Math.max(0,1-(q-.55)*3)});
        }
        bloom(b,.4,2,100);
      });
  }

  /* ── 9. Armure Hot Rod ── */
  {
    const C=6;
    P('hotrod','Armure Hot Rod','MARVEL',
      "Gros plan sur les plaques de l'armure : rouge candy en dégradé, bande d'or chevronnée, joints biseautés, rivets, et deux reflets qui glissent sur le métal.",
      'Texture + biseaux + reflets',C,
      [['#be1618','Rouge'],['#ecb228','Or'],['#ffffff','Reflet']],
      function(b,t){
        const p=t%C, s1=cyc(p,C,3)*220-60, s2=cyc(p,C,6)*220-60;
        fill(b,(x,y)=>{
          const gold=y>=24&&y<=40;
          const chev=gold?Math.abs(((x+y*0.0)%24)-12):0;
          let c;
          if(gold){ const v=(y-24)/16; c=mix([255,222,110],[140,86,12],Math.abs(v-.35)*1.4); if(y===24||y===40) c=[90,52,8]; if(Math.abs(((x+y)%24)-12)<1) c=[110,66,10]; }
          else { const v=y<24?y/24:(y-40)/24; c=mix([240,56,44],[96,8,10],y<24?v*.9:1-v*.9+.1); if(x%32===0||x%32===31) c=mix(c,[40,4,6],.6); if(x%32===1) c=mix(c,[255,140,120],.35); if(y%32===0) c=mix(c,[40,4,6],.55); }
          const d1=(x+y*.7-s1), d2=(x+y*.7-s2);
          const g=.55*Math.exp(-d1*d1/50)+.3*Math.exp(-d2*d2/18);
          return [c[0]+255*g,c[1]+240*g,c[2]+215*g];
        });
        for(let x=16;x<W;x+=32) for(const y of [8,16,48,56]){ disc(b,x,y,2.2,[60,8,8]); disc(b,x-.4,y-.5,1.4,[255,170,150],.9); }
        for(let x=0;x<W;x+=24) { disc(b,x+12,32,1.6,[70,40,6]); disc(b,x+11.6,31.5,1,[255,240,170]); }
        vtext(b,'MARK XLII',32,28,8,[120,10,12],{th:1.7,a:.85});
        bloom(b,.2,2,160);
      });
  }

  /* ── 10. Armure nanotech ── */
  {
    const C=7, SRC=[22,50], HX=88, HT=8, HS=1.1;
    const TMP=new Float32Array(W*H*3);
    const PARTS=Array.from({length:150},(_,i)=>({a:rnd(i,71)*TAU, r:rnd(i,72), d:rnd(i,73)*.5, tx:HX+(rnd(i,74)-.5)*34*HS, ty:HT+4+rnd(i,75)*44*HS}));
    P('nanotech','Armure nanotech','MARVEL',
      "Des nanoparticules jaillissent du réacteur et filent en spirale vers l'épaule ; le casque se matérialise grain par grain, scintille au passage d'un reflet, puis se dissout.",
      'Particules en spirale + matérialisation',C,
      [['#be1618','Rouge'],['#ecb228','Or'],['#9fb4d0','Nanoparticules']],
      function(b,t){
        const p=t%C;
        bgRadial(b,70,34,80,[8,10,22],[2,3,8]);
        const k=p<3.6?easeInOut(p/3.6):p<4.8?1:1-easeIn((p-4.8)/1.4);
        const eye=p>3.7&&p<4.7?clamp((p-3.7)/.3,0,1):0;
        // reacteur source
        const pul=.7+.3*Math.sin(p/C*TAU*7);
        disc(b,SRC[0],SRC[1],8,[18,24,36]); ring(b,SRC[0],SRC[1],8,1,[110,122,135]);
        disc(b,SRC[0],SRC[1],4,[170,240,255],pul,true); glow(b,SRC[0],SRC[1],10,[100,215,255],.9*pul);
        // casque dessine puis masque par bruit
        clear(TMP,0,0,0);
        const sw=p>3.5&&p<4.9?(p-3.5)/1.4*190-30:-999;
        casque(TMP,HX,HT,HS,{eye});
        const lim=k*1.15;
        for(let y=0;y<H;y++) for(let x=0;x<W;x++){
          const i=(y*W+x)*3; if(TMP[i]+TMP[i+1]+TMP[i+2]<1) continue;
          const n=noise2(x*.28,y*.28,3)*.7+.3*(1-y/H*.6)*0+ (1-(y-HT)/(50*HS))*.3*0;
          const m=lim-n;
          if(m<=0) continue;
          const f=clamp(m*8,0,1), edge=1-clamp(m*5,0,1);
          const d=x+y*.6-sw, sp=.7*Math.exp(-d*d/40);
          b[i]=lerp(b[i],TMP[i]+120*edge*f+255*sp,f); b[i+1]=lerp(b[i+1],TMP[i+1]+160*edge*f+245*sp,f); b[i+2]=lerp(b[i+2],TMP[i+2]+210*edge*f+230*sp,f);
        }
        // spirale de particules
        for(const q of PARTS){
          const u=clamp((p-q.d)/(3.4-q.d*.6),0,1), e=easeInOut(u);
          const gone=p>4.8?clamp((p-4.8-q.d)/1.2,0,1):0;
          if(u<=0||u>=1&&gone===0) continue;
          const sp=(1-e)*(18+q.r*22), a=q.a+e*5;
          const x=lerp(SRC[0],q.tx,e)+Math.cos(a)*sp*.7, y=lerp(SRC[1],q.ty,e)+Math.sin(a)*sp*.5;
          const f=u<1?1:1-gone;
          disc(b,x,y,1.1,[170,190,215],.85*f,true); glow(b,x,y,2.2,[130,180,230],.35*f);
        }
        if(p>4.8) for(let i=0;i<60;i++){ const q=PARTS[i], e=clamp((p-4.8-q.d*.8)/1.4,0,1); const a=q.a, r=e*70; disc(b,q.tx+Math.cos(a)*r,q.ty-e*40+Math.sin(a)*r*.3,1,[150,180,220],(1-e)*.8,true); }
        bloom(b,.35,2,100);
      });
  }

  /* ── 11. Verrouillage de cible ── */
  {
    const C=6;
    const tpos=pp=>[84+24*Math.sin(pp/C*TAU), 26+9*Math.sin(pp/C*TAU*2)];
    P('ironhud','Verrouillage de cible','MARVEL',
      "Vue depuis le casque : le réticule traque un drone avec retard, se resserre et vire au rouge au verrouillage, le missile part, et l'explosion éclaire tout le viseur.",
      'Réticule + verrouillage + missile + explosion',C,
      [['#3cc8ff','Viseur'],['#ff3020','Verrouillé'],['#ffb040','Explosion']],
      function(b,t){
        const p=t%C;
        fill(b,(x,y)=>{ const e=Math.max(Math.abs(x-64)/64,Math.abs(y-32)/32); const g=y>40?(y-40)/24:0; return [10+40*e*e+10*g,16+14*e*e+22*g,30+10*e*e+30*g]; });
        for(let i=0;i<9;i++){ const yy=40+i*i*.32+i; line(b,0,yy,W,yy,.5,[40,90,130],.35); }
        for(let i=-8;i<=8;i++) line(b,64+i*3,40,64+i*16,H,.5,[40,90,130],.3);
        const lock=p>=2.6&&p<4.6, lk=lock?easeOut((p-2.6)/.5):0;
        const tp=tpos(p), lp=tpos(p-.6);
        const boom=p>=4.2&&p<5.6;
        const rx=lerp(lp[0],tp[0],lk), ry=lerp(lp[1],tp[1],lk);
        // drone
        if(!boom){
          const [x,y]=tp;
          for(const sg of [-1,1]) for(const sy of [-1,1]){ line(b,x,y,x+sg*7,y+sy*3.5,1.3,[90,96,110]); ring(b,x+sg*7,y+sy*3.5,2.6,.6,[150,160,180],.5+.4*Math.abs(Math.sin(p*40+sg+sy))); }
          ellipse(b,x,y,4,2.6,[60,64,78]); disc(b,x,y+.3,1.1,lock?[255,50,30]:[255,140,40],1,true);
        }
        const col=lock?[255,50,34]:[70,205,255], gap=lock?lerp(16,9,lk):16;
        for(const [dx,dy] of [[-1,-1],[1,-1],[-1,1],[1,1]]){
          const x=rx+dx*gap, y=ry+dy*gap;
          polyline(b,[x-dx*6,y,x,y,x,y-dy*6],1.5,col,.95,true);
        }
        arc(b,rx,ry,gap-3,.7,0,TAU,col,.35,true);
        line(b,rx-3,ry,rx+3,ry,.8,col,.9,true); line(b,rx,ry-3,rx,ry+3,.8,col,.9,true);
        if(lock&&Math.floor(p*6)%2===0) vtext(b,'LOCK',rx-12,ry+gap+3,7,[255,60,40],{th:1.4});
        // missile
        if(p>=3.4&&p<4.2){ const q=easeIn((p-3.4)/.8); const mx=lerp(64,tp[0],q), my=lerp(62,tp[1],q);
          for(let k=0;k<14;k++){ const f=1-k/14; line(b,mx-(tp[0]-64)*.0-k*(tp[0]-64)*.012,my+k*2.6,mx,my,.1,[0,0,0],0); disc(b,lerp(64,mx,1)-k*(mx-64)*.07,my+k*(62-my)*.07,1.8*f+.4,[255,200,120],.7*f,true); }
          disc(b,mx,my,1.6,[240,240,250]); }
        if(boom){ const q=(p-4.2)/1.4;
          disc(b,tp[0],tp[1],4+q*26,[255,150,50],Math.max(0,1-q)*.8,true); disc(b,tp[0],tp[1],2+q*13,[255,250,210],Math.max(0,1-q*1.4),true);
          ring(b,tp[0],tp[1],q*40,1.5,[255,220,160],Math.max(0,1-q)*.9,true);
          for(let k=0;k<18;k++){ const a=k*.35+rnd(k,5)*2, r=q*(14+rnd(k,6)*28); line(b,tp[0]+Math.cos(a)*r*.6,tp[1]+Math.sin(a)*r*.6,tp[0]+Math.cos(a)*r,tp[1]+Math.sin(a)*r,1.2,[255,200,100],Math.max(0,1-q),true); }
          glow(b,tp[0],tp[1],22*q+4,[255,140,60],1.3*Math.max(0,1-q)); }
        // cadre HUD
        const hc=[60,190,240];
        polyline(b,[2,12,2,2,12,2],1.2,hc,.8,true); polyline(b,[125,12,125,2,115,2],1.2,hc,.8,true);
        polyline(b,[2,51,2,61,12,61],1.2,hc,.8,true); polyline(b,[125,51,125,61,115,61],1.2,hc,.8,true);
        for(let i=-6;i<=6;i++){ const x=64+i*8; line(b,x,2,x,i%2?4:6,.7,hc,.7,true); }
        text3(b,'N 042',57,8,[160,230,255],{a:.8});
        for(let i=0;i<6;i++){ line(b,3,14+i*6,i%2?7:10,14+i*6,.7,hc,.7,true); } text3(b,'ALT',3,52,[160,230,255],{a:.8});
        text3(b,lock?'RNG '+String(Math.round(180-lk*40)).padStart(3,'0'):'SCAN',100,56,lock?[255,120,100]:[160,230,255],{a:.9});
        bloom(b,.4,2,100);
      });
  }

  /* ── 12. Iron Legion ── */
  {
    const C=6;
    const SUITS=[{R:[190,22,24],G:[236,178,40]},{R:[112,118,128],G:[190,196,206]},{R:[190,22,24],G:[236,178,40]},{R:[236,178,40],G:[190,22,24]},{R:[120,12,16],G:[212,160,40]}];
    P('ironlegion','Iron Legion','MARVEL',
      "Cinq armures alignées, dont War Machine en gris acier : leurs yeux s'allument de gauche à droite, pulsent ensemble sous le projecteur, puis s'éteignent en sens inverse.",
      'Casques alignés + allumage en cascade',C,
      [['#be1618','Rouge'],['#707680','War Machine'],['#d7f8ff','Yeux']],
      function(b,t){
        const p=t%C;
        vgrad(b,[8,10,18],[2,3,6]);
        rect(b,0,44,W,20,[12,14,22]); line(b,0,44,W,44,.8,[50,60,80],.8);
        const lum=.5+.5*Math.sin(p/C*TAU);
        for(let i=0;i<5;i++){
          const cx=13+i*25.5, on=p<2.4?clamp((p-i*.4)/.2,0,1):p<4.2?.82+.18*Math.sin(p/C*TAU*6):clamp((5.8-(4-i)*.35-p)/.2,0,1);
          casque(b,cx,6,.66,{eye:on,pal:SUITS[i]});
          ellipse(b,cx,46,12,2.2,[0,0,0],.5);
          rrect(b,cx-9,44,18,2,1,SUITS[i].G,.5);
        }
        const w=vtextW('IRON LEGION',12);
        vtext(b,'IRON LEGION',64-w/2,48,12,[255,90,40],{th:5,a:.14+.1*lum,add:true});
        vtext(b,'IRON LEGION',64-w/2,48,12,(px)=>mix([190,22,24],[250,210,100],clamp((px-30)/70,0,1)),{th:2.1});
        bloom(b,.35,2,100);
      });
  }
})();

/* ═════ SUPER-HEROS & DEADPOOL — 19 animations ═════
   Realise par domo-lab31 - Kenny3231
   Fan-art stylise en formes vectorielles : studio rouge, orage de Thor,
   toile, bouclier, gant de l'infini, bat-signal... et le masque de Deadpool. */
(()=>{
  const mir=h=>{ const r=[]; for(const q of h) r.push(q[0],q[1]); for(let i=h.length-1;i>=0;i--) r.push(-h[i][0],h[i][1]); return r; };
  const tf=(pts,cx,cy,s)=>{ const r=new Array(pts.length); for(let i=0;i<pts.length;i+=2){ r[i]=cx+pts[i]*s; r[i+1]=cy+pts[i+1]*s; } return r; };
  const bg2=(b,cx,cy,r,c0,c1)=>fill(b,(x,y)=>mix(c0,c1,clamp(Math.hypot((x-cx)*.7,y-cy)/r,0,1)));
  const flash=(b,k,col)=>{ if(k>0.01) for(let i=0;i<b.length;i+=3){ b[i]+=col[0]*k; b[i+1]+=col[1]*k; b[i+2]+=col[2]*k; } };

  /* ── Masque de Deadpool (demi-contours cote droit, x=0 axe, y 0..58) ── */
  const DP_SHELL=mir([[0,0],[13,.5],[21,6],[25,17],[25.5,30],[22,43],[14,54],[0,58.5]]);
  const DP_PATCH=[[1.5,23],[10,17.5],[21,11.5],[26,18],[24.5,30],[15,40],[4.5,37.5],[1.5,31]];
  const DP_EYE=[[4.2,26],[12,21.5],[20.5,16.5],[23.4,21],[21,28.5],[13,34],[6,32]];
  function masque(b,cx,top,s,o){
    o=o||{};
    const sq=o.sq||0, a=o.a==null?1:o.a, sy=o.sy||1, bot=top+58*s;
    const Y=y=>top+y*s*sy;
    const T=pts=>{ const r=new Array(pts.length); for(let i=0;i<pts.length;i+=2){ r[i]=cx+pts[i]*s; r[i+1]=Y(pts[i+1]); } return r; };
    poly(b,T(DP_SHELL),(px,py)=>{ const u=(px-cx)/(25*s), v=(py-top)/(58*s); const l=.35+.65*Math.exp(-((u+.45)*(u+.45)+(v-.3)*(v-.3))*3.2); return [200*l+30,14*l+2,22*l+4]; },a);
    for(const sg of [-1,1]){
      const patch=DP_PATCH.map(q=>[sg*q[0],q[1]]).flat();
      poly(b,T(patch),[8,6,8],a);
      const ec=[13.5,25.5];
      const eye=DP_EYE.map(q=>[sg*q[0], ec[1]+(q[1]-ec[1])*(1-.78*sq)+(o.ey||0)]).flat();
      poly(b,T(eye),[250,250,255],a);
      if(o.pup){ const [dx,dy]=o.pup; const ex=sg*13.5+dx, ey=ec[1]+dy; ellipse(b,cx+ex*s,Y(ey),2.6*s,2.6*s*(1-.78*sq),[10,8,10],a); }
      polyline(b,T(patch.concat(patch.slice(0,2))),Math.max(.8,.9*s),[110,8,14],.8*a);
    }
    polyline(b,T([-9,51,-4,47,0,46,4,47,9,51]),Math.max(.8,s),[110,8,14],.75*a);
    line(b,cx,Y(38),cx,Y(45),Math.max(.8,.9*s),[110,8,14],.6*a);
    for(const sg of [-1,1]) line(b,cx+sg*8*s,Y(5),cx+sg*17*s,Y(12),Math.max(.7,.8*s),[110,8,14],.5*a);
  }

  /* ── Poing de Hulk ── */
  function poing(b,x,y,s,a){
    a=a==null?1:a;
    const g=(px,py)=>{ const l=clamp(1-(py-(y-18*s))/(40*s)+(px-x)/(120*s),0,1); return [30+50*l,120+100*l,24+40*l]; };
    rrect(b,x-20*s,y-14*s,40*s,32*s,9*s,g,a);
    for(let k=0;k<4;k++){ disc(b,x-15*s+k*10*s,y-14*s,5.6*s,g,a); line(b,x-15*s+k*10*s,y-9*s,x-15*s+k*10*s,y+8*s,Math.max(.9,1.1*s),[16,70,12],.9*a); }
    rrect(b,x-30*s,y-2*s,16*s,11*s,5*s,g,a);
    rrect(b,x-14*s,y+16*s,28*s,26*s,8*s,g,a);
    for(const k of [0,1,2]) line(b,x-10*s,y+23*s+k*5*s,x+10*s,y+23*s+k*5*s,.9,[16,70,12],.6*a);
  }

  /* ── Eclair deterministe : zigzag de (x0,y0) a (x1,y1), graine sd ── */
  function eclair(b,x0,y0,x1,y1,sd,w,col,a,branches){
    const n=12, pts=[x0,y0];
    for(let i=1;i<n;i++){ const k=i/n, jx=(rnd(sd,i)-.5)*16*Math.sin(k*Math.PI)*1.4, jy=0; pts.push(lerp(x0,x1,k)+jx,lerp(y0,y1,k)+jy); }
    pts.push(x1,y1);
    polyline(b,pts,w*3,col,.3*a,true); polyline(b,pts,w,[255,255,255],a,true);
    if(branches) for(let k=0;k<3;k++){ const i=2+Math.floor(rnd(sd,50+k)*7)*1, bx=pts[i*2], by=pts[i*2+1]; const dir=rnd(sd,60+k)<.5?-1:1; eclair(b,bx,by,bx+dir*(14+rnd(sd,70+k)*16),by+10+rnd(sd,80+k)*14,sd+7+k,w*.7,col,a*.7,false); }
  }

  /* 1 ── Marvel ── */
  {
    const C=6;
    const PAL=[[236,29,36],[255,255,255],[20,20,28],[250,190,40],[60,110,220],[255,120,60]];
    P('marvel','Marvel','STUDIOS INTRO',
      "Reprise de l'intro Marvel Studios : un déluge de pages de BD défile en colonnes sur le rouge signature, puis le logo se fige en blanc et un reflet spéculaire le traverse.",
      'Colonnes de vignettes + logo + spéculaire',C,
      [['#ec1d24','Rouge Marvel'],['#ffffff','Logo'],['#ff9c9c','Reflet']],
      function(b,t){
        const p=t%C;
        const intro=p<3.4?1:1-fenetre(p,3.4,3.9,.5)*0-clamp((p-3.4)/.5,0,1);
        clear(b,150,14,20);
        if(intro>.01){
          for(let c=0;c<16;c++){
            const x0=c*8, sp=(2+(c%4))*1.0, hh=14+(c%3)*6;
            for(let k=-1;k<9;k++){
              const off=((cyc(p,C,C/Math.round(sp*2))*H*(1+(c%3)))%(hh+3));
              const y=((k*(hh+3)+off)%(H+hh+3))-hh;
              const col=PAL[Math.floor(rnd(c*13+k,Math.floor(p*7))*PAL.length)];
              rect(b,x0+.5,y,7,hh,col,.55*intro);
              rect(b,x0+.5,y,7,1,[255,255,255],.35*intro);
            }
          }
        }
        const lg=clamp((p-2.2)/1.4,0,1), s=easeOut(lg);
        const fade=p>5.4?clamp(1-(p-5.4)/.6,0,1):1;
        const T='MARVEL', S=17, w=vtextW(T,S,{sp:1.2});
        if(lg>0){
          rect(b,64-w/2-7,32-S/2-5,w+14,S+10,[236,29,36],clamp(lg*1.5,0,1)*fade);
          rect(b,64-w/2-7,32-S/2-5,w+14,1.4,[255,255,255],.9*lg*fade); rect(b,64-w/2-7,32+S/2+3.6,w+14,1.4,[255,255,255],.9*lg*fade);
          const sw=p>3.8&&p<5.2?(p-3.8)/1.4*(w+60)-30:-99;
          const col=px=>{ const d=px-(64-w/2)-sw; const g=Math.exp(-d*d/90); return [255,255-90*(1-g)*.0-(1-g)*0,255]; };
          vtext(b,T,64-w/2,32-S/2,S,col,{th:S*.2,sp:1.2,a:clamp(lg*2,0,1)*fade});
          if(sw>-90){ const gl=(x,y)=>[255,255,255]; vtext(b,T,64-w/2,32-S/2,S,[255,200,200],{th:S*.2,sp:1.2,a:.0}); for(let i=0;i<1;i++) line(b,64-w/2+sw,32-S/2-4,64-w/2+sw-14,32+S/2+4,3,[255,255,255],.18*fade,true); }
        }
        if(p>5.4) voile(b,1);
        bloom(b,.25,2,150);
      });
  }

  /* 2 ── Foudre ── */
  {
    const C=6;
    const NUA=Array.from({length:22},(_,i)=>({x:rnd(i,1)*150-10,y:rnd(i,2)*26-4,r:14+rnd(i,3)*18,v:1+Math.floor(rnd(i,4)*2)}));
    function marteau(b,cx,cy,rot,s,g){
      const c=Math.cos(rot), sn=Math.sin(rot);
      const T=(x,y)=>[cx+x*c*s-y*sn*s, cy+x*sn*s+y*c*s];
      const Q=pts=>{ const r=[]; for(let i=0;i<pts.length;i+=2){ const q=T(pts[i],pts[i+1]); r.push(q[0],q[1]); } return r; };
      poly(b,Q([-4,6,4,6,4,40,-4,40]),[110,74,40]);                                    // manche
      for(let y=10;y<40;y+=5){ const a=T(-4,y),b2=T(4,y+2); line(b,a[0],a[1],b2[0],b2[1],1,[60,38,20],.7); }
      poly(b,Q([-22,-14,22,-14,24,-10,24,6,-24,6,-24,-10]),(px,py)=>mix([190,200,215],[80,90,108],clamp((py-cy)/(26*s)+.5,0,1)));  // tete
      poly(b,Q([-22,-14,22,-14,24,-10,-24,-10]),[225,232,245],.8);
      for(const sg of [-1,1]){ const a=T(sg*15,-7),b2=T(sg*15,2); line(b,a[0],a[1],b2[0],b2[1],1.3,[50,60,80],.9); const c2=T(sg*9,-3); disc(b,c2[0],c2[1],1.6,[70,200,255],.8*g,true); }
      const a=T(0,-10),b2=T(0,2); line(b,a[0],a[1],b2[0],b2[1],1.3,[50,60,80],.9);
      glow(b,cx,cy-4*s,14*s,[120,170,255],.5*g);
    }
    P('thor','Foudre','MARVEL',
      "Un orage gronde sur trois plans de nuages : Mjolnir levé attire les éclairs ramifiés, les runes s'embrasent, les arcs électriques crépitent autour du marteau et le flash blanc sature la dalle.",
      'Orage + éclairs ramifiés + marteau + flash',C,
      [['#ffffff','Éclair'],['#9ec9ff','Halo'],['#161a28','Nuages']],
      function(b,t){
        const p=t%C, f25=Math.floor(p*25);
        const strike=(p>=1.4&&p<1.9)||(p>=3&&p<3.4)||(p>=4.3&&p<5);
        const g=strike?1:.15+.1*Math.sin(p/C*TAU*4);
        vgrad(b,[8,10,22],[24,28,46]);
        for(const n of NUA){ const x=((n.x-p/C*n.v*128)%150+150)%150-10; ellipse(b,x,n.y+4,n.r*1.3,n.r*.5,[16+30*(strike?1:0)+4,18+30*(strike?1:0),34+34*(strike?1:0)],.9); ellipse(b,x+n.r*.3,n.y,n.r*.8,n.r*.4,[28+40*(strike?1:0),32+40*(strike?1:0),52+44*(strike?1:0)],.7); }
        // pluie
        for(let k=0;k<50;k++){ const x=rnd(k,9)*140-6, y=((rnd(k,10)*64+p/C*64*(5+k%3))%72)-4; line(b,x,y,x-2,y+5,.6,[120,150,210],.35); }
        const MX=64, MY=40;
        if(strike){ const slot=Math.floor(p*12); eclair(b,38+rnd(slot,3)*50,0,MX,MY-14,slot*3+1,1.5,[150,190,255],1,true); }
        marteau(b,MX,MY,-.15,1,g);
        if(strike) for(let k=0;k<8;k++){ const a=rnd(f25,k)*TAU, r=14+rnd(f25,k+20)*20; eclair(b,MX,MY-6,MX+Math.cos(a)*r*1.5,MY-6+Math.sin(a)*r*.7,f25*5+k,.9,[130,190,255],.8,false); }
        // sol
        rect(b,0,60,W,4,[6,8,16]);
        if(strike) flash(b,.18+.2*rnd(f25,7),[180,200,255]);
        if(p>=1.4&&p<1.55||p>=3&&p<3.12||p>=4.3&&p<4.45) flash(b,.22,[200,215,255]);   // pas de blanc plein ecran : 8192 LEDs d'un coup eblouissent
        bloom(b,.4,2,110);
      });
  }

  /* 3 ── Toile ── */
  {
    const C=6, NS=9;
    const rayon=i=>{ const a=i/(NS-1)*Math.PI/2; return [Math.cos(a),Math.sin(a)]; };
    P('spidey','Toile','MARVEL',
      "La toile se tisse rayon par rayon depuis le coin, ses fils se creusent entre les rayons, puis l'araignée rouge descend de son fil et se pose à droite dans un halo.",
      'Toile procédurale + araignée + fil',C,
      [['#e8e8f0','Fils'],['#d40000','Araignée'],['#0b1020','Fond']],
      function(b,t){
        const p=t%C;
        bg2(b,100,30,90,[22,10,26],[4,5,12]);
        const wk=easeOut(clamp(p/3.2,0,1)), fade=p>5.2?clamp(1-(p-5.2)/.7,0,1):1;
        const col=[225,228,240];
        for(let i=0;i<NS;i++){ const [c,s]=rayon(i), k=clamp(wk*NS*1.2-i*.5,0,1)*fade; if(k>0) line(b,0,0,c*88*k,s*88*k,1,col,.85*k); }
        for(let r=1;r<=8;r++){ const rr=r*10.5, k=clamp(wk*10-r*.55,0,1)*fade; if(k<=0) continue;
          for(let i=0;i<NS-1;i++){ const [c0,s0]=rayon(i), [c1,s1]=rayon(i+1); const mx=(c0+c1)/2*rr*.9, my=(s0+s1)/2*rr*.9;
            const kk=clamp(k*3-i*.3,0,1); if(kk<=0) continue;
            line(b,c0*rr,s0*rr,mx*(1-0)+0,my,.8,col,.7*kk); line(b,mx,my,c1*rr,s1*rr,.8,col,.7*kk); } }
        for(let k=0;k<16;k++){ const a=rnd(k,3), x=a*80, y=rnd(k,4)*60; if(wk>.7) addPx(b,x*.5,y*.5,255,255,255,.0); }
        // araignee
        const dr=easeOut(clamp((p-3)/1.3,0,1)), sx=100, sy=lerp(-14,30,dr)+Math.sin(p/C*TAU*2)*1.5*dr;
        const a2=p>=3?1:0;
        if(a2){
          line(b,sx,0,sx,sy,.7,[220,224,240],.8*fade);
          glow(b,sx,sy,16,[210,10,10],.45*dr*fade);
          const R=[210,12,16], pa=.0;
          const leg=(sg,k,y0,y1,ex,ey)=>{ polyline(b,[sx+sg*3,sy+y0,sx+sg*(8+k*1.6),sy+y1-3,sx+sg*ex,sy+ey],1.6,R,fade); };
          for(const sg of [-1,1]){
            leg(sg,0,-3,-8,15,-13); leg(sg,1,-1,-3,19,-3); leg(sg,2,1,1,19,10); leg(sg,3,3,6,14,19);
          }
          ellipse(b,sx,sy+3,5.2,7.6,R,fade); ellipse(b,sx,sy-5,3.4,3.4,R,fade);
          poly(b,[sx,sy-1,sx-3,sy+3,sx,sy+8,sx+3,sy+3],[40,6,10],.55*fade);
          disc(b,sx-1.4,sy-6,.9,[255,255,255],fade,true); disc(b,sx+1.4,sy-6,.9,[255,255,255],fade,true);
        }
        bloom(b,.25,2,150);
      });
  }

  /* 4 ── Bouclier ── */
  {
    const C=6;
    P('shield','Bouclier','HEROS',
      "Le bouclier étoilé de Captain America en métal brossé : anneaux rouge, blanc, rouge et bleu, étoile centrale, reflet qui tourne et respiration lente, avec des rayons en arrière-plan.",
      'Anneaux métalliques + reflet tournant',C,
      [['#d40000','Rouge'],['#0b4ea2','Bleu'],['#ffffff','Étoile']],
      function(b,t){
        const p=t%C, rot=p/C*TAU, br=1+.04*Math.sin(p/C*TAU*2), R0=30*br;
        bg2(b,64,32,80,[28,34,60],[6,8,18]);
        for(let k=0;k<14;k++){ const a=k/14*TAU+rot*.25; poly(b,[64,32,64+Math.cos(a-.12)*110,32+Math.sin(a-.12)*110,64+Math.cos(a+.12)*110,32+Math.sin(a+.12)*110],[60,76,130],.14,true); }
        glow(b,64,32,30,[90,120,255],.35);
        const sh=(c,px,py)=>{ const d=Math.hypot(px-64,py-32)/R0, a=Math.atan2(py-32,px-64); const l=.82+.28*Math.cos(a-rot-.8)*(.4+d*.6)-.1*d; return [c[0]*l,c[1]*l,c[2]*l]; };
        disc(b,64,32,R0+1.5,[10,12,24],.8);
        disc(b,64,32,R0,(x,y)=>sh([190,18,26],x,y));
        disc(b,64,32,R0*.76,(x,y)=>sh([236,238,246],x,y));
        disc(b,64,32,R0*.52,(x,y)=>sh([190,18,26],x,y));
        disc(b,64,32,R0*.3,(x,y)=>sh([20,70,160],x,y));
        ring(b,64,32,R0,.8,[255,200,200],.5);
        ring(b,64,32,R0*.52,.6,[255,255,255],.35);
        star(b,64,32,R0*.28,R0*.11,5,0,(x,y)=>sh([252,252,255],x,y));
        const gl=Math.exp(-Math.pow(((rot%TAU)+TAU)%TAU-Math.PI*.5,2)*0);
        const sw=cyc(p,C,3)*180-40; for(let y=0;y<H;y+=1){ const x=sw+y*.9; if(Math.hypot(x-64,y-32)<R0) line(b,x-3,y,x+3,y,1,[255,255,255],.0); }
        const sx=-20+cyc(p,C,3)*180; poly(b,[sx,0,sx+10,0,sx-14,64,sx-24,64],[255,255,255],.0);
        const gx=64+Math.cos(rot-.9)*R0*.6, gy=32+Math.sin(rot-.9)*R0*.6; glow(b,gx,gy,6,[255,255,255],.35);
        bloom(b,.3,2,130);
      });
  }

  /* 5 ── Smash ── */
  {
    const C=5;
    const FISS=Array.from({length:9},(_,i)=>{ const a=i/9*TAU+rnd(i,3)*.5; const pts=[]; let r=0; for(let k=0;k<7;k++){ r+=6+rnd(i,k+10)*8; const aa=a+(rnd(i,k+20)-.5)*.4; pts.push([Math.cos(aa)*r*1.7,Math.sin(aa)*r]); } return pts; });
    P('hulk','Smash','HEROS',
      "Le poing vert s'abat au centre : secousse, le sol se fissure en étoile, éclats et poussière projetés, onde de choc et « SMASH! » qui jaillit en lettres vertes.",
      'Poing + fissures + éclats + secousse',C,
      [['#3ad12a','Vert Hulk'],['#b6ff9c','Impact'],['#0a1a08','Sol']],
      function(b,t){
        const p=t%C, f25=Math.floor(p*25);
        const q=clamp((p-1.0)/.18,0,1);                    // chute
        const hit=p>=1.18, hq=hit?(p-1.18):0;
        const shake=hit&&hq<.7?(1-hq/.7):0;
        const ox=(rnd(f25,1)-.5)*7*shake, oy=(rnd(f25,2)-.5)*7*shake;
        vgrad(b,[12,26,12],[4,10,4]);
        for(let x=0;x<W;x+=16) line(b,x+ox,0,x+ox,H,.5,[18,40,16],.6);
        const cx=64+ox, cy=40+oy;
        const out=p>3.6?easeIn((p-3.6)/.9):0;
        // fissures
        const gk=hit?clamp(hq/.5,0,1):0, fd=p>3.8?1-clamp((p-3.8)/1.1,0,1):1;
        if(gk>0) for(const f of FISS){ const pts=[cx,cy]; for(let k=0;k<f.length;k++){ const kk=clamp(gk*f.length-k,0,1); if(kk<=0) break; const pr=k?f[k-1]:[0,0]; pts.push(cx+lerp(pr[0],f[k][0],kk),cy+lerp(pr[1],f[k][1],kk)); } polyline(b,pts,2.2,[2,6,2],fd); polyline(b,pts,.9,[150,255,120],.7*fd,true); }
        if(hit){ ring(b,cx,cy,hq*70,2.2,[190,255,160],Math.max(0,1-hq*1.3),true); ring(b,cx,cy,hq*46,1.2,[110,230,90],Math.max(0,1-hq*1.6),true); disc(b,cx,cy,Math.max(0,14-hq*30),[230,255,200],1,true);
          for(let k=0;k<22;k++){ const a=rnd(k,5)*TAU, sp=26+rnd(k,6)*60, x=cx+Math.cos(a)*sp*hq*1.5, y=cy+Math.sin(a)*sp*hq-60*hq*(rnd(k,7)-.3)*0+ (hq*hq*40*(rnd(k,8)))*1; const r=2+rnd(k,9)*3; if(hq<1.8) poly(b,[x-r,y,x,y-r,x+r,y,x,y+r*.8],[70+60*rnd(k,2),110,60],Math.max(0,1-hq/1.8)); }
          flash(b,Math.max(0,.55-hq*3),[190,255,170]); }
        // poing
        const fy=lerp(-34,34,easeIn(q))-out*70, fs=1.25;
        if(p<3.6+1&&(p<1.18||fy>-45)) poing(b,64+ox,fy+oy,fs,1);
        // texte
        if(hit&&hq>.12&&p<4.3){ const s=14*easeOut((hq-.12)/.2)+Math.sin(hq*40)*.4*Math.max(0,1-hq*3), w=vtextW('SMASH!',s);
          const a=p>3.6?1-clamp((p-3.6)/.7,0,1):1;
          vtext(b,'SMASH!',64-w/2+ox,6+oy,s,[20,70,16],{th:s*.5,a:.7*a});
          vtext(b,'SMASH!',64-w/2+ox,6+oy,s,[150,255,100],{th:s*.28,a:a});
          vtext(b,'SMASH!',64-w/2+ox,6+oy,s,[240,255,220],{th:s*.1,a:a}); }
        bloom(b,.3,2,120);
      });
  }

  /* 6 ── Pierres d'infinité ── */
  {
    const C=8;
    const PIERRES=[[170,60,255],[60,140,255],[255,40,40],[255,140,20],[40,230,90],[255,220,40]];
    const POS=[[0,8],[1,14],[2,17],[3,14],[4,9],[5,-1]];       // sert d'index seulement
    const PX=[[-23,-17],[-8,-24],[8,-24],[23,-17],[-30,6],[0,-2]];
    P('infinity','Pierres d\'infinité','HEROS',
      "Le gantelet doré s'illumine : les six Pierres s'allument une à une, chacune dans sa couleur et son halo, puis le claquement de doigts blanchit tout et les éclats s'éparpillent.",
      'Gantelet + six pierres + claquement',C,
      [['#8a2be2','Pierre'],['#ff8c00','Orange'],['#ffffff','Éclair']],
      function(b,t){
        const p=t%C, cx=64, cy=46;
        bg2(b,64,30,90,[24,14,30],[4,3,8]);
        const snap=p>=5.8, sq=snap?(p-5.8)/2.2:0;
        const G=(px,py)=>mix([255,226,120],[120,78,10],clamp((py-cy+30)/64*.9+(px-cx)/120+.1,0,1));
        const shake=snap&&sq<.12?(rnd(Math.floor(p*25),1)-.5)*4:0;
        // doigts
        for(let i=0;i<4;i++){ const x=cx-24+i*16; rrect(b,x-6+shake,cy-46+(i===1||i===2?-4:0),12,34,5.5,G); for(const y of [-32,-22]) line(b,x-6+shake,cy+y,x+6+shake,cy+y,1,[110,70,10],.8); }
        rrect(b,cx-30+shake,cy-18,60,40,10,G);
        rrect(b,cx-30+shake,cy-18,60,40,10,[255,236,150],.6,false,1);
        poly(b,[cx-30+shake,cy-2,cx-52+shake,cy-10,cx-54+shake,cy+4,cx-30+shake,cy+14],G);
        rrect(b,cx-26+shake,cy+22,52,12,3,(px,py)=>mix([255,226,120],[140,90,12],clamp((py-cy-22)/12,0,1)));
        for(let k=0;k<6;k++) line(b,cx-24+k*9.6+shake,cy+22,cx-24+k*9.6+shake,cy+34,.9,[110,70,10],.8);
        // pierres
        PIERRES.forEach((c,i)=>{
          const on=snap?1-clamp(sq*2.5,0,1):clamp((p-.6-i*.75)/.35,0,1);
          const [dx,dy]=PX[i], x=cx+dx+shake, y=cy+dy-6*(i===5?0:0), r=i===5?5.5:4.4;
          disc(b,x,y,r+1.4,[60,40,10]);
          disc(b,x,y,r,[c[0]*.18+10,c[1]*.18+10,c[2]*.18+10]);
          if(on>0){ disc(b,x,y,r*(.6+.4*on),c,on,true); disc(b,x-.8,y-.9,r*.35,[255,255,255],on*.9,true); glow(b,x,y,r*2.6,c,.9*on*(.85+.15*Math.sin(p*9+i))); }
        });
        if(snap){ flash(b,Math.max(0,.9-sq*3),[255,255,255]);
          PIERRES.forEach((c,i)=>{ const a=i/6*TAU+.4, r=sq*80; const x=64+Math.cos(a)*r*1.5, y=34+Math.sin(a)*r*.8; for(let m=0;m<6;m++) disc(b,x-Math.cos(a)*m*3,y-Math.sin(a)*m*1.8,2.8-m*.35,c,Math.max(0,1-sq)*(1-m*.14),true); }); }
        if(p>7.6) voile(b,1-0*0);
        bloom(b,.45,2,100);
      });
  }

  /* 7 ── Bat-signal ── */
  {
    const C=8;
    const VILLE=(()=>{ const r=[]; let x=0; while(x<W){ const w=5+Math.floor(rnd(x,4)*8), h=6+Math.floor(rnd(x,5)*14); r.push([x,w,h]); x+=w; } return r; })();
    const CH=[[0,-.7,-3.4],[0,.8,-2],[0,1.6,-1.2]];
    const BAT=mir([[0,-5],[2,-7],[3,-5],[8,-6],[15,-3],[22,-2],[27,2],[21,2.6],[18,.6],[14,3.4],[10,1.4],[7,7],[4,3.6],[2,2.6],[0,4]]);
    P('batsignal','Bat-signal','HEROS',
      "Le projecteur du toit découpe un faisceau dans la nuit de Gotham et plaque la chauve-souris sur les nuages qui dérivent, au-dessus de la ville en silhouette.",
      'Faisceau + nuages en bruit + silhouette',C,
      [['#ffd400','Faisceau'],['#0d1018','Nuit'],['#ffffff','Halo']],
      function(b,t){
        const p=t%C, CX=88, CY2=22, RX=30, RY=19;
        vgrad(b,[4,6,14],[18,20,32]);
        // nuages (bruit en z periodique)
        for(let y=0;y<44;y+=2) for(let x=0;x<W;x+=2){
          const n=fbm3(x*.045+p/C*3,y*.08,p/C*2,2,2,5); const v=Math.max(0,n-.42)*1.6;
          if(v>0){ const w=(1-y/44); rect(b,x,y,2,2,[40*v*w+10,42*v*w+12,62*v*w+18],.9); }
        }
        // faisceau
        const lx=22, ly=60;
        poly(b,[lx-3,ly,lx+3,ly,CX+RX*.9,CY2-6,CX-RX*.2,CY2+RY*.9],(x,y)=>{ const d=clamp((ly-y)/(ly-CY2),0,1); return [255,230,110]; },.16,true);
        poly(b,[lx-2,ly,lx+2,ly,CX+RX*.7,CY2-2,CX-RX*.1,CY2+RY*.7],[255,236,140],.14,true);
        // projection sur les nuages
        const pulse=.85+.15*Math.sin(p/C*TAU*3);
        ellipse(b,CX,CY2,RX,RY,(x,y)=>{ const n=fbm3(x*.05+p/C*3,y*.09,p/C*2,2,2,5); const l=.6+.7*n; return [255*l,225*l,110*l]; },.9*pulse,true);
        ellipse(b,CX,CY2,RX+6,RY+5,[255,220,100],.12,true);
        // chauve-souris
        const wing=1+.03*Math.sin(p/C*TAU*2);
        poly(b,tf(BAT,CX,CY2,1.05*wing),[8,8,10]);
        // toit + projecteur
        rect(b,0,60,50,4,[4,4,8]); ellipse(b,lx,59.5,6,3.4,[40,40,56]); ellipse(b,lx,58.6,4,1.6,[255,240,170]);
        glow(b,lx,58,8,[255,230,120],.8);
        for(const [x,w,h] of VILLE){ rect(b,x,H-h,w,h,[3,3,8]); if(x>50) for(let y=H-h+3;y<H-1;y+=4) if(rnd(x,y)<.3) rect(b,x+1.5,y,1.4,1.6,[250,200,90],.8); }
        bloom(b,.4,3,110);
      });
  }

  /* 8 ── Ecusson ── */
  {
    const C=6;
    const ECU=mir([[0,0],[24,0],[29,8],[22,44],[0,62]]);
    P('superman','Écusson','HEROS',
      "L'écusson rouge et jaune, large « S » italique en relief, pulse dans son halo bleu tandis que des rayons de lumière balaient le fond.",
      'Écusson vectoriel + rayons + pulsation',C,
      [['#d40000','Rouge'],['#ffd400','Jaune'],['#0b4ea2','Bleu']],
      function(b,t){
        const p=t%C, pu=.85+.15*Math.sin(p/C*TAU*2), rot=p/C*TAU;
        bg2(b,64,32,76,[28,70,150],[4,10,34]);
        for(let k=0;k<12;k++){ const a=k/12*TAU+rot*.5; poly(b,[64,32,64+Math.cos(a-.09)*120,32+Math.sin(a-.09)*120,64+Math.cos(a+.09)*120,32+Math.sin(a+.09)*120],[110,170,255],.14,true); }
        glow(b,64,32,28,[70,140,255],.7*pu);
        const s=.9*(1+.03*Math.sin(p/C*TAU*2));
        poly(b,tf(ECU,64,2+0,s),[255,212,0]);
        poly(b,tf(ECU,64,4.6,s*.89),(x,y)=>mix([230,36,30],[140,8,10],clamp((y-6)/50,0,1)));
        const S=30, w=vtextW('S',S);
        vtext(b,'S',64-w/2+1,14,S,[60,6,6],{th:S*.34,slant:.18,a:.6});
        vtext(b,'S',64-w/2,13,S,[255,222,40],{th:S*.3,slant:.18});
        vtext(b,'S',64-w/2,13,S,[255,248,190],{th:S*.1,slant:.18,a:.8});
        const sw=cyc(p,C,3)*200-40; for(const h of [1]) poly(b,[sw,0,sw+7,0,sw-14,64,sw-21,64],[255,255,255],.1,true);
        bloom(b,.35,2,130);
      });
  }

  /* 9 ── Bolide écarlate ── */
  {
    const C=4;
    const ECL=[10,0,-4,17,4,17,-8,34,16,10,7,10,14,0];
    P('speedster','Bolide écarlate','HEROS',
      "Le sprinter rouge traverse la dalle plus vite que l'œil : éclair doré à l'avant, longue traînée de fantômes écarlates, arcs électriques jaunes et poussière soulevée.",
      'Éclair + images rémanentes + arcs électriques',C,
      [['#ff2b2b','Écarlate'],['#ffd400','Éclair'],['#1a0000','Fond']],
      function(b,t){
        const p=t%C, f25=Math.floor(p*25);
        vgrad(b,[24,2,4],[8,1,2]);
        for(let k=0;k<20;k++){ const y=3+k*3.1, sp=1+k%3, x=((p/C*sp*180+rnd(k,1)*180)%260)-60; line(b,x-50,y,x,y,.8,[255,80,50],.25,true); }
        const hx=-30+easeInOut(clamp(p/3.3,0,1))*190;
        const cy=32+Math.sin(p/C*TAU*3)*3;
        // trainee
        for(let k=12;k>=1;k--){ const x=hx-k*7.5, f=1-k/13; poly(b,tf(ECL,x,cy-16,1),[255,60+120*(1-f),40],.3*f,true); }
        line(b,hx-100,cy,hx,cy,5,[255,50,40],.22,true); line(b,hx-70,cy,hx,cy,2.2,[255,200,80],.5,true);
        // eclair
        poly(b,tf(ECL,hx,cy-16,1.5),(x,y)=>mix([255,240,140],[255,150,20],clamp((y-cy+24)/46,0,1)),1);
        poly(b,tf(ECL,hx,cy-16,1.5),[255,255,230],.4,true);
        glow(b,hx,cy,16,[255,170,40],.9);
        for(let k=0;k<7;k++){ const a=rnd(f25,k)*TAU; eclair(b,hx,cy,hx+Math.cos(a)*(14+rnd(f25,k+9)*22)-10,cy+Math.sin(a)*(14+rnd(f25,k+9)*14),f25*9+k,.8,[255,210,70],.8,false); }
        for(let k=0;k<22;k++){ const x=hx-10-rnd(k,3)*80, y=cy+16+rnd(k,4)*14; disc(b,x,y,1.2+rnd(k,5)*1.5,[220,180,130],.3*(1-(hx-x)/90)); }
        bloom(b,.35,2,110);
      });
  }

  /* 10 ── Symbiote ── */
  {
    const C=7;
    const TEN=Array.from({length:30},(_,i)=>{ const e=i%4; const x0=e===0?rnd(i,1)*128:e===1?-4:e===2?132:rnd(i,2)*128, y0=e===0?-4:e===1||e===2?rnd(i,3)*64:68; return {x0,y0,a:Math.atan2(32-y0,64-x0)+(rnd(i,4)-.5)*1.1,len:30+rnd(i,5)*50,ph:rnd(i,6)*TAU,d:rnd(i,7)*1.6,w:3+rnd(i,8)*4}; });
    const TEETH=Array.from({length:10},(_,i)=>i);
    P('venom','Symbiote','HEROS',
      "Le symbiote noir envahit la dalle en tentacules veinés de blanc sur fond violet ; deux yeux blancs en amande s'ouvrent au centre, la gueule dentée s'ouvre dessous, puis tout se retire.",
      'Tentacules + yeux + dents',C,
      [['#0a0a0c','Symbiote'],['#e8e8f0','Veines'],['#3a0050','Violet']],
      function(b,t){
        const p=t%C;
        bg2(b,64,32,80,[58,10,90],[10,2,22]);
        const grow=p<3?easeInOut(p/3):p<5?1:1-easeInOut((p-5)/2);
        for(const tn of TEN){
          const g=clamp(grow*1.3-tn.d*.25,0,1); if(g<=0) continue;
          let x=tn.x0, y=tn.y0; const steps=14, L=tn.len*g;
          for(let k=0;k<steps;k++){ const u=k/steps, sg=L/steps;
            const a=tn.a+Math.sin(u*5+tn.ph+p/C*TAU)*.55; const nx=x+Math.cos(a)*sg, ny=y+Math.sin(a)*sg;
            const w=tn.w*(1-u*.85)*(.4+.6*g);
            line(b,x,y,nx,ny,w,[4,3,8],1);
            if(w>2) line(b,x-w*.28,y-w*.28,nx-w*.28,ny-w*.28,.7,[210,200,230],.55);
            x=nx; y=ny; }
          disc(b,x,y,tn.w*.2,[4,3,8]);
        }
        // masse centrale
        const e=clamp((grow-.55)/.35,0,1);
        if(e>0){
          ellipse(b,64,32,34*e,26*e,[4,3,8],.95);
          const ey=22, k=easeOut(e);
          for(const sg of [-1,1]){
            const eye=[[2,ey+4],[22,ey-8],[26,ey-2],[8,ey+9]].map(q=>[q[0]*sg,q[1]]).flat();
            poly(b,tf(eye,64,0,1).map((v,i)=>i%2?32+(v-32)*k:v),[250,250,255],k);
            glow(b,64+sg*14,ey+2,8,[230,230,255],.35*k);
          }
          const op=clamp((grow-.8)/.2,0,1)*(.7+.3*Math.sin(p/C*TAU*5));
          if(op>0){ polyline(b,[38,40,52,36+op*6,64,40+op*10,76,36+op*6,90,40],2.2,[240,240,250],op);
            polyline(b,[40,42,52,46+op*10,64,50+op*14,76,46+op*10,88,42],2.2,[240,240,250],op);
            for(const i of TEETH){ const x=44+i*4.4, sy=lerp(41,44,Math.abs(x-64)/22); line(b,x,sy+1,x+1,lerp(sy,48+op*10,.5)+op*5,1.4,[245,245,255],op*.9); } }
        }
        bloom(b,.25,2,150);
      });
  }

  /* 11 ── I am Groot ── */
  {
    const T='I AM GROOT', S=22, TW=vtextW(T+'   ',S), C=q02(scrollSpan(TW,0,W-1)/38);
    const FEU=Array.from({length:34},(_,i)=>({x:rnd(i,1)*W,y:rnd(i,2)*H,r:6+rnd(i,3)*9,a:rnd(i,4)*TAU,v:1+Math.floor(rnd(i,5)*3)}));
    P('groot','I am Groot','HEROS',
      "« I AM GROOT » en lettres d'écorce veinées de nervures dorées défile en entier sur un feuillage dense qui ondule ; des lucioles de sève dansent entre les feuilles.",
      'Texte écorce + feuillage + lucioles',C,
      [['#8b5a2b','Écorce'],['#4caf50','Feuilles'],['#0a1405','Fond']],
      function(b,t){
        const p=t%C;
        vgrad(b,[8,22,8],[3,10,5]);
        for(const f of FEU){ const sw=Math.sin(p/C*TAU*f.v+f.a)*.35; const a=f.a+sw; const x=f.x, y=f.y;
          poly(b,[x,y-f.r,x+f.r*.55,y,x,y+f.r,x-f.r*.55,y].map((v,i)=>{ const ox=i%2?y:x, c=Math.cos(a), s2=Math.sin(a); return v; }),mix([20,70,20],[60,160,60],rnd(f.r,3)),.8);
          line(b,x,y-f.r,x,y+f.r,.6,[10,40,12],.8); }
        const x=scrollLoop(TW,0,W-1,p,TW>0?scrollSpan(TW,0,W-1)/C:30), y=(H-S)/2;
        const bark=(px,py)=>{ const n=Math.sin(px*.5+py*.12)*.5+.5; return mix([86,52,24],[168,110,52],n*(1-(py-y)/S*.6)); };
        vtext(b,T,x,y,S,[0,0,0],{th:S*.38,a:.5});
        vtext(b,T,x+1,y+1,S,[40,22,8],{th:S*.3});
        vtext(b,T,x,y,S,bark,{th:S*.26});
        vtext(b,T,x,y,S,[255,220,120],{th:S*.05,a:.55});
        for(let k=0;k<26;k++){ const a=Math.sin(p/C*TAU*(1+k%3)+k)*.5+.5, fx=(rnd(k,11)*W+ p/C*W*(k%2?1:-1)+W)%W, fy=rnd(k,12)*H+Math.sin(p/C*TAU+k)*4; glow(b,fx,fy,2.4,[190,255,120],.8*a); }
        bloom(b,.25,2,150);
      });
  }

  /* 12 ── Wakanda ── */
  {
    const T='WAKANDA FOREVER', S=16, TW=vtextW(T+'   ',S), C=q02(scrollSpan(TW,0,W-1)/40);
    P('wakanda','Wakanda','HEROS',
      "Un motif tribal de vibranium violet pulse en vagues sous le cri « WAKANDA FOREVER » qui défile en entier ; au centre, les bras croisés du salut brillent dans leur halo.",
      'Motif vibranium + salut + défilement',C,
      [['#8a2be2','Vibranium'],['#ffffff','Texte'],['#12001f','Fond']],
      function(b,t){
        const p=t%C, ph=p/C*TAU;
        fill(b,(x,y)=>{ const u=((x+y)%16)<8?1:0, v=((x-y+64)%16)<8?1:0; const d=Math.hypot(x-64,y-32); const wave=.5+.5*Math.sin(d*.18-ph*2); const m=(u^v)?1:.0; return [10+60*wave*m,2+10*wave*m,26+90*wave*m]; });
        for(let x=-8;x<W+8;x+=16) for(let y=-8;y<H+8;y+=16){ const f=.5+.5*Math.sin(Math.hypot(x-64,y-32)*.12-ph*2); polyline(b,[x,y-6,x+6,y,x,y+6,x-6,y,x,y-6],.9,[170,100,255],.18+.3*f,true); }
        const x=scrollLoop(TW,0,W-1,p,scrollSpan(TW,0,W-1)/C), y=40;
        rect(b,0,y-4,W,S+8,[8,2,20],.6);
        vtext(b,T,x,y,S,[150,70,255],{th:S*.4,a:.25,add:true});
        vtext(b,T,x,y,S,[255,255,255],{th:S*.18});
        line(b,0,y-4,W,y-4,.8,[170,100,255],.7,true); line(b,0,y+S+4,W,y+S+4,.8,[170,100,255],.7,true);
        const k=.7+.3*Math.sin(ph*2);
        glow(b,64,18,22,[150,70,255],.7*k);
        disc(b,64,18,15,[16,4,36],.88); ring(b,64,18,15,.9,[190,130,255],.9*k,true);
        line(b,56,10,72,26,3.6,[240,230,255],1); line(b,72,10,56,26,3.6,[240,230,255],1);
        disc(b,56,10,2.6,[255,255,255],1); disc(b,72,10,2.6,[255,255,255],1);
        bloom(b,.35,2,100);
      });
  }

  /* 13 ── Réduction ── */
  {
    const C=8, LN=Math.log;
    const CASQ=mir([[0,0],[8,.5],[13,5],[15,15],[14,26],[10,34],[0,38]]);
    P('antman','Réduction','HEROS',
      "Le casque rouge et argent d'Ant-Man passe de l'infiniment petit à l'infiniment grand : il enfle jusqu'à déborder de la dalle, puis se réduit à un point, un anneau de particules Pym à chaque bascule.",
      'Zoom exponentiel + particules Pym',C,
      [['#d40000','Casque'],['#4a90d9','Particules'],['#05070c','Fond']],
      function(b,t){
        const p=t%C, m=.5-.5*Math.cos(p/C*TAU);                  // 0 -> 1 -> 0, continu
        const s=Math.exp(lerp(LN(.04),LN(3.4),m));
        bg2(b,64,32,70,[10,18,40],[2,3,8]);
        for(let i=-6;i<=6;i++){ line(b,64+i*7*s*.6,0,64+i*7*s*.6,H,.4,[30,70,140],.4); }
        for(let i=0;i<8;i++){ const yy=((i/8+p/C)%1); line(b,0,yy*H,W,yy*H,.4,[30,70,140],.3); }
        const cy=34-19*s*1.0+19*s*.0;
        const top=32-19*s;
        poly(b,tf(CASQ,64,top,s),(px,py)=>{ const l=clamp(1-(py-top)/(38*s)+(px-64)/(60*s)*.3,0,1); return [90+140*l,8+16*l,12+24*l]; });
        poly(b,tf([-15,24,-14,16,-6,10,0,12,6,10,14,16,15,24,10,34,0,38,-10,34],64,top,s),[200,205,215],.0);
        for(const sg of [-1,1]) poly(b,tf([2,20,13,14,14,18,10,24,3,25].map((v,i)=>i%2?v:sg*v),64,top,s),(px,py)=>mix([230,236,246],[120,130,150],clamp((py-top)/(38*s),0,1)));
        poly(b,tf([-8,28,8,28,6,35,-6,35],64,top,s),[190,196,208]);
        for(let k=0;k<4;k++) line(b,64-5*s,top+(29+k*1.6)*s,64+5*s,top+(29+k*1.6)*s,Math.max(.4,.5*s),[80,86,100],.8);
        line(b,64,top,64,top+10*s,Math.max(.5,.9*s),[110,10,14],.8);
        const g=Math.exp(-Math.pow((m-.5)*7,2)); const gp=Math.exp(-Math.pow(m*7,2))+Math.exp(-Math.pow((1-m)*7,2));
        glow(b,64,32,24*s*.5+4,[90,160,255],.5);
        for(let k=0;k<20;k++){ const a=k/20*TAU+p*.8, r=(8+(k%5)*5)*Math.max(.3,Math.min(s,2.5))+3; disc(b,64+Math.cos(a)*r*1.6,32+Math.sin(a)*r,1.1,[110,180,255],.8,true); }
        ring(b,64,32,14+gp*40,1.2,[110,180,255],.6*gp,true); ring(b,64,32,14+g*20,1.2,[110,180,255],.5*g,true);
        const mult=Math.round(s*100)/100;
        text7(b,'X'+(mult<1?mult.toFixed(2):mult.toFixed(1)),4,4,[130,200,255],{a:.9});
        bloom(b,.3,2,130);
      });
  }

  /* 14 ── Deadpool ── */
  {
    const T='MAXIMUM EFFORT', S=9, TW=vtextW(T+'    ',S), C=q02(scrollSpan(TW,62,W-1)/30);
    P('deadpool','Deadpool','MAXIMUM EFFORT',
      "Le masque tient toute la hauteur à gauche, ses yeux se plissent régulièrement ; « DEADPOOL » en grosses lettres blanches ombrées de rouge, « MAXIMUM EFFORT » qui défile dessous, et un coup de katana blanc tranche la dalle en diagonale à chaque cycle.",
      'Masque + clignement + katana + défilement',C,
      [['#be0c14','Rouge masque'],['#f5f5fa','Yeux'],['#ffffff','Katana']],
      function(b,t){
        const p=t%C;
        fill(b,(x,y)=>{ const v=1-Math.min(1,x/70); return [18+40*v,3+5*v,6+10*v]; });
        for(let y=0;y<H;y+=4) line(b,0,y,W,y,.4,[60,6,10],.35);
        const sq=fenetre(p,C*.38,C*.38+.4,.12);
        masque(b,31,3,1.0,{sq});
        const DS=Math.floor(60/(vtextW('DEADPOOL',10)/10));
        vtext(b,'DEADPOOL',65,10,DS,[190,10,20],{th:DS*.34,a:.85});
        vtext(b,'DEADPOOL',64,9,DS,[250,250,255],{th:DS*.17});
        rect(b,64,28,63,1.2,[190,10,20],.9);
        const x=scrollLoop(TW,62,W-1,p,scrollSpan(TW,62,W-1)/C);
        vtext(b,T+'    ',x,33,S,[255,210,60],{th:1.6,x0:62,x1:W-1});
        text3(b,'MAXIMUM EFFORT',64,50,[250,250,255],{a:.0});
        const k=clamp((p-(C-.6))/.5,0,1);
        if(k>0&&k<1){ const sx=-30+k*200; for(let q=0;q<9;q++){ const f=Math.pow(.62,q); line(b,sx-q*3-(64)*.5,64,sx-q*3+34-(64)*.5+32*0,0,2.2*f+.4,[255,255,255],f,true); }
          line(b,sx-32,64,sx+2,0,5,[255,255,255],.25,true); flash(b,.2*Math.sin(k*Math.PI),[255,255,255]); }
        bloom(b,.2,2,170);
      });
  }

  /* 15 ── Chimichanga ── */
  {
    const T='CHIMICHANGA', S=18, TW=vtextW(T+'   ',S), C=q02(scrollSpan(TW,52,W-1)/38);
    P('chimichanga','Chimichanga','DEADPOOL',
      "Le masque mâchouille à gauche, la mâchoire qui s'écrase et rebondit en rythme, pendant que « CHIMICHANGA » traverse la dalle en lettres dorées ; des miettes volent à chaque bouchée.",
      'Masque qui mâche + défilement + miettes',C,
      [['#c40c16','Rouge'],['#ffd400','Doré'],['#1a0204','Fond']],
      function(b,t){
        const p=t%C, ch=Math.abs(Math.sin(p/C*TAU*Math.round(C*1.6)));
        fill(b,(x,y)=>{ const v=1-Math.min(1,x/60); return [22+36*v,3+4*v,6+10*v]; });
        const sy=1-.07*ch;
        masque(b,26,6+58*.07,.9,{sq:.35*ch,sy});
        for(let k=0;k<10;k++){ const q=(cyc(p,C,.6)+k/10)%1; const x=26+(rnd(k,1)-.5)*40*q, y=44+q*14*(1+rnd(k,2)); disc(b,x,y,1.2,[230,170,60],(1-q)*.9*ch); }
        const x=scrollLoop(TW,52,W-1,p,scrollSpan(TW,52,W-1)/C), y=(H-S)/2;
        const gold=(px,py)=>mix([255,236,120],[210,120,20],clamp((py-y)/S,0,1));
        vtext(b,T+'   ',x+1.5,y+1.5,S,[120,10,16],{th:S*.3,x0:52,x1:W-1});
        vtext(b,T+'   ',x,y,S,gold,{th:S*.2,x0:52,x1:W-1});
        rect(b,50,0,2,H,[190,10,20],.8);
        bloom(b,.2,2,160);
      });
  }

  /* 16 ── Régénération ── */
  {
    const C=8;
    const TROUS=Array.from({length:44},(_,i)=>({x:rnd(i,1)*W,y:rnd(i,2)*H,r:2.5+rnd(i,3)*6,d:rnd(i,4)*2.4}));
    P('regen','Régénération','DEADPOOL',
      "La dalle se crible de trous noirs aux bords déchiquetés, puis une vague de guérison rose balaie l'écran de gauche à droite et recolle la chair, trou après trou.",
      'Impacts + vague de guérison',C,
      [['#c40c16','Rouge'],['#ff7a86','Guérison'],['#000000','Trous']],
      function(b,t){
        const p=t%C;
        fill(b,(x,y)=>{ const v=1-Math.abs(x-64)/90; const g=((x>>3)+(y>>3))&1; return [150*v+30+g*6,10+g*2,16+g*3]; });
        masque(b,64,2,1.05,{sq:fenetre(p,6.9,7.4,.15)*.9});
        const wave=p<3.4?-30:(p-3.4)/3*(W+60)-30;
        for(const h of TROUS){
          const born=clamp((p-h.d*.6)/.4,0,1), x=h.x;
          const heal=clamp((wave-x)/22,0,1);
          const r=h.r*born*(1-heal);
          if(r<=.2) continue;
          disc(b,x,h.y,r+1.2,[210,50,70],.7);
          disc(b,x,h.y,r,[0,0,0]);
          for(let k=0;k<6;k++){ const a=rnd(h.d*50|0,k)*TAU+k; line(b,x+Math.cos(a)*r*.7,h.y+Math.sin(a)*r*.7,x+Math.cos(a)*(r+3),h.y+Math.sin(a)*(r+3),.8,[0,0,0],.9); }
        }
        if(wave>-20&&wave<W+30){ const fx=wave; poly(b,[fx-10,0,fx+6,0,fx-2,H,fx-18,H],[255,130,150],.25,true); line(b,fx,0,fx-8,H,1.6,[255,210,220],.7,true); glow(b,fx,32,16,[255,110,140],.5); }
        bloom(b,.3,2,130);
      });
  }

  /* 17 ── Regard Deadpool ── */
  {
    const C=6;
    P('dpeyes','Regard Deadpool','DEADPOOL',
      "Gros plan sur les deux yeux du masque : les pupilles roulent d'un coin à l'autre, s'écarquillent, puis un clignement sec les plisse d'un coup en deux traits.",
      'Gros plan + pupilles + clignement',C,
      [['#c40c16','Rouge'],['#f5f5fa','Yeux'],['#000000','Contour']],
      function(b,t){
        const p=t%C;
        fill(b,(x,y)=>{ const v=1-Math.abs(x-64)/90; return [170*v+30,10+4*v,18+6*v]; });
        for(let y=0;y<H;y+=3) line(b,0,y,W,y,.3,[90,6,10],.3);
        const a=p/C*TAU*1;
        const blink=fenetre(p,3.7,4.1,.1)+fenetre(p,4.4,4.7,.08), bl=clamp(blink,0,1);
        for(const sg of [-1,1]){
          const cx=64+sg*34, cy=32;
          const patch=[[-30,6],[10,-14],[34,-4],[30,14],[2,22],[-28,16]].map(q=>[sg*q[0],q[1]]);
          const eyeP=[[-24,6],[8,-9],[27,-2],[24,10],[2,16],[-22,12]].map(q=>[sg*q[0],q[1]]);
          const sq=1-.86*bl;
          poly(b,tf(patch.flat(),cx,cy,1),[6,5,8]);
          polyline(b,tf(patch.flat().concat([patch[0][0],patch[0][1]]),cx,cy,1),1.6,[100,8,12],.9);
          poly(b,tf(eyeP.flat(),cx,cy,1).map((v,i)=>i%2?cy-2+(v-cy+2)*sq:v),[252,252,255]);
          const px=cx+Math.cos(a+sg*.5)*5*sg*0+Math.cos(a)*7*sg*-1*0+Math.cos(a+(sg>0?0:.0))*8, py=cy-1+Math.sin(a)*4;
          const dil=p>2.6&&p<3.6?1.4:1;
          ellipse(b,cx+Math.cos(a)*8*1,cy-1+Math.sin(a)*4,4.2*dil,4.2*dil*sq,[8,6,10],1);
          disc(b,cx+Math.cos(a)*8-1,cy-2+Math.sin(a)*4,.9,[255,255,255],sq,false);
        }
        line(b,64,10,64,24,3,[110,8,14],.8);
        bloom(b,.2,2,170);
      });
  }

  /* 18 ── Impacts ── */
  {
    const C=8, N=26;
    const IMP=Array.from({length:N},(_,i)=>({x:8+rnd(i,1)*112,y:5+rnd(i,2)*54,r:2.4+rnd(i,3)*2.6,d:.25+i*.2}));
    P('bullets','Impacts','DEADPOOL',
      "Un mur rouge de plaques rivetées : les balles arrivent en traçantes dorées et le criblent un impact après l'autre, éclats et fissures étoilées, puis un balayage refait le mur à neuf.",
      'Traçantes + impacts + réparation',C,
      [['#000000','Trous'],['#c40c16','Mur'],['#ffd400','Traçantes']],
      function(b,t){
        const p=t%C;
        fill(b,(x,y)=>{ const g=((x%32)<1||(y%32)<1)?.5:1; const sh=1-((y%32)/32)*.3; return [150*sh*g+20,18*sh*g,26*sh*g+4]; });
        for(let x=0;x<W;x+=32) for(let y=0;y<H;y+=32){ disc(b,x+4,y+4,1.3,[255,150,140],.7); disc(b,x+28,y+4,1.3,[255,150,140],.7); disc(b,x+4,y+28,1.3,[255,150,140],.7); disc(b,x+28,y+28,1.3,[255,150,140],.7); }
        const heal=p>6.4?(p-6.4)/1.4:0, hx=heal*(W+30)-15;
        for(const h of IMP){
          const q=p-h.d; if(q<0) continue;
          if(heal>0&&hx>h.x) continue;
          const arr=clamp(q/.12,0,1);
          if(q<.12){ const sx=W+10, sy=h.y+(h.x-60)*.0; line(b,lerp(sx,h.x,arr)+30*(1-arr)*0,h.y,lerp(sx,h.x,arr)+40,h.y,1.3,[255,220,90],.9,true); }
          else {
            const f=Math.max(0,1-(q-.12)/.18);
            for(let k=0;k<7;k++){ const a=k/7*TAU+h.d, L=h.r*2.4+rnd(Math.floor(h.d*10),k)*5; line(b,h.x,h.y,h.x+Math.cos(a)*L,h.y+Math.sin(a)*L,.7,[20,2,4],.85); }
            disc(b,h.x,h.y,h.r+1.3,[240,120,100],.55); disc(b,h.x,h.y,h.r,[0,0,0]);
            if(f>0){ glow(b,h.x,h.y,6+h.r,[255,210,90],.9*f); disc(b,h.x,h.y,h.r+2*f,[255,240,170],f,true); for(let k=0;k<5;k++){ const a=rnd(Math.floor(h.d*10),k+20)*TAU, r=(1-f)*12; disc(b,h.x+Math.cos(a)*r,h.y+Math.sin(a)*r,.9,[255,200,80],f,true); } }
          }
        }
        if(heal>0&&hx<W+20) { poly(b,[hx-8,0,hx+4,0,hx-4,H,hx-16,H],[255,150,150],.3,true); line(b,hx,0,hx-6,H,1.4,[255,230,220],.7,true); }
        bloom(b,.3,2,150);
      });
  }

  /* 19 ── Chimichanga qui tourne ── */
  {
    const C=6;
    P('taco','Chimichanga qui tourne','DEADPOOL',
      "Le chimichanga doré pivote sur son axe au centre de la dalle : la croûte brille, la sauce et le fromage bouillonnent aux extrémités et la vapeur monte.",
      'Rotation 3D + reflets + vapeur',C,
      [['#e8b64c','Croûte'],['#8b2f1d','Sauce'],['#1a0a04','Fond']],
      function(b,t){
        const p=t%C, th=p/C*TAU, cx=64, cy=34, L=76, R=19;
        bg2(b,64,36,80,[44,22,12],[10,4,2]);
        ellipse(b,cx,cy+R+8,L*.55,5,[0,0,0],.5);
        const tilt=-.18+.04*Math.sin(th*2), ct=Math.cos(tilt), st=Math.sin(tilt);
        const T=(x,y)=>[cx+x*ct-y*st, cy+x*st+y*ct+Math.sin(th*2)*.8];
        const pts=[]; for(let i=0;i<=16;i++){ const x=-L/2+i/16*L; const r=R*(1-Math.pow(Math.abs(x)/(L/2),4)*.5); pts.push(T(x,-r)); }
        for(let i=16;i>=0;i--){ const x=-L/2+i/16*L; const r=R*(1-Math.pow(Math.abs(x)/(L/2),4)*.5); pts.push(T(x,r)); }
        const shade=(px,py)=>{ const v=clamp((py-(cy-R))/(2*R),0,1); const l=Math.sin(v*Math.PI)*.65+.35; return [236*l+30,170*l+10,70*l]; };
        poly(b,pts.flat(),shade);
        // plis qui defilent (rotation autour de l'axe)
        for(let k=0;k<5;k++){ const ph=(th+k*TAU/5)%TAU, vis=Math.sin(ph); if(vis<=0) continue; const y=Math.cos(ph)*R*.92; const a=T(-L/2+8,y), b2=T(L/2-8,y); line(b,a[0],a[1],b2[0],b2[1],1.4*vis+.4,[132,72,22],.6*vis); }
        // bulles de croute
        for(let k=0;k<30;k++){ const ph=(th+rnd(k,1)*TAU)%TAU, vis=Math.sin(ph); if(vis<=.1) continue; const x=(rnd(k,2)-.5)*(L-18), y=Math.cos(ph)*R*.8; const q=T(x,y); disc(b,q[0],q[1],1+rnd(k,3)*.8,[255,226,140],.6*vis); }
        // extremites : sauce et fromage
        for(const sg of [-1,1]){ const e=T(sg*(L/2-2),0), w=Math.abs(Math.cos(th*.5+(sg>0?0:1.2)))*.5+.5; ellipse(b,e[0],e[1],5*w+2,R*.82,[100,28,14],.95); ellipse(b,e[0]+sg*-.5,e[1]-2,3*w+1,R*.5,[220,70,30],.9); disc(b,e[0],e[1]+3+Math.sin(th*3+sg)*2,2.4,[250,210,90],.9); }
        // reflet
        const rf=T(-10,-R*.6), rg=T(14,-R*.55); line(b,rf[0],rf[1],rg[0],rg[1],2.4,[255,244,200],.45*(.6+.4*Math.sin(th)));
        for(let k=0;k<8;k++){ const q=(cyc(p,C,.75)+k/8)%1; const x=cx-30+k*8.5+Math.sin(q*TAU)*3, y=cy-R-6-q*22; disc(b,x,y,2+q*2,[255,255,255],.22*(1-q)); }
        bloom(b,.25,2,150);
      });
  }
})();

/* ═════ JEUX VIDEO — 34 animations ═════
   Realise par domo-lab31 - Kenny3231
   Deux styles : pixel art retro net (sprites echelle 2 : pacman, invaders,
   snake, pong, briques, creeper...) et HUD modernes lisses (vtext) pour
   les ecrans de partie, de stream et d'attente. */
(()=>{
  const bgv=(b,c0,c1)=>vgrad(b,c0,c1);
  const px=(b,x,y,w,h,col,a)=>rect(b,Math.round(x),Math.round(y),w,h,col,a==null?1:a);
  const centre=(b,s,y,size,col,o)=>{ const w=vtextW(s,size,o); vtext(b,s,64-w/2,y,size,col,o); return w; };
  const glowText=(b,s,x,y,size,col,gcol,o)=>{ vtext(b,s,x,y,size,gcol||col,Object.assign({th:size*.42,a:.2,add:true},o&&{x0:o.x0,x1:o.x1})); vtext(b,s,x,y,size,col,o); };
  const flashAll=(b,k,col)=>{ if(k>.01) for(let i=0;i<b.length;i+=3){ b[i]+=col[0]*k; b[i+1]+=col[1]*k; b[i+2]+=col[2]*k; } };
  const scan=(b,a)=>{ for(let y=0;y<H;y+=2) for(let x=0;x<W;x++){ const i=(y*W+x)*3; b[i]*=1-a; b[i+1]*=1-a; b[i+2]*=1-a; } };
  const vig=(b,k)=>{ for(let y=0;y<H;y++) for(let x=0;x<W;x++){ const e=Math.max(Math.abs(x-64)/64,Math.abs(y-32)/32); const f=1-k*e*e; const i=(y*W+x)*3; b[i]*=f; b[i+1]*=f; b[i+2]*=f; } };
  const ORG=[249,158,26], CYA=[67,216,255];

  /* 1 ── Overwatch ── */
  P('overwatch','Overwatch','ORANGE GLOW',
    "Un emblème circulaire orange vif, ouvert en haut et cerclé d'un second anneau, pulse avec son cœur blanc ; une ligne de scan cyan balaye la dalle sur un fond ardoise à trame hexagonale.",
    'Emblème vectoriel + pulse + scan + titre',6,
    [['#f99e1a','Orange'],['#ffffff','Cœur'],['#43d8ff','Scan']],
    function(b,t){
      const C=6, p=t%C, pul=.85+.15*Math.sin(p/C*TAU*3);
      bgv(b,[10,13,24],[22,28,46]);
      for(let y=0;y<H+10;y+=10) for(let x=-6;x<W+10;x+=12){ const ox=(Math.floor(y/10)%2)*6; const cx=x+ox, cy=y; polyline(b,[cx,cy-5,cx+5,cy-2.5,cx+5,cy+2.5,cx,cy+5,cx-5,cy+2.5,cx-5,cy-2.5,cx,cy-5],.5,[40,54,84],.5); }
      const cx=64, cy=22;
      glow(b,cx,cy,26,ORG,.5*pul);
      arc(b,cx,cy,15,4.2,-Math.PI/2+.42,-Math.PI/2-.42+TAU,[ORG[0]*pul,ORG[1]*pul,ORG[2]*pul]);
      arc(b,cx,cy,7,2.3,-Math.PI/2+.7,-Math.PI/2-.7+TAU,[255,196,80]);
      poly(b,[cx-5,cy-12,cx,cy-19,cx+5,cy-12,cx,cy-14],ORG);
      disc(b,cx,cy,2.4,[255,255,255],pul,true);
      glow(b,cx,cy,5,[255,230,160],.7);
      const T='OVERWATCH', S=10, w=vtextW(T,S);
      glowText(b,T,64-w/2,45,S,[255,200,100],ORG,{th:1.8});
      const sy=cyc(p,C,3)*(H+12)-6;
      rect(b,0,sy-1,W,2,CYA,.55,true); rect(b,0,sy-6,W,6,CYA,.1,true);
      bloom(b,.35,2,100);
    });

  /* 2 ── Convoi ── */
  P('payload','Convoi','OVERWATCH',
    "Le convoi roule sur ses rails en dépassant deux points de contrôle qui s'allument ; la barre de progression et le grand pourcentage grimpent jusqu'à cent, ponctués d'un flash au sommet.",
    'Convoi + rails défilants + points de contrôle',8,
    [['#f99e1a','Orange'],['#43d8ff','Cyan'],['#ffffff','Texte']],
    function(b,t){
      const C=8, p=t%C, pr=clamp(p/6.4,0,1), pct=Math.round(easeInOut(pr)*100);
      const fd=fenetre(p,0,C,.35);
      bgv(b,[12,16,28],[26,30,46]);
      const cx=8+easeInOut(pr)*86;
      // rails
      rect(b,0,48,W,3,[44,50,66]); rect(b,0,47,W,1,[110,120,150]);
      for(let x=-(((pr*400)%10));x<W;x+=10) rect(b,x,51,4,5,[28,32,44]);
      // points de controle
      for(const [i,x] of [[0,40],[1,86]]){ const on=cx>x; line(b,x,30,x,48,1.4,on?CYA:[70,80,100]); poly(b,[x,30,x+10,33,x,36],on?ORG:[90,70,40]); if(on) glow(b,x+4,33,7,ORG,.5); }
      // camion
      const y0=34;
      rrect(b,cx,y0,28,14,3,[60,70,92]); rrect(b,cx+18,y0-4,12,10,2,[90,104,134]); rect(b,cx+22,y0-2,6,4,[150,210,240]);
      rect(b,cx+1,y0+3,16,6,[22,26,38]); disc(b,cx+9,y0+6,3.4,[249,158,26],1,true); glow(b,cx+9,y0+6,8,ORG,.8);
      for(const wx of [4,14,24]){ disc(b,cx+wx,y0+14.6,3.4,[16,18,26]); disc(b,cx+wx,y0+14.6,1.4,[150,160,180]); }
      // HUD
      rrect(b,6,6,54,10,3,[16,20,34],.9); rrect(b,6,6,54,10,3,[90,100,130],.9,false,1);
      rrect(b,8,8,Math.max(0,50*easeInOut(pr)),6,2,ORG);
      for(const x of [40,86]) line(b,8+50*((x-8)/94),7,8+50*((x-8)/94),15,.8,[255,255,255],.5);
      const s=String(pct)+'%', S=22, w=vtextW(s,S);
      vtext(b,s,122-w,5,S,[255,200,100],{th:4,a:1});
      vtext(b,s,122-w,5,S,ORG,{th:S*.4,a:.18,add:true});
      text3(b,'CONVOI',8,19,[160,172,200]);
      if(pr>=1) flashAll(b,.25*Math.max(0,1-(p-6.4)*2),[255,200,100]);
      voile(b,fd);
      bloom(b,.3,2,120);
    });

  /* 3 ── Ultime prête ── */
  P('ultimate','Ultime prête','OVERWATCH',
    "La jauge circulaire se remplit de 0 à 100 % avec son compteur ; à l'instant où elle est pleine, le Q clignote au centre et une onde orange se propage.",
    'Jauge radiale + Q + onde',6,
    [['#f99e1a','Orange'],['#ffffff','Q'],['#141824','Fond']],
    function(b,t){
      const C=6, p=t%C, pr=easeInOut(clamp(p/3.4,0,1)), full=p>=3.4;
      bgv(b,[14,18,28],[8,10,18]);
      ring(b,64,29,23,3,[30,36,52]);
      arc(b,64,29,23,3,-Math.PI/2,-Math.PI/2+pr*TAU,full?[255,196,80]:ORG);
      for(let k=0;k<40;k++){ const a=k/40*TAU; line(b,64+Math.cos(a)*27,29+Math.sin(a)*27,64+Math.cos(a)*(27-(k%5?2:4)),29+Math.sin(a)*(27-(k%5?2:4)),.8,[90,100,130],.7); }
      if(!full){ const s=String(Math.round(pr*100)); const w=vtextW(s,18); vtext(b,s,64-w/2,20,18,[255,206,120],{th:3}); text3(b,'%',64+w/2+1,21,[255,160,60]); }
      else {
        const q=p-3.4, bl=Math.floor(q*5)%2===0||q>1.6, f=Math.max(0,1-q*.8);
        for(let k=0;k<3;k++){ const r=((q*1.4+k/3)%1)*70; ring(b,64,29,r,1.6,ORG,(1-r/70)*.6,true); }
        glow(b,64,29,22,ORG,.8+.2*Math.sin(q*14));
        disc(b,64,29,16,[40,22,6],.9); ring(b,64,29,16,1.4,[255,200,90],1);
        if(bl){ const w=vtextW('Q',22); vtext(b,'Q',64-w/2,18,22,[255,236,190],{th:4}); vtext(b,'Q',64-w/2,18,22,ORG,{th:9,a:.3,add:true}); }
        flashAll(b,.3*f*f,[255,180,60]);
        const w2=vtextW('ULTIME PRETE',8); if(q>.6) vtext(b,'ULTIME PRETE',64-w2/2,56,7,[255,200,110],{th:1.4,a:clamp((q-.6)*3,0,1)});
      }
      if(p>5.6) voile(b,1-(p-5.6)/.4*.0);
      bloom(b,.35,2,110);
    });

  /* 4 ── Barre de vie ── */
  P('healthbar','Barre de vie','GAMING',
    "La barre de vie encaisse quatre coups : tremblement, chiffres de dégâts qui s'envolent et traînée blanche qui rattrape la jauge, du vert au rouge ; une trousse de soin la remplit ensuite.",
    'Barre segmentée + dégâts + soin',7,
    [['#00e676','Vie'],['#ff3b30','Danger'],['#141820','Fond']],
    function(b,t){
      const C=7, p=t%C;
      const HITS=[[.8,22],[1.6,18],[2.4,26],[3.2,16]];
      let hp=100, trail=100;
      for(const [ht,d] of HITS) if(p>=ht) hp-=d;
      const lastHit=HITS.filter(h=>p>=h[0]).pop();
      const since=lastHit?p-lastHit[0]:9;
      hp=Math.max(hp,0);
      if(p>=4.8) hp=lerp(18,100,easeInOut(clamp((p-4.8)/1.4,0,1)));
      // la barre elle-meme descend en .2s
      let shown=hp;
      if(p<4.8){ let acc=100; for(const [ht,d] of HITS){ if(p>=ht) acc-=d*easeOut(clamp((p-ht)/.2,0,1)); else break; }
        // acc ne tient compte que des coups termines : reconstruit proprement
        let base=100; for(const [ht,d] of HITS){ if(p>=ht+.2) base-=d; } const cur=HITS.find(h=>p>=h[0]&&p<h[0]+.2); shown=cur?base-cur[1]*easeOut((p-cur[0])/.2):base; }
      trail=p<4.8?lerp(shown+(lastHit?lastHit[1]:0),shown,easeOut(clamp((since-.35)/.5,0,1))):shown;
      if(p<.8) trail=100;
      const shk=since<.3?(rnd(Math.floor(p*40),1)-.5)*4*(1-since/.3):0;
      bgv(b,[14,16,24],[6,8,14]);
      flashAll(b,since<.12?.18:0,[255,40,30]);
      const x0=14+shk, y0=24, w=100, h=14, f=clamp(shown/100,0,1);
      const col=f>.5?mix([255,200,0],[0,230,118],(f-.5)*2):mix([255,40,40],[255,200,0],f*2);
      rrect(b,x0-2,y0-2,w+4,h+4,5,[40,46,64]); rrect(b,x0,y0,w,h,3.5,[10,12,18]);
      rect(b,x0+1,y0+1,Math.max(0,(w-2)*clamp(trail/100,0,1)),h-2,[255,255,255],.85);
      rrect(b,x0+1,y0+1,Math.max(2,(w-2)*f),h-2,3,col);
      rect(b,x0+1,y0+1,Math.max(0,(w-2)*f),3,[255,255,255],.3);
      for(let k=1;k<10;k++) line(b,x0+k*10,y0,x0+k*10,y0+h,.7,[10,12,18],.8);
      const s=Math.round(shown)+' / 100', w2=vtextW(s,8);
      vtext(b,s,x0+w-w2,y0+h+5,8,[200,210,230],{th:1.3});
      text3(b,'JOUEUR 1',x0,y0-9,[140,152,180]);
      HITS.forEach(([ht,d],i)=>{ const q=p-ht; if(q>0&&q<.9&&p<4.8){ const y=y0-4-q*18; vtext(b,'-'+d,x0+20+i*22,y,10,[255,90,70],{th:1.8,a:1-q/.9}); } });
      if(p>=4.8&&p<6.4){ const q=(p-4.8)/1.6; for(let k=0;k<8;k++){ const yy=y0+h-((q*1.3+k/8)%1)*(h+14); vtext(b,'+',x0+8+k*12,yy,7,[120,255,170],{th:1.4,a:(1-q)*.9}); } }
      if(f<.25&&p<4.8) vig(b,-1.2*Math.abs(Math.sin(p*7)));
      voile(b,fenetre(p,0,C,.25));
      bloom(b,.25,2,130);
    });

  /* 5 ── Réapparition ── */
  P('respawn','Réapparition','GAMING',
    "Un anneau décompte cinq secondes en se vidant, les chiffres basculent un à un ; à zéro, un pilier de lumière jaillit et « GO ! » apparaît en grand.",
    'Compte à rebours circulaire + pilier de lumière',6,
    [['#43d8ff','Cyan'],['#ffffff','Chiffres'],['#0a1420','Fond']],
    function(b,t){
      const C=6, p=t%C;
      bgv(b,[8,14,24],[4,6,12]);
      if(p<5){
        const n=5-Math.floor(p), q=p%1;
        for(let k=0;k<36;k++){ const a=k/36*TAU-Math.PI/2; const on=k/36<1-q; line(b,64+Math.cos(a)*24,32+Math.sin(a)*24,64+Math.cos(a)*(24-(on?6:3)),32+Math.sin(a)*(24-(on?6:3)),1.6,on?CYA:[26,48,64],on?1:.7,on); }
        const s=String(n), S=26*(1+.12*Math.pow(1-q,3)), w=vtextW(s,S);
        vtext(b,s,64-w/2,32-S/2,S,[210,246,255],{th:S*.2,a:1-.4*q});
        vtext(b,s,64-w/2,32-S/2,S,CYA,{th:S*.5,a:.2,add:true});
        text3(b,'REAPPARITION DANS',37,0,[120,170,200]);
        glow(b,64,32,34,CYA,.2);
      } else {
        const q=p-5, h=easeOut(q/.25);
        glow(b,64,32,20,CYA,.7*(1-q));
        poly(b,[64-14,64,64-5,0,64+5,0,64+14,64],[150,230,255],.4*(1-q*.5),true);
        poly(b,[64-6,64,64-2,0,64+2,0,64+6,64],[255,255,255],.9*(1-q*.5),true);
        ring(b,64,56,q*60,1.6,CYA,.6*(1-q),true);
        const S=22*easeOut(q/.2), w=vtextW('GO!',S);
        if(S>1) vtext(b,'GO!',64-w/2,32-S/2,S,[255,255,255],{th:S*.2,a:1-q*.6});
        flashAll(b,.3*Math.max(0,1-q*4),[160,230,255]);
      }
      bloom(b,.35,2,100);
    });

  /* 6 ── Tir à la tête ── */
  P('headshot','Tir à la tête','GAMING',
    "Vue de lunette : le réticule dérive, se cale sur la tête d'une silhouette et se verrouille ; le tir part, recul de l'image, marqueur d'impact rouge, crâne et « HEADSHOT ».",
    'Lunette + silhouette + recul + marqueur',5,
    [['#ffffff','Réticule'],['#ff3b30','Impact'],['#0a0e14','Fond']],
    function(b,t){
      const C=5, p=t%C, f25=Math.floor(p*25);
      const fire=p>=2.6, q=fire?p-2.6:0;
      const rec=fire&&q<.5?Math.exp(-q*9)*5:0;
      const dx=p<2.6?(1-easeOut(p/2.4))*18*Math.sin(p*3):0, dy=p<2.6?(1-easeOut(p/2.4))*12*Math.cos(p*2.2):0;
      bgv(b,[24,34,46],[10,14,20]);
      for(let x=0;x<W;x+=8) line(b,x,40,x+4,64,.5,[40,54,72],.5);
      rect(b,0,48,W,16,[12,16,22]);
      const cx=64, cy=26;
      // silhouette
      const hy=fire&&q>.05?-clamp((q-.05)*60,0,6)*Math.min(1,q*4):0;
      ellipse(b,cx,cy+hy*.5,7.5,8.5,[8,10,14]);
      poly(b,[cx-18,64,cx-14,42,cx-7,34,cx+7,34,cx+14,42,cx+18,64],[8,10,14]);
      rect(b,cx-3,32,6,5,[8,10,14]);
      if(fire&&q<.6&&q>0){ const a=1-q/.6; glow(b,cx+2,cy+hy*.5,12,[255,60,40],.6*a); for(let k=0;k<12;k++){ const an=rnd(k,2)*TAU, r=q*40*(.4+rnd(k,3)); disc(b,cx+Math.cos(an)*r,cy+Math.sin(an)*r*.8,1.4,[220,30,30],a,true); } }
      // lunette : masque noir avec trou
      const sx=cx+dx-rec*0, sy=cy+dy+rec;
      const R=26;
      for(let y=0;y<H;y++) for(let x=0;x<W;x++){ const d=Math.hypot(x-64,y-32); if(d>R+2){ const i=(y*W+x)*3; const k=clamp((d-R)/1.2,0,1); b[i]*=1-k; b[i+1]*=1-k; b[i+2]*=1-k; } }
      ring(b,64,32,R,1.8,[30,34,44]);
      const lock=p>=2.0, rc=lock?[255,60,48]:[255,255,255];
      const rx=lock?cx:cx+dx, ry=lock?cy+rec:cy+dy;
      line(b,64-26,ry*0+32+(ry-32)*.0,64-6,32,0,rc,0);
      for(const [x0,y0,x1,y1] of [[38,32,58,32],[70,32,90,32],[64,6,64,26],[64,38,64,58]]) line(b,x0,y0,x1,y1,1.2,[10,10,14],.0);
      line(b,38,32+(ry-cy)*.5,58,32+(ry-cy)*.5,1.2,rc,.9); line(b,70,32+(ry-cy)*.5,90,32+(ry-cy)*.5,1.2,rc,.9);
      line(b,64,6+(ry-cy)*.5,64,26+(ry-cy)*.5,1.2,rc,.9); line(b,64,38+(ry-cy)*.5,64,58+(ry-cy)*.5,1.2,rc,.9);
      ring(b,64,32+(ry-cy)*.5,lock?3:5,.7,rc,.9);
      if(fire&&q<.45){ for(const sg of [[-1,-1],[1,-1],[-1,1],[1,1]]) line(b,64+sg[0]*5,32+sg[1]*5+rec,64+sg[0]*(5+10*Math.min(1,q*8)),32+sg[1]*(5+10*Math.min(1,q*8))+rec,2,[255,40,30],1-q/.45,true); }
      flashAll(b,fire&&q<.08?.5:0,[255,240,200]);
      if(fire&&q>.35){ const a=clamp((q-.35)*3,0,1); const w=vtextW('HEADSHOT',10); vtext(b,'HEADSHOT',64-w/2,50,10,[255,70,56],{th:1.9,a}); vtext(b,'+100',104,12,8,[255,230,120],{th:1.4,a}); disc(b,22,16,4.4,[240,240,250],a); rect(b,19,19,6,3,[240,240,250],a); disc(b,20.6,15.4,1.2,[10,10,14],a); disc(b,23.4,15.4,1.2,[10,10,14],a); }
      voile(b,fenetre(p,0,C,.2));
      bloom(b,.25,2,140);
    });

  /* 7 ── Chargement ── */
  P('loading','Chargement','GAMING',
    "Une barre de chargement vitrée se remplit avec son pourcentage et ses astuces, un reflet glisse dessus et une roue crantée tourne à côté ; à 100 %, un flash valide.",
    'Barre + reflet + pourcentage + roue',6,
    [['#43d8ff','Cyan'],['#ffffff','Reflet'],['#0d1119','Fond']],
    function(b,t){
      const C=6, p=t%C, pr=clamp(easeInOut(p/4.6),0,1), pct=Math.round(pr*100);
      bgv(b,[12,16,26],[6,8,14]);
      const rot=p*3;
      for(let k=0;k<8;k++){ const a=rot+k/8*TAU, r0=8, r1=12; line(b,20+Math.cos(a)*r0,34+Math.sin(a)*r0,20+Math.cos(a)*r1,34+Math.sin(a)*r1,2.6,[200,230,255],.2+.8*((k/8+(1-(p*1.5)%1))%1)); }
      glow(b,20,34,14,CYA,.25);
      centre(b,'CHARGEMENT',8,11,[210,240,255],{th:2});
      const s=pct+'%', w=vtextW(s,14); vtext(b,s,112-w,28,14,CYA,{th:2.4});
      rrect(b,12,44,104,12,6,[16,22,36]); rrect(b,12,44,104,12,6,[70,90,130],1,false,1);
      const fw=Math.max(0,100*pr);
      if(fw>3) rrect(b,14,46,fw,8,4,(x,y)=>mix([40,150,230],[130,230,255],clamp((x-14)/100,0,1)));
      const sw=cyc(p,C,1.5)*160-20; for(let y=46;y<54;y++) for(let x=14;x<14+fw;x++){ const d=x-sw+(y-46)*1.2; const g=.55*Math.exp(-d*d/20); if(g>.02) addPx(b,x,y,255,255,255,g); }
      rect(b,14,46,fw,2,[255,255,255],.25);
      const tips=['ASTUCE : VISE LA TETE','ASTUCE : RECHARGE A COUVERT','ASTUCE : RESTE MOBILE'], ti=Math.min(2,Math.floor(p/2));
      text3(b,tips[ti],64-tw3(tips[ti])/2,59,[110,130,170]);
      flashAll(b,pr>=1?.25*Math.max(0,1-(p-4.6)*3):0,[160,230,255]);
      voile(b,fenetre(p,0,C,.3));
      bloom(b,.3,2,120);
    });

  /* 8 ── Succès débloqué ── */
  {
    const T='SUCCES DEBLOQUE', S=11, TW=vtextW(T,S), D=q02(scrollSpan(TW,36,119)/40), C=q02(D+2.4);
    P('achievement','Succès débloqué','GAMING',
      "Un bandeau de notification glisse du bas de l'écran avec sa coupe dorée qui scintille ; « SUCCES DEBLOQUE » le traverse en entier, puis le bandeau repart.",
      'Toast animé + trophée + défilement',C,
      [['#ffd700','Or'],['#ffffff','Texte'],['#1a1400','Fond']],
      function(b,t){
        const p=t%C;
        bgv(b,[14,14,22],[6,6,12]);
        for(let k=0;k<30;k++){ const a=Math.sin(p/C*TAU*(1+k%3)+k)*.5+.5; addPx(b,rnd(k,1)*W,rnd(k,2)*H,200,200,255,.25*a); }
        const sl=easeOut(clamp(p/.7,0,1))*(1-easeIn(clamp((p-(C-.7))/.6,0,1)));
        const y=lerp(70,19,sl);
        rrect(b,6,y,116,28,14,[22,20,10]); rrect(b,6,y,116,28,14,[255,215,0],1,false,1.4);
        glow(b,32,y+14,16,[255,215,0],.4*sl);
        // coupe
        const cx=32, cy=y+14;
        poly(b,[cx-7,cy-8,cx+7,cy-8,cx+5,cy+1,cx+2,cy+4,cx-2,cy+4,cx-5,cy+1],[255,215,0]);
        ring(b,cx-8,cy-4,3,.8,[255,215,0]); ring(b,cx+8,cy-4,3,.8,[255,215,0]);
        rect(b,cx-1,cy+4,2,3,[230,180,0]); rect(b,cx-5,cy+7,10,2.4,[255,215,0]);
        line(b,cx-4,cy-6,cx-3,cy-1,1,[255,250,200],.8);
        const sp=Math.exp(-Math.pow(cyc(p,C,1.2)-.5,2)*60); star(b,cx+4,cy-6,3.6*sp+.01,1,4,0,[255,255,255],sp,true);
        const x=scrollOnce(TW,36,119,p-.8,D);
        vtext(b,T,x,y+5,S,[255,244,200],{th:1.8,x0:48,x1:119,y0:Math.floor(y)});
        text3(b,'50 G',44,y+19,[255,215,0],{a:sl});
        bloom(b,.3,2,120);
      });
  }

  /* 9 ── Combo ── */
  P('combo','Combo','GAMING',
    "Le multiplicateur grimpe de x1 à x8 : à chaque palier le chiffre claque en plus grand, la dalle chauffe du jaune au rouge, des flammes montent du bas et la barre de temps se vide.",
    'Paliers + flammes + secousses',6,
    [['#ffd400','Jaune'],['#ff3b30','Rouge'],['#12060a','Fond']],
    function(b,t){
      const C=6, p=t%C, n=Math.min(8,1+Math.floor(p/.65)), q=(p%.65)/.65, heat=clamp((n-1)/7,0,1);
      const shk=q<.18?(rnd(Math.floor(p*40),n)-.5)*4*(1-q/.18):0;
      fill(b,(x,y)=>mix(mix([18,6,10],[60,8,8],heat),[8,2,4],y/64));
      for(let k=0;k<26;k++){ const x=rnd(k,1)*W, ph=(cyc(p,C,1.4)+rnd(k,2))%1, h=(8+heat*34)*(1-ph)*(.5+rnd(k,3)); poly(b,[x-4,64,x,64-h*(1+.4*Math.sin(k+p*8)),x+4,64],[255,80+120*(1-ph),20],.35*heat+.1,true); }
      glow(b,64,32,38,mix([255,200,0],[255,40,30],heat),.35+.3*heat);
      const S=38*(1+.25*Math.pow(1-q,3)), s='X'+n, w=vtextW(s,S), ty=36-S/2;
      vtext(b,s,64-w/2+shk,ty+shk,S,[40,6,6],{th:S*.34,a:.8});
      vtext(b,s,64-w/2+shk,ty+shk,S,mix([255,230,60],[255,70,50],heat),{th:S*.24});
      vtext(b,s,64-w/2+shk,ty+shk,S,[255,255,230],{th:S*.07,a:.8});
      centre(b,'COMBO',3,9,[255,210,90],{th:1.6});
      const tl=1-((p%.65)/.65); rect(b,24,59,80,3,[30,20,22]); rect(b,24,59,80*tl,3,mix([255,230,60],[255,60,40],heat));
      for(let k=0;k<n*3;k++){ const a=rnd(k,5)*TAU, r=(q*40+rnd(k,6)*10); if(q<.5) disc(b,64+Math.cos(a)*r*1.5,32+Math.sin(a)*r,1.2,[255,230,120],1-q*2,true); }
      bloom(b,.35,2,110);
    });

  /* 10 ── Barre de mana ── */
  P('manabar','Barre de mana','GAMING',
    "Le mana liquide ondule dans sa jauge ; un sort part d'un coup en traînée d'éclats bleus et vide la barre, qui se régénère lentement avec des étincelles.",
    'Jauge liquide + sort + régénération',7,
    [['#3d6fd8','Mana'],['#a8c8ff','Reflet'],['#0a0e1c','Fond']],
    function(b,t){
      const C=7, p=t%C;
      const cast=p>=1.6&&p<1.8, level=p<1.6?1:p<1.8?1-(p-1.6)/.2:Math.min(1,.0+(p-1.8)/5);
      bgv(b,[10,14,30],[4,6,14]);
      const x0=14, y0=26, w=100, h=16;
      rrect(b,x0-3,y0-3,w+6,h+6,8,[30,40,76]); rrect(b,x0,y0,w,h,6,[6,8,18]);
      const fw=Math.max(0,(w-2)*level);
      for(let x=0;x<fw;x++){ const wv=Math.sin(x*.22+p/C*TAU*6)*1.3+Math.sin(x*.13-p/C*TAU*4); const top=y0+2+h*.14+wv*.6; for(let y=Math.floor(top);y<y0+h-1;y++){ const k=(y-top)/h; const c=mix([120,170,255],[30,70,190],clamp(k*1.4,0,1)); setPx(b,x0+1+x,y,c[0],c[1],c[2]); } }
      for(let k=0;k<10;k++){ const bx=x0+4+((rnd(k,1)*fw+p*8)%Math.max(1,fw)), by=y0+h-2-((cyc(p,C,1.2)+rnd(k,2))%1)*(h-4); if(fw>6) disc(b,bx,by,1,[200,225,255],.7,true); }
      rrect(b,x0,y0,w,h,6,[160,190,255],.8,false,1);
      rect(b,x0+4,y0+2,w-8,2,[255,255,255],.2);
      centre(b,Math.round(level*120)+' / 120 MANA',y0+h+8,7,[150,180,240],{th:1.2});
      // sort
      if(p>=1.5&&p<2.7){ const q=(p-1.5)/1.2, x=lerp(20,140,easeIn(q)); const y=12;
        for(let k=0;k<10;k++) disc(b,x-k*6,y+Math.sin(k+q*20)*2,3-k*.25,[120,180,255],(1-k/10)*.8,true);
        glow(b,x,y,12,[130,190,255],1); disc(b,x,y,4,[230,245,255],1,true);
        for(let k=0;k<6;k++) disc(b,x-8*k,y+Math.sin(k*2+p*30)*6,1,[200,230,255],.7,true); }
      if(cast) flashAll(b,.3,[100,150,255]);
      if(p>=1.8&&p<6.6) for(let k=0;k<6;k++){ const a=cyc(p,C,.5)+k/6; disc(b,x0+fw,y0+h/2+Math.sin(k*5+p*10)*5,1,[200,230,255],(1-a%1)*.8,true); }
      bloom(b,.35,2,100);
    });

  /* 11 ── Niveau supérieur ── */
  P('levelup','Niveau supérieur','GAMING',
    "Une onde dorée monte du sol en laissant des étincelles, « LEVEL UP » éclate au sommet dans un halo ; le niveau bascule de 17 à 18 et des rayons balaient la dalle.",
    'Onde montante + texte + compteur de niveau',5,
    [['#ffd700','Or'],['#ffffff','Texte'],['#120e00','Fond']],
    function(b,t){
      const C=5, p=t%C, wy=64-easeOut(clamp(p/1.4,0,1))*70;
      bgv(b,[22,16,2],[8,6,0]);
      for(let k=0;k<14;k++){ const a=k/14*TAU+p*.3; poly(b,[64,40,64+Math.cos(a-.07)*140,40+Math.sin(a-.07)*140,64+Math.cos(a+.07)*140,40+Math.sin(a+.07)*140],[255,215,0],.07*(p>.8?1:p/.8),true); }
      if(p<1.8){ poly(b,[0,wy+8,W,wy+8,W,64,0,64],[255,200,40],.25*(1-p/1.8),true); line(b,0,wy,W,wy,2,[255,240,160],.9*(1-p/1.8),true); glow(b,64,wy,22,[255,200,60],.5*(1-p/1.8)); }
      for(let k=0;k<40;k++){ const x=rnd(k,1)*W, spd=.6+rnd(k,2)*.8, y=64-((p*spd*30+rnd(k,3)*40)%90); if(y<wy+4||p>1.4) disc(b,x,y,1.1,[255,225,120],.8*(1-clamp((p-3.6)/1.4,0,1)),true); }
      if(p>=.9){ const q=p-.9, S=16*easeOut(q/.35)+Math.sin(q*30)*.3*Math.exp(-q*5), s='LEVEL UP', w=vtextW(s,S);
        glowText(b,s,64-w/2,9,S,[255,244,190],[255,200,40],{th:S*.2});
        const lv=q>1.2?18:17; const S2=22, s2='LV '+lv, w2=vtextW(s2,S2), fl=q>1.2&&q<1.5?(1-(q-1.2)/.3):0;
        vtext(b,s2,64-w2/2,32,S2,[255,215,0],{th:S2*.22,a:clamp(q*3,0,1)});
        if(q>1.2) vtext(b,s2,64-w2/2,32,S2,[255,255,255],{th:S2*.3,a:fl,add:true});
        text3(b,'+3 FORCE  +2 AGILITE',64-tw3('+3 FORCE  +2 AGILITE')/2,56,[255,226,140],{a:clamp((q-1.4)*3,0,1)}); }
      voile(b,1-clamp((p-C+.4)/.4,0,1));
      bloom(b,.4,2,120);
    });

  /* 12 ── Croqueur (pixel art) ── */
  {
    const C=8;
    const pacRows=o=>{ const r=[]; for(let y=0;y<11;y++){ let s=''; for(let x=0;x<11;x++){ const dx=x-5, dy=y-5, d=Math.hypot(dx,dy); let c=d<=5.3?'Y':'.'; if(c==='Y'&&dx>0&&Math.abs(dy)<=dx*o) c='.'; s+=c; } r.push(s); } return r; };
    const PAC=[pacRows(0),pacRows(.45),pacRows(.9),pacRows(.45)];
    const GH=["....XXXX....","..XXXXXXXX..",".XXXXXXXXXX.",".XXWWXXWWXX.","XXXWWBXWWBXX","XXXXXXXXXXXX","XXXXXXXXXXXX","XXXXXXXXXXXX","XXXXXXXXXXXX","XXXXXXXXXXXX","XX.XXXXXX.XX","X...XXXX...X"];
    const GHF=["....XXXX....","..XXXXXXXX..",".XXXXXXXXXX.",".XXXXXXXXXX.","XXXWWXXWWXXX","XXXXXXXXXXXX","XXWXXWWXXWXX","XXXXXXXXXXXX","XXXXXXXXXXXX","XXXXXXXXXXXX","XX.XXXXXX.XX","X...XXXX...X"];
    const GCOL=[[255,0,0],[255,184,255],[0,255,255],[255,184,82]];
    P('pacman','Croqueur','GAMING',
      "Dans son couloir bleu, le croqueur avale la ligne de pastilles, gueule qui bat, poursuivi par quatre fantômes ; il gobe la super-pastille, retourne la situation et chasse les fantômes devenus bleus.",
      'Sprites échelle 2 + couloir + poursuite',C,
      [['#ffd400','Croqueur'],['#2121de','Murs'],['#ff0000','Fantômes']],
      function(b,t){
        const p=t%C, f25=Math.floor(p*12);
        clear(b,0,0,10);
        const wall=[33,33,222];
        for(const y of [14,48]) { rrect(b,2,y,124,3,1.5,wall,1,false,0); rect(b,2,y+(y<30?3:-1),124,1,[0,0,60],.6); }
        rrect(b,2,17,124,3,0,[0,0,10]); rrect(b,2,45,124,3,0,[0,0,10]);
        const go=p<4; const x=go?-24+(p/4)*(W+44+0):W+20-((p-4)/4)*(W+44);   // pacman
        const dir=go?1:-1;
        // pastilles
        const gone=go?x:p>=4?-999:0;
        for(let k=0;k<12;k++){ const dx=12+k*10; const eaten=go?x+11>dx:true; if(!eaten||(!go&&false)){ const al=clamp(p/.5,0,1); disc(b,dx,32,1.6,[255,184,174],al); } }
        const big=go&&x+11<117; if(big||!go&&false) {}
        if(go&&x+11<=117||p<.1) disc(b,117,32,3.6*(.8+.2*Math.sin(p*16)),[255,184,174]);
        // fantomes
        const frame=Math.floor(p*6)%4, fr=PAC[frame];
        const sc=(rows,x0,y0,pal)=>sprite(b,rows,x0,y0,pal,1,2);
        const flip=rows=>rows.map(r=>r.split('').reverse().join(''));
        const gp=Math.floor(p*8)%2;
        for(let g=0;g<4;g++){
          let gx, fright;
          if(go){ gx=x-30-g*28; fright=false; } else { gx=x+30+g*28; fright=true; }
          if(gx<-26||gx>W+2) continue;
          const bl=fright&&(p>7?Math.floor(p*8)%2:0);
          const col=fright?(bl?[255,255,255]:[33,33,255]):GCOL[g];
          const eyes=fright?[255,200,180]:[255,255,255];
          sc(gp?GH:GHF,gx,20+(gp?0:0),{X:col,W:eyes,B:fright?[255,200,180]:[20,20,200]});
        }
        // pacman
        const rows=dir>0?fr:flip(fr);
        sc(rows,x,21,{Y:[255,212,0]});
        if(!go&&p>=4&&p<4.1) flashAll(b,.2,[255,255,150]);
        // score
        text7(b,'1UP',4,2,[255,255,255]); text7(b,String(Math.round((go?x/(W+44)*40:40+((p-4)/4)*160))*10).padStart(4,'0'),30,2,[255,255,255]);
        text3(b,'HIGH SCORE',78,4,[255,255,255]);
        voile(b,fenetre(p,0,C,.2));
      });
  }

  /* 13 ── Envahisseurs (pixel art) ── */
  {
    const C=8;
    const SQ=[["...XX...","..XXXX..",".XXXXXX.","XX.XX.XX","XXXXXXXX","..X..X..",".X.XX.X.","X.X..X.X"],["...XX...","..XXXX..",".XXXXXX.","XX.XX.XX","XXXXXXXX",".X.XX.X.","X......X",".X....X."]];
    const CR=[["..X.....X..","...X...X...","..XXXXXXX..",".XX.XXX.XX.","XXXXXXXXXXX","X.XXXXXXX.X","X.X.....X.X","...XX.XX..."],["..X.....X..","X..X...X..X","X.XXXXXXX.X","XXX.XXX.XXX","XXXXXXXXXXX",".XXXXXXXXX.","..X.....X..",".X.......X."]];
    const CAN=["......X......",".....XXX.....",".XXXXXXXXXXX.","XXXXXXXXXXXXX","XXXXXXXXXXXXX"];
    P('invaders','Envahisseurs','GAMING',
      "Deux rangées d'envahisseurs marchent par à-coups et descendent d'un cran à chaque bord ; le canon vert glisse dessous, tire, et fait exploser un envahisseur à chaque salve, derrière ses boucliers.",
      'Sprites 2 images échelle 2 + tirs + explosions',C,
      [['#00ff41','Canon'],['#ffffff','Envahisseurs'],['#000008','Fond']],
      function(b,t){
        const p=t%C, step=Math.floor(p*2.5), fr=step%2;
        clear(b,0,0,8);
        for(let k=0;k<30;k++) addPx(b,rnd(k,1)*W,rnd(k,2)*50,200,200,255,.3+.3*rnd(k,3));
        const cyc4=step%32, ph=Math.floor(cyc4/8), pos=cyc4%8;           // 4 allers de 8 pas
        const ox=ph%2===0?pos*4:(8-pos)*4, oy=Math.floor(step/8)*2;
        const COLS=5;
        const alive=(r,c)=>{ const k=r*COLS+c; const kill=(k*3+1)%10, tk=.75+kill*.7; return p<tk||p>tk+.4; };
        for(let r=0;r<2;r++) for(let c=0;c<COLS;c++){
          const k=r*COLS+c, kt=.75+((k*3+1)%10)*.7;
          const x=6+ox+c*24+(r?0:1), y=4+oy+r*17;
          if(p<kt) sprite(b,(r===0?SQ:CR)[fr],x+(r===0?4:0),y,{X:r===0?[255,255,255]:[210,255,210]},1,2);
          else if(p<kt+.35){ const q=(p-kt)/.35; for(let m=0;m<8;m++){ const a=m/8*TAU; line(b,x+11+Math.cos(a)*q*4,y+7+Math.sin(a)*q*4,x+11+Math.cos(a)*(q*12+3),y+7+Math.sin(a)*(q*12+3),1.4,[255,255,255],1-q); } }
        }
        // canon + tirs
        const tc=p*1.1, cx0=20+Math.sin(p/C*TAU*2)*40+40;
        // boucliers
        for(const sx of [18,54,90]){ for(let i=0;i<5;i++) for(let j=0;j<12;j++){ if(i===4&&j>3&&j<8) continue; const hit=(rnd(sx+j,i)<.22&&p>3+(sx%5)*.2); if(!hit) rect(b,sx+j*2,48+i*2,2,2,[0,200,50]); } }
        // salves : un tir par envahisseur tue
        for(let k=0;k<10;k++){ const kt=.75+((k*3+1)%10)*.7, q=(kt-p)/.28; if(q>=0&&q<1){ const tx=6+ox+((k%COLS)*24)+10; const y=lerp(56,10+Math.floor(k/COLS)*17,1-q); rect(b,tx,y,2,6,[255,255,255]); } }
        const kk=Math.floor((p-.5)/.7), kt=.75+((((kk)*3)+1)%10)*.7;
        const cx=clamp(6+ox+((Math.max(0,Math.min(9,kk))%COLS)*24)+10-6,2,115);
        sprite(b,CAN,cx,56,{X:[0,255,65]},1,1);
        rect(b,0,63,W,1,[0,255,65],.8);
        text3(b,'SCORE 0'+String(Math.min(10,Math.max(0,Math.floor((p-.75)/.7)+1))*10).padStart(3,'0'),2,57,[255,255,255]);
        voile(b,fenetre(p,0,C,.3));
      });
  }

  /* 14 ── Coupe ── */
  P('trophy','Coupe','GAMING',
    "La coupe dorée tourne doucement sous un projecteur : dégradé métal, anses, base en gradins ; un reflet la balaie et des étincelles et rayons de lumière entourent le trophée.",
    'Trophée vectoriel + reflet + étincelles',6,
    [['#ffd700','Or'],['#fff3b0','Reflet'],['#140f00','Fond']],
    function(b,t){
      const C=6, p=t%C, cx=64;
      bgv(b,[22,16,4],[6,4,0]);
      for(let k=0;k<10;k++){ const a=-Math.PI/2+(k-4.5)*.19+Math.sin(p/C*TAU)*.03; poly(b,[cx,-6,cx+Math.cos(a-.05)*100,-6-Math.sin(a-.05)*0+Math.abs(Math.sin(a-.05))*100,cx+Math.cos(a+.05)*100,Math.abs(Math.sin(a+.05))*100-6],[255,226,120],.05,true); }
      glow(b,cx,30,34,[255,200,60],.35);
      const G=(x,y)=>{ const u=(x-cx)/22, l=.55+.45*Math.cos((u-.35+Math.sin(p/C*TAU)*.15)*2.2)-(y-8)/70; return [clamp(255*l,40,255),clamp(200*l,30,230),clamp(40*l,0,120)]; };
      for(const sg of [-1,1]){ ring(b,cx+sg*21,22,8.6,2,G(cx+sg*21,22)); ring(b,cx+sg*21,22,8.6,.6,[255,240,170],.6); }
      poly(b,[cx-22,6,cx+22,6,cx+20,24,cx+13,38,cx+4,43,cx-4,43,cx-13,38,cx-20,24],G);
      ellipse(b,cx,6.4,22,2.4,[255,244,190]);
      poly(b,[cx-3,43,cx+3,43,cx+4,54,cx-4,54],G);
      poly(b,[cx-14,54,cx+14,54,cx+16,59,cx-16,59],G);
      poly(b,[cx-20,59,cx+20,59,cx+22,63,cx-22,63],(x,y)=>mix([200,150,20],[90,60,6],(y-59)/4));
      star(b,cx,22,8,3.6,5,0,[255,248,210],.9);
      const sw=cyc(p,C,2)*110-20; poly(b,[cx-30+sw*.0,0,0,0,0,0],[0,0,0],0);
      for(let y=6;y<56;y++){ const x=cx-30+sw*.55+(y-6)*.5; line(b,x-2,y,x+2,y,1,[255,255,255],.28*Math.exp(-Math.pow((x-cx)/22,2)*0.8),true); }
      for(let k=0;k<9;k++){ const ph=(cyc(p,C,1.5)+rnd(k,1))%1, a=Math.sin(ph*Math.PI); star(b,cx+(rnd(k,2)-.5)*70,6+rnd(k,3)*50,3.4*a+.01,.8,4,0,[255,250,210],a,true); }
      bloom(b,.35,2,120);
    });

  /* 15 ── GG ── */
  P('gg','GG','JEU VIDÉO',
    "« GG » en énorme, chaque lettre qui passe par toutes les teintes sur un fond sombre à rayons, sous une pluie de confettis tournoyants.",
    'Lettres arc-en-ciel + confettis',4,
    [['#ff3c78','Rose'],['#3cc8ff','Cyan'],['#ffe040','Jaune']],
    function(b,t){
      const C=4, p=t%C, ph=p/C;
      bgv(b,[14,8,30],[4,3,12]);
      for(let k=0;k<16;k++){ const a=k/16*TAU+ph*TAU*.25; poly(b,[64,32,64+Math.cos(a-.07)*120,32+Math.sin(a-.07)*120,64+Math.cos(a+.07)*120,32+Math.sin(a+.07)*120],hsv(k/16+ph,.7,.5),.12,true); }
      const S=50, s='GG', w=vtextW(s,S), bob=Math.sin(ph*TAU*2)*2, sc=1+.04*Math.sin(ph*TAU*4);
      vtext(b,s,64-w/2,7+bob,S,(x,y)=>hsv(((x-64)/60+ph)%1,.85,1),{th:S*.24,a:.22,add:true});
      vtext(b,s,64-w/2,7+bob,S,(x,y)=>hsv(((x-64)/60+ph*1+.0)%1,.8,1),{th:S*.2});
      for(let k=0;k<46;k++){ const sx=rnd(k,1)*W, sp=1+rnd(k,2)*1.6, y=((ph*sp*H*Math.ceil(sp)*1+rnd(k,3)*H)%(H+8))-4, rot=ph*TAU*Math.ceil(sp*2)+k; const cx=sx+Math.sin(ph*TAU*2+k)*5, c=hsv(rnd(k,4),.9,1), dx=Math.cos(rot)*2.4, dy=Math.sin(rot)*1.2; line(b,cx-dx,y-dy,cx+dx,y+dy,2,c,.95); }
      bloom(b,.3,2,120);
    });

  /* 16 ── Victoire ── */
  {
    const T='VICTOIRE', S=28, TW=vtextW(T,S), C=q02(scrollSpan(TW,0,W-1)/62);
    P('victoire','Victoire','JEU VIDÉO',
      "« VICTOIRE » en lettres géantes dorées traverse la dalle devant un soleil de rayons qui tourne, sous des étincelles montantes et une couronne qui scintille.",
      'Soleil rotatif + défilement + étincelles',C,
      [['#ffc828','Or'],['#ffffff','Éclat'],['#643200','Fond']],
      function(b,t){
        const p=t%C, rot=p/C*TAU/ 6*1;
        fill(b,(x,y)=>{ const d=Math.hypot((x-64)*.8,y-32); return [90+120*Math.exp(-d*d/1600),44+70*Math.exp(-d*d/1600),4+10*Math.exp(-d*d/1600)]; });
        for(let k=0;k<18;k++){ const a=k/18*TAU+rot*6/6*1; poly(b,[64,32,64+Math.cos(a-.09)*130,32+Math.sin(a-.09)*130,64+Math.cos(a+.09)*130,32+Math.sin(a+.09)*130],[255,210,60],.18,true); }
        glow(b,64,32,26,[255,220,100],.6);
        const x=scrollOnce(TW,0,W-1,p,C), y=(H-S)/2+Math.sin(p/C*TAU*3)*1.5;
        vtext(b,T,x+2,y+3,S,[60,20,0],{th:S*.26,a:.8});
        vtext(b,T,x,y,S,(px,py)=>mix([255,244,160],[230,150,10],clamp((py-y)/S,0,1)),{th:S*.22});
        vtext(b,T,x,y,S,[255,255,230],{th:S*.05,a:.7});
        for(let k=0;k<30;k++){ const ph=(p/C*Math.ceil(1+k%3)+rnd(k,1))%1; disc(b,rnd(k,2)*W,64-ph*70,1.2,[255,230,120],(1-ph)*.9,true); }
        bloom(b,.35,2,120);
      });
  }

  /* 17 ── Défaite ── */
  {
    const T='DÉFAITE', S=26, TW=vtextW(T,S), C=q02(scrollSpan(TW,0,W-1)/52);
    P('defaite','Défaite','JEU VIDÉO',
      "« DÉFAITE » traverse lentement un écran délavé : le verre se fissure en étoile, des lignes de parasites grésillent et les couleurs se vident dans un vignettage sombre.",
      'Fissures + grésillement + désaturation',C,
      [['#d21e1e','Rouge'],['#505055','Gris'],['#ffffff','Parasites']],
      function(b,t){
        const p=t%C, f25=Math.floor(p*25+1e-4);
        fill(b,(x,y)=>{ const g=26+10*Math.sin(y*.5+f25*.4)*.0; return [g,g,g+4]; });
        const cr=[[24,12,60,30,70,14,100,22],[24,12,10,34,2,60],[60,30,56,50,70,64],[70,14,80,0],[100,22,128,18],[60,30,40,58,30,64],[100,22,116,50,126,64]];
        for(const pts of cr){ const q=pts.map((v,i)=>v+((rnd(Math.floor(f25/3),i)-.5)*1.2)); polyline(b,[64+(0),32,...q],1.4,[8,8,10],.9); polyline(b,[64,32,...q],.6,[150,150,160],.5); }
        const x=scrollOnce(TW,0,W-1,p,C), y=(H-S)/2;
        const jit=Math.floor(f25/2)%7===0?(rnd(f25,3)-.5)*8:0;
        vtext(b,T,x+jit,y,S,[130,10,10],{th:S*.3,a:.7});
        vtext(b,T,x+jit,y,S,[215,30,30],{th:S*.2});
        vtext(b,T,x+jit-1.5,y,S,[255,40,40],{th:S*.05,a:.5,add:true});
        for(let k=0;k<5;k++){ const y2=rnd(f25,k)*H, h=1+rnd(f25,k+9)*3, ox=(rnd(f25,k+3)-.5)*12; rect(b,0,y2,W,h,[90,90,100],.25); }
        for(let k=0;k<160;k++){ const g=rnd(f25*7+k,1)*70; addPx(b,rnd(f25,k+40)*W,rnd(f25,k+80)*H,g,g,g,.5); }
        vig(b,.8);
      });
  }

  /* 18 ── Game Over ── */
  {
    const GS=Math.floor(120/(vtextW('GAME OVER',10)/10));
    const C=12;
    P('gameover','Game Over','JEU VIDÉO',
      "Le classique des bornes d'arcade : « GAME OVER » en géant rouge qui grésille et scintille, puis une pièce tourne, « INSERT COIN » clignote et le compte à rebours de continuation égrène neuf secondes.",
      'Texte géant + pièce + compte à rebours',C,
      [['#ff2828','Rouge'],['#ffd200','Pièce'],['#000000','Fond']],
      function(b,t){
        const p=t%C, f25=Math.floor(p*25);
        clear(b,0,0,0);
        if(p<5.2){
          const a=fenetre(p,0,5.2,.3), jit=(rnd(f25,1)>.93)?(rnd(f25,2)-.5)*5:0;
          const w=vtextW('GAME OVER',GS), y=32-GS/2-4;
          glowText(b,'GAME OVER',64-w/2+jit,y,GS,[255,40,40],[255,30,30],{th:GS*.2,a});
          for(let k=0;k<3;k++){ const yy=((p*30+k*21)%64); rect(b,0,yy,W,1,[255,60,60],.18); }
          centre(b,'SCORE 008450',50,8,[255,200,200],{th:1.4,a:clamp((p-.8)*2,0,1)*a});
          scan(b,.35);
        } else {
          const q=p-5.2, a=fenetre(p,5.2,C,.25);
          const sx=Math.abs(Math.cos(q*5)), cx=64, cy=19;
          disc(b,cx,cy,12,[190,130,0],a); disc(b,cx,cy,Math.max(.5,12*sx),[255,210,0],a); if(sx>.4) vtext(b,'1',cx-2.5,cy-5,10,[150,90,0],{th:1.8,a:a*sx});
          glow(b,cx,cy,16,[255,200,0],.3*a);
          if(Math.floor(q*2.5)%2===0) centre(b,'INSERT COIN',36,12,[255,210,0],{th:2.4,a});
          const n=Math.max(0,9-Math.floor(q*1.15)); text7(b,'CONTINUE? '+n,64-tw7('CONTINUE? 9')/2,56,[255,255,255],{a});
          scan(b,.3);
        }
        bloom(b,.3,2,110);
      });
  }

  /* 19 ── Press Start ── */
  P('pressstart','Press Start','JEU VIDÉO',
    "Un cadre de borne d'arcade aux ampoules qui courent tout autour, étoiles qui défilent derrière ; « PRESS » puis « START » s'allument et clignotent en rose et cyan au centre.",
    'Cadre chenillard + étoiles + texte clignotant',4,
    [['#ffffff','Blanc'],['#ff3cc8','Rose'],['#3cc8ff','Cyan']],
    function(b,t){
      const C=4, p=t%C, ph=p/C;
      bgv(b,[10,6,28],[26,8,44]);
      for(let k=0;k<40;k++){ const x=(rnd(k,1)*W-ph*W*(1+k%3)+W*4)%W, y=rnd(k,2)*H; addPx(b,x,y,200,200,255,.35+.35*Math.sin(ph*TAU*2+k)); }
      const per=2*(W+H-8), N=60;
      for(let i=0;i<N;i++){ let d=i/N*per, x,y; if(d<W-6){x=3+d;y=3;} else if(d<W-6+H-6){x=W-3;y=3+d-(W-6);} else if(d<2*(W-6)+H-6){x=W-3-(d-(W-6)-(H-6));y=H-3;} else{x=3;y=H-3-(d-2*(W-6)-(H-6));}
        const on=((i/N+ph*2)%1)<.5; disc(b,x,y,2,on?[255,230,120]:[90,70,30],1); if(on) glow(b,x,y,4,[255,200,60],.5); }
      rrect(b,7,7,W-14,H-14,5,[200,60,200],.5,false,1);
      const a1=Math.floor(p*2.5)%2===0, a2=p>1.2;
      const w1=vtextW('PRESS',16), w2=vtextW('START',20);
      glowText(b,'PRESS',64-w1/2,12,16,a1?[255,255,255]:[255,60,200],[255,60,200],{th:2.6});
      if(a2) glowText(b,'START',64-w2/2,34,20,Math.floor(p*5)%2?[255,255,255]:CYA,CYA,{th:3.2});
      scan(b,.2); bloom(b,.35,2,100);
    });

  /* 20 ── AFK ── */
  P('afk','AFK','JEU VIDÉO',
    "« AFK » respire doucement en gris, une tasse de café fume à côté et trois Z s'envolent : le joueur est parti se reposer un instant.",
    'Texte qui respire + tasse fumante + Z',6,
    [['#9aa0b4','Gris'],['#78b4ff','Z'],['#060a18','Fond']],
    function(b,t){
      const C=6, p=t%C, br=.6+.4*Math.sin(p/C*TAU*2);
      bgv(b,[6,10,24],[3,5,12]);
      for(let k=0;k<24;k++) addPx(b,rnd(k,1)*W,rnd(k,2)*40,200,210,255,.2+.3*Math.abs(Math.sin(p/C*TAU*(1+k%3)+k)));
      disc(b,14,10,6,[220,226,240],.75); disc(b,16.5,8.5,5.2,[6,10,24],.6);
      const S=28, w=vtextW('AFK',S);
      vtext(b,'AFK',38,16,S,[150,160,190],{th:S*.36,a:.15*br,add:true});
      vtext(b,'AFK',38,16,S,[150*br+40,160*br+40,190*br+50],{th:S*.2});
      // tasse
      rrect(b,10,32,28,24,5,(x,y)=>mix([250,250,255],[170,176,200],clamp((x-10)/28,0,1)));
      ring(b,40,43,6,2,[220,224,240]); disc(b,22,34,10,[70,40,20],0); ellipse(b,24,33.4,12,2.4,[96,56,30]);
      rect(b,6,56,36,3,[190,196,216]);
      for(let k=0;k<3;k++){ const ph=(cyc(p,C,1.5)+k/3)%1; const xx=22+Math.sin(ph*TAU*1.5+k)*5; polyline(b,[xx,30,xx+Math.sin(ph*TAU)*3,24-ph*8,xx-Math.sin(ph*TAU)*3,18-ph*12],2,[220,226,240],.35*(1-ph)); }
      for(let k=0;k<3;k++){ const ph=(cyc(p,C,2)+k/3)%1, S2=7+k*3+ph*3; vtext(b,'Z',110+ph*6+k*2,54-ph*42-k*2,S2,[120,180,255],{th:1.6,a:Math.sin(ph*Math.PI)*.9}); }
      bloom(b,.25,2,110);
    });

  /* 21 ── En direct ── */
  P('live','En direct','STREAM',
    "Le point rouge pulse à côté d'un grand « LIVE », la jauge de spectateurs et le chat montent ; puis l'enseigne « ON AIR » s'allume en halo rouge pendant que l'onde audio s'agite.",
    'LIVE + onde audio + enseigne ON AIR',6,
    [['#ff1e1e','Rouge'],['#ffffff','Texte'],['#140000','Fond']],
    function(b,t){
      const C=6, p=t%C, pul=.7+.3*Math.sin(p/C*TAU*4);
      bgv(b,[20,2,4],[6,0,2]);
      const sw=p<3?1:0, on=p>=3?clamp((p-3)/.15,0,1):0;
      if(p<3.1){
        const a=fenetre(p,0,3.1,.2);
        glow(b,34,30,12,[255,30,30],.9*pul*a); disc(b,34,30,9*(.9+.1*pul),[255,30,30],a); disc(b,32,27.5,3,[255,160,160],.7*a);
        vtext(b,'LIVE',50,10,24,[255,60,60],{th:9,a:.2*a,add:true}); vtext(b,'LIVE',50,10,24,[255,255,255],{th:4.2,a});
        const v=Math.round(1200+p*340); const s=v+' SPECTATEURS'; text3(b,s,64-tw3(s)/2,42,[255,190,190],{a});
      } else {
        const a=fenetre(p,3,C,.2)*(on);
        const fl=rnd(Math.floor(p*25),1)>.96?.7:1;
        rrect(b,14,12,100,34,8,[30,4,6],a); rrect(b,14,12,100,34,8,[255,60,60],a*fl,false,2);
        glow(b,64,29,46,[255,30,30],.5*a*fl);
        const w=vtextW('ON AIR',22); glowText(b,'ON AIR',64-w/2,18,22,[255,230,230],[255,40,40],{th:3.4,a:a*fl});
      }
      for(let i=0;i<32;i++){ const h=2+9*Math.abs(Math.sin(p/C*TAU*(3+i%5)+i))*Math.abs(Math.sin(i*.3+p/C*TAU)); rect(b,16+i*3,63-h,2,h,[255,70,70],.8); }
      bloom(b,.35,2,100);
    });

  /* 22 ── Blocs qui tombent (pixel art) ── */
  {
    const TT={I:[[0,0],[1,0],[2,0],[3,0]],O:[[0,0],[1,0],[0,1],[1,1]],T:[[0,0],[1,0],[2,0],[1,1]],S:[[1,0],[2,0],[0,1],[1,1]],Z:[[0,0],[1,0],[1,1],[2,1]],J:[[0,0],[0,1],[1,1],[2,1]],L:[[2,0],[0,1],[1,1],[2,1]]};
    const KEYS='IOTSZJL', COL=[[0,220,230],[245,220,0],[170,60,255],[0,220,60],[240,40,40],[40,80,255],[255,140,0]];
    const rot=c=>{ const r=c.map(([x,y])=>[-y,x]); const mx=Math.min(...r.map(a=>a[0])), my=Math.min(...r.map(a=>a[1])); return r.map(([x,y])=>[x-mx,y-my]); };
    const BW=10, BH=20;
    const PIECES=[]; let board=Array.from({length:BH},()=>Array(BW).fill(0)); let tNow=.3;
    for(let i=0;i<14;i++){
      const ty=Math.floor(rnd(i,7)*7); let cells=TT[KEYS[ty]], best=null;
      for(let r=0;r<4;r++){ const w=Math.max(...cells.map(c=>c[0]))+1;
        for(let col=0;col+w<=BW;col++){ let y=-2; const fits=yy=>cells.every(([cx,cy])=>{ const X=col+cx, Y=yy+cy; return Y<BH&&(Y<0||!board[Y][X]); }); while(fits(y+1)) y++;
          const hole=cells.reduce((s,[cx,cy])=>{ const X=col+cx,Y=y+cy+1; return s+((Y<BH&&Y>=0&&!board[Y][X]&&!cells.some(c=>c[0]===cx&&c[1]===cy+1))?1:0); },0);
          const b2=board.map(r2=>r2.slice()); cells.forEach(([cx,cy])=>{ if(y+cy>=0) b2[y+cy][col+cx]=ty+1; });
          const lines=b2.filter(r2=>r2.every(v=>v)).length;
          const sc=hole*6+(BH-(y+Math.max(...cells.map(c=>c[1]))))*1-lines*10+rnd(i*50+r,col)*.5;
          if(!best||sc<best.sc) best={sc,cells,col,y,ty}; }
        cells=rot(cells); }
      const before=board.map(r=>r.slice()), after=board.map(r=>r.slice());
      best.cells.forEach(([cx,cy])=>{ if(best.y+cy>=0) after[best.y+cy][best.col+cx]=best.ty+1; });
      const full=[]; after.forEach((r,y)=>{ if(r.every(v=>v)) full.push(y); });
      const cleared=after.filter(r=>!r.every(v=>v)); while(cleared.length<BH) cleared.unshift(Array(BW).fill(0));
      const fall=.18+Math.max(0,best.y+2)*.028, t0=tNow;
      PIECES.push({t0,fall,before,after,full,cleared,cells:best.cells,col:best.col,y:best.y,ty:best.ty});
      tNow+=fall+.12+(full.length?.4:0); board=cleared;
    }
    const C=q02(tNow+.8);
    const CS=3, BX=49, BY=2;
    const cellDraw=(b,gx,gy,c,a)=>{ const x=BX+gx*CS, y=BY+gy*CS; rect(b,x,y,CS,CS,[c[0]*.55,c[1]*.55,c[2]*.55],a); rect(b,x,y,CS-1,CS-1,c,a); rect(b,x,y,CS-1,1,[255,255,255],.35*a); };
    P('blocs','Blocs qui tombent','JEU VIDÉO',
      "Un puits de blocs coloriés : des pièces tombent une à une et s'emboîtent à leur place ; les lignes complètes clignotent en blanc puis s'effacent. Aperçu de la pièce suivante et score sur les côtés.",
      'Pièces simulées + lignes complètes + panneaux',C,
      [['#00dce6','Cyan'],['#f5dc00','Jaune'],['#aa3cff','Violet']],
      function(b,t){
        const p=t%C;
        clear(b,6,6,18);
        rect(b,BX-3,BY-1,BW*CS+6,BH*CS+2,[30,34,60]); rect(b,BX,BY,BW*CS,BH*CS,[4,4,10]);
        for(let y=0;y<BH;y++) for(let x=0;x<BW;x++) if((x+y)%2===0) rect(b,BX+x*CS,BY+y*CS,CS,CS,[10,10,22]);
        let cur=PIECES[0], idx=0;
        for(let i=0;i<PIECES.length;i++) if(p>=PIECES[i].t0) { cur=PIECES[i]; idx=i; }
        const started=p>=PIECES[0].t0, q=p-cur.t0;
        const fadeEnd=1-clamp((p-(C-.5))/.4,0,1);
        if(started){
          const landed=q>=cur.fall, T0=cur.t0+cur.fall+.12;
          const showClear=landed&&cur.full.length&&p>=T0&&p<T0+.4;
          const afterClear=cur.full.length&&p>=T0+.4;
          const base=afterClear?cur.cleared:landed?cur.after:cur.before;
          for(let y=0;y<BH;y++) for(let x=0;x<BW;x++){ const v=base[y][x]; if(!v) continue;
            if(showClear&&cur.full.includes(y)){ const fl=Math.floor((p-T0)*14)%2; cellDraw(b,x,y,fl?[255,255,255]:COL[v-1],fadeEnd); } else cellDraw(b,x,y,COL[v-1],fadeEnd); }
          if(!landed){ const gy=Math.round(lerp(-2,cur.y,easeIn(q/cur.fall)*.6+q/cur.fall*.4)); cur.cells.forEach(([cx,cy])=>{ if(gy+cy>=0) cellDraw(b,cur.col+cx,gy+cy,COL[cur.ty],fadeEnd); }); }
        }
        // panneaux
        text7(b,'SCORE',4,6,[200,210,255]); text7(b,String(started?(idx*40+PIECES.slice(0,idx).reduce((s,x)=>s+x.full.length*100,0)):0).padStart(5,'0'),4,16,[255,255,255]);
        text7(b,'LIGNES',4,32,[200,210,255]); text7(b,String(PIECES.slice(0,Math.max(0,idx)).reduce((s,x)=>s+x.full.length,0)).padStart(2,'0'),4,42,[255,255,255]);
        text7(b,'NEXT',92,6,[200,210,255]);
        const nx=PIECES[Math.min(idx+1,PIECES.length-1)]; rect(b,92,18,26,18,[10,10,28]);
        nx.cells.forEach(([cx,cy])=>{ const x=94+cx*5, y=22+cy*5; rect(b,x,y,5,5,COL[nx.ty]); rect(b,x,y,4,1,[255,255,255],.35); });
        text7(b,'NIV 03',88,46,[200,210,255]);
        voile(b,fenetre(p,0,C,.1));
      });
  }

  /* 23 ── Snake (pixel art) ── */
  {
    const GW=32, GH=16, X0=2, Y0=2, X1=29, Y1=13;
    const PATH=[]; for(let x=X0;x<=X1;x++) PATH.push([x,Y0]); for(let y=Y0+1;y<=Y1;y++) PATH.push([X1,y]); for(let x=X1-1;x>=X0;x--) PATH.push([x,Y1]); for(let y=Y1-1;y>Y0;y--) PATH.push([X0,y]);
    const N=PATH.length, APPLES=[18,44,68];
    P('snake','Snake','JEU VIDÉO',
      "Le serpent fait le tour du terrain quadrillé case par case, gobe trois pommes rouges et grandit à chaque bouchée, sous le compteur de score qui grimpe.",
      'Cases pixel + pommes + score',N/16,
      [['#28e650','Serpent'],['#ff2828','Pomme'],['#050a05','Fond']],
      function(b,t){
        const C=N/16, p=t%C, h=Math.floor(p*16);
        clear(b,4,10,4);
        for(let y=0;y<GH;y++) for(let x=0;x<GW;x++){ rect(b,x*4,y*4,4,4,(x+y)%2?[7,16,7]:[5,12,5]); }
        rect(b,0,0,W,2,[40,120,40]); rect(b,0,62,W,2,[40,120,40]); rect(b,0,0,2,H,[40,120,40]); rect(b,126,0,2,H,[40,120,40]);
        const eaten=APPLES.filter(a=>h>=a).length, len=4+eaten;
        for(const a of APPLES) if(h<a){ const [ax,ay]=PATH[a]; rect(b,ax*4+.5,ay*4+1,3,3,[255,40,40]); rect(b,ax*4+1,ay*4+1,1,1,[255,190,190]); rect(b,ax*4+2,ay*4,1,1,[60,180,60]); }
        for(let k=len-1;k>=0;k--){ const [sx,sy]=PATH[((h-k)%N+N)%N]; const c=k===0?[120,255,140]:mix([40,230,80],[10,120,30],k/len); rect(b,sx*4,sy*4,4,4,c); if(k>0) rect(b,sx*4+1,sy*4+1,2,2,[c[0]*.7,c[1]*.7,c[2]*.7]); }
        const [hx,hy]=PATH[h%N], [nx,ny]=PATH[(h+1)%N];
        rect(b,hx*4+(nx>hx?2:0),hy*4+(ny>hy?2:0)+((ny===hy)?0:0),1,1,[0,0,0]); rect(b,hx*4+(nx>hx?2:0)+(ny===hy?0:2),hy*4+(ny>hy?2:0)+(ny===hy?2:0),1,1,[0,0,0]);
        text7(b,'SCORE '+String(eaten*10).padStart(3,'0'),38,28,[120,255,140],{a:.9});
        text3(b,'SNAKE',54,40,[60,150,70]);
      });
  }

  /* 24 ── Pong (pixel art) ── */
  P('pong','Pong','JEU VIDÉO',
    "Deux raquettes, une balle carrée qui rebondit d'un bord à l'autre en laissant une traînée, le filet en pointillés et les scores géants : le tout premier jeu vidéo.",
    'Raquettes + balle + filet + scores',6.4,
    [['#ffffff','Blanc'],['#8cf0ff','Balle'],['#303040','Filet']],
    function(b,t){
      const C=6.4, p=t%C, tri=u=>{ u=((u%1)+1)%1; return u<.5?u*2:2-u*2; };
      clear(b,0,0,0);
      for(let y=2;y<64;y+=6) rect(b,63,y,2,3,[48,48,64]);
      rect(b,0,0,W,2,[255,255,255]); rect(b,0,62,W,2,[255,255,255]);
      const bx=6+tri(p/C*2)*(W-14), by=6+tri(p/C*3+.1)*(H-18);
      for(let k=1;k<8;k++){ const u=p-k*.025, x=6+tri(u/C*2)*(W-14), y=6+tri(u/C*3+.1)*(H-18); rect(b,x,y,4,4,[140,240,255],.5*(1-k/8)); }
      const lx=6+tri((p-.0)/C*2); const left=tri(p/C*2)<.5;
      const ly=clamp(by-8,2,40)+0, ry=clamp(by-8+Math.sin(p/C*TAU*3)*3,2,40);
      const padL=clamp(6+tri((p-.05)/C*3+.1)*(H-18)-8,3,41), padR=clamp(6+tri((p+.12)/C*3+.1)*(H-18)-8,3,41);
      rect(b,4,padL,4,16,[255,255,255]); rect(b,W-8,padR,4,16,[255,255,255]);
      rect(b,bx,by,4,4,[255,255,255]);
      const w=vtextW('04',22); vtext(b,'04',32-w/2,8,22,[90,90,110],{th:4}); vtext(b,'02',96-w/2,8,22,[90,90,110],{th:4});
      voile(b,1);
    });

  /* 25 ── Casse-briques (pixel art) ── */
  {
    const C=8, STEP=.01, NS=Math.round(C/STEP), COLS=12, ROWS=5, BWD=10, BHT=4, BX0=4, BY0=8;
    const BALLX=new Float32Array(NS+1), BALLY=new Float32Array(NS+1), PADX=new Float32Array(NS+1);
    const HIT=new Float32Array(COLS*ROWS).fill(1e9);
    { let x=64,y=50,vx=46,vy=-62, pad=64; const alive=new Uint8Array(COLS*ROWS).fill(1);
      for(let i=0;i<=NS;i++){
        BALLX[i]=x; BALLY[i]=y; PADX[i]=pad;
        pad+=clamp(x-pad,-1.7,1.7);
        x+=vx*STEP; y+=vy*STEP;
        if(x<3){ x=3; vx=Math.abs(vx); } if(x>W-5){ x=W-5; vx=-Math.abs(vx); } if(y<3){ y=3; vy=Math.abs(vy); }
        if(y>=56&&vy>0){ y=56; vy=-Math.abs(vy); vx=clamp(vx+(x-pad)*1.2,-70,70); if(Math.abs(vx)<22) vx=vx<0?-22:22; }
        const c=Math.floor((x-BX0)/BWD), r=Math.floor((y-BY0)/(BHT+1));
        if(c>=0&&c<COLS&&r>=0&&r<ROWS&&alive[r*COLS+c]&&y<BY0+ROWS*(BHT+1)){ alive[r*COLS+c]=0; HIT[r*COLS+c]=i*STEP; const ly=(y-BY0)-r*(BHT+1); vy=-vy; if(vy>0) y=BY0+(r+1)*(BHT+1)+1; else y=BY0+r*(BHT+1)-1; }
      } }
    const RC=[[255,60,60],[255,160,40],[250,230,40],[60,220,90],[60,140,255]];
    P('briques','Casse-briques','JEU VIDÉO',
      "La balle rebondit entre la raquette et le mur de cinq rangées de briques colorées ; chaque touche fait voler une brique en éclats et le score grimpe.",
      'Mur de briques + balle simulée + éclats',C,
      [['#ff3c3c','Rouge'],['#ffa028','Orange'],['#ffffff','Balle']],
      function(b,t){
        const p=t%C, i=Math.min(NS,Math.floor(p/STEP+1e-4)), f=clamp(p/STEP-i,0,1);
        clear(b,0,0,20);
        rect(b,0,0,W,2,[120,120,150]); rect(b,0,0,2,H,[120,120,150]); rect(b,126,0,2,H,[120,120,150]);
        let score=0;
        for(let r=0;r<ROWS;r++) for(let c=0;c<COLS;c++){ const ht=HIT[r*COLS+c]; if(p>=ht){ score++; const q=p-ht; if(q<.4){ const x=BX0+c*BWD, y=BY0+r*(BHT+1); for(let k=0;k<4;k++){ const dx=(k%2?1:-1)*q*30, dy=q*q*80-q*10; rect(b,x+2+k*2+dx,y+dy,3,2,RC[r],1-q/.4); } } continue; }
          const x=BX0+c*BWD, y=BY0+r*(BHT+1); rect(b,x,y,BWD-1,BHT,RC[r]); rect(b,x,y,BWD-1,1,[255,255,255],.4); rect(b,x,y+BHT-1,BWD-1,1,[0,0,0],.3); }
        const bx=lerp(BALLX[i],BALLX[Math.min(NS,i+1)],f), by=lerp(BALLY[i],BALLY[Math.min(NS,i+1)],f), pd=lerp(PADX[i],PADX[Math.min(NS,i+1)],f);
        for(let k=1;k<6;k++){ const j=Math.max(0,i-k*2); rect(b,BALLX[j]-2,BALLY[j]-2,4,4,[255,255,255],.25*(1-k/6)); }
        rect(b,bx-2,by-2,4,4,[255,255,255]);
        rect(b,pd-10,58,20,4,[200,200,230]); rect(b,pd-10,58,20,1,[255,255,255]); rect(b,pd-10,61,20,1,[110,110,150]);
        text3(b,'SCORE '+String(score*10).padStart(3,'0'),4,2,[255,255,255],{a:0});
        text7(b,String(score*10).padStart(3,'0'),104,62,[160,170,220],{a:.0});
        voile(b,fenetre(p,0,C,.2));
      });
  }

  /* 26 ── Creeper (pixel art) ── */
  {
    const C=6, F=["........",".XX..XX.",".XX..XX.","...XX...","..XXXX..","..XXXX..","..X..X..","........"];
    const SHARDS=Array.from({length:36},(_,i)=>({a:rnd(i,1)*TAU,v:30+rnd(i,2)*70,s:3+Math.floor(rnd(i,3)*3)*2,g:rnd(i,4)}));
    P('creeper','Creeper','JEU VIDÉO',
      "La tête de blocs verts siffle en gonflant et en clignotant de plus en plus vite, explose dans un éclair blanc avec des cubes en feu et de la fumée, puis réapparaît petit à petit.",
      'Pixel art échelle 7 + sifflement + explosion',C,
      [['#50c850','Vert'],['#0a0a0a','Visage'],['#ffb43c','Explosion']],
      function(b,t){
        const p=t%C, f25=Math.floor(p*25);
        for(let y=0;y<H;y+=4) for(let x=0;x<W;x+=4){ const v=rnd(x,y); rect(b,x,y,4,4,[20+v*12,34+v*20,16+v*8]); }
        const fuse=p>=2&&p<3.6, boom=p>=3.6, q=boom?p-3.6:0;
        const S=6, sw=fuse?1+((p-2)/1.6)*.28:1;
        const appear=p>=5?easeOut((p-5)/.9):p<2?1:0;
        const show=!boom||p>=5;
        if(show){
          const sc=S*(p>=5?appear:sw), cx=64, cy=32, hs=sc*4;
          const blink=fuse&&Math.floor(p*(6+(p-2)*10))%2===0;
          for(let r=0;r<8;r++) for(let c=0;c<8;c++){ const dark=F[r][c]==='X'; const n=rnd(c,r)*40; let col=dark?[8,10,8]:[60+n*.6,170+n*.5,60+n*.3]; if(blink) col=[col[0]+120,col[1]+80,col[2]+80]; rect(b,cx-hs+c*sc,cy-hs+r*sc,sc+.5,sc+.5,col); }
          for(const y of [4]) {}
        }
        if(boom&&q<.12) flashAll(b,1-q/.12,[255,255,255]);
        if(boom&&q<1.4){ const a=1-q/1.4;
          disc(b,64,32,q*70,[255,160,40],.5*a,true); disc(b,64,32,q*40,[255,240,160],.6*a,true);
          for(const s of SHARDS){ const x=64+Math.cos(s.a)*s.v*q*1.4, y=32+Math.sin(s.a)*s.v*q+q*q*30*s.g; rect(b,x,y,s.s,s.s,mix([40,200,40],[255,150,30],q/1.4),a); }
          for(let k=0;k<12;k++){ const x=64+(rnd(k,5)-.5)*80*q, y=32+(rnd(k,6)-.5)*50*q-q*14; disc(b,x,y,4+q*6,[70,70,70],.35*a); } }
        if(!boom&&p<2) text3(b,'SSSSSS',4,58,[90,200,90],{a:0});
        bloom(b,.2,2,140);
      });
  }

  /* 27 ── Cœurs de vie (pixel art) ── */
  {
    const C=8;
    const HR=[".XXX...XXX.","XHHXX.XXXXX","XHXXXXXXXXX","XXXXXXXXXXX","XXXXXXXXXXX",".XXXXXXXXX.","..XXXXXXX..","...XXXXX...","....XXX....",".....X....."];
    const PO=["...CCC...","...CCC...","...GGG...","..GGGGG..",".GGLLLGG.","GGLLLLLGG","GGLWLLLGG","GGLLLLLGG","GGLLLLLGG",".GGLLLGG.","..GGGGG.."];
    const XS=[4,28,52,76,100];
    P('vies','Cœurs de vie','JEU VIDÉO',
      "Cinq grands cœurs pixelisés : quatre coups les vident un par un dans un éclair rouge, le dernier bat seul et la dalle rougit ; une potion arrive, se vide, et les remplit tous à nouveau en cascade.",
      'Cœurs échelle 2 + coups + potion',C,
      [['#ff2846','Rouge'],['#50ff8c','Soin'],['#302030','Vide']],
      function(b,t){
        const p=t%C, f25=Math.floor(p*25);
        const hitT=[.9,1.6,2.3,3.0], healT=5.0, last=p>=3.6&&p<5;
        clear(b,10,6,16);
        for(let k=0;k<20;k++) addPx(b,rnd(k,1)*W,rnd(k,2)*H,255,255,255,.15);
        let sh=0; for(const h of hitT) if(p>=h&&p<h+.25) sh=(rnd(f25,3)-.5)*4*(1-(p-h)/.25);
        for(let i=0;i<5;i++){
          const out=i>=1?hitT[4-i]:null;            // le 5e cœur part en premier, le 1er reste
          const dead=out!=null&&p>=out&&p<healT+(i)*.25, heal=p>=healT+i*.25;
          const full=heal||!dead;
          const beat=(i===0&&last)?1+.1*Math.max(0,Math.sin(p*7)):1;
          const y=24+(full?0:0)+ (i===0&&last?-Math.abs(Math.sin(p*7))*2:0);
          const pal=full?{X:[235,30,60],H:[255,160,176]}:{X:[44,28,48],H:[60,40,64]};
          sprite(b,HR,XS[i]+(sh||0),y,pal,1,2);
          if(out!=null&&p>=out&&p<out+.3){ const a=1-(p-out)/.3; glow(b,XS[i]+11,34,14,[255,40,60],.8*a); for(let m=0;m<6;m++){ const an=m/6*TAU; disc(b,XS[i]+11+Math.cos(an)*(p-out)*60,34+Math.sin(an)*(p-out)*60,2,[255,60,80],a); } }
          if(heal&&p<healT+i*.25+.5){ const a=1-(p-healT-i*.25)/.5; glow(b,XS[i]+11,34,14,[80,255,140],.9*a); for(let m=0;m<4;m++) star(b,XS[i]+5+m*5,26-(1-a)*10,2,.8,4,0,[220,255,230],a,true); }
        }
        if(last) { vig(b,-1.4*(.5+.5*Math.sin(p*7))); }
        if(p>=healT-.6&&p<healT+1.4){ const q=(p-(healT-.6))/2, px0=lerp(140,-20,0); const x=lerp(110,60,easeOut(clamp((p-(healT-.6))/.6,0,1))), yy=lerp(60,6,easeOut(clamp((p-(healT-.6))/.6,0,1)))+(p>healT-.1?-easeIn((p-healT+.1)/1.2)*30:0);
          if(p<healT+1.2) sprite(b,PO,x-9,yy,{C:[180,120,60],G:[170,200,230],L:[80,255,140],W:[230,255,240]},1-clamp((p-healT-.8)/.4,0,1),2); }
        text7(b,'HP',4,2,[255,255,255],{a:.0});
        voile(b,fenetre(p,0,C,.2));
      });
  }

  /* 28 ── K.O. ── */
  {
    const KS=Math.floor(104/(vtextW('K.O.',10)/10));
    P('ko','K.O.','JEU VIDÉO',
      "« K.O. » s'écrase à l'écran, énorme : secousse brutale, éclair blanc, lignes d'impact et étincelles ; les lettres passent du jaune au rouge pendant que « ROUND 1 » s'efface.",
      'Texte géant + impact + étincelles',4,
      [['#ffdc28','Jaune'],['#ff2814','Rouge'],['#ffffff','Éclair']],
      function(b,t){
        const C=4, p=t%C, q=clamp((p-.5)/.18,0,1), hit=p>=.68, hq=hit?p-.68:0;
        const shk=hit&&hq<.6?Math.exp(-hq*6):0, ox=(rnd(Math.floor(p*40),1)-.5)*8*shk, oy=(rnd(Math.floor(p*40),2)-.5)*8*shk;
        bgv(b,[24,4,6],[6,2,4]);
        if(hit) for(let k=0;k<30;k++){ const a=k/30*TAU, r0=20+hq*10, r1=60+hq*50; line(b,64+Math.cos(a)*r0,32+Math.sin(a)*r0*.7,64+Math.cos(a)*r1,32+Math.sin(a)*r1*.7,1.2,[255,200,80],Math.max(0,1-hq*1.4)*.8,true); }
        const S=KS*(p<.68?(4-3*easeIn(q)):1+.06*Math.exp(-hq*8)), w=vtextW('K.O.',S);
        const heat=clamp((p-.9)/2,0,1), col=mix([255,220,40],[255,40,20],heat);
        if(p>=.5){ const a=clamp((p-.5)/.1,0,1);
          vtext(b,'K.O.',64-w/2+ox+3,32-S/2+oy+3,S,[40,4,4],{th:S*.3,a});
          vtext(b,'K.O.',64-w/2+ox,32-S/2+oy,S,col,{th:S*.28,a});
          vtext(b,'K.O.',64-w/2+ox,32-S/2+oy,S,[255,255,220],{th:S*.08,a:.6*a}); }
        if(p<.6){ centre(b,'ROUND 1',26,10,[255,255,255],{th:1.8,a:1-p/.6*.0}); }
        flashAll(b,hit&&hq<.1?1-hq/.1:0,[255,255,255]);
        if(hit) for(let k=0;k<26;k++){ const a=rnd(k,5)*TAU, v=40+rnd(k,6)*90; disc(b,64+Math.cos(a)*v*hq,32+Math.sin(a)*v*hq+hq*hq*30,1.4,[255,230,120],Math.max(0,1-hq*1.1),true); }
        voile(b,1-clamp((p-3.7)/.3,0,1));
        bloom(b,.35,2,120);
      });
  }

  /* 29 ── 1UP ── */
  P('oneup','1UP','JEU VIDÉO',
    "Le champignon vert à pois blancs jaillit d'un bond, fait claquer un bruit de pièce visuel et « 1UP » monte en vert avec un petit rebond, entouré d'étincelles : une vie de plus.",
    'Champignon + texte qui monte + étincelles',3,
    [['#3cf050','Vert'],['#ffffff','Pois'],['#001000','Fond']],
    function(b,t){
      const C=3, p=t%C;
      bgv(b,[0,18,4],[0,4,0]);
      const jq=clamp(p/.5,0,1), jy=40-Math.sin(jq*Math.PI)*26+(p>.5?0:0)+Math.abs(Math.sin(clamp((p-.5)/1,0,1)*Math.PI*2))*(p>.5&&p<1.5?-6:0);
      const x=34, y=jy;
      const sq=1;
      ellipse(b,x,y,19,15,[60,230,80]); rect(b,x-19,y,38,4,[0,0,0],0);
      poly(b,[x-15,y,x+15,y,x+11,y+22,x-11,y+22],[240,225,190]);
      rect(b,x-14,y-1,28,3,[240,225,190]);
      ellipse(b,x,y-2,19,14,[56,222,76]);
      disc(b,x-9,y-6,5,[255,255,255]); disc(b,x+9,y-6,5,[255,255,255]); disc(b,x,y-12,4,[255,255,255]);
      rect(b,x-6,y+8,3,7,[10,10,10]); rect(b,x+3,y+8,3,7,[10,10,10]);
      line(b,x-17,y+3,x+17,y+3,1.2,[20,120,30],.6);
      const rise=easeOut(clamp((p-.6)/1.0,0,1)), bob=Math.abs(Math.sin(clamp((p-.9)/.8,0,1)*Math.PI*1.5))*5*(p<2?1:0);
      const a=p>2.4?1-(p-2.4)/.6:1;
      if(p>=.6){ const S=22, ty=lerp(46,14,rise)-bob;
        glowText(b,'1UP',70,ty,S,[130,255,140],[60,255,80],{th:S*.22,a});
        vtext(b,'1UP',70,ty,S,[230,255,230],{th:S*.06,a:.7*a}); }
      for(let k=0;k<14;k++){ const ph=(cyc(p,C,1.5)+rnd(k,1))%1, sx=70+rnd(k,2)*54, sy=56-ph*50; star(b,sx,sy,2.4*Math.sin(ph*Math.PI)+.01,.8,4,0,[190,255,200],.9*a,true); }
      bloom(b,.3,2,110);
    });

  /* 30 ── Coffre légendaire ── */
  P('butin','Coffre légendaire','JEU VIDÉO',
    "Le coffre en bois cerclé d'or s'ouvre sur un faisceau orange légendaire qui jaillit vers le ciel avec des rayons ; les pièces d'or retombent en pluie en tournant sur elles-mêmes.",
    'Coffre vectoriel + faisceau + pluie de pièces',5,
    [['#a05a14','Bois'],['#e6b428','Or'],['#ff8c14','Légendaire']],
    function(b,t){
      const C=5, p=t%C;
      bgv(b,[22,12,6],[6,3,2]);
      const op=easeOut(clamp((p-.8)/.5,0,1))*(1-easeIn(clamp((p-4.3)/.6,0,1)));
      const cx=64, cy=46;
      if(op>0){
        poly(b,[cx-26,cy-6,cx-8,-4,cx+8,-4,cx+26,cy-6],[255,140,20],.35*op,true);
        poly(b,[cx-14,cy-6,cx-3,-4,cx+3,-4,cx+14,cy-6],[255,220,120],.5*op,true);
        for(let k=0;k<12;k++){ const a=-Math.PI/2+(k-5.5)*.22+Math.sin(p/C*TAU)*.03; poly(b,[cx,cy-8,cx+Math.cos(a-.03)*100,cy-8+Math.sin(a-.03)*100,cx+Math.cos(a+.03)*100,cy-8+Math.sin(a+.03)*100],[255,170,40],.12*op,true); }
        glow(b,cx,cy-8,22,[255,150,30],.9*op);
      }
      // coffre
      rrect(b,cx-24,cy,48,16,2,(x,y)=>mix([170,100,36],[90,48,14],clamp((y-cy)/16,0,1)));
      for(const x of [cx-18,cx+14]) rect(b,x,cy,4,16,[230,180,40]);
      rect(b,cx-24,cy,48,2,[230,180,40]); rect(b,cx-24,cy+14,48,2,[200,150,30]);
      for(const k of [-20,20]) rect(b,cx+k-1,cy+5,2,2,[255,240,160]);
      const lift=op>0?op:0;
      const ly=cy-10-lift*10, tilt=lift*12;
      poly(b,[cx-24,cy,cx-22,ly+4,cx+22,ly+4-tilt*0,cx+24,cy],(x,y)=>mix([190,112,40],[120,64,20],clamp((y-ly)/14,0,1)));
      poly(b,[cx-24,cy,cx-22,ly+4,cx+22,ly+4,cx+24,cy],[0,0,0],0);
      for(const x of [cx-18,cx+14]) poly(b,[x,cy,x+.5,ly+4,x+4,ly+4,x+4,cy],[230,180,40]);
      rect(b,cx-8,cy-1,16,6,[230,180,40],1-lift); disc(b,cx,cy+3,2,[60,30,10],1-lift);
      if(op>0) { glow(b,cx,cy,14,[255,220,120],.7*op); }
      // pieces
      for(let k=0;k<34;k++){ const ph=((p/C*Math.ceil(1+k%2))+rnd(k,1))%1; const t0=.2+rnd(k,2)*.5; const x=cx-34+rnd(k,3)*68, y=-6+ph*66; const sx=Math.abs(Math.cos(ph*14+k)); if(p>.9&&p<4.6) { ellipse(b,x,y,Math.max(.6,3*sx),3,[240,190,40]); ellipse(b,x,y,Math.max(.3,1.6*sx),1.6,[255,240,150]); } }
      bloom(b,.35,2,120);
    });

  /* 31 ── Combat de boss ── */
  P('boss','Combat de boss','JEU VIDÉO',
    "Bandes de danger jaunes et noires qui défilent en haut et en bas, « WARNING » rouge qui clignote sous la sirène, puis « BOSS » en géant dans un écran qui tremble.",
    'Bandes de danger + alerte + texte géant',5,
    [['#ffd200','Danger'],['#ff1e1e','Alerte'],['#140000','Fond']],
    function(b,t){
      const C=5, p=t%C, f25=Math.floor(p*25), warn=p<2.6;
      const shk=!warn?Math.exp(-(p-2.6)*3)*5+1:0, ox=(rnd(f25,1)-.5)*shk, oy=(rnd(f25,2)-.5)*shk;
      const bl=Math.floor(p*4)%2===0;
      fill(b,(x,y)=>warn?[bl?60:24,2,4]:[40+14*Math.sin(p*20),2,4]);
      const off=cyc(p,C,1)*16*4;
      const band=(y0,dir)=>{ for(let y=y0;y<y0+10;y++) for(let x=0;x<W;x++){ const u=((x+(dir>0?1:-1)*off+y*1.0)%16+16)%16; const c=u<8?[255,210,0]:[18,18,18]; const i=(y*W+x)*3; b[i]=c[0]; b[i+1]=c[1]; b[i+2]=c[2]; } };
      band(0,1); band(54,-1);
      if(warn){
        const s='WARNING', S=16, w=vtextW(s,S), a=bl?1:.25;
        glowText(b,s,64-w/2,24,S,[255,40,40],[255,30,30],{th:S*.2,a});
        poly(b,[64,13,70,25,58,25],[255,210,0],.0);
        const sx=cyc(p,C,1.2)*200-40; poly(b,[sx,12,sx+30,12,sx+10,52,sx-20,52],[255,40,40],.08,true);
        glow(b,10,32,16,[255,30,30],bl?.8:.2); glow(b,118,32,16,[255,30,30],bl?.8:.2);
      } else {
        const q=p-2.6, S=30*easeOut(q/.2)+1, s='BOSS', w=vtextW(s,S);
        vtext(b,s,64-w/2+ox+3,32-S/2+oy+3,S,[40,0,0],{th:S*.3});
        vtext(b,s,64-w/2+ox,32-S/2+oy,S,(x,y)=>mix([255,230,80],[255,40,20],clamp((y-(32-S/2))/S,0,1)),{th:S*.28});
        vtext(b,s,64-w/2+ox,32-S/2+oy,S,[255,255,255],{th:S*.06,a:.5});
        flashAll(b,q<.12?.5*(1-q/.12):0,[255,255,255]);
      }
      voile(b,fenetre(p,0,C,.15));
      bloom(b,.3,2,120);
    });

  /* 32 ── Ping ── */
  {
    const val=i=>{ i=((i%32)+32)%32; const base=22+rnd(i,1)*18; return base+(rnd(i,5)>.88?60+rnd(i,6)*70:0)+(i>=12&&i<=15?30:0); };
    const col=v=>v<60?[40,230,90]:v<100?[255,200,0]:[255,50,40];
    P('ping','Ping','JEU VIDÉO',
      "La latence en direct : la valeur en millisecondes en grand à gauche avec l'icône de signal, l'historique en barres qui défile à droite, vert, jaune ou rouge selon le lag.",
      'Valeur + signal + histogramme défilant',8,
      [['#28e65a','Bon'],['#ffc800','Moyen'],['#ff3228','Lag']],
      function(b,t){
        const C=8, p=t%C, s0=Math.floor(p*4);
        bgv(b,[8,10,20],[4,5,12]);
        const v=Math.round(val(s0)), c=col(v), s=String(v), S=22, w=vtextW(s,S);
        vtext(b,s,6,16,S,c,{th:S*.3,a:.15,add:true}); vtext(b,s,6,16,S,[c[0],c[1],c[2]],{th:S*.18});
        text7(b,'MS',8+w,31,[150,160,190]);
        text3(b,'PING',6,5,[120,134,170]);
        for(let k=0;k<4;k++){ const on=v<60?k<4:v<100?k<3:k<1; rect(b,6+k*5,52-k*3,3,6+k*3,on?c:[40,46,66]); }
        rect(b,62,6,1,52,[40,46,70]);
        const bx=66, N=24;
        for(let g=0;g<4;g++) line(b,64,12+g*14,126,12+g*14,.5,[30,36,58],.8);
        for(let i=0;i<N;i++){ const idx=s0-(N-1)+i, vv=val(idx), h=clamp(vv/160*44,2,46), cc=col(vv); rect(b,bx+i*2.5+(1-(p*4%1))*0,62-h,2,h,cc,.85); rect(b,bx+i*2.5,62-h,2,1,[255,255,255],.35); }
        bloom(b,.2,2,140);
      });
  }

  /* 33 ── Clavier RVB ── */
  {
    const ROWS=[[13,0],[12,2],[12,3],[11,4]], KEYS=[];
    ROWS.forEach(([n,off],r)=>{ for(let c=0;c<n;c++) KEYS.push([6+off*3+c*9.2,6+r*10.5,8,8]); });
    KEYS.push([6+9.2*3,6+4*10.5,48,8]);
    const EV=Array.from({length:7},(_,i)=>({t:.2+i*.52+rnd(i,1)*.2,k:Math.floor(rnd(i,2)*KEYS.length)}));
    P('clavier','Clavier RVB','JEU VIDÉO',
      "Un clavier gamer vu de dessus : une vague arc-en-ciel parcourt toutes les touches rétroéclairées, et chaque frappe déclenche une onde blanche qui s'étend de touche en touche.",
      'Touches rétroéclairées + vague + ondes de frappe',4,
      [['#ff3c3c','Rouge'],['#3cff78','Vert'],['#3c78ff','Bleu']],
      function(b,t){
        const C=4, p=t%C, ph=p/C;
        clear(b,4,4,8);
        rrect(b,2,2,W-4,H-4,4,[12,14,24]);
        for(const [kx,ky,kw,kh] of KEYS){
          const cxk=kx+kw/2, cyk=ky+kh/2;
          let l=0; for(const e of EV){ const age=((p-e.t)%C+C)%C; if(age<1){ const [ex,ey,ew,eh]=KEYS[e.k]; const d=Math.hypot(cxk-ex-ew/2,cyk-ey-eh/2), r=age*70; l+=Math.max(0,1-Math.abs(d-r)/9)*(1-age); } }
          l=clamp(l,0,1.4);
          const c=hsv(((kx/W)*1.2+ph)%1,.95,.55+.4*Math.sin(kx*.05+ph*TAU)*0+.35);
          rrect(b,kx,ky,kw,kh,1.8,[c[0]*.45+255*l*.7,c[1]*.45+255*l*.7,c[2]*.45+255*l*.7]);
          rrect(b,kx+1,ky+1,kw-2,kh-2,1.4,[c[0]*.2,c[1]*.2,c[2]*.2],.85);
          glow(b,cxk,cyk,5,c,.12+.4*l);
        }
        for(let x=0;x<W;x++){ const c=hsv((x/W+ph)%1,1,1); addPx(b,x,H-3,c[0],c[1],c[2],.6); addPx(b,x,2,c[0],c[1],c[2],.6); }
        bloom(b,.35,2,60);
      });
  }

  /* 34 ── ACE ── */
  P('ace','ACE','JEU VIDÉO',
    "Cinq crânes s'allument un à un dans un rouge incandescent, un par élimination, puis « ACE » éclate en or avec ses rayons : toute l'équipe adverse est tombée.",
    'Crânes vectoriels + rayons + titre doré',6,
    [['#ff2828','Rouge'],['#ffc828','Or'],['#140a00','Fond']],
    function(b,t){
      const C=6, p=t%C;
      bgv(b,[16,6,6],[4,2,2]);
      const ace=p>=3.6, q=ace?p-3.6:0;
      for(let i=0;i<5;i++){
        const on=clamp((p-.4-i*.6)/.2,0,1), cx=12+i*26, cy=ace?46:36, s=1;
        const ink=mix([60,60,70],[255,70,50],on);
        if(on>0) glow(b,cx,cy,18,[255,40,30],.5*on*(ace?.6:1));
        ellipse(b,cx,cy-3,10,9,ink); rrect(b,cx-6,cy+4,12,7,2,ink);
        disc(b,cx-4,cy-2,2.8,[10,4,4]); disc(b,cx+4,cy-2,2.8,[10,4,4]);
        poly(b,[cx,cy+2,cx-1.6,cy+5,cx+1.6,cy+5],[10,4,4]);
        for(let k=-2;k<=2;k++) line(b,cx+k*2.2,cy+7,cx+k*2.2,cy+10,.8,[10,4,4],.8);
        if(on>0&&on<1) flashAll(b,.05,[255,60,40]);
        if(on>=1&&p<.4+i*.6+.5) glow(b,cx,cy,22,[255,80,40],.6*(1-(p-.6-i*.6)/.5));
      }
      if(ace){
        const S=24*easeOut(q/.3)+.01, w=vtextW('ACE',S);
        for(let k=0;k<16;k++){ const a=k/16*TAU+q*.4; poly(b,[64,22,64+Math.cos(a-.06)*100,22+Math.sin(a-.06)*100,64+Math.cos(a+.06)*100,22+Math.sin(a+.06)*100],[255,200,40],.12*Math.min(1,q*3),true); }
        glowText(b,'ACE',64-w/2,10,S,[255,236,150],[255,190,40],{th:S*.22});
        vtext(b,'ACE',64-w/2,10,S,[255,255,255],{th:S*.05,a:.6});
        flashAll(b,Math.max(0,.5-q*2),[255,230,160]);
        for(let k=0;k<30;k++){ const a=rnd(k,3)*TAU, v=30+rnd(k,4)*80; disc(b,64+Math.cos(a)*v*q,22+Math.sin(a)*v*q*.7+q*q*20,1.2,[255,210,80],Math.max(0,1-q*.6),true); }
      }
      voile(b,1-clamp((p-5.6)/.4,0,1));
      bloom(b,.35,2,110);
    });
})();

/* ═════ MANGA & ANIME — 12 animations ═════
   Realise par domo-lab31 - Kenny3231
   Yeux d'anime detailles, sharingan, kamehameha, rasengan, lignes de vitesse,
   chakra a neuf queues, pavillon pirate, ailes, scouter, sakura. */
(()=>{
  const flashAll=(b,k,col)=>{ if(k>.01) for(let i=0;i<b.length;i+=3){ b[i]+=col[0]*k; b[i+1]+=col[1]*k; b[i+2]+=col[2]*k; } };
  const cov=(dx,dy,rx,ry)=>clamp((1-Math.hypot(dx/rx,dy/ry))*Math.min(rx,ry)+.5,0,1);
  const mixTo=(c,d,k)=>[c[0]+(d[0]-c[0])*k,c[1]+(d[1]-c[1])*k,c[2]+(d[2]-c[2])*k];

  /* Oeil en amande : col(dx,dy) donne la couleur, blink 0..1 ferme la paupiere. */
  function oeil(b,cx,cy,rx,ry,blink,col){
    const X0=Math.max(0,Math.floor(cx-rx-1)), X1=Math.min(W-1,Math.ceil(cx+rx+1)), Y0=Math.max(0,Math.floor(cy-ry-3)), Y1=Math.min(H-1,Math.ceil(cy+ry+3));
    for(let y=Y0;y<=Y1;y++) for(let x=X0;x<=X1;x++){
      const u=(x-cx)/rx; if(u<-1||u>1) continue;
      const base=Math.pow(1-u*u,.85), dy=y-cy, hh=(dy<0?ry:ry*.82)*base*(1-blink);
      const k=clamp(hh-Math.abs(dy)+.5,0,1); if(k<=0) continue;
      const c=col(x-cx,dy); setPx(b,x,y,c[0],c[1],c[2],k);
    }
  }
  function lash(b,cx,cy,rx,ry,blink,w,sg){
    const pts=[]; for(let i=0;i<=20;i++){ const u=-1+i/10; pts.push(cx+u*rx,cy-ry*Math.pow(1-u*u,.85)*(1-blink)); }
    polyline(b,pts,w,[18,12,26]);
    line(b,cx+sg*rx,cy-ry*.1,cx+sg*(rx+6),cy-ry*.5,w*.7,[18,12,26]);
    line(b,cx+sg*rx*.8,cy-ry*.55,cx+sg*(rx+3),cy-ry*.95,w*.6,[18,12,26]);
  }
  const SCR=[(x,y)=>{ },0];

  /* 1 ── Yeux manga ── */
  {
    const C=6.4;
    P('manga','Yeux manga','ANIME EYES',
      "Deux grands yeux d'anime détaillés : sclère ombrée, iris dégradé qui change de teinte au fil du cycle, pupille, double éclat, cils épais, regard qui balaye et clignement, sur un fond à trame de points.",
      'Yeux procéduraux + iris qui change de teinte + clignement',C,
      [['#eef2ff','Sclère'],['#3c8cff','Iris'],['#ffffff','Éclat']],
      function(b,t){
        const p=t%C, ph=p/C;
        fill(b,(x,y)=>{ const g=y/H; const base=mix([255,214,232],[190,214,255],g); const dx=(x%4)-1.5, dy=(y%4)-1.5; const r=1.6*(1-g)*(1-Math.abs(x-64)/80); const d=dx*dx+dy*dy<r*r?.12:0; return [base[0]*(1-d),base[1]*(1-d*.8),base[2]]; });
        const blink=fenetre(p,3.0,3.5,.1)+fenetre(p,3.7,4.0,.08);
        const bl=clamp(blink,0,1);
        const lx=Math.sin(ph*TAU)*5, ly=Math.sin(ph*TAU*2)*1.6;
        const hue=ph;
        for(const sg of [-1,1]){
          const cx=64+sg*32, cy=34, rx=26, ry=22;
          const ix=lx*.9+sg*0, iy=ly+1, R=15;
          oeil(b,cx,cy,rx,ry,bl,(dx,dy)=>{
            const d=Math.hypot(dx-ix,dy-iy);
            if(d<R+.6){
              const k=clamp(R+.6-d,0,1);
              let c;
              if(d<6) c=[10,8,22];
              else { const tt=(d-6)/(R-6); const hh=hue+tt*.08; c=hsv(hh,.8,.55+.45*(1-tt)*(1+(dy-iy)/R*.3)); if(tt>.8) c=mixTo(c,[10,8,28],(tt-.8)*3); }
              const hl=Math.hypot(dx-ix+5.2,dy-iy+5.4), h2=Math.hypot(dx-ix-5,dy-iy-5.4);
              const kk=clamp(4.3-hl,0,1), k2=clamp(2-h2,0,1)*.8;
              c=mixTo(c,[255,255,255],Math.max(kk,k2));
              const sc=[245,247,255]; return mixTo(sc,c,k);
            }
            const sh=clamp(1+dy/ry*.12-.05,.82,1)*(dy<-ry*.5?.9:1);
            return [245*sh,247*sh,255*sh];
          });
          lash(b,cx,cy,rx,ry,bl,3.4,sg);
          line(b,cx-sg*14,cy-ry-7,cx+sg*18,cy-ry-10+sg*-2,1.8,[110,70,90],.8);
        }
        const sp=Math.exp(-Math.pow(cyc(p,C,3.2)-.5,2)*50);
        star(b,96,10,6*sp+.01,1.4,4,0,[255,255,255],sp,true); star(b,30,56,4*sp+.01,1,4,0,[255,255,255],sp,true);
        bloom(b,.2,2,200);
      });
  }

  /* 2 ── Sharingan ── */
  {
    const C=6;
    const tomoe=(b,cx,cy,r,a,s)=>{ const hx=cx+Math.cos(a)*r, hy=cy+Math.sin(a)*r;
      for(let k=0;k<10;k++){ const aa=a-k*.1; const x=cx+Math.cos(aa)*r*(1-k*.003), y=cy+Math.sin(aa)*r*(1-k*.003); disc(b,x,y,s*(1-k*.075)+.4,[8,0,4]); }
      disc(b,hx,hy,s,[8,0,4]); };
    P('sharingan','Sharingan','ANIME',
      "L'œil rouge occupe tout le centre de la dalle : l'iris écarlate se contracte par à-coups, trois tomoe noirs tournent autour de la pupille et un liseré lumineux souligne l'œil sous une aura sombre.",
      'Œil vectoriel + tomoe rotatifs + pulsation',C,
      [['#e00020','Rouge'],['#000000','Tomoe'],['#ff6a7a','Reflet']],
      function(b,t){
        const p=t%C, ph=p/C;
        fill(b,(x,y)=>{ const d=Math.hypot((x-64)*.6,y-32); return [10+20*Math.exp(-d*d/900),2,4+6*Math.exp(-d*d/900)]; });
        const pulse=Math.pow(Math.abs(Math.sin(ph*TAU*2)),6);
        const R=26-3*pulse, pr=4+4*pulse, rot=ph*TAU*2;
        const cx=64, cy=32;
        glow(b,cx,cy,34,[255,0,30],.35+.2*pulse);
        oeil(b,cx,cy,58,29,0,(dx,dy)=>{
          const d=Math.hypot(dx,dy);
          if(d<R+.6){ const k=clamp(R+.6-d,0,1); let c;
            if(d<pr) c=[6,0,2]; else { const tt=(d-pr)/(R-pr); c=mix([255,70,70],[170,0,20],clamp(tt*1.1,0,1)); if(tt>.9) c=mixTo(c,[60,0,8],(tt-.9)*8); }
            if(Math.abs(d-15)<.8) c=[10,0,4];
            const sh=Math.hypot(dx+9,dy+9); c=mixTo(c,[255,190,190],clamp(2.8-sh,0,1)*.7);
            return mixTo([235,225,230],c,k); }
          const v=clamp(1-Math.abs(dy)/29*.4,.5,1); return [240*v,228*v,232*v];
        });
        lash(b,cx,cy,58,29,0,3.4,1); lash(b,cx,cy,58,29,0,0,-1);
        ring(b,cx,cy,R,.8,[40,0,6],.9);
        for(let i=0;i<3;i++) tomoe(b,cx,cy,15,rot+i*TAU/3,3.8);
        disc(b,cx,cy,pr,[4,0,2]);
        // reflets
        disc(b,cx-8,cy-9,2.4,[255,255,255],.85); disc(b,cx+9,cy+7,1.2,[255,255,255],.6);
        bloom(b,.3,2,110);
      });
  }

  /* 3 ── Kamehameha ── */
  {
    const C=6, SYL=[['KA',.3],['ME',.8],['HA',1.3],['ME',1.8],['HA!!',2.3]];
    P('kamehameha','Kamehameha','ANIME',
      "Le guerrier se campe, l'énergie bleue converge entre ses paumes en une sphère qui enfle au rythme de « KA-ME-HA-ME-HA », puis le rayon colossal traverse la dalle avec son onde de choc.",
      'Charge + particules + rayon plein écran',C,
      [['#7fdcff','Énergie'],['#0080ff','Rayon'],['#ffffff','Cœur']],
      function(b,t){
        const p=t%C, f25=Math.floor(p*25+1e-4);
        vgrad(b,[6,10,34],[2,4,14]);
        rect(b,0,52,W,12,[18,14,26]);
        for(let k=0;k<20;k++) rect(b,rnd(k,1)*W,52+rnd(k,2)*10,6+rnd(k,3)*10,2,[34,28,46],.8);
        const fire=p>=2.6&&p<4.6, ch=p<2.6?easeIn(p/2.6):1;
        const bx=34, by=36, br=p<2.6?3+11*ch:p<4.6?14+3*Math.sin(p*30):Math.max(0,14*(1-(p-4.6)/.5));
        // guerrier
        const sk=[255,205,150];
        line(b,12,38,bx-3,by+1,5.4,[240,120,20]); line(b,12,42,bx-3,by+3,5.4,[220,100,16]);
        poly(b,[2,32,8,28,16,32,18,56,0,56],[240,120,20]); poly(b,[6,50,14,50,16,56,4,56],[40,60,160]);
        ellipse(b,10,22,5.6,6.4,sk);
        poly(b,[3,19,2,10,6,15,7,5,11,13,14,6,16,16,17,20,12,17,8,20],[10,10,18]);
        rect(b,7.5,22,2,1.2,[10,10,18]); rect(b,12,22,2,1.2,[10,10,18]);
        disc(b,bx-4,by,2.8,sk); disc(b,bx-4,by+3,2.8,sk);
        // charge
        if(br>.2){
          glow(b,bx+2,by+1.5,br*1.4+4,[90,190,255],.8*(fire?1.2:ch));
          disc(b,bx+2,by+1.5,br,[150,230,255],1,true); disc(b,bx+2,by+1.5,br*.6,[255,255,255],1,true);
          if(!fire&&p<2.6) for(let k=0;k<18;k++){ const q=(cyc(p,C,.5)+k/18)%1, a=k*2.4+k, r=(1-q)*40; disc(b,bx+2+Math.cos(a)*r*1.3,by+1.5+Math.sin(a)*r*.7,1,[170,230,255],q*.9,true); }
        }
        if(fire){
          const q=p-2.6, ln=clamp(q/.35,0,1)*100, fl=.9+.1*rnd(f25,3), f=fenetre(p,2.6,4.6,.3);
          const bx2=bx+2;
          for(const [hh,col,a] of [[18,[30,110,255],.5],[12,[100,200,255],.7],[6,[220,248,255],1]]){
            poly(b,[bx2,by+1.5-hh*.4,bx2+ln,by+1.5-hh,bx2+ln+6,by+1.5,bx2+ln,by+1.5+hh,bx2,by+1.5+hh*.4],col,a*f*fl,true);
          }
          for(let k=0;k<14;k++){ const y=by+1.5+(rnd(f25,k)-.5)*30, x=bx2+10+((rnd(f25,k+20)*90+q*80)%90); line(b,x,y,x+10,y,1,[255,255,255],.6*f,true); }
          if(ln>=99) { ring(b,bx2+100,by+1.5,(q-.35)*30,2,[200,240,255],.5*f,true); }
          for(let k=0;k<10;k++){ const x=bx2+70+rnd(k,5)*50, hh=(rnd(k,6)*10+q*30)%24; rect(b,x,52-hh*.4,3,2,[60,50,80],.8); }
          flashAll(b,q<.2?.35*(1-q/.2):0,[150,220,255]);
        }
        let n=0; for(const [s,tt] of SYL) if(p>=tt&&p<4.4){ const S=s==='HA!!'?11:8; vtext(b,s,4+n*0+SYL.indexOf(SYL.find(x=>x[0]===s&&x[1]===tt))*0,4,S,[255,236,120],{th:1.6,a:0}); n++; }
        let xx=4; for(let i=0;i<SYL.length;i++){ const [s,tt]=SYL[i]; if(p<tt||p>4.4) continue; const S=i===4?12:9; const a=clamp((p-tt)*6,0,1); vtext(b,s,xx,i===4?3:5,S,[255,236,120],{th:S*.2,a}); xx+=vtextW(s,S)+3; }
        voile(b,fenetre(p,0,C,.15));
        bloom(b,.4,2,110);
      });
  }

  /* 4 ── Lignes de vitesse ── */
  {
    const C=5, NL=90;
    const L=Array.from({length:NL},(_,i)=>({a:rnd(i,1)*TAU,off:rnd(i,2),len:12+rnd(i,3)*34,w:.5+rnd(i,4)*1.6,sp:1+Math.floor(rnd(i,5)*3)}));
    const BURST=(()=>{ const r=[]; for(let i=0;i<28;i++){ const a=i/28*TAU, R=i%2?15:30+((i*7)%5)*3; r.push(Math.cos(a)*R*1.6,Math.sin(a)*R*.95); } return r; })();
    P('speedlines','Lignes de vitesse','MANGA',
      "Des lignes d'action convergent vers le centre à toute vitesse sur un fond d'encre, un impact jaune éclate en étoile dentelée avec son « DON! » de manga, puis les lignes repartent.",
      'Lignes radiales + impact en étoile + onomatopée',C,
      [['#ffffff','Lignes'],['#ffe14d','Impact'],['#101014','Fond']],
      function(b,t){
        const p=t%C, imp=p>=2.5&&p<3.5, q=imp?(p-2.5):0;
        const k=imp?0:1;
        fill(b,(x,y)=>{ const d=Math.hypot((x-64)*.7,y-32)/60; return imp?[255*(1-d*.4),225*(1-d*.5),70]:[10+10*d,10+10*d,24+14*d]; });
        if(!imp||q<.18) for(const l of L){
          const ph=((cyc(p,C,C/l.sp)*1+l.off)%1), R0=110*(1-ph)+10, c=Math.cos(l.a), s=Math.sin(l.a)*.62;
          const r1=R0, r2=R0+l.len*(imp?.5:1);
          const a=imp?1-q/.18:1;
          line(b,64+c*r1,32+s*r1,64+c*r2,32+s*r2,l.w,[255,255,255],.85*a,false);
        }
        if(imp){
          const sc=easeOut(q/.15)*(1-easeIn(clamp((q-.7)/.3,0,1)));
          poly(b,tf(BURST,64,32,sc*1.1),[255,250,200]); poly(b,tf(BURST,64,32,sc*.85),[255,225,70]);
          const S=24*sc, w=vtextW('DON!',S); if(S>1){ vtext(b,'DON!',64-w/2+2,32-S/2+2,S,[30,10,10],{th:S*.3,slant:.18}); vtext(b,'DON!',64-w/2,32-S/2,S,[255,40,40],{th:S*.26,slant:.18}); vtext(b,'DON!',64-w/2,32-S/2,S,[255,255,255],{th:S*.07,slant:.18,a:.8}); }
          flashAll(b,Math.max(0,.6-q*3),[255,255,255]);
        } else { disc(b,64,32,10,[10,10,24],1); }
        bloom(b,.2,2,180);
      });
    function tf(pts,cx,cy,s){ const r=new Array(pts.length); for(let i=0;i<pts.length;i+=2){ r[i]=cx+pts[i]*s; r[i+1]=cy+pts[i+1]*s; } return r; }
  }

  /* 5 ── Montée de puissance ── */
  {
    const C=6;
    const FL=Array.from({length:18},(_,i)=>({x:64+(i-8.5)*6.5+(rnd(i,1)-.5)*3,w:3+rnd(i,2)*3,h:14+rnd(i,3)*18,ph:rnd(i,4),sp:1+Math.floor(rnd(i,5)*2)}));
    const SPK=[[-15,-2,-17,-17,-9,-8],[-9,-8,-9,-24,-3,-12],[-3,-12,1,-27,4,-12],[4,-12,10,-24,10,-8],[10,-8,18,-18,16,-2]];
    P('powerup','Montée de puissance','ANIME',
      "Le guerrier serre les poings : une aura dorée monte du sol en flammes et en particules, la terre se fend, des arcs électriques claquent et les cheveux se dressent jusqu'au flash de la transformation.",
      'Aura en flammes + arcs + secousse + flash',C,
      [['#ffcc00','Aura'],['#fff6c0','Éclat'],['#3a1d00','Fond']],
      function(b,t){
        const p=t%C, f25=Math.floor(p*25+1e-4);
        const pw=p<4.4?easeIn(p/4.4):1-easeOut((p-4.8)/1.2)*(p>4.8?1:0)*1+(p<4.8?0:0);
        const pk=p>=4.4&&p<4.8?1:0;
        const P1=p<4.4?easeIn(p/4.4):p<4.8?1:1-easeInOut((p-4.8)/1.2);
        const shk=P1*P1*3, ox=(rnd(f25,1)-.5)*shk, oy=(rnd(f25,2)-.5)*shk;
        fill(b,(x,y)=>{ const g=y/H; return [12+30*P1*(1-g),8+20*P1*(1-g),22+4*g]; });
        rect(b,0,54,W,10,[22,14,10]);
        // fissures
        for(let k=0;k<6;k++){ const a=Math.PI*(.05+k*.18), L=P1*(14+rnd(k,3)*22); line(b,64+ox,56+oy,64+ox+Math.cos(a)*L*(k<3?-1:1)*2,56+oy+Math.sin(a)*3,1.3,[255,190,60],P1*.8,true); }
        // aura
        for(const f of FL){ const ph=(cyc(p,C,C/f.sp)+f.ph)%1, hh=f.h*(.4+P1)*(1-ph*.4); const x=f.x+ox+Math.sin(ph*TAU*2+f.ph*9)*3, yb=60+oy;
          poly(b,[x-f.w,yb,x+Math.sin(ph*TAU)*3,yb-hh*1.9*P1-6,x+f.w,yb],[255,170+60*(1-ph),40+60*P1],.3+.5*P1,true); }
        glow(b,64+ox,36+oy,32+16*P1,[255,200,60],.2+.5*P1);
        // silhouette
        poly(b,[44+ox,64,46+ox,40+oy,56+ox,34+oy,72+ox,34+oy,82+ox,40+oy,84+ox,64],[30,22,44]);
        ellipse(b,64+ox,24+oy,10,11,[40,30,56]);
        const hair=mix([20,16,30],[255,220,60],clamp(P1*1.5,0,1));
        for(const s of SPK){ const up=1+P1*.5; poly(b,[64+ox+s[0],24+oy+s[1]*.6,64+ox+s[2],24+oy+s[3]*up*.9,64+ox+s[4],24+oy+s[5]*.6],hair); }
        disc(b,59+ox,25+oy,1.4,[255,255,255],P1,true); disc(b,69+ox,25+oy,1.4,[255,255,255],P1,true);
        // particules
        for(let k=0;k<70;k++){ const ph=(cyc(p,C,C/(1+k%3))+rnd(k,1))%1; disc(b,34+rnd(k,2)*60+Math.sin(ph*TAU+k)*3+ox,58-ph*(30+rnd(k,3)*34)+oy,1.2,[255,230,120],(1-ph)*P1,true); }
        // arcs
        if(P1>.35) for(let k=0;k<5;k++){ const a=rnd(f25,k)*TAU, r0=14+rnd(f25,k+9)*10; const x0=64+Math.cos(a)*r0*1.5, y0=34+Math.sin(a)*r0; const x1=x0+(rnd(f25,k+20)-.5)*24, y1=y0+(rnd(f25,k+30)-.5)*24; const mx=(x0+x1)/2+(rnd(f25,k+40)-.5)*8, my=(y0+y1)/2+(rnd(f25,k+50)-.5)*8; polyline(b,[x0,y0,mx,my,x1,y1],1,[230,250,255],P1,true); }
        flashAll(b,pk?.45+.2*Math.sin(p*60):0,[255,240,160]);
        bloom(b,.45,2,100);
      });
  }

  /* 6 ── Chibi rebondissant ── */
  {
    const C=6;
    const SK=[255,217,160], HR=[42,26,16], PK=[255,107,157];
    P('chibi','Chibi rebondissant','KAWAII',
      "Une petite tête chibi traverse la dalle en quatre bonds écrasés au sol : yeux étoilés, surprise, clin d'œil et sourire se succèdent, avec un nœud rose, des joues rouges et des étincelles dans son sillage.",
      'Personnage + squash & stretch + 4 expressions',C,
      [['#ffd9a0','Peau'],['#2a1a10','Cheveux'],['#ff6b9d','Rose']],
      function(b,t){
        const p=t%C, ph=p/C, hop=Math.floor(ph*4), hp=(ph*4)%1;
        vgrad(b,[255,214,232],[214,226,255]);
        for(let k=0;k<14;k++) disc(b,rnd(k,1)*W,rnd(k,2)*40,2+rnd(k,3)*4,[255,255,255],.3);
        rect(b,0,54,W,10,[190,230,190]); rect(b,0,54,W,1.4,[140,200,140]);
        const x=-22+ph*(W+44), h=Math.sin(hp*Math.PI), y=44-h*22;
        const near=hp<.1||hp>.9?1-Math.min(hp,1-hp)/.1:0;
        const sx=1+.18*near-.05*h, sy=1-.2*near+.08*h;
        ellipse(b,x,57,16*(1-h*.4),3.4*(1-h*.4),[60,110,60],.35);
        const R=16;
        const X=(v)=>x+v*sx, Y=(v)=>y+v*sy;
        // trainee
        for(let k=1;k<6;k++) star(b,x-k*12,y+4+Math.sin(k+p*3)*5,2.4,.8,4,0,[255,255,255],.7*(1-k/6)*(h>.2?1:.4),true);
        ellipse(b,x,y,R*sx*1.04,R*sy*1.04,HR);
        ellipse(b,x,y+1.5*sy,R*sx,R*sy*.96,SK);
        poly(b,[X(-16),Y(-2),X(-12),Y(-14),X(0),Y(-17),X(12),Y(-14),X(16),Y(-2),X(11),Y(-6),X(6),Y(-10),X(-2),Y(-5),X(-8),Y(-9)],HR);
        disc(b,X(13),Y(-12),4.4,PK); disc(b,X(8),Y(-14),3.6,PK); disc(b,X(11),Y(-12.4),1.6,[255,200,220]);
        for(const sg of [-1,1]) ellipse(b,X(sg*9),Y(5),3.4*sx,2*sy,[255,130,150],.55);
        const ex=hop%4;
        for(const sg of [-1,1]){
          const cx=X(sg*6.5), cy=Y(0.5);
          if(ex===0){ polyline(b,[cx-3.2,cy+1.4,cx,cy-2,cx+3.2,cy+1.4],1.8,HR); }
          else if(ex===1){ ellipse(b,cx,cy,3.4,4.2,HR); disc(b,cx-1,cy-1.4,1.3,[255,255,255]); disc(b,cx+1,cy+1.4,.8,[255,255,255]); }
          else if(ex===2){ star(b,cx,cy,4.6,1.6,4,0,[255,220,70]); star(b,cx,cy,2.4,.8,4,0,[255,255,255]); }
          else { if(sg<0) polyline(b,[cx-3.2,cy,cx+3.2,cy],1.8,HR); else { ellipse(b,cx,cy,3,3.6,HR); disc(b,cx-.8,cy-1.2,1.2,[255,255,255]); } }
        }
        if(ex===1) ellipse(b,X(0),Y(9),2,2.6,[170,60,70]);
        else if(ex===3){ polyline(b,[X(-3),Y(8),X(0),Y(10),X(3),Y(8)],1.4,[170,60,70]); }
        else { poly(b,[X(-3.4),Y(8),X(3.4),Y(8),X(0),Y(12)],[170,60,70]); }
        if(ex===1) { line(b,X(15),Y(-8),X(15),Y(-3),1.2,[110,190,255],.9); disc(b,X(15),Y(-1),1.2,[110,190,255],.9); }
        bloom(b,.15,2,220);
      });
  }

  /* 7 ── Rasengan ── */
  {
    const C=6;
    P('rasengan','Rasengan','ANIME',
      "La sphère d'énergie bleue tourbillonne et grossit dans la paume : spirale blanche à cœur, coque lumineuse aux anneaux contraires, vent et débris arrachés au sol.",
      'Sphère spiralée + anneaux + vent',C,
      [['#7fdcff','Énergie'],['#0066ff','Spirale'],['#001428','Fond']],
      function(b,t){
        const p=t%C, ph=p/C, R=8+14*(p<4?easeInOut(p/4):1)*(1-.0)+(p>=5?-6*easeIn((p-5)):0), rot=ph*TAU*3;
        const cx=64, cy=28;
        vgrad(b,[2,10,28],[0,4,12]);
        for(let k=0;k<26;k++){ const a=(k/26*TAU+rot*.3), q=(cyc(p,C,1.2)+rnd(k,1))%1, r=(1-q)*60+R; line(b,cx+Math.cos(a)*r*1.5,cy+Math.sin(a)*r*.8,cx+Math.cos(a+.25)*(r+7)*1.5,cy+Math.sin(a+.25)*(r+7)*.8,1,[150,220,255],q*.7,true); }
        glow(b,cx,cy,R*1.7,[40,140,255],.7);
        // main
        rrect(b,cx-14,50,28,16,6,[230,170,120]); for(let f=0;f<4;f++) rrect(b,cx-13+f*7,44-(f===1||f===2?2:0),6,12,3,[236,180,130]);
        disc(b,cx,cy,R,(x,y)=>{ const dx=x-cx, dy=y-cy, r=Math.hypot(dx,dy)/R, a=Math.atan2(dy,dx); const s=.5+.5*Math.sin(a*3+r*7-rot); const c=mix([0,80,255],[210,245,255],Math.pow(s,1.4)*(1-r*.3)); return [c[0]+40*(1-r)*(1-r),c[1]+40*(1-r)*(1-r),c[2]]; });
        arc(b,cx,cy,R+2,1,rot,rot+2.2,[190,240,255],.9,true); arc(b,cx,cy,R+2,1,rot+Math.PI,rot+Math.PI+2.2,[190,240,255],.9,true);
        arc(b,cx,cy,R*.55,.8,-rot*1.5,-rot*1.5+2.8,[255,255,255],.8,true);
        ring(b,cx,cy,R,.7,[210,245,255],.7,true);
        disc(b,cx,cy,R*.18,[255,255,255],1,true);
        for(let k=0;k<12;k++){ const a=rnd(k,3)*TAU, q=(cyc(p,C,1.5)+rnd(k,4))%1, r=R+q*34; if(R>12) rect(b,cx+Math.cos(a)*r*1.6,58-q*10,2,2,[90,80,70],1-q); }
        bloom(b,.45,2,100);
      });
  }

  /* 8 ── Chakra ── */
  {
    const C=6, NQ=9;
    P('bijuu','Chakra','ANIME',
      "Le manteau de chakra roux bouillonne : neuf queues ondulent en éventail derrière un masque de renard aux yeux fendus qui s'embrasent, et des flammes rouges montent en continu.",
      'Neuf queues + masque + flammes',C,
      [['#ff3000','Rouge'],['#ffb000','Orange'],['#200000','Fond']],
      function(b,t){
        const p=t%C, ph=p/C, pul=.8+.2*Math.sin(ph*TAU*3);
        vgrad(b,[34,2,2],[10,0,0]);
        glow(b,64,34,46,[255,50,0],.5*pul);
        // neuf queues
        for(let q=0;q<NQ;q++){
          const base=Math.PI*(1.08+(q/(NQ-1))*.84)-0, a0=base+Math.sin(ph*TAU+q*.7)*.12;
          let x=64, y=50, ang=a0;
          for(let k=0;k<12;k++){ const w=7*(1-k/12)+1.2; const nx=x+Math.cos(ang)*6.5, ny=y+Math.sin(ang)*6.5; line(b,x,y,nx,ny,w,[255,70+60*(1-k/12),10],.45,true); line(b,x,y,nx,ny,w*.45,[255,210,100],.4,true); x=nx; y=ny; ang+=Math.sin(ph*TAU*2+q+k*.5)*.17; }
        }
        // flammes
        for(let k=0;k<30;k++){ const x=rnd(k,1)*W, q=(cyc(p,C,C/(1+k%2))+rnd(k,2))%1, h=10+rnd(k,3)*22; poly(b,[x-4,64,x+Math.sin(q*TAU+k)*4,64-h*(1-q*.6)-6,x+4,64],[255,60+100*(1-q),10],.45*(1-q*.5),true); }
        // masque de renard
        const sq=.5+.5*Math.sin(ph*TAU*3);
        poly(b,[44,40,40,10,56,26],[200,24,8]); poly(b,[84,40,88,10,72,26],[200,24,8]);
        poly(b,[46,36,43,16,54,27],[255,150,40],.8); poly(b,[82,36,85,16,74,27],[255,150,40],.8);
        poly(b,[40,36,56,26,64,24,72,26,88,36,80,52,64,60,48,52],(x,y)=>mix([230,40,10],[130,10,4],clamp((y-26)/34,0,1)));
        poly(b,[64,60,52,52,56,46,64,50,72,46,76,52],[255,230,200]);
        for(const sg of [-1,1]){
          poly(b,[64+sg*7,38,64+sg*22,32,64+sg*26,40,64+sg*10,44],[10,0,0]);
          poly(b,[64+sg*9,39,64+sg*21,34,64+sg*24,39,64+sg*11,42],[255,230,40]);
          line(b,64+sg*17,35,64+sg*17,41,1.6,[10,0,0]);
          glow(b,64+sg*16,38,6,[255,200,30],.8*pul);
          for(let k=0;k<3;k++) line(b,64+sg*(26+k*0),44+k*3,64+sg*(34),46+k*3,1,[10,0,0],.8);
        }
        disc(b,64,50,1.6,[10,0,0]);
        bloom(b,.35,2,100);
      });
  }

  /* 9 ── Pavillon pirate ── */
  {
    const C=6;
    function drap(u,v){
      let c=[8,8,12];
      const bone=(x0,y0,x1,y1)=>{ const d=segDist(u,v,x0,y0,x1,y1); const k=clamp(3.4-d,0,1); if(k>0) c=mixTo(c,[240,236,220],k); for(const [kx,ky] of [[x0,y0],[x1,y1]]){ const kd=Math.hypot(u-kx,v-ky); const k2=clamp(5-kd,0,1); if(k2>0) c=mixTo(c,[240,236,220],k2); } };
      bone(22,48,78,12); bone(22,12,78,48);
      c=mixTo(c,[248,246,236],cov(u-50,v-30,15,13));
      if(u>41&&u<59&&v>38&&v<48) c=mixTo(c,[248,246,236],clamp(Math.min(u-41,59-u,v-38,48-v)+.5,0,1));
      c=mixTo(c,[8,8,12],cov(u-44,v-30,4.2,4.4)); c=mixTo(c,[8,8,12],cov(u-56,v-30,4.2,4.4));
      if(v>34&&v<38&&Math.abs(u-50)<(v-33)*.9) c=mixTo(c,[8,8,12],.9);
      for(const x of [46,50,54]) if(v>41&&v<48&&Math.abs(u-x)<.5) c=mixTo(c,[8,8,12],.7);
      c=mixTo(c,[250,206,72],cov(u-50,v-15,28,4.4));
      if(v<15) c=mixTo(c,[250,206,72],cov(u-50,v-11,15,9)*clamp((15-v)/2,0,1));
      if(Math.abs(v-12.5)<2&&Math.abs(u-50)<15.4) c=mixTo(c,[200,30,30],.95);
      return c;
    }
    P('jollyroger','Pavillon pirate','ANIME',
      "Le pavillon noir au crâne coiffé d'un chapeau de paille flotte au vent : la toile ondule en vagues avec ses ombres et ses reflets, accrochée à un mât devant un ciel de coucher de soleil.",
      'Drapeau ondulant par déformation + ciel',C,
      [['#ffffff','Crâne'],['#ffcc00','Chapeau'],['#000000','Toile']],
      function(b,t){
        const p=t%C, ph=p/C;
        vgrad(b,[255,160,90],[40,50,120]);
        disc(b,96,40,12,[255,230,160],.9); glow(b,96,40,22,[255,170,80],.5);
        rect(b,0,52,W,12,[20,34,80]);
        for(let k=0;k<12;k++){ const x=((k*14+ph*W*0)%W); line(b,x,54+k%4*3,x+10,54+k%4*3,.8,[110,140,210],.5); }
        for(let y=4;y<60;y++) for(let x=22;x<122;x+=2){
          const u=x-22, ampl=1+u/100*5;
          const wv=Math.sin(u*.13-ph*TAU*2)*ampl*1.1, v=y-4-wv*1.0;
          if(v<0||v>56) continue;
          const c=drap(u,v), sh=.82+.28*Math.cos(u*.13-ph*TAU*2)*(u/100)+.0;
          setPx(b,x,y,c[0]*sh,c[1]*sh,c[2]*sh); setPx(b,x+1,y,c[0]*sh,c[1]*sh,c[2]*sh);
        }
        rect(b,17,0,4,64,[70,46,24]); rect(b,17,0,1.2,64,[120,84,46]); disc(b,19,2,3.4,[240,200,90]);
        bloom(b,.2,2,200);
      });
  }

  /* 10 ── Ailes de la liberté ── */
  {
    const C=6;
    const feather=(rx,ry,ang,len,w)=>{ const c=Math.cos(ang), s=Math.sin(ang); return [rx,ry,rx+c*len*.45-s*w,ry+s*len*.45+c*w,rx+c*len,ry+s*len,rx+c*len*.45+s*w,ry+s*len*.45-c*w]; };
    const LENS=[52,60,66,68,62,54,44];
    function aile(b,rx,ry,dir,open,base,hi){
      for(let i=6;i>=0;i--){
        const tgt=dir<0?Math.PI+.1+i*.15:-(.1+i*.15), c0=dir<0?Math.PI*1.5-.1:-Math.PI/2+.1;
        const ang=lerp(c0,tgt,open), len=LENS[i]*(.3+.7*open);
        const pts=feather(rx,ry,ang,len,5.2);
        poly(b,pts,(x,y)=>{ const k=clamp(1-Math.hypot(x-rx,y-ry)/len,0,1); return mix(base,hi,clamp(.25+k*.7+.1*(i%2),0,1)); },.97);
        polyline(b,pts.concat([pts[0],pts[1]]),.9,[base[0]*.45,base[1]*.45,base[2]*.55],.8);
      }
    }
    P('titanwings','Ailes de la liberté','ANIME',
      "Les deux ailes croisées de l'emblème, l'une bleue, l'autre blanche, se déploient plume par plume depuis la base, brillent d'un éclat qui les parcourt, puis se replient sous un halo bleu.",
      'Ailes à plumes déployables + reflet',C,
      [['#3d6fd8','Bleu'],['#e8e8f0','Blanc'],['#0a0e18','Fond']],
      function(b,t){
        const p=t%C, op=p<2?easeOut(p/2):p<4.4?1:1-easeInOut((p-4.4)/1.4);
        bgv2(b,p);
        const gl=.5+.5*Math.sin(p/C*TAU*2);
        glow(b,64,38,38,[60,100,255],.35*op*(.7+.3*gl));
        aile(b,70,56,-1,op,[40,90,210],[150,190,255]);
        aile(b,58,56,1,op,[200,208,228],[255,255,255]);
        // chevauchement : reprise de l'aile bleue gauche par dessus
        const sw=cyc(p,C,3)*180-20; for(let y=0;y<H;y++){ const x=sw+(y)*.6; line(b,x-3,y,x+3,y,1,[255,255,255],.14*op,true); }
        star(b,64,50,7*op+.01,2,4,0,[255,255,255],.8*op,true);
        const w=vtextW('LIBERTE',7); vtext(b,'LIBERTE',64-w/2,57,7,[200,215,255],{th:1.2,a:op*.8});
        bloom(b,.3,2,120);
      });
    function bgv2(b,p){ vgrad(b,[10,16,40],[4,6,14]); for(let k=0;k<26;k++) addPx(b,rnd(k,1)*W,rnd(k,2)*H,200,210,255,.2+.3*Math.abs(Math.sin(p/6*TAU*(1+k%3)+k))); }
  }

  /* 11 ── Scouter ── */
  {
    const C=8;
    P('scouter','Scouter','ANIME',
      "Le viseur vert du scouter scanne la cible : réticule rotatif, le niveau de combat s'emballe jusqu'à dépasser 9000, la jauge sort de l'échelle et la lentille explose en rouge avec « ERROR ».",
      'HUD vert + compteur + fissure + erreur',C,
      [['#00ff88','Vert'],['#ff3b30','Alerte'],['#001a10','Fond']],
      function(b,t){
        const p=t%C, f25=Math.floor(p*25+1e-4), boom=p>=5.6, q=boom?p-5.6:0;
        const val=p<5.6?Math.round(Math.pow(clamp((p-.8)/4.4,0,1),2.2)*9001+(p>.8?(rnd(f25,3)*60):0)):9001;
        const over=val>=9000;
        fill(b,(x,y)=>{ const d=Math.hypot((x-64)*.7,y-32)/64; const g=(y%3===0)?.7:1; return boom?[40+40*(1-d),4,4]:[0,(26+18*(1-d))*g,(14+10*(1-d))*g]; });
        const col=boom||over?[255,60,50]:[0,255,136];
        // reticule
        const rot=p/C*TAU*2;
        ring(b,26,32,20,.8,col,.7); arc(b,26,32,24,1.4,rot,rot+1.5,col,.9,true); arc(b,26,32,24,1.4,rot+Math.PI,rot+Math.PI+1.5,col,.9,true);
        for(let k=0;k<4;k++){ const a=k*Math.PI/2; line(b,26+Math.cos(a)*8,32+Math.sin(a)*8,26+Math.cos(a)*18,32+Math.sin(a)*18,1,col,.8,true); }
        disc(b,26,32,2,col,.9+.1*Math.sin(p*20),true);
        const sy=cyc(p,C,1.6)*H; line(b,0,sy,W,sy,1,col,.25,true);
        text3(b,'NIVEAU DE COMBAT',62,8,col);
        const s=String(val), S=17, w=vtextW(s,S), nx=98-w/2+(boom?(rnd(f25,5)-.5)*4:0);
        if(!boom||Math.floor(q*14)%2===0){ vtext(b,s,nx,18,S,col,{th:S*.2}); vtext(b,s,nx,18,S,col,{th:S*.5,a:.18,add:true}); }
        // echelle
        for(let k=0;k<=10;k++) line(b,50,56-k*3.8,k%5===0?58:54,56-k*3.8,.8,col,.7,true);
        const bar=clamp(val/9000,0,1.4), top=56-bar*38;
        rect(b,60,Math.max(2,top),4,56-Math.max(2,top),col,.85);
        if(over) vtext(b,'OVER 9000',70,40,7,[255,70,60],{th:1.3,a:Math.floor(p*8)%2?1:.5});
        if(boom){
          flashAll(b,Math.max(0,.9-q*3),[255,220,200]);
          const cr=[[64,32,40,6,34,0],[64,32,96,10,104,0],[64,32,88,50,100,64],[64,32,38,54,30,64],[64,32,64,2],[64,32,62,60]];
          for(const pts of cr){ polyline(b,pts,1.6,[255,255,255],.9,true); polyline(b,pts,.6,[255,60,50],.9,false); }
          const sc=1+Math.exp(-q*6)*.3, w2=vtextW('ERROR',13*sc); vtext(b,'ERROR',98-w2/2,44,13*sc,[255,230,220],{th:2.4,a:Math.floor(q*8)%2?1:.6});
        }
        voile(b,fenetre(p,0,C,.2));
        bloom(b,.3,2,100);
      });
  }

  /* 12 ── Pétales ── */
  {
    const C=8, N=64;
    const PET=Array.from({length:N},(_,i)=>({x:rnd(i,1)*W,k:1+Math.floor(rnd(i,2)*2.99),o:rnd(i,3),s:2+rnd(i,4)*2.6,m:1+Math.floor(rnd(i,5)*2),ph:rnd(i,6)*TAU,sw:6+rnd(i,7)*14}));
    P('sakura','Pétales','ANIME',
      "Les pétales de cerisier tombent en tourbillonnant devant une lune pâle, sous une branche fleurie qui se balance ; le ciel passe du rose pâle au pêche, et chaque pétale se retourne en chutant.",
      'Pétales en chute + branche fleurie + lune',C,
      [['#ffc0d8','Rose'],['#ff87b2','Fleur'],['#1a0a14','Branche']],
      function(b,t){
        const p=t%C, ph=p/C;
        vgrad(b,[255,206,222],[255,226,206]);
        disc(b,98,40,14,[255,250,240],.85); disc(b,98,40,17,[255,240,236],.3);
        for(let k=0;k<6;k++) ellipse(b,20+k*24,62,18,6,[236,170,190],.5);
        // branche
        const sw=Math.sin(ph*TAU)*1.5;
        polyline(b,[-4,6+sw*.3,24,10+sw*.5,50,6+sw,84,14+sw*1.4],3.2,[74,44,50]);
        polyline(b,[30,10,38,22+sw*.5,44,28+sw*.6],2,[74,44,50]); polyline(b,[56,7,66,2],1.8,[74,44,50]);
        for(const [fx,fy] of [[14,9],[24,12],[38,20],[44,28],[50,6],[62,4],[70,11],[80,14],[30,8],[56,12]]){
          const x=fx+sw*.6, y=fy+sw*.5;
          for(let k=0;k<5;k++){ const a=k/5*TAU+fx; disc(b,x+Math.cos(a)*2.6,y+Math.sin(a)*2.6,2.2,[255,175,205]); }
          disc(b,x,y,1.4,[255,225,120]);
        }
        // petales
        for(const q of PET){
          const u=(ph*q.k+q.o)%1, y=-6+u*76, x=q.x+Math.sin(ph*TAU*q.m+q.ph)*q.sw+Math.sin(u*TAU*2)*3;
          const a=ph*TAU*q.m+q.ph+u*6, c=Math.cos(a), s=Math.sin(a), fl=Math.abs(Math.cos(ph*TAU*q.m*2+q.ph)), w=q.s, h=q.s*(.4+.6*fl);
          poly(b,[x-c*w,y-s*w*.5,x-s*h,y+c*h*.5,x+c*w,y+s*w*.5,x+s*h*.4,y-c*h*.3],[255,150+60*rnd(q.x|0,3),190],.95);
        }
        bloom(b,.2,2,200);
      });
  }
})();

/* ═════ MAISON & METEO — 15 notifications + 11 scenes meteo ═════
   Realise par domo-lab31 - Kenny3231
   Notifications : grande icone dessinee et animee a gauche, titre lisse a
   droite. Meteo : de vraies scenes plein ecran. */
(()=>{

const rot=(x,y,a,px,py)=>[px+x*Math.cos(a)-y*Math.sin(a), py+x*Math.sin(a)+y*Math.cos(a)];
const rotPts=(pts,a,px,py)=>{ const o=[]; for(let i=0;i<pts.length;i+=2){ const r=rot(pts[i],pts[i+1],a,px,py); o.push(r[0],r[1]); } return o; };
const mirror=h=>{ const o=h.slice(); for(let i=h.length-2;i>=0;i-=2) o.push(-h[i],h[i+1]); return o; };
const fit=(s,maxW,maxS)=>Math.min(maxS, maxS*maxW/vtextW(s,maxS));
const tri=u=>1-Math.abs(2*u-1);
const pulse=(q,a,b)=>smooth(a,a+0.05,q)*(1-smooth(b-0.05,b,q));

/* ── Gabarit notification : icone | filet | titre sur deux lignes + sous-titre ── */
function notif(id,name,tag,desc,fx,C,cols,o,icon){
  const s1=fit(o.l1,63,13), s2=fit(o.l2,63,13), s3=o.sub?fit(o.sub,63,6):0;
  const tot=s1+s2+6+(s3?s3+8:0), y1=(H-tot)/2, y2=y1+s1+6, y3=y2+s2+8;
  const dim=scale(o.acc,0.72);
  P(id,name,tag,desc,fx,C,cols,function(b,t){
    const p=t%C;
    vgrad(b,o.bg[0],o.bg[1]);
    glow(b,30,33,24+2*osc(t,C,2),o.acc,0.16);
    icon(b,p,C,t,30,33);
    line(b,56,9,56,55,1,o.acc,0.3);
    const X=60, e1=easeOut((p-0.2)/0.6), e2=easeOut((p-0.35)/0.6), e3=easeOut((p-0.5)/0.6);
    vtext(b,o.l1,X+(1-e1)*72,y1,s1,o.acc,{th:s1*0.36,a:0.16,add:true,x0:X-2});
    vtext(b,o.l1,X+(1-e1)*72,y1,s1,[255,255,255],{x0:X-2});
    vtext(b,o.l2,X+(1-e2)*72,y2,s2,mix(o.acc,[255,255,255],0.35),{x0:X-2});
    if(s3) vtext(b,o.sub,X+(1-e3)*72,y3,s3,dim,{th:1,x0:X-2});
    voile(b,fenetre(p,0,C,0.35));
    bloom(b,0.35,2,90);
  });
}

/* ── Cloche ── */
const BELL=mirror([0,0, 2.5,0.5, 5,3, 7,8, 8,15, 9.5,24, 13,31, 18,35]);
notif('sonnette','Sonnette','MAISON',
  "Une grande cloche dorée se balance et sonne, ondes sonores de part et d'autre, pendant que « On sonne à la porte » s'affiche.",
  'Cloche dessinée + ondes',8,
  [['#ffc828','Cloche dorée'],['#ffffff','Titre'],['#0a0c18','Fond']],
  {l1:'ON SONNE',l2:'À LA PORTE',sub:'VISITEUR',acc:[255,200,40],bg:[[8,9,20],[22,16,30]]},
  (b,p,C,t,cx,cy)=>{
    const q=cyc(p,C,1.6), amp=0.5*(1-q*0.7)*smooth(0,0.04,q), sw=amp*Math.sin(q*TAU*3);
    const px=cx, py=cy-22;
    rrect(b,cx-7,py-6,14,5,2,[120,120,135]);
    poly(b,rotPts(BELL,sw,px,py),(x,y)=>mix([165,95,8],[255,228,120],clamp(0.6-(x-px)/38,0,1)));
    const a=rot(-6,6,sw,px,py), c=rot(-9,24,sw,px,py);
    line(b,a[0],a[1],c[0],c[1],1.6,[255,250,210],0.55);
    const r0=rot(0,35.5,sw,px,py);
    ellipse(b,r0[0],r0[1],19,2.6,[135,78,8]);
    const cl=rot(Math.sin(q*TAU*3-1)*4*amp*2,39,sw*0.5,px,py);
    disc(b,cl[0],cl[1],3.4,[200,130,20]);
    if(amp>0.1) for(let k=0;k<2;k++){
      const u=(q*3+k*0.5)%1, r=21+u*8, al=(1-u)*Math.min(1,amp*3)*0.8;
      arc(b,cx,cy+4,r,1.1,Math.PI-0.7,Math.PI+0.7,[255,225,130],al,true);
      arc(b,cx,cy+4,r,1.1,-0.7,0.7,[255,225,130],al,true);
    }
  });

/* ── Porte qui s'ouvre sur la lumiere ── */
notif('porte','Porte ouverte','MAISON',
  "La porte d'entrée pivote en perspective et libère un flot de lumière chaude sur le sol, puis se referme : « Porte entrée ouverte ».",
  'Porte en perspective + lumière',9,
  [['#aa6428','Bois'],['#ffc85a','Lumière'],['#ffffff','Titre']],
  {l1:'PORTE',l2:'OUVERTE',sub:'ENTRÉE',acc:[255,180,60],bg:[[10,9,16],[26,18,22]]},
  (b,p,C,t,cx,cy)=>{
    const q=cyc(p,C,4.5), o=smooth(0.05,0.32,q)-smooth(0.66,0.95,q);
    const x0=cx-15, y0=cy-22, ww=30, hh=44;
    rrect(b,x0-4,y0-4,ww+8,hh+4,2,[84,50,22]);
    rect(b,x0,y0,ww,hh,(px,py)=>mix(mix([14,10,10],[255,205,100],o),mix([30,20,14],[255,240,170],o),(py-y0)/hh));
    if(o>0.02) poly(b,[x0+3,y0+hh, x0+ww-3,y0+hh, x0+ww+16,y0+hh+9, x0-16,y0+hh+9],[255,200,90],0.45*o,true);
    const ang=o*1.25, w=ww*Math.cos(ang), dy=ww*Math.sin(ang)*0.2;
    const Q=(u,v)=>[x0+u*w, lerp(y0+u*dy,y0+hh-u*dy,v)];
    const pts=[x0,y0, x0+w,y0+dy, x0+w,y0+hh-dy, x0,y0+hh];
    const sh=1-0.35*o;
    poly(b,pts,(px,py)=>mix([150,92,40],[100,60,26],(px-x0)/Math.max(1,w))),
    [[.14,.86,.08,.44],[.14,.86,.54,.92]].forEach(r=>{
      const a=Q(r[0],r[2]), bq=Q(r[1],r[2]), c=Q(r[1],r[3]), d=Q(r[0],r[3]);
      poly(b,[a[0],a[1],bq[0],bq[1],c[0],c[1],d[0],d[1]],[78*sh,46*sh,18*sh],0.8);
    });
    const k=Q(0.86,0.52); disc(b,k[0],k[1],2.2,[255,215,90]);
    rect(b,x0-4,y0+hh,ww+8,2,[60,42,28]);
  });

/* ── Enveloppe, rabat, lettre ── */
notif('courrier','Courrier','MAISON',
  "Une enveloppe sautille, son rabat s'ouvre sur une lettre qui se hisse, et la pastille rouge « 1 » bat : « Vous avez du courrier ».",
  'Enveloppe animée + pastille',8,
  [['#e6e6f5','Enveloppe'],['#ff3232','Pastille'],['#ffffff','Titre']],
  {l1:'COURRIER',l2:'REÇU',sub:'NOUVEAU MESSAGE',acc:[150,170,255],bg:[[8,10,22],[18,18,34]]},
  (b,p,C,t,cx,cy)=>{
    const q=cyc(p,C,4), m=smooth(0.2,0.38,q)-smooth(0.8,0.95,q), r=smooth(0.34,0.6,q)*(1-smooth(0.7,0.84,q));
    const hop=q<0.14?-Math.sin(q/0.14*Math.PI)*4:0;
    const x=cx-22, y=cy-8+hop, w=44, h=30;
    rect(b,x,y,w,h,[105,112,150]);
    const flapOpen=m>0.5, apex=lerp(y+18,y-17,m);
    const flap=()=>poly(b,[x,y, x+w,y, cx,apex],mix([200,205,235],[165,172,210],m));
    if(flapOpen) flap();
    if(r>0){
      const ly=y+8-r*26;
      rect(b,cx-17,ly,34,28,[246,246,238]);
      for(let i=0;i<4;i++) rect(b,cx-12,ly+5+i*5,24-(i===3?10:0),1.6,[160,166,190]);
    }
    poly(b,[x,y+3, cx,y+17, x+w,y+3, x+w,y+h, x,y+h],(px,py)=>mix([228,230,248],[190,195,225],(py-y)/h));
    line(b,x,y+3,cx,y+17,1,[150,156,190],0.7); line(b,x+w,y+3,cx,y+17,1,[150,156,190],0.7);
    if(!flapOpen) flap();
    const bs=1+0.16*Math.sin(p/C*TAU*4), bx=x+w-2, by=y-2;
    glow(b,bx,by,8,[255,40,40],0.6);
    disc(b,bx,by,7*bs,(px,py)=>mix([255,110,100],[220,10,10],clamp(Math.hypot(px-bx+2,py-by+2)/9,0,1)));
    vtext(b,'1',bx-2.2*bs,by-3.6*bs,7.2*bs,[255,255,255],{th:1.6});
  });

/* ── Colis : chute, ecrasement, poussiere ── */
notif('colis','Colis livré','MAISON',
  "Le carton tombe, s'écrase d'un rebond, soulève un nuage de poussière et projette son ombre : « Colis livré ».",
  'Chute + rebond + poussière',7.6,
  [['#c88c46','Carton'],['#e6d296','Scotch'],['#ffffff','Titre']],
  {l1:'COLIS',l2:'LIVRÉ',sub:'À RÉCUPÉRER',acc:[220,150,70],bg:[[12,10,10],[30,22,16]]},
  (b,p,C,t,cx,cy)=>{
    const q=cyc(p,C,3.8), gy=cy+24;
    let off, sq=1;
    if(q<0.32){ const u=q/0.32; off=-52*(1-u*u); }
    else if(q<0.48){ const u=(q-0.32)/0.16; off=-Math.sin(u*Math.PI)*7*(1-u*0.4); sq=1-0.16*Math.exp(-u*5)*Math.cos(u*3); }
    else off=0;
    const hgt=-off;
    ellipse(b,cx+3,gy+2,24-Math.min(10,hgt*0.12),4.5-Math.min(2,hgt*0.03),[0,0,0],0.5*(1-Math.min(0.7,hgt/70)));
    const bw=32, bh=24*sq, bx=cx-20, by=gy-bh+off;
    poly(b,[bx+bw,by, bx+bw+9,by-8, bx+bw+9,by+bh-8, bx+bw,by+bh],[150,98,42]);           // flanc
    poly(b,[bx,by, bx+9,by-8, bx+bw+9,by-8, bx+bw,by],[224,170,100]);                       // dessus
    rect(b,bx,by,bw,bh,(px,py)=>mix([214,152,84],[186,126,62],(py-by)/bh));
    rect(b,bx+13,by,6,bh,[236,214,150]); poly(b,[bx+13,by, bx+22,by-8, bx+28,by-8, bx+19,by],[240,222,165]);
    rect(b,bx+21,by+bh-11,9,7,[245,245,240]); rect(b,bx+22,by+bh-9,6,1,[90,90,90]); rect(b,bx+22,by+bh-7,4,1,[90,90,90]);
    rect(b,bx+2,by+3,8,1.4,[120,78,32],0.6);
    if(q>=0.32&&q<0.72){
      const u=(q-0.32)/0.4;
      for(let k=0;k<5;k++){
        const dir=k<3?-1:1, d=(4+k*3+rnd(k,5)*4)*easeOut(u);
        disc(b,cx+dir*(14+d),gy-1-u*3-k%2*2,2.4+u*3,[170,150,126],(1-u)*0.55);
      }
    }
  });

/* ── Lave-linge ── */
notif('lessive','Lessive terminée','MAISON',
  "Le lave-linge fait tourner son tambour : le linge coloré brasse dans l'eau, les bulles montent, la diode passe au vert : « Lessive terminée ».",
  'Hublot tournant + eau + linge',8.8,
  [['#c8cdd7','Machine'],['#50a0ff','Eau'],['#ffffff','Titre']],
  {l1:'LESSIVE',l2:'TERMINÉE',sub:'À ÉTENDRE',acc:[110,190,255],bg:[[8,12,22],[14,22,38]]},
  (b,p,C,t,cx,cy)=>{
    const x=cx-20, y=cy-24, w=40, h=48, dx=cx, dyc=cy+8;
    rrect(b,x,y,w,h,4,(px,py)=>mix([226,230,238],[178,184,198],(px-x)/w));
    rect(b,x,y+11,w,1,[130,136,150],0.8);
    disc(b,x+8,y+6,3.2,[90,96,112]); line(b,x+8,y+6,x+9.5,y+3.5,1.2,[240,240,245]);
    const done=p>C*0.78;
    rect(b,x+16,y+3,12,6,[16,22,34]); for(let i=0;i<3;i++) rect(b,x+17.5+i*3.4,y+5,2.4,2,done?[60,255,120]:[60,160,255],0.9);
    disc(b,x+34,y+6,2,done&&Math.floor(p*3)%2?[80,255,130]:[255,70,60]);
    glow(b,x+34,y+6,5,done?[80,255,130]:[255,70,60],0.6);
    disc(b,dx,dyc,15,[132,138,154]); disc(b,dx,dyc,12.5,[44,50,66]);
    const lvl=dyc+3-2*Math.sin(p/C*TAU*3), a=cyc(p,C,1.1)*TAU, R2=12;
    for(let yy=Math.floor(dyc-R2);yy<=dyc+R2;yy++) for(let xx=Math.floor(dx-R2);xx<=dx+R2;xx++){
      const d=Math.hypot(xx-dx,yy-dyc); if(d>R2-0.5) continue;
      const wv=lvl+1.2*Math.sin(xx*0.6+p/C*TAU*4);
      const k=yy>wv?1:0; setPx(b,xx,yy,k?30:14,k?100:30,k?210:60,1);
      if(k&&d>R2-3) setPx(b,xx,yy,70,150,240,0.4);
    }
    const cl=[[235,70,80],[245,245,250],[255,200,60],[110,200,255]];
    for(let i=0;i<4;i++){ const aa=a+i*TAU/4, rr=7+1.2*Math.sin(aa*2+i); disc(b,dx+Math.cos(aa)*rr,dyc+Math.sin(aa)*rr,3.7,cl[i]); }
    for(let i=0;i<5;i++){ const u=(cyc(p,C,1.5)+i*0.2)%1; disc(b,dx-8+i*4+Math.sin(u*9+i)*1.5,dyc+11-u*14,1.1,[200,230,255],0.7*(1-u)); }
    arc(b,dx,dyc,13.5,0.8,3.6,4.9,[255,255,255],0.55);
  });

/* ── Poubelle ── */
notif('poubelles','Poubelles','MAISON',
  "Le couvercle de la poubelle se soulève, les mouches tournent et une odeur verdâtre s'élève : « Sortir les poubelles ».",
  'Bac, couvercle, mouches, odeur',8,
  [['#3cb450','Bac'],['#a0a0a0','Odeur'],['#ffffff','Titre']],
  {l1:'SORTIR LES',l2:'POUBELLES',sub:'CE SOIR',acc:[70,200,100],bg:[[8,12,10],[16,26,20]]},
  (b,p,C,t,cx,cy)=>{
    const q=cyc(p,C,4), o=smooth(0.08,0.28,q)-smooth(0.68,0.88,q);
    const bx=cx, by=cy-4;
    if(o>0.25) for(let k=0;k<3;k++){
      const pts=[]; const ph=(cyc(p,C,1.3)+k/3)%1;
      for(let i=0;i<=10;i++){ const u=i/10; pts.push(bx-8+k*8+Math.sin(u*7+ph*TAU)*3.5*u, by-8-u*28); }
      polyline(b,pts,2.4,[150,200,80],0.5*o*(1-ph*0.4),true);
    }
    poly(b,[bx-15,by,bx+15,by,bx+12,by+30,bx-12,by+30],(px,py)=>mix([40,168,70],[22,110,44],clamp((px-bx+15)/30,0,1)));
    for(const rx of [-7,0,7]) line(b,bx+rx*1.15,by+4,bx+rx*0.95,by+27,1.8,[18,95,38],0.7);
    rect(b,bx-14,by+3,28,2,[28,135,52]); rect(b,bx-12,by+25,24,2,[28,135,52]);
    const pv=[bx-9,by+17, bx-1,by+17, bx-5,by+10]; polyline(b,[...pv,pv[0],pv[1]],1.3,[225,245,225],0.75);
    const ang=-o*0.75, lx=bx-17, ly=by-2;
    poly(b,rotPts([0,-5, 34,-5, 34,0, 0,0],ang,lx,ly),(px,py)=>mix([60,190,92],[30,130,56],clamp((px-lx)/34,0,1)));
    const h=rot(17,-8,ang,lx,ly); rrect(b,h[0]-5,h[1]-2,10,3,1.5,[22,100,40]);
    for(let i=0;i<2;i++){ const a=p/C*TAU*7+i*3; if(o>0.3) disc(b,bx+Math.cos(a)*(14+i*3),by-14+Math.sin(a*1.3)*8,1.2,[20,20,20],o); }
  });

/* ── Maison qui s'allume ── */
notif('bienvenue','Bienvenue','MAISON',
  "La maison s'illumine : les fenêtres s'allument une à une, la porte s'éclaire et la fumée sort de la cheminée : « Bienvenue à la maison ».",
  'Fenêtres allumées + fumée',9,
  [['#e65a28','Toit'],['#ffd060','Fenêtres'],['#ffffff','Titre']],
  {l1:'BIENVENUE',l2:'À LA MAISON',sub:'BON RETOUR',acc:[255,190,80],bg:[[9,10,26],[28,20,34]]},
  (b,p,C,t,cx,cy)=>{
    const q=cyc(p,C,4.5), gy=cy+23;
    const w1=smooth(0.12,0.2,q), w2=smooth(0.3,0.38,q), dr=smooth(0.5,0.6,q);
    for(let i=0;i<4;i++){ const u=(cyc(p,C,3)+i*0.25)%1; disc(b,cx+13+u*10+Math.sin(u*6+i)*2,cy-30-u*14,3+u*4,[130,130,150],0.4*(1-u)); }
    rect(b,cx+10,cy-20,6,12,[110,60,50]);
    poly(b,[cx-20,cy-2,cx-20,gy,cx+20,gy,cx+20,cy-2],(px,py)=>mix([230,205,165],[196,166,128],(py-cy)/30));
    poly(b,[cx-27,cy-1, cx,cy-25, cx+27,cy-1],(px,py)=>mix([240,110,60],[190,60,28],(py-cy+25)/24));
    line(b,cx-27,cy-1,cx,cy-25,1.2,[255,150,100],0.5);
    const win=(wx,k)=>{
      rect(b,wx-5.5,cy+4,11,11,mix([40,44,66],[255,214,100],k));
      rect(b,wx-0.5,cy+4,1,11,[110,80,40],0.8); rect(b,wx-5.5,cy+9,11,1,[110,80,40],0.8);
      glow(b,wx,cy+10,11,[255,190,70],0.5*k);
    };
    win(cx-11,w1); win(cx+11,w2);
    rrect(b,cx-4.5,cy+12,9,gy-cy-12,4,mix([90,52,26],[255,208,110],dr));
    glow(b,cx,gy-3,9,[255,200,90],0.55*dr);
    if(dr>0) poly(b,[cx-4,gy,cx+4,gy,cx+12,gy+6,cx-12,gy+6],[255,200,90],0.45*dr,true);
    rect(b,cx-30,gy,60,3,[34,60,40]);
  });

/* ── Croissant de lune, etoiles, Zzz ── */
notif('bonnenuit','Bonne nuit','MAISON',
  "Un croissant de lune lumineux sur un ciel étoilé, les étoiles scintillent et des « Z » montent doucement : « Bonne nuit ».",
  'Lune + étoiles + Zzz',6.6,
  [['#ffe68c','Lune'],['#b4c8ff','Étoiles'],['#ffffff','Titre']],
  {l1:'BONNE',l2:'NUIT',sub:'DORS BIEN',acc:[255,225,130],bg:[[6,8,28],[22,14,46]]},
  (b,p,C,t,cx,cy)=>{
    const mx=cx-2, my=cy+2, bg=(px,py)=>mix([6,8,28],[22,14,46],py/(H-1));
    disc(b,mx,my,19,(px,py)=>mix([255,244,176],[238,196,96],clamp((px-mx+19)/38+0.2,0,1)));
    disc(b,mx+9,my-6,16,bg);
    glow(b,mx-8,my+6,16,[255,225,130],0.5);
    [[8,12,3.2,2],[46,8,2.4,3],[50,40,3.4,1],[12,50,2,4],[44,22,2,5]].forEach(([x,y,r,n],i)=>{
      const k=0.35+0.65*Math.abs(osc(t,C,n));
      star(b,x,y,r*1.9*k+0.8,r*0.5,4,0,[210,225,255],k,true);
      disc(b,x,y,r*0.45,[255,255,255],k);
    });
    for(let i=0;i<3;i++){
      const u=(cyc(p,C,2.2)+i/3)%1, s=6+i*2+u*2;
      vtext(b,"Z",cx+6+i*5+u*7,cy-4-u*24,s,[200,215,255],{a:Math.min(1,u*4)*(1-u)*0.95,th:1.3});
    }
  });

/* ── Reveil ── */
notif('reveil','Réveil','MAISON',
  "Le réveil rouge tremble de tout son corps, marteau entre les cloches, ondes de vibration autour : « Debout là-dedans ».",
  'Vibration + marteau + ondes',8.8,
  [['#ffffff','Cadran'],['#ffc828','Cloches'],['#ff783c','Vibration']],
  {l1:'DEBOUT',l2:'LÀ-DEDANS',sub:'IL EST L\'HEURE',acc:[255,120,60],bg:[[18,8,10],[34,16,16]]},
  (b,p,C,t,cx,cy)=>{
    const q=cyc(p,C,2.2), ring=q<0.72?1:0;
    const sh=ring*Math.sin(p/C*TAU*C*9)*1.8;
    const X=cx+sh, Y=cy+3;
    line(b,X-12,Y+14,X-17,Y+22,3,[200,60,40]); line(b,X+12,Y+14,X+17,Y+22,3,[200,60,40]);
    for(const s of [-1,1]){
      const bx=X+s*14, by=Y-14;
      disc(b,bx,by,7.5,(px,py)=>mix([255,225,90],[200,130,20],clamp((px-bx+5)/12+(py-by+5)/24,0,1)));
      line(b,X+s*8,Y-12,bx-s*2,by+4,2.4,[170,60,40]);
    }
    const ha=ring*Math.sin(p/C*TAU*C*9+1.2)*0.5;
    line(b,X,Y-17,X+Math.sin(ha)*10,Y-26,1.6,[220,220,230]); disc(b,X+Math.sin(ha)*10,Y-26,2.2,[230,230,240]);
    disc(b,X,Y,19,(px,py)=>mix([255,110,80],[170,30,22],clamp((px-X+10)/30+(py-Y+10)/40,0,1)));
    disc(b,X,Y,15.5,[246,244,238]);
    for(let i=0;i<12;i++){ const a=i*TAU/12; line(b,X+Math.cos(a)*12.5,Y+Math.sin(a)*12.5,X+Math.cos(a)*14.5,Y+Math.sin(a)*14.5,i%3?0.8:1.5,[40,40,50]); }
    const m=cyc(p,C,C)*TAU-Math.PI/2;
    line(b,X,Y,X+Math.cos(-2.6)*7,Y+Math.sin(-2.6)*7,2,[30,30,40]);
    line(b,X,Y,X+Math.cos(m)*11,Y+Math.sin(m)*11,1.3,[30,30,40]);
    line(b,X,Y,X+Math.cos(m*7)*11,Y+Math.sin(m*7)*11,0.8,[230,40,30]);
    disc(b,X,Y,1.8,[30,30,40]);
    if(ring) for(let k=0;k<2;k++){ const u=(q*6+k*0.5)%1;
      arc(b,X,Y,23+u*8,1,Math.PI-0.6,Math.PI+0.6,[255,160,100],(1-u)*0.8,true);
      arc(b,X,Y,23+u*8,1,-0.6,0.6,[255,160,100],(1-u)*0.8,true); }
  });

/* ── Cadenas + diode ── */
notif('alarme','Alarme activée','SÉCURITÉ',
  "Le cadenas doré se referme d'un coup sec, une diode rouge s'allume et lance des ondes d'alerte : « Alarme activée ».",
  'Cadenas qui se ferme + diode',8,
  [['#dcb43c','Cadenas'],['#ff3232','Diode'],['#ffffff','Titre']],
  {l1:'ALARME',l2:'ACTIVÉE',sub:'MAISON PROTÉGÉE',acc:[255,60,60],bg:[[16,6,10],[30,10,16]]},
  (b,p,C,t,cx,cy)=>{
    const q=cyc(p,C,4), cl=smooth(0.12,0.26,q), lift=(1-cl)*9;
    const shake=q>0.26&&q<0.34?Math.sin(q*400)*1.2:0;
    const bx=cx-17+shake, by=cy-2;
    const lx=bx+17, ty=by-lift;
    polyline(b,[bx+6,by,bx+6,ty-8],4,[170,176,190]);
    polyline(b,[bx+28,by,bx+28,ty-8],4,[170,176,190]);
    arc(b,lx,ty-8,11,2,Math.PI,TAU,[190,196,208]);
    arc(b,lx,ty-8,11,0.7,Math.PI+0.3,TAU-1.2,[250,250,255],0.7);
    rrect(b,bx,by,34,26,4,(px,py)=>mix([255,222,100],[190,130,24],clamp((py-by)/26+(px-bx)/90,0,1)));
    rrect(b,bx,by,34,26,4,[255,240,170],0.5,false,1);
    disc(b,lx,by+10,3.4,[50,34,10]); poly(b,[lx-1.6,by+11,lx+1.6,by+11,lx+2.6,by+19,lx-2.6,by+19],[50,34,10]);
    const on=q>0.3&&Math.floor(q*14)%2===0;
    const lx2=cx+22, ly2=cy-24;
    disc(b,lx2,ly2,3.4,on?[255,70,60]:[70,16,16]);
    if(on){ glow(b,lx2,ly2,10,[255,40,40],0.9); }
    if(q>0.3) for(let k=0;k<2;k++){ const u=(cyc(p,C,1.0)+k*0.5)%1; ring(b,lx2,ly2,3+u*14,0.8,[255,60,60],(1-u)*0.7,true); }
  });

/* ── Fenetre ouverte, rideau, vent ── */
notif('fenetre','Fenêtre ouverte','MAISON',
  "Un battant s'ouvre en perspective sur le ciel, le rideau rouge flotte au vent et des nuages passent derrière la vitre : « Fenêtre ouverte ».",
  'Battant + rideau + vent',8.4,
  [['#e6e6eb','Cadre'],['#78beff','Ciel'],['#ff5a5a','Rideau']],
  {l1:'FENÊTRE',l2:'OUVERTE',sub:'COURANT D\'AIR',acc:[120,190,255],bg:[[9,12,24],[18,24,40]]},
  (b,p,C,t,cx,cy)=>{
    const x0=cx-22, y0=cy-24, w=44, h=48, ph=p/C*TAU*2;
    rrect(b,x0,y0,w,h,2,[232,232,238]);
    const ix=x0+3, iy=y0+3, iw=w-6, ih=h-6;
    rect(b,ix,iy,iw,ih,(px,py)=>mix([60,140,240],[170,220,255],(py-iy)/ih));
    const cxl=cx+7*Math.sin(p/C*TAU), cxl2=cx-6-5*Math.sin(p/C*TAU*2+1);
    ellipse(b,cxl,iy+12,9,3.6,[255,255,255],0.95); ellipse(b,cxl-3,iy+10,5,3.4,[255,255,255],0.95);
    ellipse(b,cxl2,iy+26,7,2.6,[245,248,255],0.85);
    const half=iw/2;
    rect(b,cx-1,iy,2,ih,[232,232,238]);
    rect(b,ix,iy+ih*0.5,half-1,2,[232,232,238],0.9);
    const ao=0.95+0.1*Math.sin(ph), sw=half*Math.cos(ao), dy=half*Math.sin(ao)*0.3;
    const hx=ix+iw;
    poly(b,[hx,iy, hx-sw,iy+dy*0.4, hx-sw,iy+ih-dy*0.4, hx,iy+ih],[212,238,255],0.3);
    polyline(b,[hx,iy, hx-sw,iy+dy*0.4, hx-sw,iy+ih-dy*0.4, hx,iy+ih],2,[246,246,250]);
    line(b,hx-sw*0.5,iy+dy*0.2,hx-sw*0.5,iy+ih-dy*0.2,1,[246,246,250],0.8);
    const cp=[]; const top=[];
    for(let i=0;i<=12;i++){ const v=i/12; cp.push(ix+1+9+Math.sin(v*4+ph)*3.5*v+5*v*smooth(0,1,v)+0, iy+v*(ih-2)); }
    const pts=[ix,iy,ix+9,iy]; for(let i=0;i<=12;i++) pts.push(cp[i*2],cp[i*2+1]); pts.push(ix,iy+ih);
    poly(b,pts,(px,py)=>mix([255,110,110],[196,40,50],clamp((px-ix)/22,0,1)));
    rect(b,ix,iy,iw,2,[160,120,80]);
    for(let i=0;i<2;i++){ const u=(cyc(p,C,1.4)+i*0.5)%1; line(b,hx-4-u*20,iy+16+i*18,hx+8-u*20,iy+16+i*18,1.1,[255,255,255],0.6*Math.sin(u*Math.PI)); }
  });

/* ── Tasse de cafe fumante ── */
notif('cafe','Café prêt','MAISON',
  "Une tasse blanche remplie de café fume doucement, trois volutes de vapeur s'enroulent et se dissipent : « Le café est prêt ».",
  'Tasse + volutes de vapeur',8.8,
  [['#ffffff','Tasse'],['#784628','Café'],['#bebebe','Vapeur']],
  {l1:'LE CAFÉ',l2:'EST PRÊT',sub:'SERVEZ-VOUS CHAUD',acc:[210,150,100],bg:[[14,9,8],[32,20,14]]},
  (b,p,C,t,cx,cy)=>{
    const ty=cy+2;
    ellipse(b,cx,ty+22,25,4.5,[60,52,50]); ellipse(b,cx,ty+21,24,4,(px)=>mix([255,255,255],[190,190,200],clamp((px-cx+24)/48,0,1)));
    arc(b,cx+17,ty+8,6,2.2,-1.7,1.7,[236,236,244]);
    const body=(px,py)=>mix([255,255,255],[176,178,192],clamp((px-cx+16)/32,0,1));
    rect(b,cx-16,ty-2,32,10,body); ellipse(b,cx,ty+8,16,12,body);
    ellipse(b,cx,ty-2,16,4.2,[240,240,246]);
    ellipse(b,cx,ty-2,14,3.2,(px,py)=>mix([60,30,14],[120,70,36],clamp((px-cx+14)/28,0,1)));
    ellipse(b,cx-4,ty-2.6,5,1,[170,110,70],0.6);
    for(let k=0;k<3;k++){
      const ph=(cyc(p,C,2.2)+k/3)%1, pts=[];
      for(let i=0;i<=12;i++){ const u=i/12; pts.push(cx-7+k*7+Math.sin(u*6+ph*TAU+k*2)*(2+u*3), ty-6-u*30); }
      polyline(b,pts,3.2,[210,210,220],0.34*Math.sin(ph*Math.PI),true);
    }
  });

/* ── Gateau et bougies ── */
notif('anniversaire','Anniversaire','FÊTE',
  "Un gâteau à deux étages, trois bougies qui vacillent, des confettis tout autour : « Joyeux anniversaire ».",
  'Gâteau + flammes + confettis',10,
  [['#ff6eb4','Gâteau'],['#ffc828','Flammes'],['#ffffff','Crème']],
  {l1:'JOYEUX',l2:'ANNIVERSAIRE',sub:'BONNE FÊTE',acc:[255,110,180],bg:[[18,8,22],[34,14,34]]},
  (b,p,C,t,cx,cy)=>{
    const gy=cy+24;
    const CF=[[255,110,180],[80,200,255],[255,215,60],[130,230,120],[190,120,255]];
    for(let i=0;i<14;i++){
      const lap=2+(i%2), u=((p/C)*lap+rnd(i,1))%1, x=2+rnd(i,2)*56+Math.sin(u*TAU*2+i)*3, y=-4+u*68;
      const c=CF[i%5], a=u*TAU*3+i;
      line(b,x-Math.cos(a)*2,y-Math.sin(a)*1.5,x+Math.cos(a)*2,y+Math.sin(a)*1.5,1.8,c,0.9);
    }
    ellipse(b,cx,gy+1,27,3,[210,210,225]);
    rrect(b,cx-23,gy-14,46,15,3,(px,py)=>mix([255,130,190],[220,80,150],(py-gy+14)/15));
    rect(b,cx-23,gy-7,46,2,[255,235,245],0.8);
    rrect(b,cx-16,gy-26,32,13,3,(px,py)=>mix([255,252,248],[232,222,226],(py-gy+26)/13));
    for(let i=0;i<7;i++) disc(b,cx-14+i*4.7,gy-13.5,2.2+(i%2)*0.9,[255,252,248]);
    for(let i=0;i<8;i++) disc(b,cx-20+i*5.7,gy-0.5-(i%2),1.8,[255,235,245]);
    [[-9,[80,170,255]],[0,[255,220,60]],[9,[110,230,130]]].forEach(([dx,c],i)=>{
      const x=cx+dx;
      rect(b,x-1.6,gy-37,3.2,11,c); rect(b,x-1.6,gy-33,3.2,1.4,[255,255,255],0.8);
      const f=Math.sin(p/C*TAU*C*5+i*2.1), fh=6.5+f*1.2;
      glow(b,x,gy-42,10,[255,170,40],0.55);
      ellipse(b,x+f*0.5,gy-41,2.2,fh*0.65,[255,140,30]); ellipse(b,x+f*0.3,gy-40.5,1.2,fh*0.45,[255,235,130]);
    });
  });

/* ── Combine qui vibre ── */
notif('appel','Appel entrant','MAISON',
  "Le combiné vert vibre et décroche en ondes qui rayonnent, un anneau de sonnerie pulse derrière : « Appel entrant ».",
  'Combiné vibrant + ondes',7.8,
  [['#3cdc64','Combiné'],['#ffffff','Ondes'],['#0a140e','Fond']],
  {l1:'APPEL',l2:'ENTRANT',sub:'DÉCROCHEZ',acc:[60,225,110],bg:[[6,14,10],[10,26,18]]},
  (b,p,C,t,cx,cy)=>{
    const q=cyc(p,C,2.6), ringing=q<0.7?1:0;
    const sh=ringing*Math.sin(p/C*TAU*C*7)*0.12;
    for(let k=0;k<2;k++){ const u=(cyc(p,C,1.3)+k*0.5)%1; ring(b,cx,cy,16+u*14,1.2,[60,225,110],(1-u)*0.6,true); }
    disc(b,cx,cy,19,(px,py)=>mix([80,235,130],[28,160,70],clamp((py-cy+19)/38,0,1)));
    const ox=cx+3, oy=cy-4, a0=Math.PI*0.5+sh, a1=Math.PI*1.12+sh, r=12.5;
    arc(b,ox,oy,r,3.4,a0,a1,[255,255,255]);
    for(const a of [a0,a1]) disc(b,ox+Math.cos(a)*r,oy+Math.sin(a)*r,5,[255,255,255]);
    for(let k=0;k<3;k++){
      const u=(cyc(p,C,0.9)+k/3)%1, rr=r+5+k*4.5;
      arc(b,ox,oy,rr,1.1,-1.05,-0.05,[255,255,255],ringing*(0.35+0.5*Math.sin(u*Math.PI)),true);
    }
  });

/* ── Tuyau qui goutte ── */
notif('fuite','Fuite d\'eau','SÉCURITÉ',
  "Une goutte se détache du joint du tuyau, tombe en s'accélérant, éclabousse et la flaque s'étale en ondes : « Fuite détectée ».",
  'Goutte + éclaboussure + flaque',8,
  [['#3c96ff','Eau'],['#8c919b','Tuyau'],['#ffffff','Titre']],
  {l1:'FUITE',l2:'DÉTECTÉE',sub:'COUPER L\'EAU',acc:[70,160,255],bg:[[6,10,22],[10,20,40]]},
  (b,p,C,t,cx,cy)=>{
    const py0=cy-24, fy=cy+22, px0=cx+5;
    const pw=tri(p/C), wid=11+11*pw;
    ellipse(b,cx,fy+1,wid,3.6,[40,110,230],0.9); ellipse(b,cx-2,fy,wid*0.6,2,[120,190,255],0.6);
    rect(b,cx-30,py0,60,9,(px,py)=>mix([200,204,214],[100,106,122],(py-py0)/9));
    rrect(b,cx-4,py0-3,18,15,2,(px,py)=>mix([170,174,186],[90,96,110],(py-py0)/15));
    disc(b,cx+1,py0+3,1.3,[60,64,76]); disc(b,cx+9,py0+3,1.3,[60,64,76]);
    for(let k=0;k<2;k++){
      const q=(cyc(p,C,1.6)+k*0.5)%1, fall=q<0.62?q/0.62:1, hp=fall*fall;
      const y=py0+12+hp*(fy-py0-14);
      if(q<0.62){
        const sz=2.2+0.6*Math.min(1,fall*5)-0.5*fall;
        poly(b,[px0,y-sz*3.2, px0+sz*0.95,y-sz*0.8, px0-sz*0.95,y-sz*0.8],[110,190,255]);
        disc(b,px0,y,sz,(px,py)=>mix([170,225,255],[40,120,240],clamp((py-y+sz)/(2*sz),0,1)));
      } else {
        const u=(q-0.62)/0.38;
        ring(b,px0,fy+1,2+u*16,0.7,[140,205,255],(1-u)*0.8,true);
        for(let s=0;s<4;s++){ const dx=(s-1.5)*3.2*u*1.6, dy=-Math.sin(Math.min(1,u*1.3)*Math.PI)*(5+s%2*3); disc(b,px0+dx,fy+dy,1.1,[170,225,255],1-u); }
      }
    }
  });

/* ═══ METEO : de vraies scenes ═══════════════════════════════════════ */
const NB=[[-1.7,.3,.85],[-.7,-.3,1.05],[.5,-.6,1.25],[1.7,-.15,1.0],[2.6,.3,.7]];
function nuage(b,x,y,s,li,da){
  const y0=y-1.9*s, h=3*s, col=(px,py)=>mix(li,da,clamp((py-y0)/h,0,1));
  for(const d of NB) disc(b,x+d[0]*s,y+d[1]*s,d[2]*s,col);
  rrect(b,x-2.4*s,y+0.1*s,5.6*s,1.1*s,0.55*s,col);
}
const etiq=(b,txt)=>{ vtext(b,txt,5,53,7,[0,0,0],{a:0.55,th:1.6}); vtext(b,txt,4,52,7,[255,255,255],{th:1.2}); };
const STAR=[]; for(let i=0;i<90;i++) STAR.push([rnd(i,1)*W, rnd(i,2), rnd(i,3)]);
function etoiles(b,p,C,n,ymax,k){
  for(let i=0;i<n;i++){
    const s=STAR[i], tw=0.35+0.65*Math.abs(Math.sin(p/C*TAU*(1+Math.floor(s[2]*3))+i)), a=tw*k*(0.4+s[2]*0.6);
    if(s[2]>0.8) disc(b,s[0],s[1]*ymax,0.8,[210,225,255],a,true); else addPx(b,s[0],s[1]*ymax,200,215,255,a);
  }
}
function pin(b,x,y,h,col){
  const w=h*0.36;
  rect(b,x-1,y-h*0.14,2,h*0.14,[40,28,20]);
  for(let i=0;i<3;i++){ const ay=y-h+i*h*0.26, by=ay+h*0.45, hw=w*(0.5+i*0.28); poly(b,[x,ay,x+hw,by,x-hw,by],col); }
}
/* pluie : n traits, chacun avec un nombre ENTIER de tours par cycle (boucle exacte) */
function pluie(b,p,C,n,seed,o){
  for(let i=0;i<n;i++){
    const lap=o.l0+Math.floor(rnd(i,seed)*(o.l1-o.l0+1));
    const v=p/C*lap+rnd(i,seed+1), k=Math.floor(v), u=v-k;
    const ki=((k%lap)+lap)%lap, kp=(((k-1)%lap)+lap)%lap;
    const yg=o.yg+rnd(i,seed+3)*o.yd;
    const x0=rnd(i*7+ki,seed+2)*(W+60)-30;
    const y=-o.len+u*(yg+o.len), x=x0+o.sl*y;
    line(b,x-o.sl*o.len,y-o.len,x,y,o.w,o.col,o.a,true);
    if(o.splash&&u<0.1){
      const xp=rnd(i*7+kp,seed+2)*(W+60)-30+o.sl*yg, ag=u/0.1;
      if(xp>-4&&xp<W+4) arc(b,xp,yg,1+ag*3.6,0.55,Math.PI,TAU,[190,215,250],(1-ag)*0.8,true);
    }
  }
}
/* eclair : trace brisee deterministe */
function eclair(b,x0,yg,seed,a,col){
  const pts=[x0,0]; let x=x0;
  for(let i=1;i<=14;i++){ x+=(rnd(seed,i)-0.5)*15; pts.push(x,yg*i/14); }
  polyline(b,pts,7,col,a*0.3,true); polyline(b,pts,3.2,col,a*0.7,true); polyline(b,pts,1.4,[255,255,255],a);
  const k=8; polyline(b,[pts[k],pts[k+1],pts[k]+9+rnd(seed,20)*8,pts[k+1]+10,pts[k]+13+rnd(seed,21)*8,pts[k+1]+22],1.8,col,a*0.8,true);
}
const flash=(p,C,ev)=>{ let m=0; for(const e of ev){ const d=p-e*C; if(d<0||d>1.4) continue;
  m=Math.max(m, d<0.1?1:d<0.16?0.25:d<0.26?0.85:Math.exp(-(d-0.26)*7)*0.6); } return m; };
const boltOn=(p,C,e)=>{ const d=p-e*C; return d>=0&&d<0.26; };

/* ── Averse ── */
P('rainstorm','Averse','MÉTÉO',
  "Une pluie dense sous un ciel d'ardoise : trois plans de gouttes en diagonale, éclaboussures en couronnes sur le sol détrempé et reflets de la chaussée.",
  'Pluie 3 plans + éclaboussures',7,
  [['#8fc6ff','Gouttes'],['#ffffff','Éclaboussures'],['#0a1420','Ciel d\'ardoise']],
  function(b,t){
    const C=7, p=t%C;
    vgrad(b,[14,22,36],[44,60,82]);
    for(let i=0;i<6;i++) nuage(b,((p/C*1+i/6)%1)*(W+90)-45,4+(i%2)*3,13,[78,92,112],[36,46,62]);
    pluie(b,p,C,34,10,{l0:14,l1:18,yg:50,yd:3,len:7,w:0.9,sl:0.22,col:[130,160,200],a:0.28});
    rect(b,0,50,W,14,(x,y)=>mix([36,48,66],[14,20,30],(y-50)/14));
    for(let i=0;i<7;i++) rect(b,(i*37+13)%W,53+(i*5)%9,18+(i%3)*8,0.9,[110,140,185],0.35);
    pluie(b,p,C,46,20,{l0:20,l1:26,yg:52,yd:9,len:11,w:1.1,sl:0.24,col:[170,205,250],a:0.6,splash:true});
    pluie(b,p,C,16,30,{l0:26,l1:32,yg:56,yd:7,len:16,w:1.6,sl:0.26,col:[220,238,255],a:0.8,splash:true});
    etiq(b,'AVERSE');
    bloom(b,0.2,2,150);
  });

/* ── Orage (scene) ── */
P('storm','Orage','MÉTÉO',
  "Des cumulonimbus roulent sur la ville endormie, la pluie fouette l'air et l'éclair déchire le ciel en éclairant tout le décor d'un flash bleuté.",
  'Nuages + éclair ramifié + flash',8,
  [['#ffffff','Éclair'],['#8fc6ff','Pluie'],['#141a28','Ciel']],
  function(b,t){
    const C=8, p=t%C, ev=[0.22,0.34,0.74];
    const f=flash(p,C,ev);
    vgrad(b,[10,12,24],[30,34,52]);
    for(let i=0;i<5;i++) nuage(b,((p/C*1+i/5)%1)*(W+120)-60,12+(i%2)*6,17-(i%3)*2,[84,88,112],[26,28,44]);
    glow(b,40,22,38,[110,130,255],f*0.7); glow(b,100,22,34,[110,130,255],f*0.5);
    for(let i=0;i<3;i++) nuage(b,((p/C*2+i/3+0.1)%1)*(W+90)-45,2,13,[56,58,80],[18,20,32]);
    // skyline
    for(let i=0;i<11;i++){ const x=i*12-2, h=10+rnd(i,4)*18; rect(b,x,60-h,10,h+4,mix([14,16,26],[48,54,84],f*0.7));
      for(let w=0;w<3;w++) if(rnd(i,w+9)<0.4) rect(b,x+2+w*3,60-h+3+rnd(i,w)*h*0.6,1.5,1.6,[255,200,110],0.7); }
    rect(b,0,58,W,6,mix([10,12,18],[40,46,70],f));
    pluie(b,p,C,64,40,{l0:18,l1:24,yg:52,yd:10,len:11,w:1.0,sl:0.3,col:[150,185,235],a:0.5,splash:true});
    for(let i=0;i<ev.length;i++) if(boltOn(p,C,ev[i])) eclair(b,28+rnd(i,3)*70,56,i+1,1,[150,170,255]);
    voile(b,1);
    for(let i=0;i<b.length;i+=3){ const k=f*0.1; b[i]+=60*k; b[i+1]+=70*k; b[i+2]+=110*k; }
    etiq(b,'ORAGE');
    bloom(b,0.35,2,120);
  });

/* ── Aurore boreale : rideaux de bruit periodique ── */
const MONT=[]; for(let x=0;x<=W;x+=4) MONT.push(x, 55-6*Math.sin(x*0.05)-5*Math.sin(x*0.13+1)-3*rnd(x,8));
MONT.push(W,H,0,H);
P('aurora','Aurore boréale','MÉTÉO',
  "Trois rideaux de lumière verts et violets ondulent dans le ciel polaire, rayures verticales vivantes, au-dessus des sapins et de la montagne.",
  'Rideaux de bruit + étoiles',10,
  [['#00ffa0','Rideau vert'],['#a050ff','Rideau violet'],['#020818','Nuit polaire']],
  function(b,t){
    const C=10, p=t%C, a=p/C;
    vgrad(b,[2,5,20],[8,20,34]);
    etoiles(b,p,C,70,40,1);
    for(let l=0;l<3;l++){
      const gain=[0.7,0.45,0.3][l], BS=new Float32Array(33), HS=new Float32Array(33);
      for(let g=0;g<=32;g++){ const nx=g*0.12+l*9;
        BS[g]=30+l*3+24*(noise3(nx,l*3.3,a*3,3,l)-0.5); HS[g]=14+22*noise3(nx*1.3,7.7+l,a*3,3,l+3); }
      for(let x=0;x<W;x++){
        const g=x>>2, f=x/4-g, base=lerp(BS[g],BS[g+1],f), hgt=lerp(HS[g],HS[g+1],f);
        const ray=Math.pow(noise3(x*0.3+l*5,4.2+l,a*6,6,9+l),1.6)*2.4;
        for(let y=Math.max(0,Math.floor(base-hgt));y<=base+3;y++){
          const u=Math.max(0,(y-(base-hgt))/hgt), e=u*u*Math.sqrt(u)*(1-smooth(base,base+4,y))*ray*gain;
          if(!(e>0.01)) continue;
          const c=mix([150,60,255],[50,255,150],Math.pow(u,1.4));
          addPx(b,x,y,c[0],c[1],c[2],e);
        }
      }
    }
    poly(b,MONT,[4,8,14]);
    for(let i=0;i<22;i++){ const x=i*6+(i%3)*2, y=60+(i%2)*1.5; pin(b,x,y,9+rnd(i,1)*10,[3,9,12]); }
    bloom(b,0.35,3,60);
  });

/* ── Meteores ── */
P('meteor','Météores','AMBIANCE',
  "Une nuit d'étoiles filantes : les météores traversent le ciel en diagonale avec leur longue traîne incandescente et leur tête lumineuse.",
  'Traînées effilées + lueurs',7,
  [['#ffd0a0','Tête'],['#ff6020','Traîne'],['#000410','Nuit']],
  function(b,t){
    const C=7, p=t%C;
    vgrad(b,[1,3,14],[16,10,38]);
    glow(b,30,50,34,[60,30,110],0.5); glow(b,100,20,30,[20,50,110],0.45);
    etoiles(b,p,C,90,60,1);
    for(let i=0;i<9;i++){
      const lap=1+(i%2), v=p/C*lap+i/9*1.0+rnd(i,2)*0.2, u=v-Math.floor(v), vis=0.3;
      if(u>vis) continue;
      const q=u/vis, k=Math.floor(v)%lap, xs=20+rnd(i*5+k,3)*130, ys=-10+rnd(i*5+k,4)*30;
      const dx=-0.82, dy=0.57, L=60+rnd(i,6)*50, hx=xs+dx*L*1.4*q*2, hy=ys+dy*L*1.4*q*2;
      const tl=40+rnd(i,7)*30, tx=hx-dx*tl, ty=hy-dy*tl, a=Math.sin(q*Math.PI), s=1.2+rnd(i,8)*1.4;
      poly(b,[tx,ty,hx-dy*s,hy+dx*s,hx+dy*s,hy-dx*s],[255,110,40],0.55*a,true);
      line(b,hx-dx*tl*0.5,hy-dy*tl*0.5,hx,hy,1.1,[255,200,140],0.8*a,true);
      glow(b,hx,hy,4+s,[255,200,150],0.9*a);
      disc(b,hx,hy,s*0.7,[255,250,235],a);
    }
    bloom(b,0.4,2,70);
  });

/* ── Soleil ── */
const COL=[]; for(let x=0;x<=W;x+=4) COL.push(x, 52+4*Math.sin(x*0.05+1)+2*Math.sin(x*0.13));
COL.push(W,H,0,H);
P('soleil','Météo soleil','MÉTÉO',
  "Un grand soleil rayonnant dans un ciel bleu : douze rayons qui respirent en tournant, halo, reflets d'objectif, petits nuages et collines vertes. « Ensoleillé ».",
  'Rayons tournants + halo + nuages',8,
  [['#ffd228','Soleil'],['#ff9628','Rayons'],['#3c8cff','Ciel']],
  function(b,t){
    const C=8, p=t%C, sx=90, sy=22;
    vgrad(b,[34,112,230],[150,208,255]);
    glow(b,sx,sy,34,[255,230,150],0.8);
    const a0=p/C*(TAU/12);
    for(let k=0;k<12;k++){
      const a=a0+k*TAU/12, len=27+(k%2?8:0)+3*Math.sin(p/C*TAU*2+k);
      poly(b,[sx+Math.cos(a-0.08)*17,sy+Math.sin(a-0.08)*17, sx+Math.cos(a)*len,sy+Math.sin(a)*len, sx+Math.cos(a+0.08)*17,sy+Math.sin(a+0.08)*17],[255,222,100],0.5,true);
    }
    disc(b,sx,sy,15.5,(x,y)=>mix([255,254,225],[255,196,50],clamp(Math.hypot(x-sx,y-sy)/15.5,0,1)));
    for(const [d,r,al] of [[0.35,3,0.25],[0.6,5,0.18],[0.85,2.4,0.3],[1.15,7,0.12]])
      disc(b,sx+(30-sx)*d,sy+(60-sy)*d,r,[255,235,170],al,true);
    for(let i=0;i<3;i++) nuage(b,((p/C*(1+i%2)+i/3)%1)*(W+90)-45,16+i*10+(i%2)*6,6+i*2,[255,255,255],[208,222,242]);
    poly(b,COL,(x,y)=>mix([70,190,70],[26,120,50],clamp((y-48)/16,0,1)));
    poly(b,[0,H,0,58,30,54,62,60,W,H],[24,100,44],0.7);
    etiq(b,'ENSOLEILLÉ');
    bloom(b,0.3,3,170);
  });

/* ── Nuageux ── */
const LND=[]; for(let x=0;x<=W;x+=4) LND.push(x, 50+3*Math.sin(x*0.06)+3*Math.sin(x*0.17+2));
LND.push(W,H,0,H);
P('nuageux','Météo nuageux','MÉTÉO',
  "Un ciel entièrement couvert : trois épaisseurs de nuages en dégradé défilent à des vitesses différentes, du gris perle au gris plomb, au-dessus de collines voilées.",
  'Nuages 3 plans en parallaxe',8,
  [['#d2d7e1','Nuage clair'],['#8c919b','Nuage sombre'],['#58627a','Ciel']],
  function(b,t){
    const C=8, p=t%C;
    vgrad(b,[78,90,112],[170,178,194]);
    for(let i=0;i<5;i++) nuage(b,((p/C*1+i/5)%1)*(W+110)-55,10+(i*7)%14,6,[196,202,216],[150,158,176]);
    poly(b,LND,[110,120,138]);
    for(let i=0;i<4;i++) nuage(b,((p/C*2+i/4+0.1)%1)*(W+130)-65,22+(i*9)%16,10,[222,227,236],[160,168,186]);
    for(let i=0;i<3;i++) nuage(b,((p/C*3+i/3+0.2)%1)*(W+170)-85,36+(i*11)%14,15,[244,247,251],[170,178,198]);
    etiq(b,'NUAGEUX');
  });

/* ── Pluie douce ── */
P('pluie','Météo pluie','MÉTÉO',
  "Un lourd ciel gris laisse tomber une pluie fine sur la chaussée, des ronds se forment dans les flaques et un parapluie rouge passe sous l'averse. « Pluie prévue ».",
  'Pluie + flaques + parapluie',8,
  [['#8c919b','Nuage'],['#50a0ff','Gouttes'],['#dc2832','Parapluie']],
  function(b,t){
    const C=8, p=t%C;
    vgrad(b,[40,52,72],[88,102,124]);
    for(let i=0;i<7;i++) nuage(b,((p/C+i/7)%1)*(W+100)-50,5+(i%2)*4,13,[130,140,156],[66,76,94]);
    rect(b,0,50,W,14,(x,y)=>mix([54,66,86],[22,30,44],(y-50)/14));
    for(const [fx,fy,fw] of [[18,55,20],[58,58,26],[100,54,16]]){
      ellipse(b,fx,fy,fw,2.6,[84,106,138],0.8);
      for(let k=0;k<2;k++){ const u=(cyc(p,C,2)+k*0.5+fx/300)%1, rr=1+u*(fw*0.5), pts=[];
        for(let i=0;i<=16;i++){ const an=i/16*TAU; pts.push(fx+Math.cos(an)*rr,fy+Math.sin(an)*rr*0.22); }
        polyline(b,pts,0.8,[190,215,255],(1-u)*0.7,true); }
    }
    pluie(b,p,C,70,50,{l0:9,l1:12,yg:48,yd:12,len:9,w:1.0,sl:0.1,col:[150,185,235],a:0.55});
    const ux=104+3*Math.sin(p/C*TAU), uy=40;
    const dome=[]; for(let i=0;i<=12;i++){ const an=Math.PI+i/12*Math.PI; dome.push(ux+Math.cos(an)*17,uy+Math.sin(an)*12); }
    poly(b,dome,(x)=>mix([240,70,80],[190,20,34],clamp((x-ux+17)/34,0,1)));
    for(let i=-2;i<=2;i++) line(b,ux,uy-12,ux+i*7,uy,0.8,[130,10,24],0.7);
    polyline(b,[ux,uy,ux,uy+14,ux-2.5,uy+17,ux-5,uy+14],1.6,[60,60,72]);
    etiq(b,'PLUIE PRÉVUE');
    bloom(b,0.12,2,170);
  });

/* ── Neige ── */
P('neige','Météo neige','MÉTÉO',
  "Les flocons tombent en trois plans sur un paysage de sapins enneigés, quelques grands cristaux à six branches tournent lentement. « Neige ».",
  'Flocons 3 plans + cristaux',9,
  [['#b4b9c3','Nuage'],['#ffffff','Flocons'],['#1c2440','Crépuscule']],
  function(b,t){
    const C=9, p=t%C;
    vgrad(b,[26,34,62],[96,112,150]);
    for(let i=0;i<7;i++) nuage(b,((p/C+i/7)%1)*(W+100)-50,4+(i%2)*3,12,[170,178,196],[96,104,128]);
    poly(b,[0,H,0,48,28,42,60,50,96,41,W,47,W,H],[150,164,196]);
    for(let i=0;i<9;i++) pin(b,6+i*15+(i%3)*3,52+(i%2)*3,12+rnd(i,2)*8,[34,56,70]);
    poly(b,[0,H,0,56,24,53,52,57,80,54,110,57,W,53,W,H],(x,y)=>mix([248,250,255],[190,205,235],clamp((y-52)/12,0,1)));
    for(let i=0;i<9;i++) pin(b,10+i*14.5+(i%2)*4,59+(i%2)*2,18+rnd(i,3)*10,(x,y)=>mix([22,60,50],[10,34,30],clamp((y-40)/26,0,1)));
    const layers=[[34,0.85,2,3,0.6],[22,1.4,3,4,0.85],[12,2.1,4,5,1]];
    layers.forEach(([n,r,l0,l1,a],ly)=>{
      for(let i=0;i<n;i++){
        const lap=l0+(i%2)*(l1-l0), v=p/C*lap+rnd(i,ly*9+1), u=v-Math.floor(v);
        const x=rnd(i,ly*9+2)*W+Math.sin(u*TAU*2+i)*(2+ly*1.5), y=-4+u*(H+8);
        disc(b,x,y,r,[255,255,255],a);
      }
    });
    for(let i=0;i<3;i++){
      const u=(p/C*2+i/3)%1, x=18+i*46+Math.sin(u*TAU)*4, y=-6+u*(H+12), an=p/C*TAU*(i+1), R=4.6;
      for(let k=0;k<3;k++){ const a=an+k*Math.PI/3; line(b,x-Math.cos(a)*R,y-Math.sin(a)*R,x+Math.cos(a)*R,y+Math.sin(a)*R,1.0,[240,248,255],0.95); }
      disc(b,x,y,1.2,[255,255,255]);
    }
    etiq(b,'NEIGE');
    bloom(b,0.18,2,170);
  });

/* ── Orage (gros plan) ── */
P('orage','Météo orage','MÉTÉO',
  "Un énorme nuage noir occupe le ciel, le flash blanc illumine ses entrailles et l'éclair jaune frappe jusqu'au sol. « Orage ».",
  'Gros nuage + éclair + flash',6,
  [['#50505a','Nuage'],['#ffe63c','Éclair'],['#ffffff','Flash']],
  function(b,t){
    const C=6, p=t%C, ev=[0.28,0.5], f=flash(p,C,ev);
    vgrad(b,mix([20,20,34],[90,90,140],f*0.6),mix([36,36,56],[110,110,150],f*0.6));
    const tn=[[26,30,20],[96,32,20],[62,36,16],[14,14,16],[112,12,18],[44,8,18],[82,6,15]];
    for(const [x,y,s] of tn){
      const dx=6*Math.sin(p/C*TAU)*(s>22?1:-1);
      nuage(b,x+dx,y,s*0.85,mix([104,104,132],[200,200,235],f*0.6),mix([14,14,24],[90,90,130],f*0.6));
    }
    glow(b,64,22,32,[200,200,255],f*0.3);
    pluie(b,p,C,40,60,{l0:11,l1:15,yg:56,yd:6,len:8,w:0.9,sl:0.12,col:[140,170,220],a:0.4});
    for(let i=0;i<ev.length;i++) if(boltOn(p,C,ev[i])){
      eclair(b,44+i*34,60,3+i*5,1,[255,230,60]);
    }
    etiq(b,'ORAGE');
    bloom(b,0.3,2,200);
  });

/* ── Brouillard : brume cylindrique, derive en boucle exacte ── */
function brume(b,p,C,wr,fy,sz,col,amp,y0,y1,s){
  const GX=32, GY=16, row=[], a=p/C, R=1.05;
  for(let gy=0;gy<=GY;gy++){ const r=new Float32Array(GX+1);
    for(let gx=0;gx<=GX;gx++){ const an=(gx/GX+wr*a)*TAU;
      r[gx]=0.65*noise3(R*Math.cos(an),R*Math.sin(an),gy*fy+sz,0,s)+0.35*noise3(R*2*Math.cos(an),R*2*Math.sin(an),gy*fy*2+sz,0,s+5); }
    row.push(r); }
  for(let y=y0;y<=y1;y++){
    const gy=y/4, g0=Math.floor(gy), g1=Math.min(GY,g0+1), fyv=gy-g0;
    for(let x=0;x<W;x++){
      const gx=x/4, i0=Math.floor(gx), i1=Math.min(GX,i0+1), fxv=gx-i0;
      const v=lerp(lerp(row[g0][i0],row[g0][i1],fxv),lerp(row[g1][i0],row[g1][i1],fxv),fyv);
      const al=clamp((v-0.36)*2.4,0,1)*amp;
      if(al>0.01) setPx(b,x,y,col[0],col[1],col[2],al);
    }
  }
}
P('brouillard','Météo brouillard','MÉTÉO',
  "Des nappes de brume épaisses glissent à des vitesses différentes devant une forêt de sapins qui s'efface avec la distance. « Brouillard ».",
  'Brume en bruit + sapins en profondeur',8,
  [['#aaafb9','Brume'],['#6e737d','Forêt'],['#3c4658','Ciel']],
  function(b,t){
    const C=8, p=t%C;
    vgrad(b,[96,106,122],[150,158,168]);
    for(let i=0;i<14;i++) pin(b,i*10+(i%3)*2,50,16+rnd(i,1)*8,[104,116,130]);
    brume(b,p,C,1,0.35,0.5,[176,184,194],0.8,0,63,1);
    for(let i=0;i<10;i++) pin(b,i*14+3+(i%2)*5,56,26+rnd(i,2)*10,[66,78,92]);
    brume(b,p,C,-1,0.4,3.1,[168,176,188],0.7,10,63,2);
    for(let i=0;i<6;i++) pin(b,i*24+10+(i%2)*6,66,42+rnd(i,3)*14,[36,44,56]);
    brume(b,p,C,2,0.5,7.3,[190,196,204],0.5,30,63,3);
    etiq(b,'BROUILLARD');
  });

/* ── Vent : drapeau, arbre, herbes, feuilles ── */
P('vent','Météo vent fort','MÉTÉO',
  "Une bourrasque couche l'herbe, plie l'arbre, emporte les feuilles et déploie un drapeau tricolore qui claque. Traînées de vent et nuages filants. « Vent fort ».",
  'Drapeau + arbre + feuilles + traînées',8,
  [['#b4dcff','Vent'],['#ffffff','Drapeau'],['#2a78d0','Ciel']],
  function(b,t){
    const C=8, p=t%C, a=p/C*TAU;
    vgrad(b,[50,130,224],[176,218,250]);
    for(let i=0;i<5;i++){ const x=((p/C*(4+i%2)+i/5)%1)*(W+120)-60.37, y=8+i*9;
      ellipse(b,x,y,22+i*2,2.2+(i%2),[255,255,255],0.5); ellipse(b,x+10,y-1.5,12,1.6,[255,255,255],0.6); }
    rect(b,0,58,W,6,[40,120,54]);
    // drapeau
    const px=100, py=8;
    rect(b,px-1,py-3,2.4,52,[210,210,220]); disc(b,px,py-4,2.2,[255,215,80]);
    const N=30, fw=30, fh=19;
    for(let i=0;i<N;i++){
      const u0=i/N, u1=(i+1)/N, amp=1+u0*5;
      const y0=py+3+amp*Math.sin(u0*9-a*3), y1=py+3+(1+u1*5)*Math.sin(u1*9-a*3);
      const sh=0.78+0.28*Math.cos(u0*9-a*3), col=u0<1/3?[30,70,200]:u0<2/3?[246,246,250]:[225,35,45];
      poly(b,[px+1+u0*fw,y0,px+1+u1*fw+0.4,y1,px+1+u1*fw+0.4,y1+fh,px+1+u0*fw,y0+fh],[col[0]*sh,col[1]*sh,col[2]*sh]);
    }
    // arbre
    const bend=Math.sin(a*2)*3+8;
    polyline(b,[24,63,24+bend*0.2,50,24+bend*0.6,38,24+bend,28],4,[74,52,34]);
    const fx=24+bend, fy=22+Math.sin(a*2+1)*1.5;
    for(const [dx,dy,r] of [[-9,3,9],[7,2,10],[0,-6,11],[-2,6,8]]) disc(b,fx+dx+bend*0.15,fy+dy,r,(x,y)=>mix([96,184,84],[34,110,50],clamp((y-fy+14)/28,0,1)));
    // herbes
    for(let x=2;x<W;x+=3){ const h=5+rnd(x,1)*4, bd=3.5+2.5*Math.sin(a*3+x*0.15); line(b,x,63,x+bd,63-h,1.3,[70,170,70],0.95); }
    // traînées de vent et feuilles
    for(let i=0;i<6;i++){ const lap=3+(i%3), v=(p/C*lap+i/6)%1, x=v*(W+90)-60, y=14+i*8+rnd(i,3)*3, pts=[];
      for(let k=0;k<=8;k++) pts.push(x+k*7,y+Math.sin(k*0.9+a*2+i)*1.6);
      polyline(b,pts,1.2,[255,255,255],0.55*Math.sin(v*Math.PI),true); }
    for(let i=0;i<12;i++){ const lap=3+(i%4), v=(p/C*lap+rnd(i,5))%1, x=v*(W+40)-20, y=20+rnd(i,6)*38+Math.sin(v*TAU*2+i)*6, an=v*TAU*3+i;
      const c=i%3?[120,196,70]:[230,150,40];
      line(b,x-Math.cos(an)*2.4,y-Math.sin(an)*1.6,x+Math.cos(an)*2.4,y+Math.sin(an)*1.6,2.2,c); }
    etiq(b,'VENT FORT');
    bloom(b,0.12,2,190);
  });


})();

/* ═════ MATRIX — 10 animations ═════
   Realise par domo-lab31 - Kenny3231
   Pluie de code deterministe et bouclante : chaque colonne a sa vitesse
   (nombre entier de tours par cycle), sa traine, ses glyphes qui
   changent par tick cyclique. Glyphes pixel (mini katakana 3x5 ou 5x7). */
(()=>{

/* mini katakana 3x5 */
const KANA=[
 ['111','010','111','010','010'],['101','111','101','010','010'],['010','111','010','010','110'],
 ['111','001','111','100','111'],['110','010','111','010','011'],['111','101','001','010','100'],
 ['010','111','101','001','010'],['101','101','111','001','001'],['111','001','010','110','001'],
 ['010','010','111','101','010'],['110','001','111','001','110'],['111','010','010','110','010'],
 ['001','111','011','101','001'],['111','001','111','001','111'],['100','111','100','111','100'],
 ['011','010','111','010','110'],
];
const G3=KANA.concat('0123456789'.split('').map(c=>F3[c]));
const G7=Object.keys(F7).filter(c=>'ABCDEFGHJKMNPRSTUVXYZ0123456789+-/#%?'.includes(c)).map(c=>F7[c]);

function glyph(b,g,x,y,s,col,a,add){
  for(let r=0;r<g.length;r++) for(let c=0;c<g[r].length;c++){
    if(g[r][c]!=='1') continue;
    for(let dy=0;dy<s;dy++) for(let dx=0;dx<s;dx++) putPx(b,x+c*s+dx,y+r*s+dy,col,a,add);
  }
}

/* pluie : o = {kind,s,px,py,l0,l1,t0,t1,pal:{head,mid,dark},amp,K} */
function rain(b,p,C,o){
  const G=o.kind==='7'?G7:G3, gw=o.kind==='7'?5:3, gh=o.kind==='7'?7:5;
  const cols=Math.ceil(W/o.px), rows=Math.ceil(H/o.py)+1, K=o.K||12;
  for(let c=0;c<cols;c++){
    const lap=o.l0+Math.floor(rnd(c,1)*(o.l1-o.l0+1)), L=o.t0+rnd(c,2)*(o.t1-o.t0);
    const head=((p/C*lap+rnd(c,3))%1)*(rows+L), hr=Math.floor(head);
    const x=c*o.px+((o.px-gw*o.s)>>1);
    for(let age=0;age<L;age++){
      const r=hr-age; if(r<0||r>=rows) continue;
      const tick=Math.floor(p/C*K+rnd(c*97+r,5)*K)%K;
      const g=G[Math.floor(rnd(c*61+r,100+tick)*G.length)];
      const br=Math.pow(1-age/L,1.5)*o.amp;
      const col=age===0?o.pal.head:age===1?mix(o.pal.head,o.pal.mid,0.55):mix(o.pal.dark,o.pal.mid,br);
      glyph(b,g,x,r*o.py+((o.py-gh*o.s)>>1),o.s,col,age<2?1:0.25+0.75*br);
    }
  }
}
const mot=(b,txt,size,p,C,pal,a0,a1)=>{
  const m=fenetre(p,C*a0,C*a1,C*0.06);
  if(m<=0) return m;
  const w=vtextW(txt,size), x=(W-w)/2, y=(H-size)/2;
  rect(b,0,y-7,W,size+14,[0,0,0],0.62*m);
  const wipe=lerp(x,x+w+4,easeOut((p-C*a0)/(C*0.1)));
  vtext(b,txt,x,y,size,pal.mid,{th:size*0.4,a:0.25*m,add:true,x1:wipe});
  vtext(b,txt,x,y,size,pal.head,{a:m,x1:wipe});
  return m;
};

const GREEN={head:[200,255,215],mid:[0,255,65],dark:[0,40,14]};
const BLUE={head:[190,240,255],mid:[0,170,255],dark:[0,20,44]};
const RED={head:[255,205,205],mid:[255,24,24],dark:[46,0,0]};
const GOLD={head:[255,246,190],mid:[255,184,0],dark:[46,32,0]};

/* ── Les quatre pluies ── */
P('matrix','Matrix — pluie digitale','DIGITAL RAIN',
  "Vraie pluie de code : 32 colonnes de glyphes katakana, chacune avec sa vitesse et sa traîne exponentielle, tête blanc-vert. À la fin du cycle la pluie s'assombrit et le mot MATRIX se grave au centre.",
  'Colonnes indépendantes + traînée + mot final',9,
  [['#c8ffd0','Tête'],['#00ff41','Code'],['#003b12','Traîne']],
  function(b,t){
    const C=9, p=t%C; clear(b,0,3,0);
    const m=fenetre(p,C*0.62,C*0.96,C*0.06);
    rain(b,p,C,{kind:'3',s:1,px:4,py:6,l0:4,l1:8,t0:7,t1:18,pal:GREEN,amp:1-0.7*m});
    mot(b,'MATRIX',20,p,C,GREEN,0.62,0.96);
    bloom(b,0.3,2,90);
  });

P('matrixblue','Matrix bleu','MATRIX',
  "La pluie de code en cyan glacial, composée de plus grands glyphes 5×7 : colonnes plus larges, traînées froides, mot MATRIX en fin de cycle.",
  'Glyphes 5×7 bleus + mot final',9,
  [['#a8ecff','Tête'],['#00b4ff','Code'],['#001a2e','Traîne']],
  function(b,t){
    const C=9, p=t%C; clear(b,0,2,6);
    const m=fenetre(p,C*0.62,C*0.96,C*0.06);
    rain(b,p,C,{kind:'7',s:1,px:6,py:8,l0:3,l1:6,t0:10,t1:22,pal:BLUE,amp:1-0.7*m,K:10});
    mot(b,'MATRIX',20,p,C,BLUE,0.62,0.96);
    bloom(b,0.3,2,90);
  });

P('matrixred','Matrix rouge','MATRIX',
  "La pluie de code virée au rouge sang, en gros glyphes doublés, plus lente et plus menaçante ; le mot MATRIX s'imprime en fin de cycle.",
  'Gros glyphes rouges, rythme lourd',9,
  [['#ffc8c8','Tête'],['#ff1010','Code'],['#2e0000','Traîne']],
  function(b,t){
    const C=9, p=t%C; clear(b,6,0,0);
    const m=fenetre(p,C*0.62,C*0.96,C*0.06);
    rain(b,p,C,{kind:'3',s:2,px:8,py:12,l0:2,l1:4,t0:6,t1:14,pal:RED,amp:1-0.7*m,K:8});
    mot(b,'MATRIX',20,p,C,RED,0.62,0.96);
    bloom(b,0.35,2,90);
  });

P('matrixgold','Matrix doré','MATRIX',
  "La pluie de code en or, version luxe : colonnes serrées, longues traînées chaudes et paillettes qui scintillent, mot MATRIX en lettres d'or.",
  'Colonnes serrées dorées + paillettes',9,
  [['#fff3b0','Tête'],['#ffb800','Code'],['#2e2000','Traîne']],
  function(b,t){
    const C=9, p=t%C; clear(b,5,3,0);
    const m=fenetre(p,C*0.62,C*0.96,C*0.06);
    rain(b,p,C,{kind:'3',s:1,px:4,py:6,l0:3,l1:6,t0:12,t1:24,pal:GOLD,amp:1-0.7*m,K:16});
    for(let i=0;i<26;i++){ const k=Math.max(0,Math.sin(p/C*TAU*(2+i%3)+i*1.7));
      disc(b,rnd(i,1)*W,rnd(i,2)*H,1.1,[255,240,170],k*k*0.9*(1-m),true); }
    mot(b,'MATRIX',20,p,C,GOLD,0.62,0.96);
    bloom(b,0.35,2,90);
  });

/* ── Wake up Neo : machine a ecrire plein ecran ── */
const scan=(b,k)=>{ for(let y=1;y<H;y+=2) for(let i=y*W*3;i<(y+1)*W*3;i++) b[i]*=k; };
P('wakeup','Wake up Neo','MATRIX',
  "Sur un écran cathodique, « WAKE UP, NEO... » s'écrit lettre après lettre en vert phosphore, curseur bloc clignotant, la pluie de code veille en fond ; puis le message s'efface.",
  'Machine à écrire + pluie de fond + lignes CRT',10,
  [['#00ff41','Phosphore'],['#c8ffd0','Curseur'],['#000000','Fond']],
  function(b,t){
    const C=10, p=t%C; clear(b,0,2,0);
    rain(b,p,C,{kind:'3',s:1,px:4,py:6,l0:3,l1:6,t0:6,t1:14,pal:GREEN,amp:0.28});
    const L1='WAKE UP,', L2='NEO...', all=L1+L2;
    let n;
    if(p<5.6) n=Math.min(all.length,Math.floor(p/0.4)); else if(p<7.2) n=all.length;
    else n=Math.max(0,all.length-Math.floor((p-7.2)/0.16));
    const s1=L1.slice(0,Math.min(n,L1.length)), s2=n>L1.length?L2.slice(0,n-L1.length):'';
    const S=17, x=8;
    rect(b,0,10,W,44,[0,0,0],0.55);
    vtext(b,s1,x,14,S,[0,255,65],{th:S*0.4,a:0.2,add:true}); vtext(b,s1,x,14,S,[120,255,150]);
    if(s2){ vtext(b,s2,x,35,S,[0,255,65],{th:S*0.4,a:0.2,add:true}); vtext(b,s2,x,35,S,[120,255,150]); }
    const onLine2=n>L1.length, cw=Math.max(0,(onLine2?vtextW(s2,S):vtextW(s1,S))), cy=onLine2?35:14;
    if(Math.floor(p*3)%2===0&&p<9.4) rect(b,x+cw+3,cy,9,S,[200,255,208]);
    scan(b,0.8); bloom(b,0.3,2,90);
  });

/* ── Pilule rouge ou bleue ── */
function pilule(b,cx,cy,col,hi,ang,k,sel){
  const L=17, dx=Math.cos(ang)*L, dy=Math.sin(ang)*L;
  if(sel>0.05) glow(b,cx,cy,28,col,0.7*sel);
  const f=0.35+0.65*sel;
  line(b,cx-dx,cy-dy,cx+dx,cy+dy,23*k,[col[0]*0.45*f,col[1]*0.45*f,col[2]*0.45*f]);
  line(b,cx-dx,cy-dy,cx+dx,cy+dy,19*k,[col[0]*f,col[1]*f,col[2]*f]);
  line(b,cx-dx*0.85-Math.sin(ang)*5,cy-dy*0.85+Math.cos(ang)*-5,cx+dx*0.55-Math.sin(ang)*5,cy+dy*0.55+Math.cos(ang)*-5,3.4*k,[255,255,255],0.55*f);
  line(b,cx-dx*0.6+Math.sin(ang)*5,cy-dy*0.6-Math.cos(ang)*5,cx+dx*0.6+Math.sin(ang)*5,cy+dy*0.6-Math.cos(ang)*5,1.4*k,hi,0.35*f);
}
P('pills','Pilule rouge ou bleue','CHOICE',
  "Deux pilules brillantes, la rouge et la bleue, pulsent tour à tour ; celle qui s'éclaire inonde la dalle de sa lueur pendant que l'autre s'éteint. À toi de choisir.",
  'Capsules brillantes + lueur alternée',6,
  [['#ff2b2b','Rouge'],['#2b8bff','Bleue'],['#101018','Fond']],
  function(b,t){
    const C=6, p=t%C, sr=0.5+0.5*Math.cos(p/C*TAU), sb=1-sr, pl=1+0.05*Math.sin(p/C*TAU*6);
    vgrad(b,[8,8,16],[14,10,22]);
    glow(b,32,32,48,[255,43,43],0.4*sr); glow(b,96,32,48,[43,139,255],0.4*sb);
    for(let x=0;x<W;x+=4) rect(b,x,0,1,H,[255,255,255],0.015);
    pilule(b,32,30,[255,43,43],[255,160,160],-0.5,pl*(0.92+0.08*sr),sr);
    pilule(b,96,30,[43,139,255],[160,210,255],0.5,pl*(0.92+0.08*sb),sb);
    const w1=vtextW('ROUGE',8), w2=vtextW('BLEUE',8);
    vtext(b,'ROUGE',32-w1/2,52,8,[255,90,90],{a:0.35+0.65*sr,th:1.3});
    vtext(b,'BLEUE',96-w2/2,52,8,[90,170,255],{a:0.35+0.65*sb,th:1.3});
    const wo=vtextW('OU',9); vtext(b,'OU',64-wo/2,26,9,[230,230,240],{a:0.8,th:1.4});
    bloom(b,0.3,3,100);
  });

/* ── Glitch numerique ── */
const SCR=new Float32Array(W*H*3);   // tampon de travail, entierement reecrit a chaque image
P('glitch','Glitch numérique','CORRUPT',
  "SYSTEM FAILURE : le signal se corrompt par à-coups, des bandes horizontales se décalent brutalement et les canaux rouge et cyan se dissocient autour du texte, sur une trame de points verts.",
  'Bandes décalées + séparation RVB',6,
  [['#ff0040','Canal R'],['#00fff0','Canal C'],['#00ff41','Base']],
  function(b,t){
    const C=6, p=t%C; clear(b,0,3,2);
    for(let y=0;y<H;y+=3) for(let x=((y/3)%2)*2;x<W;x+=4) setPx(b,x,y,0,70+(rnd(x,y)*40),18);
    const S=17, w1=vtextW('SYSTEM',S), w2=vtextW('FAILURE',S);
    vtext(b,'SYSTEM',(W-w1)/2,10,S,[235,235,235]); vtext(b,'FAILURE',(W-w2)/2,34,S,[235,235,235]);
    text3(b,'ERR 0XDEAD',3,2,[255,0,64]); text3(b,'ERR 0X0BAD',W-3-tw3('ERR 0X0BAD')+1,58,[255,0,64]);
    const slot=Math.floor(p/0.75), ph=p-slot*0.75, act=rnd(slot,7)<0.7&&ph<0.3, fr=Math.floor(p*14);
    SCR.set(b);
    const split=act?3+Math.floor(rnd(fr,9)*3):1;
    for(let y=0;y<H;y++){
      let off=0;
      if(act) for(let k=0;k<4;k++){ const y0=Math.floor(rnd(fr,k)*H), hh=2+Math.floor(rnd(fr,k+10)*9);
        if(y>=y0&&y<y0+hh) off=Math.floor((rnd(fr,k+20)-0.5)*40); }
      for(let x=0;x<W;x++){
        const sx=((x+off)%W+W)%W, i=(y*W+x)*3;
        b[i]  =SCR[(y*W+((sx+split)%W))*3];
        b[i+1]=SCR[(y*W+sx)*3+1];
        b[i+2]=SCR[(y*W+((sx-split+W)%W))*3+2]*1.0;
      }
    }
    if(act) for(let k=0;k<2;k++) rect(b,0,Math.floor(rnd(fr,40+k)*H),W,1,[0,255,240],0.35,true);
    bloom(b,0.25,2,140);
  });

/* ── Binaire : vagues de 0 et de 1 ── */
P('binary','Binaire','MATRIX',
  "Une grille de 0 et de 1 en gros chiffres : une vague diagonale balaie la dalle, les bits sous la crête se rafraîchissent et s'illuminent du vert phosphore au blanc.",
  'Grille de bits + vague diagonale',8,
  [['#00ff41','Bit allumé'],['#004d14','Bit éteint'],['#000000','Fond']],
  function(b,t){
    const C=8, p=t%C; clear(b,0,2,0);
    const cols=21, rows=8, a=p/C;
    for(let r=0;r<rows;r++) for(let c=0;c<cols;c++){
      const ph=((c/cols*1.0+r/rows*0.7)-a*2)%1, d=((ph%1)+1)%1;
      const crest=Math.exp(-Math.pow((d-0.5)/0.14,2));
      const tick=Math.floor(a*16+rnd(c,r)*16)%16;
      const bit=rnd(c*31+r,tick+(crest>0.15?7:0))<0.5?'0':'1';
      const k=0.16+0.84*crest, col=mix([0,77,20],[170,255,190],crest);
      text7(b,bit,c*6+1,r*8,col,{a:Math.min(1,k+0.25)});
      if(crest>0.5) text7(b,bit,c*6+1,r*8,[0,255,65],{a:crest*0.25,add:true});
    }
    bloom(b,0.4,2,100);
  });

/* ── Decryptage ── */
const HEX='0123456789ABCDEF';
P('decrypt','Décryptage','MATRIX',
  "« ACCES OK » est d'abord un brouillard de caractères qui se stabilisent un à un en vert ; un flux hexadécimal défile derrière, une barre de progression se remplit et un éclat balaie le mot résolu.",
  'Brouillage progressif + flux hex + progression',9,
  [['#00ff41','Résolu'],['#c8ffd0','Brouillé'],['#000000','Fond']],
  function(b,t){
    const C=9, p=t%C; clear(b,0,2,0);
    for(let r=0;r<2;r++){
      let s=''; for(let i=0;i<40;i++) s+=HEX[Math.floor(rnd(r*40+i,3)*16)]+(i%2?' ':'');
      const tW=tw3(s), x=r%2?scrollLoop(tW,0,W-1,p,18+r*6):W-scrollLoop(tW,0,W-1,p,18+r*6)-tW;
      text3(b,s,x,1+r*7,[0,90,30],{x0:0,x1:W-1});
    }
    const M='ACCES OK', S=15, pitch=15, x0=(W-pitch*M.length+3)/2, G='ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%?+';
    rect(b,0,17,W,30,[0,0,0],0.5);
    for(let i=0;i<M.length;i++){
      const ts=1+i*0.35, ok=p>ts, ch=M[i];
      if(ch===' ') continue;
      const x=x0+i*pitch;
      if(ok){
        const fl=Math.max(0,1-(p-ts)/0.5);
        vtext(b,ch,x,24,S,[0,255,65],{th:S*0.4,a:0.2+fl*0.4,add:true}); vtext(b,ch,x,24,S,mix([0,255,65],[220,255,230],fl));
      } else {
        const g=G[Math.floor(rnd(i,Math.floor(p*22))*G.length)];
        vtext(b,g,x,24,S,[150,255,175],{a:0.75});
      }
    }
    const pct=clamp((p-0.8)/(1+M.length*0.35),0,1);
    if(p>6.8&&p<8.2){ const sx=lerp(-20,W+20,(p-6.8)/1.4); rect(b,sx,19,10,26,[190,255,210],0.22,true); }
    rect(b,14,50,100,3,[0,40,14]); rect(b,14,50,100*pct,3,[0,255,65]);
    text3(b,'DECRYPT '+String(Math.round(pct*100)).padStart(3,' ')+'%',14,56,[0,200,60]);
    scan(b,0.85); bloom(b,0.3,2,100);
  });

/* ── Terminal ── */
P('terminal','Terminal','MATRIX',
  "Une fenêtre de terminal vert phosphore : LOGIN, mot de passe masqué puis « ROOT ACCESS OK » en grand, tapé caractère par caractère, curseur bloc clignotant et trame CRT.",
  'Machine à écrire multi-lignes + CRT',9,
  [['#00ff41','Texte'],['#ffffff','Curseur'],['#000000','Fond']],
  function(b,t){
    const C=9, p=t%C; clear(b,0,3,0);
    rect(b,0,0,W,9,[0,50,16]); for(let i=0;i<3;i++) disc(b,6+i*7,4.5,2,[0,200,60],0.7+0.0*i);
    text3(b,'TTY1 - NEBUCHADNEZZAR',34,2,[0,190,60]);
    const ty=(s,st,rate)=>s.slice(0,clamp(Math.floor((p-st)/rate),0,s.length));
    const l1=ty('LOGIN: NEO',0.4,0.13), l2=ty('PASSWORD: ........',2.2,0.11), l3=ty('ROOT ACCESS OK',4.6,0.14);
    const chev=(y,h,w)=>polyline(b,[4,y,4+w,y+h/2,4,y+h],1.4,[0,255,65]);
    if(p>0.3) chev(15,6,3); if(p>2.1) chev(27,6,3); if(p>4.5) chev(41,9,5);
    text7(b,l1,11,14,[0,255,65]); text7(b,l2,11,26,[0,255,65]);
    vtext(b,l3,12,40,9,[0,255,65],{th:3.6,a:0.2,add:true}); vtext(b,l3,12,40,9,[150,255,175],{th:1.5});
    const cur=p<2.2?{x:11+tw7(l1)+(l1?1:0),y:14,w:5,h:7}:p<4.6?{x:11+tw7(l2)+1,y:26,w:5,h:7}:{x:12+vtextW(l3,9)+1,y:40,w:6,h:9};
    if(Math.floor(p*3)%2===0) rect(b,cur.x,cur.y,cur.w,cur.h,[210,255,220]);
    if(p>6.8) text3(b,'SESSION OUVERTE - BIENVENUE NEO',4,54,[0,170,55],{a:Math.min(1,(p-6.8)*2)});
    const fin=fenetre(p,0,C,0.4); voile(b,0.3+0.7*fin);
    scan(b,0.82); bloom(b,0.3,2,100);
  });

})();

/* ═════ SAISONS ET FETES (8) + UTILITAIRES (12) ═════
   Realise par domo-lab31 - Kenny3231
   Scenes de saison dessinees (neige, sapin, artifice, citrouille, cœurs,
   feuilles, confettis, aube) puis les indicateurs utilitaires en grand. */
(()=>{

const rot=(x,y,a,px,py)=>[px+x*Math.cos(a)-y*Math.sin(a), py+x*Math.sin(a)+y*Math.cos(a)];
const tri=u=>1-Math.abs(2*u-1);
const STAR=[]; for(let i=0;i<70;i++) STAR.push([rnd(i,1)*W, rnd(i,2), rnd(i,3)]);
function etoiles(b,p,C,n,ymax,k){
  for(let i=0;i<n;i++){
    const s=STAR[i], tw=0.35+0.65*Math.abs(Math.sin(p/C*TAU*(1+Math.floor(s[2]*3))+i)), a=tw*k*(0.4+s[2]*0.6);
    if(s[2]>0.8) disc(b,s[0],s[1]*ymax,0.8,[210,225,255],a,true); else addPx(b,s[0],s[1]*ymax,200,215,255,a);
  }
}
function pin(b,x,y,h,col,snow){
  const w=h*0.36;
  rect(b,x-1,y-h*0.14,2,h*0.14,[40,28,20]);
  for(let i=0;i<3;i++){
    const ay=y-h+i*h*0.26, by=ay+h*0.45, hw=w*(0.5+i*0.28);
    poly(b,[x,ay,x+hw,by,x-hw,by],col);
    if(snow) poly(b,[x,ay,x+hw*0.55,ay+(by-ay)*0.55,x-hw*0.55,ay+(by-ay)*0.55],[236,244,255],0.9);
  }
}
const HEART=[]; for(let i=0;i<28;i++){ const a=i/28*TAU;
  HEART.push(16*Math.pow(Math.sin(a),3)/16, -(13*Math.cos(a)-5*Math.cos(2*a)-2*Math.cos(3*a)-Math.cos(4*a))/16); }
function heart(b,cx,cy,s,col,a,add){
  const pts=[]; for(let i=0;i<HEART.length;i+=2) pts.push(cx+HEART[i]*s,cy+HEART[i+1]*s);
  poly(b,pts,col,a==null?1:a,add);
}

/* ═══ SAISONS ═══════════════════════════════════════════════════════ */

P('snow','Neige','SAISON',
  "Nuit d'hiver sous la lune : trois plans de flocons tombent en dérivant sur des collines blanchies, des sapins enneigés et un bonhomme de neige coiffé de son chapeau.",
  'Flocons 3 plans + bonhomme + sapins',9,
  [['#ffffff','Flocons'],['#c8dcff','Neige'],['#050a18','Nuit']],
  function(b,t){
    const C=9, p=t%C;
    vgrad(b,[4,8,26],[34,50,92]);
    etoiles(b,p,C,40,32,1);
    glow(b,106,13,20,[190,215,255],0.55); disc(b,106,13,7.5,[255,250,226]); disc(b,104,11,1.6,[222,222,208],0.7); disc(b,109,15,1.2,[222,222,208],0.7);
    poly(b,[0,H,0,44,26,38,60,45,92,39,W,43,W,H],(x,y)=>mix([200,214,242],[140,160,205],clamp((y-38)/20,0,1)));
    for(let i=0;i<5;i++) pin(b,52+i*15+(i%2)*3,50+(i%2)*2,16+rnd(i,2)*8,[18,48,48],true);
    poly(b,[0,H,0,54,30,51,64,56,100,52,W,55,W,H],(x,y)=>mix([248,250,255],[190,206,240],clamp((y-50)/14,0,1)));
    // bonhomme
    const sx=24;
    disc(b,sx,54,10.5,(x,y)=>mix([255,255,255],[176,196,235],clamp((x-sx+10)/24+(y-44)/40,0,1)));
    disc(b,sx,40,7.6,(x,y)=>mix([255,255,255],[180,200,236],clamp((x-sx+7)/20,0,1)));
    disc(b,sx,29.5,5.6,(x,y)=>mix([255,255,255],[184,204,238],clamp((x-sx+5)/16,0,1)));
    rect(b,sx-5,21,10,3.2,[24,24,34]); rect(b,sx-3.5,15,7,7,[24,24,34]); rect(b,sx-3.5,20,7,1.4,[200,40,50]);
    disc(b,sx-2,28,0.9,[20,20,30]); disc(b,sx+2.2,28,0.9,[20,20,30]);
    poly(b,[sx+0.5,29.8,sx+8,31.2,sx+0.5,32.2],[255,140,30]);
    polyline(b,[sx-6,34,sx,36.6,sx+6,34],2.4,[210,40,56]); line(b,sx+3,36,sx+5,43,2.2,[210,40,56]);
    for(const y of [40,44]) disc(b,sx,y,1,[30,30,44]);
    line(b,sx-7,40,sx-15,35,1.2,[70,46,30]); line(b,sx+7,40,sx+15,36,1.2,[70,46,30]);
    const lay=[[34,0.85,2,3,0.6],[22,1.4,3,4,0.85],[12,2.1,4,5,1]];
    lay.forEach(([n,r,l0,l1,a],ly)=>{
      for(let i=0;i<n;i++){
        const lap=l0+(i%2)*(l1-l0), v=p/C*lap+rnd(i,ly*9+1), u=v-Math.floor(v);
        disc(b,rnd(i,ly*9+2)*W+Math.sin(u*TAU*2+i)*(2+ly*1.5),-4+u*(H+8),r,[255,255,255],a);
      }
    });
    bloom(b,0.18,2,170);
  });

/* ── Sapin ── */
const TIERS=[[14,30,14],[22,42,20],[32,54,26]];
P('xmastree','Sapin','SAISON',
  "Le sapin se pare de guirlandes dorées et de dizaines de lumières colorées qui clignotent en chenillard, l'étoile du sommet rayonne et les cadeaux attendent au pied.",
  'Guirlandes chenillard + étoile + cadeaux',6,
  [['#1b7a2e','Sapin'],['#ffd700','Étoile'],['#ff2b2b','Boules']],
  function(b,t){
    const C=6, p=t%C, cx=64, a=p/C*TAU;
    vgrad(b,[6,8,24],[20,26,52]);
    etoiles(b,p,C,30,40,0.7);
    for(let i=0;i<24;i++){ const u=(p/C*(2+i%2)+rnd(i,1))%1; disc(b,rnd(i,2)*W+Math.sin(u*TAU*2+i)*3,-3+u*(H+6),1.1,[255,255,255],0.8); }
    poly(b,[0,H,0,60,40,58,W,60,W,H],[210,222,246]);
    rect(b,cx-4,52,8,8,[84,54,30]);
    TIERS.forEach(([ay,by,hw],i)=>poly(b,[cx,ay,cx+hw,by,cx-hw,by],(x,y)=>mix([40,150,66],[10,70,30],clamp(Math.abs(x-cx)/hw*0.6+(y-ay)/(by-ay)*0.5,0,1))));
    const cols=[[255,50,50],[255,210,60],[70,150,255],[255,90,200],[90,240,130]];
    TIERS.forEach(([ay,by,hw],i)=>{
      const pts=[];
      for(let j=0;j<=6;j++) pts.push(cx-hw*0.82+hw*1.64*j/6, by-3-4*Math.sin(j/6*Math.PI)*0.0-(j%2?3.5:0.5)-i*0.0);
      polyline(b,pts,1.3,[255,214,90],0.7);
      for(let j=0;j<=6;j++){
        const x=pts[j*2], y=pts[j*2+1], c=cols[(j+i*2)%5];
        const k=0.35+0.65*Math.pow(0.5+0.5*Math.sin(a*2-j*0.9-i*1.4),2);
        disc(b,x,y,1.8,c,0.35+0.65*k); glow(b,x,y,4.2,c,0.55*k);
      }
    });
    for(const [x,y,c] of [[cx-9,40,[255,50,50]],[cx+10,34,[255,210,60]],[cx-3,24,[70,150,255]],[cx+16,48,[255,50,50]],[cx-18,50,[255,210,60]]]){
      disc(b,x,y,2.6,(px,py)=>mix([255,255,255],c,clamp(Math.hypot(px-x+1,py-y+1)/3.2,0,1)));
    }
    const tw=0.75+0.25*Math.sin(a*3);
    glow(b,cx,9,9,[255,220,90],0.8*tw);
    star(b,cx,9,7.5,3.1,5,Math.sin(a)*0.08,[255,222,70]);
    for(let r=0;r<4;r++){ const an=r*Math.PI/2+Math.PI/4; line(b,cx,9,cx+Math.cos(an)*13*tw,9+Math.sin(an)*13*tw,0.9,[255,240,170],0.55,true); }
    // cadeaux
    const gift=(x,y,w,h,c,r)=>{ rect(b,x,y,w,h,c); rect(b,x+w/2-1,y,2,h,r); rect(b,x,y+h*0.3,w,2,r); line(b,x+w/2,y,x+w/2-3,y-3,1.4,r); line(b,x+w/2,y,x+w/2+3,y-3,1.4,r); };
    gift(24,50,16,11,[60,120,235],[255,230,120]); gift(40,54,10,8,[230,60,80],[255,255,255]);
    gift(82,52,12,9,[250,200,40],[220,40,60]); gift(94,48,17,13,[150,70,220],[255,240,200]);
    bloom(b,0.3,2,130);
  });

/* ── Feu d'artifice ── */
const FW=[[255,43,107],[67,216,255],[255,212,0],[255,255,255],[120,255,150]];
const CITY=[]; for(let i=0;i<16;i++) CITY.push([i*8-2,6+Math.floor(rnd(i,4)*14)]);
P('fireworks','Feu d\'artifice','FETE',
  "Les fusées montent en traînant leur étincelle puis éclatent en gerbes de 44 particules qui retombent, avec flash, scintillement final et ville en silhouette au premier plan.",
  'Fusées + gerbes balistiques + ville',7,
  [['#ff2b6b','Rose'],['#43d8ff','Cyan'],['#ffd400','Or']],
  function(b,t){
    const C=7, p=t%C;
    vgrad(b,[2,3,14],[24,14,40]);
    for(let i=0;i<5;i++){
      const age=(((p-i*1.4)%C)+C)%C, col=FW[i], ox=18+rnd(i,3)*92, oy=12+rnd(i,4)*18;
      if(age<1.0){
        const q=easeOut(age), y=lerp(58,oy,q), x=ox+Math.sin(q*3)*2;
        line(b,x,y,x,y+10*(1-q*0.5),1.2,[255,200,120],0.7,true); disc(b,x,y,1.3,[255,240,200],1,true);
      } else {
        const e=age-1.0; if(e>3.8) continue;
        if(e<0.3) glow(b,ox,oy,22,col,0.7*(1-e/0.3));
        const fade=Math.pow(Math.max(0,1-e/3.6),1.2);
        for(let k=0;k<56;k++){
          const an=k/56*TAU+(k%2)*0.07, v=12+rnd(k,9+i)*46;
          for(let j=0;j<3;j++){
            const ee=Math.max(0,e-j*0.07), r=v*(1-Math.exp(-ee*1.6))/1.6;
            const x=ox+Math.cos(an)*r, y=oy+Math.sin(an)*r+7*ee*ee;
            const a=fade*(1-j*0.32)*(e>2.2?0.4+0.6*Math.abs(Math.sin(e*18+k)):1);
            disc(b,x,y,j?0.9:1.4,j?mix(col,[255,140,60],0.5):col,a,true);
          }
        }
      }
    }
    for(const [x,h] of CITY){ rect(b,x,64-h,7,h,[6,6,14]);
      for(let w=0;w<2;w++) if(rnd(x,w+7)<0.5) rect(b,x+1.5+w*2.5,64-h+3+rnd(x,w)*(h-6),1.2,1.4,[255,210,120],0.6); }
    bloom(b,0.4,2,100);
  });

/* ── Citrouille ── */
function chauve(b,x,y,s,ang){
  const w=Math.sin(ang);
  ellipse(b,x,y,2.4*s,2*s,[12,8,18]);
  poly(b,[x-1.4*s,y,x-6*s,y-3*s*w-1*s,x-9*s,y+1*s*w,x-5*s,y+1.6*s,x-3*s,y+0.8*s],[12,8,18]);
  poly(b,[x+1.4*s,y,x+6*s,y-3*s*w-1*s,x+9*s,y+1*s*w,x+5*s,y+1.6*s,x+3*s,y+0.8*s],[12,8,18]);
}
P('halloween','Citrouille','FÊTE',
  "Une grosse citrouille sculptée grimace, sa bougie intérieure vacille et éclaire le visage d'une lueur orange ; des chauves-souris traversent le ciel violet sous la pleine lune.",
  'Citrouille sculptée + flamme + chauves-souris',6,
  [['#ff7518','Citrouille'],['#ffd400','Flamme'],['#140800','Nuit']],
  function(b,t){
    const C=6, p=t%C, a=p/C*TAU;
    vgrad(b,[14,6,32],[40,16,40]);
    glow(b,100,14,22,[255,200,120],0.35); disc(b,100,14,10,[255,236,180]); disc(b,97,12,2,[236,206,150],0.6); disc(b,103,17,1.5,[236,206,150],0.6);
    const fl=0.8+0.2*Math.sin(a*13)+0.12*(rnd(Math.floor(p*12),1)-0.5)*2;
    glow(b,64,38,38,[255,120,20],0.45*fl);
    ellipse(b,40,38,15,20,(x,y)=>mix([230,100,20],[170,60,10],clamp((x-25)/30,0,1)));
    ellipse(b,88,38,15,20,(x,y)=>mix([170,60,10],[210,90,18],clamp((x-73)/30,0,1)));
    ellipse(b,52,38,17,22,(x,y)=>mix([235,108,22],[190,74,12],clamp((x-35)/34,0,1)));
    ellipse(b,76,38,17,22,(x,y)=>mix([190,74,12],[226,98,20],clamp((x-59)/34,0,1)));
    ellipse(b,64,38,16,23,(x,y)=>mix([255,134,32],[230,100,20],clamp(Math.abs(x-64)/16,0,1)));
    for(const x of [47,56,72,81]) line(b,x,19+Math.abs(x-64)*0.12,x+(x<64?-1:1)*1.5,58-Math.abs(x-64)*0.12,1,[150,56,8],0.5);
    polyline(b,[64,18,62,12,66,8],3.4,[70,110,30]); disc(b,66,8,2,[90,140,40]);
    const hole=[255,200+30*fl,60];
    poly(b,[46,30,57,26,52,38],hole); poly(b,[82,30,71,26,76,38],hole);
    poly(b,[64,38,59,46,69,46],hole);
    poly(b,[44,48,50,56,55,50,60,57,64,51,68,57,73,50,78,56,84,48,78,52,73,47,68,52,64,46,60,52,55,47,50,52],hole);
    glow(b,52,31,8,[255,200,60],0.5*fl); glow(b,76,31,8,[255,200,60],0.5*fl); glow(b,64,50,12,[255,180,40],0.4*fl);
    for(let i=0;i<3;i++){ const v=(p/C*(1+i)+i/3)%1, x=v*(W+40)-20, y=14+i*10+Math.sin(v*TAU*3+i)*6; chauve(b,x,y,1.1+i*0.25,Math.sin(a*(8+i*2)+i)); }
    rect(b,0,60,W,4,[10,4,16]);
    bloom(b,0.3,2,150);
  });

/* ── Coeurs ── */
P('hearts','Cœurs','FÊTE',
  "Un grand cœur bat au centre en double pulsation pendant que des dizaines de petits cœurs montent en flottant, se balancent et s'effacent dans un halo rose.",
  'Cœur battant + essaim flottant',7,
  [['#ff2b6b','Rose vif'],['#ff8fb0','Rose tendre'],['#1a0008','Fond']],
  function(b,t){
    const C=7, p=t%C, q=cyc(p,C,1.0);
    vgrad(b,[26,0,12],[60,6,30]);
    const bump=(x,c,w)=>Math.exp(-Math.pow((x-c)/w,2));
    const bt=bump(q,0.08,0.06)+0.75*bump(q,0.3,0.07), s=1+0.14*bt;
    glow(b,64,32,44,[255,40,100],0.55+0.25*bt);
    for(let i=0;i<16;i++){
      const lap=2+(i%3), u=(p/C*lap+rnd(i,1))%1, sz=3+rnd(i,2)*7, x=rnd(i,3)*W+Math.sin(u*TAU*2+i)*4, y=H+sz-u*(H+2*sz);
      heart(b,x,y,sz,(px,py)=>mix([255,140,176],[240,40,100],clamp((py-y+sz)/(2*sz),0,1)),Math.sin(u*Math.PI)*0.85);
    }
    const S=23*s;
    heart(b,64,33,S,(px,py)=>mix([255,120,160],[210,10,70],clamp((py-33+S)/(1.9*S)+(px-64)/(4*S),0,1)));
    heart(b,64,33,S*0.78,[255,60,110],0.0);
    line(b,52,22,57,18,2.4,[255,230,238],0.7); disc(b,50,25,1.3,[255,230,238],0.6);
    bloom(b,0.35,2,130);
  });

/* ── Feuilles d'automne ── */
const LEAF=[0,-1, 0.55,-0.5, 0.8,0.2, 0.35,0.8, 0,1, -0.35,0.8, -0.8,0.2, -0.55,-0.5];
const LC=[[224,112,32],[200,60,20],[222,170,32],[150,76,22],[236,134,40]];
P('autumn','Feuilles d\'automne','SAISON',
  "Les feuilles ocre, rousses et dorées se détachent des branches et tombent en tournoyant sur un lit de feuilles mortes, sous un ciel de fin de journée.",
  'Feuilles tournoyantes + branches + tapis',9,
  [['#e07020','Orange'],['#c8a020','Or'],['#180c04','Brun']],
  function(b,t){
    const C=9, p=t%C;
    vgrad(b,[58,26,22],[200,120,52]);
    glow(b,100,44,30,[255,190,90],0.5);
    polyline(b,[-4,2,22,10,46,8,70,18],4,[34,20,12]); polyline(b,[132,0,108,12,96,26],4,[34,20,12]);
    polyline(b,[22,10,30,22,28,30],2,[34,20,12]);
    for(let i=0;i<10;i++) rect(b,rnd(i,5)*W,56,10+rnd(i,6)*16,8,[110,64,26],0.5);
    poly(b,[0,H,0,56,40,54,90,57,W,54,W,H],[58,34,16]);
    for(let i=0;i<60;i++){ const x=rnd(i,7)*W, y=56+rnd(i,8)*7; ellipse(b,x,y,2.6,1.2,LC[i%5],0.9); }
    for(let i=0;i<24;i++){
      const lap=2+(i%2), v=p/C*lap+rnd(i,1), u=v-Math.floor(v), s=4+rnd(i,2)*3.4;
      const x=rnd(i,3)*(W+30)-15+Math.sin(u*TAU*2+i)*10+u*14, y=-6+u*(H+4);
      const an=u*TAU*(1+i%3)+i, c=LC[i%5], pts=[];
      const wid=0.35+0.65*Math.abs(Math.cos(u*TAU*(2+i%2)+i));
      for(let k=0;k<LEAF.length;k+=2){ const r=rot(LEAF[k]*wid*s,LEAF[k+1]*s,an,x,y); pts.push(r[0],r[1]); }
      poly(b,pts,c);
      const e=rot(0,-s,an,x,y), f=rot(0,s*1.5,an,x,y); line(b,e[0],e[1],f[0],f[1],0.7,[96,48,12],0.8);
    }
    bloom(b,0.2,2,180);
  });

/* ── Confettis ── */
const CF=[[255,43,107],[67,216,255],[255,212,0],[140,255,120],[190,120,255],[255,140,40]];
P('confetti','Confettis','FÊTE',
  "Deux canons à confettis crachent leurs bouquets multicolores qui retombent en retournant, des serpentins ondulent entre les projecteurs : ambiance de fête.",
  'Canons + confettis retournés + serpentins',8,
  [['#ff2b6b','Rose'],['#43d8ff','Cyan'],['#ffd400','Or']],
  function(b,t){
    const C=8, p=t%C, a=p/C*TAU;
    vgrad(b,[14,8,36],[34,14,56]);
    for(let i=0;i<3;i++){ const c=CF[i*2%6]; glow(b,20+i*44,0,20,c,0.28+0.12*Math.sin(a*2+i)); }
    for(let i=0;i<6;i++){
      const x0=8+i*22, pts=[]; const ph=a*(1+i%2)+i;
      for(let k=0;k<=14;k++){ const y=k*4.6; pts.push(x0+Math.sin(y*0.16+ph)*(6+k*0.2), y); }
      polyline(b,pts,2,CF[i],0.55);
    }
    for(let i=0;i<70;i++){
      const lap=2+(i%3), u=(p/C*lap+rnd(i,1))%1, x=rnd(i,2)*W+Math.sin(u*TAU*2+i)*5, y=-4+u*(H+8);
      const an=u*TAU*(2+i%3)+i, f=Math.abs(Math.cos(an))*2.6+0.4;
      line(b,x-f*Math.cos(an*0.5),y-1.3,x+f*Math.cos(an*0.5),y+1.3,1.8,CF[i%6],0.95);
    }
    for(const side of [0,1]){
      const ox=side?W-6:6, oy=H-4;
      poly(b,[ox-6,oy,ox+6,oy,ox+(side?-2:2),oy-14],[224,64,86]);
      for(let k=0;k<26;k++){
        const u=(p/C*2+rnd(k,5+side)*0.1+side*0.5)%1, e=u*3.0, dir=side?-1:1;
        const ang=0.3+rnd(k,8)*0.75, sp=45+rnd(k,7)*35;
        const x=ox+dir*Math.sin(ang)*sp*e*0.8, y=oy-14-Math.cos(ang)*sp*e+34*e*e;
        if(u<0.75) disc(b,x,y,1.4,CF[k%6],1-u/0.75);
      }
    }
    bloom(b,0.2,2,150);
  });

/* ── Lever de soleil ── */
P('sunrise','Lever de soleil','METEO',
  "Le disque monte lentement de l'horizon : le ciel passe du bleu nuit au violet puis à l'orange et à l'or, les étoiles s'effacent, le soleil se reflète en paillettes sur la mer et des oiseaux traversent.",
  'Dégradé d\'aube + reflets + oiseaux',10,
  [['#ff8c00','Orange'],['#ff3b6b','Rose'],['#0a0a28','Bleu nuit']],
  function(b,t){
    const C=10, p=t%C;
    const h=smooth(0.4,6.2,p)*(1-smooth(8.6,9.9,p)), hy=lerp(52,19,h);
    const nt=[[8,10,40],[30,20,70]], dw=[[70,60,140],[255,128,48]], dy=[[70,160,240],[255,206,150]];
    const g=h<0.5?h*2:1;
    const top=h<0.5?mix(nt[0],dw[0],g):mix(dw[0],dy[0],(h-0.5)*2), bot=h<0.5?mix(nt[1],dw[1],g):mix(dw[1],dy[1],(h-0.5)*2);
    vgrad(b,top,bot);
    etoiles(b,p,C,50,36,1-smooth(0,0.5,h));
    const sc=h<0.5?mix([255,90,40],[255,200,90],h*2):mix([255,200,90],[255,244,200],(h-0.5)*2);
    glow(b,64,hy,36,sc,0.55-0.2*h); glow(b,64,hy,14,[255,255,230],0.4);
    disc(b,64,hy,11,(x,y)=>mix([255,252,224],sc,clamp(Math.hypot(x-64,y-hy)/11,0,1)));
    poly(b,[0,H,0,50,18,44,40,49,64,46,92,50,112,43,W,48,W,H],(x,y)=>mix([40,26,60],[14,10,30],clamp((y-42)/22,0,1)));
    rect(b,0,52,W,12,(x,y)=>mix(mix(top,bot,0.8),[10,24,60],clamp((y-52)/12,0,1)*0.8));
    for(let i=0;i<22;i++){ const y=53+i*0.5, wv=Math.sin(p/C*TAU*(2+i%3)+i*2), ww=(2+i*0.5)*(0.6+0.4*Math.abs(wv));
      line(b,64-ww+wv*2,y,64+ww+wv*2,y,0.9,sc,0.6*h*(1-i/26),true); }
    poly(b,[0,H,0,56,26,53,50,57,W,54,W,H],[8,6,20]);
    if(h>0.55) for(let i=0;i<3;i++){ const v=(p/C+i*0.07)%1, x=v*(W+30)-10, y=18+i*7+Math.sin(v*TAU*3+i)*3, fl=Math.sin(p/C*TAU*14+i);
      polyline(b,[x-4,y+1.5*fl,x,y,x+4,y+1.5*fl],1.2,[30,20,40],h); }
    bloom(b,0.3,3,150);
  });

/* ═══ UTILITAIRES ═══════════════════════════════════════════════════ */

/* ── Compte a rebours ── */
P('countdown','Compte à rebours','UTILE',
  "Cinq à un en très gros chiffres, chacun cerné d'un anneau gradué qui se vide à la seconde (rouge pour les deux derniers), puis GO! en vert avec ondes de départ.",
  'Chiffres géants + anneau gradué + GO',7,
  [['#ffffff','Chiffres'],['#00e676','GO'],['#ff3b30','Anneau']],
  function(b,t){
    const C=7, p=t%C; clear(b,4,5,10);
    if(p<5){
      const n=5-Math.floor(p), q=p%1, col=n<=2?[255,59,48]:[255,255,255], e=easeOut(q*4);
      glow(b,64,32,34,col,0.18);
      for(let i=0;i<60;i++){ const an=-Math.PI/2+i/60*TAU, on=i/60>=q;
        line(b,64+Math.cos(an)*27,32+Math.sin(an)*27,64+Math.cos(an)*30.5,32+Math.sin(an)*30.5,i%5?1:1.8,on?col:[60,64,80],on?0.95:0.5); }
      arc(b,64,32,24,1,-Math.PI/2,-Math.PI/2+(1-q)*TAU,col,0.5,true);
      const S=36*(0.82+0.18*e), w=vtextW(String(n),S);
      vtext(b,String(n),64-w/2,32-S/2,S,col,{th:S*0.3,a:0.2,add:true});
      vtext(b,String(n),64-w/2,32-S/2,S,col,{th:S*0.2});
    } else {
      const q=p-5, f=0.6+0.4*Math.abs(Math.cos(q*TAU*1.4)), S=34, w=vtextW('GO!',S);
      for(let k=0;k<3;k++){ const u=((q*0.9+k/3)%1); ring(b,64,32,u*60,1.6,[0,230,118],(1-u)*0.7,true); }
      vtext(b,'GO!',64-w/2,32-S/2,S,[0,230,118],{th:S*0.4,a:0.25,add:true});
      vtext(b,'GO!',64-w/2,32-S/2,S,[160,255,200],{a:f,th:S*0.22});
    }
    bloom(b,0.3,2,110);
  });

/* ── Horloge ── */
P('clockdemo','Horloge','UTILE',
  "L'heure en grands chiffres lisses : le double point cyan bat à la seconde, une barre de secondes se remplit, un éclat balaie le cadran.",
  'HH:MM géant + deux-points + barre',8,
  [['#ffffff','Chiffres'],['#43d8ff','Deux-points'],['#05080f','Fond']],
  function(b,t){
    const C=8, p=t%C; vgrad(b,[4,8,18],[10,16,30]);
    const mn=(Math.floor(p/C*60)+37)%60, hh='14', mm=String(mn).padStart(2,'0'), S=30;
    const wd=vtextW('00',S), gap=12, tot=wd*2+gap, x0=(W-tot)/2, y=12;
    glow(b,64,28,50,[67,216,255],0.1);
    vtext(b,hh,x0,y,S,[255,255,255],{th:S*0.17});
    vtext(b,mm,x0+wd+gap,y,S,[255,255,255],{th:S*0.17});
    if(Math.floor(p*2)%2===0){ disc(b,64,y+S*0.3,2.6,[67,216,255]); disc(b,64,y+S*0.72,2.6,[67,216,255]); glow(b,64,y+S*0.5,10,[67,216,255],0.4); }
    const sec=(p/C*60)%60;
    for(let i=0;i<60;i++) rect(b,4+i*2,52,1.4,4,i<=sec?[67,216,255]:[28,40,60],i<=sec?0.95:0.8);
        text3(b,'SEC',4,58,[90,110,140]);
    bloom(b,0.25,2,130);
  });

/* ── Thermometre ── */
P('thermo','Température','UTILE',
  "Un grand thermomètre dont le mercure monte et redescend le long d'une échelle graduée ; le chiffre suit et le décor passe du bleu glacé au rouge brûlant.",
  'Mercure + échelle + couleur dynamique',8,
  [['#ff3b30','Chaud'],['#43d8ff','Froid'],['#0a0e14','Fond']],
  function(b,t){
    const C=8, p=t%C, v=lerp(-5,35,easeInOut(tri(p/C))), k=clamp((v+5)/40,0,1);
    const hot=mix([255,59,48],[255,150,60],k), col=mix([67,216,255],hot,smooth(0.15,0.8,k));
    vgrad(b,mix([6,14,30],[34,8,6],k),mix([10,24,48],[60,16,10],k));
    glow(b,64,32,40,col,0.12);
    const tx=24;
    rrect(b,tx-6,5,12,46,6,[18,24,34]); rrect(b,tx-6,5,12,46,6,[90,110,140],0.9,false,1.2);
    disc(b,tx,52,10,[18,24,34]); ring(b,tx,52,9.5,0.8,[90,110,140],0.9);
    const top=lerp(46,10,k);
    rect(b,tx-3,top,6,52-top,(x,y)=>mix(mix(col,[255,255,255],0.2),col,clamp((x-tx+3)/6,0,1)));
    disc(b,tx,52,7.2,col); glow(b,tx,52,12,col,0.5);
    for(let i=0;i<=8;i++){ const y=46-i*4.5; line(b,tx+8,y,tx+(i%2?11:14),y,1,[150,170,200],0.8); if(i%2===0) text3(b,String(-5+i*5).padStart(1,' '),tx+16,y-2,[120,140,170]); }
    const s=String(Math.round(v)), S=21, w=vtextW(s+'°C',S), xx=122-w;
    vtext(b,s+'°C',xx,18,S,col,{th:S*0.4,a:0.2,add:true}); vtext(b,s+'°C',xx,18,S,col,{th:S*0.19});
    const lb=v<8?'FROID':v<22?'DOUX':'CHAUD', lw=vtextW(lb,8);
    vtext(b,lb,122-lw,52,8,mix(col,[255,255,255],0.4),{th:1.4});
    bloom(b,0.25,2,130);
  });

/* ── Wifi ── */
P('wifi','Signal wifi','UTILE',
  "Le logo wifi se construit : le point puis les trois arcs s'allument l'un après l'autre avec leur halo, avant de pulser ensemble ; la qualité du signal s'affiche en dessous.",
  'Arcs séquentiels + pulsation + qualité',5,
  [['#43d8ff','Arcs'],['#ffffff','Point'],['#080c14','Fond']],
  function(b,t){
    const C=5, p=t%C; vgrad(b,[6,10,20],[10,18,34]);
    const n=p<0.4?0:p<0.9?1:p<1.5?2:p<2.1?3:4, pls=n>=4?0.7+0.3*Math.sin((p-2.1)/(C-2.1)*TAU*3):1;
    const cx=64, cy=46, a0=-Math.PI*0.75, a1=-Math.PI*0.25;
    glow(b,cx,34,34,[67,216,255],0.12*pls);
    disc(b,cx,cy,4,[255,255,255],p>0.2?1:0.2);
    if(p>0.2) glow(b,cx,cy,8,[67,216,255],0.6);
    [[14,1],[26,2],[38,3]].forEach(([r,k])=>{
      const on=n>=k||n>=4, col=on?[67,216,255]:[24,36,56];
      arc(b,cx,cy,r,3,a0,a1,col,on?pls:0.9);
      if(on) arc(b,cx,cy,r,6,a0,a1,[67,216,255],0.22*pls,true);
    });
    const bars=Math.min(4,n), w1=vtextW('SIGNAL EXCELLENT',6);
    vtext(b,'SIGNAL',4,54,7,[120,150,190],{th:1.2});
    for(let i=0;i<4;i++) rect(b,W-30+i*6,60-(i+1)*3,4,(i+1)*3,i<bars?[67,216,255]:[28,40,60]);
    bloom(b,0.3,2,110);
  });

/* ── Batterie ── */
P('battery','Batterie','UTILE',
  "Une grande batterie se charge segment par segment, du rouge au jaune puis au vert, éclair blanc au centre, pourcentage en grand, éclat final quand elle est pleine.",
  'Segments + dégradé + éclair + pourcentage',7,
  [['#00e676','Plein'],['#ffd400','Moyen'],['#0d1119','Fond']],
  function(b,t){
    const C=7, p=t%C; vgrad(b,[6,10,18],[14,18,28]);
    const lv=clamp((p-0.3)/5.4,0,1), pc=Math.round(lv*100);
    const col=lv<0.5?mix([255,59,48],[255,212,0],lv*2):mix([255,212,0],[0,230,118],(lv-0.5)*2);
    const full=p>5.7, fl=full?0.5+0.5*Math.sin((p-5.7)*TAU*1.5):0;
    glow(b,64,24,48,col,0.12+0.12*fl);
    rrect(b,10,8,100,34,6,[20,26,38]); rrect(b,10,8,100,34,6,[170,184,208],0.95,false,2);
    rrect(b,111,17,8,16,3,[170,184,208]);
    for(let i=0;i<10;i++){
      const on=lv>=(i+1)/10, part=lv>i/10&&lv<(i+1)/10, x=14+i*9.4;
      const c=mix([255,59,48],[0,230,118],i/9);
      const k=on?1:part?(lv*10-i):0.0;
      rect(b,x,12,7.6,26,[30,38,54]);
      if(k>0) rect(b,x,12+26*(1-k),7.6,26*k,mix(c,[255,255,255],full?fl*0.5:0.0));
    }
    const bolt=[62,14,52,28,60,28,56,40,72,24,63,24,68,14];
    poly(b,bolt,[255,255,255],0.85);
    const s=pc+'%', S=15, w=vtextW(s,S);
    vtext(b,s,64-w/2,47,S,col,{th:S*0.4,a:0.25,add:true}); vtext(b,s,64-w/2,47,S,col,{th:S*0.2});
    bloom(b,0.3,2,130);
    voile(b,fenetre(p,0,C,0.3));
  });

/* ── Alerte ── */
P('alert','Alerte','UTILE',
  "Le triangle d'avertissement jaune clignote à grands éclats, point d'exclamation noir au centre, sur des bandes de chantier qui défilent en haut et en bas.",
  'Triangle clignotant + bandes défilantes',4,
  [['#ffd400','Jaune'],['#000000','Noir'],['#1a1400','Fond']],
  function(b,t){
    const C=4, p=t%C, off=(p/C)*16*4; clear(b,18,14,0);
    const stripe=(y0,y1,dir)=>{ for(let y=y0;y<y1;y++) for(let x=0;x<W;x++){ const u=(((x+dir*y+off*dir)%16)+16)%16; const c=u<8?[255,212,0]:[22,18,4]; setPx(b,x,y,c[0],c[1],c[2]); } };
    stripe(0,8,1); stripe(56,64,1);
    const on=Math.floor(p/C*8)%2===0, k=on?1:0.28;
    glow(b,64,34,34,[255,212,0],0.45*k);
    poly(b,[64,11,95,54,33,54],[255*k,212*k,0]);
    poly(b,[64,19,87,50,41,50],[10*k,8*k,0]);
    poly(b,[64,15,91,52,37,52],[255*k,212*k,0],0.0);
    vtext(b,'!',64-vtextW('!',22)/2,26,22,[255*k,212*k,0],{th:4.4});
    bloom(b,0.3,2,150);
  });

/* ── Valide ── */
P('checkok','Validé','UTILE',
  "L'anneau se trace, la coche verte se dessine d'un seul trait avec un éclat, puis une onde de confirmation et des étincelles partent du centre.",
  'Anneau + coche tracée + onde + étincelles',5,
  [['#00e676','Vert'],['#ffffff','Coche'],['#04140c','Fond']],
  function(b,t){
    const C=5, p=t%C; vgrad(b,[2,14,8],[4,22,12]);
    const r=easeOut(p/1.1), ck=easeInOut((p-0.9)/0.7), pop=1+0.08*Math.sin(clamp((p-1.6)/0.5,0,1)*Math.PI);
    glow(b,64,32,34,[0,230,118],0.22*smooth(0.8,1.6,p));
    arc(b,64,32,24*pop,2.6,-Math.PI/2,-Math.PI/2+r*TAU,[0,230,118]);
    if(p>1) disc(b,64,32,22*pop,[0,230,118],0.2*smooth(1,1.6,p));
    const pts=[48,34,59,45,82,21];
    const L1=Math.hypot(11,11), L2=Math.hypot(23,24), L=L1+L2, d=ck*L, seg=[pts[0],pts[1]];
    if(d<=L1) seg.push(pts[0]+11*d/L1,pts[1]+11*d/L1); else seg.push(pts[2],pts[3],pts[2]+23*(d-L1)/L2,pts[3]-24*(d-L1)/L2);
    if(ck>0){ polyline(b,seg,8,[0,230,118],0.4,true); polyline(b,seg,5,[255,255,255]); }
    if(p>1.7&&p<3.6){ const u=(p-1.7)/1.9; ring(b,64,32,26+u*34,1.8,[0,230,118],(1-u)*0.8,true);
      for(let i=0;i<10;i++){ const an=i/10*TAU+0.3, rr=26+u*30*(0.7+rnd(i,1)*0.6); disc(b,64+Math.cos(an)*rr,32+Math.sin(an)*rr,1.4,[200,255,225],(1-u),true); } }
    voile(b,fenetre(p,0,C,0.3)); bloom(b,0.3,2,120);
  });

/* ── Erreur ── */
P('errorx','Erreur','UTILE',
  "La croix rouge s'abat en deux coups secs, l'anneau d'alerte vibre et un flash rouge secoue la dalle ; « ERREUR » s'affiche en dessous.",
  'Croix en deux traits + secousse + flash',5,
  [['#ff3b30','Rouge'],['#ffffff','Croix'],['#140404','Fond']],
  function(b,t){
    const C=5, p=t%C, a1=easeOut((p-0.3)/0.25), a2=easeOut((p-0.6)/0.25);
    const hit=Math.exp(-Math.max(0,p-0.85)*5)*(p>0.85?1:0), sh=hit*Math.sin(p*90)*2.2;
    vgrad(b,[14,2,2],[28,6,6]);
    glow(b,64+sh,28,40,[255,40,30],0.2+0.35*hit);
    const cx=64+sh, cy=28;
    ring(b,cx,cy,22,2.2,[255,59,48]);
    arc(b,cx,cy,26+hit*3,1.2,0,TAU,[255,59,48],0.35,true);
    const R=11;
    if(a1>0) line(b,cx-R,cy-R,cx-R+2*R*a1,cy-R+2*R*a1,7,[255,59,48]);
    if(a2>0) line(b,cx+R,cy-R,cx+R-2*R*a2,cy-R+2*R*a2,7,[255,59,48]);
    if(a1>0) line(b,cx-R,cy-R,cx-R+2*R*a1,cy-R+2*R*a1,2.6,[255,255,255],0.9);
    if(a2>0) line(b,cx+R,cy-R,cx+R-2*R*a2,cy-R+2*R*a2,2.6,[255,255,255],0.9);
    const w=vtextW('ERREUR',9); vtext(b,'ERREUR',64-w/2,52,9,[255,110,100],{a:smooth(0.9,1.3,p),th:1.5});
    if(p>0.85&&p<1.1) rect(b,0,0,W,H,[255,40,30],0.22*(1-(p-0.85)/0.25),true);
    voile(b,fenetre(p,0,C,0.3)); bloom(b,0.3,2,120);
  });

/* ── Electrocardiogramme ── */
const bumpE=(u,c,w,a)=>a*Math.exp(-Math.pow((u-c)/w,2));
const ecg=u=>{ u=((u%1)+1)%1; return bumpE(u,0.14,0.035,0.16)+bumpE(u,0.27,0.012,-0.12)+bumpE(u,0.305,0.011,1)+bumpE(u,0.34,0.014,-0.24)+bumpE(u,0.56,0.05,0.28); };
P('heartbeat','Électrocardiogramme','UTILE',
  "Le tracé cardiaque défile sur un papier millimétré vert : onde P, complexe QRS et onde T, un point lumineux en tête et un cœur qui bat avec les pulsations (72 BPM).",
  'Tracé PQRST + grille + cœur',4,
  [['#00e676','Tracé'],['#ffffff','Pointe'],['#04140c','Grille']],
  function(b,t){
    const C=4, p=t%C; clear(b,2,12,6);
    for(let x=0;x<W;x+=4) rect(b,x,0,1,H,[0,90,40],x%16?0.15:0.32);
    for(let y=0;y<H;y+=4) rect(b,0,y,W,1,[0,90,40],y%16?0.15:0.32);
    const hx=104, base=38, amp=26, ph=p/C*4;
    let py=null;
    for(let x=0;x<=hx;x++){
      const y=base-amp*ecg((x-hx)/32+ph+1), al=Math.exp(-(hx-x)/64);
      if(py!==null){ line(b,x-1,py,x,y,4,[0,230,118],0.18*al,true); line(b,x-1,py,x,y,1.6,[170,255,205],al); }
      py=y;
    }
    glow(b,hx,py,7,[200,255,225],0.9); disc(b,hx,py,2,[255,255,255]);
    const q=cyc(p,C,1), beat=Math.exp(-q*7);
    heart(b,14,12,6.5+beat*2.2,[255,50,90],0.95); glow(b,14,12,10,[255,40,80],0.4*beat);
    text7(b,'72',27,8,[0,230,118]); text3(b,'BPM',44,10,[0,170,80]);
    bloom(b,0.3,2,110);
  });

/* ── Vu-metre ── */
const VK=[]; for(let i=0;i<16;i++) VK.push([1+i%5, rnd(i,1)*TAU, 2+(i*3)%7, rnd(i,2)*TAU]);
const vlvl=(i,p,C)=>clamp(0.04+0.42*(0.5+0.5*Math.sin(p/C*TAU*VK[i][0]+VK[i][1]))+0.55*Math.pow(0.5+0.5*Math.sin(p/C*TAU*VK[i][2]+VK[i][3]),2)*(1-i*0.02),0,1);
P('vumeter','Vu-mètre','AUDIO',
  "Seize barres à segments lumineux montent et retombent au rythme d'un spectre simulé, du vert au jaune puis au rouge, chacune avec son témoin de crête qui redescend lentement.",
  'Barres à LED + témoins de crête',6,
  [['#00e676','Vert'],['#ffd400','Jaune'],['#ff3b30','Rouge']],
  function(b,t){
    const C=6, p=t%C; clear(b,4,5,9);
    for(let i=0;i<16;i++){
      const x=6+i*7.4, lv=vlvl(i,p,C), n=Math.round(lv*17);
      let pk=0; for(let j=0;j<9;j++) pk=Math.max(pk,vlvl(i,p-j*0.09,C)-j*0.05);
      const pn=Math.round(clamp(pk,0,1)*17);
      for(let s=0;s<17;s++){
        const y=57-s*3.3, c=s<10?[0,230,118]:s<14?[255,212,0]:[255,59,48];
        if(s<n) { rect(b,x,y,5.6,2.4,c); } else rect(b,x,y,5.6,2.4,c,0.1);
        if(s===pn-1&&pn>n) rect(b,x,y,5.6,2.4,[255,255,255]);
      }
      if(n>13) glow(b,x+3,57-n*3.3,6,[255,59,48],0.35);
    }
    for(let i=0;i<5;i++) text3(b,['0','-6','-12','-20','-40'][i],0,56-i*12,[60,70,90]);
    bloom(b,0.3,2,130);
  });

/* ── Egaliseur circulaire ── */
P('circleeq','Égaliseur circulaire','AUDIO',
  "Quarante-huit barres rayonnent autour d'un cœur qui pulse sur les basses, longueur et couleur suivent le spectre simulé, du vert au rouge, avec points de crête.",
  'Barres radiales + pulsation centrale',6,
  [['#00e676','Vert'],['#ffd400','Jaune'],['#ff3b30','Rouge']],
  function(b,t){
    const C=6, p=t%C, a=p/C*TAU; vgrad(b,[4,5,12],[10,8,20]);
    const bass=0.5+0.5*Math.sin(a*4), N=48;
    glow(b,64,32,26,[255,90,60],0.12+0.25*bass);
    for(let i=0;i<N;i++){
      const an=i/N*TAU-Math.PI/2, k=i<N/2?i:N-i, fk=VK[k%16];
      const lv=clamp(0.1+0.4*(0.5+0.5*Math.sin(a*fk[0]+fk[1]))+0.45*Math.pow(0.5+0.5*Math.sin(a*fk[2]+fk[3]),2)*(1-k*0.012),0,1);
      const r0=11+bass*2.5, L=lv*18, c=lv<0.55?mix([0,230,118],[255,212,0],lv/0.55):mix([255,212,0],[255,59,48],(lv-0.55)/0.45);
      line(b,64+Math.cos(an)*r0,32+Math.sin(an)*r0,64+Math.cos(an)*(r0+L),32+Math.sin(an)*(r0+L),2.2,c);
      disc(b,64+Math.cos(an)*(r0+L+2.4),32+Math.sin(an)*(r0+L+2.4),0.9,[255,255,255],0.8);
    }
    disc(b,64,32,8+bass*2,[30,30,44]); ring(b,64,32,8+bass*2,0.9,[230,230,240],0.9);
    disc(b,64,32,3.2+bass*1.4,[255,90,60]);
    bloom(b,0.3,2,130);
  });

/* ── Dominos ── */
const DOM=20, DP=5.9;
P('dominoes','Dominos','RETRO',
  "Une rangée de vingt dominos jaunes et orange : le premier bascule et entraîne les autres en cascade, puis ils se relèvent un à un dans le même ordre.",
  'Cascade en chaîne + relevé',6,
  [['#ffd400','Jaune'],['#ff6b00','Orange'],['#0a0806','Fond']],
  function(b,t){
    const C=6, p=t%C; vgrad(b,[8,6,10],[22,16,14]);
    rect(b,0,56,W,8,[34,26,22]); rect(b,0,56,W,1.2,[90,70,50]);
    for(let i=0;i<DOM;i++){
      const dn=easeIn(clamp((p-0.4-i*0.12)/0.36,0,1)), up=easeOut(clamp((p-3.4-i*0.1)/0.5,0,1));
      const th=(i===DOM-1?1.3:0.46)*(dn*(1-up));
      const c=mix([255,212,0],[255,107,0],i/(DOM-1)), x=4+i*DP, w=4.2, h=38, px=x+w, py=56;
      const R=(u,v)=>rot(u-w,v-h,th,px,py);
      const quad=[R(0,0),R(w,0),R(w,h),R(0,h)].flat();
      poly(b,quad,c);
      polyline(b,[...R(0.5,h*0.5),...R(w-0.5,h*0.5)],0.9,[40,20,6],0.9);
      const a1=R(w/2,h*0.25), a2=R(w/2,h*0.75);
      disc(b,a1[0],a1[1],1.1,[30,14,4]); disc(b,a2[0],a2[1],1.1,[30,14,4]);
      line(b,R(0.6,0.8)[0],R(0.6,0.8)[1],R(0.6,h-1)[0],R(0.6,h-1)[1],0.7,[255,255,255],0.3);
    }
    ellipse(b,64,57.5,60,1.6,[0,0,0],0.4);
    bloom(b,0.15,2,170);
  });

})();

/* ═════ AMBIANCE — 21 animations ═════
   Realise par domo-lab31 - Kenny3231
   Champs calcules par pixel ou a mi-resolution (flammes, bruit), palettes
   precalculees, tout derive de p = t % C : boucles exactes. */
(()=>{

const mkLut=stops=>{ const L=[];
  for(let i=0;i<256;i++){ const u=i/255; let k=0; while(k<stops.length-2&&u>stops[k+1][0]) k++;
    const a=stops[k], c=stops[k+1]; L.push(mix(a[1],c[1],clamp((u-a[0])/(c[0]-a[0]),0,1))); }
  return L; };
const tri=u=>1-Math.abs(2*u-1);
/* tables geometriques de la dalle, calculees une fois (constantes) */
const N=W*H, DIST=new Float32Array(N), ANG=new Float32Array(N), RAD=new Float32Array(N);
for(let y=0;y<H;y++) for(let x=0;x<W;x++){ const i=y*W+x, dx=x-63.5, dy=(y-31.5)*1.0;
  DIST[i]=Math.hypot(dx,dy*1.3); RAD[i]=Math.hypot(dx,dy); ANG[i]=Math.atan2(dy,dx); }
const HUE=[]; for(let i=0;i<256;i++) HUE.push(hsv(i/256,1,1));
const px3=(b,i,c,k)=>{ b[i]=c[0]*k; b[i+1]=c[1]*k; b[i+2]=c[2]*k; };

/* ═══ FLAMMES : bruit de valeur sur cylindre (boucle exacte), calcule a mi-resolution ═══ */
const FIRE=mkLut([[0,[0,0,0]],[0.12,[60,4,0]],[0.3,[200,30,0]],[0.5,[255,100,0]],[0.72,[255,190,30]],[0.9,[255,246,170]],[1,[255,255,255]]]);
const BLUEF=mkLut([[0,[0,0,4]],[0.15,[0,10,80]],[0.4,[0,70,255]],[0.65,[0,170,255]],[0.88,[170,235,255]],[1,[255,255,255]]]);
const GRNF=mkLut([[0,[0,2,0]],[0.15,[0,40,0]],[0.4,[0,150,30]],[0.65,[0,230,80]],[0.88,[190,255,200]],[1,[255,255,255]]]);
const GX=64, GY=32, GW=GX+1, GRID=new Float32Array(GW*(GY+1));
function flamme(b,p,C,o){
  const a=p/C*TAU;
  for(let j=0;j<=GY;j++){
    const y=j*2, yy=y/(H-1), t1=y*(TAU/o.p1)-a*o.k1, t2=y*(TAU/o.p2)-a*o.k2;
    const c1=Math.cos(t1)*o.R, s1=Math.sin(t1)*o.R, c2=Math.cos(t2)*o.R, s2=Math.sin(t2)*o.R;
    for(let i=0;i<=GX;i++){
      const x=i*2;
      const n=0.6*noise3(x*o.fx,c1,s1,0,o.s)+0.4*noise3(x*o.fx*2.1+7,c2,s2,0,o.s+3);
      let h=o.b0+yy*o.b1+(n-0.5)*o.amp;
      if(o.jet){ const u=((x%o.jp)-o.jp/2)/(o.jp*0.22); h+=o.jet*Math.exp(-u*u)*yy*yy; }
      GRID[j*GW+i]=h;
    }
  }
  const L=o.pal;
  for(let y=0;y<H;y++){
    const gy=y/2, j0=gy|0, fy=gy-j0, r0=j0*GW, r1=Math.min(GY,j0+1)*GW;
    for(let x=0;x<W;x++){
      const gx=x/2, i0=gx|0, fx=gx-i0, i1=Math.min(GX,i0+1);
      const h=(GRID[r0+i0]*(1-fx)+GRID[r0+i1]*fx)*(1-fy)+(GRID[r1+i0]*(1-fx)+GRID[r1+i1]*fx)*fy;
      const c=L[h<=0?0:h>=1?255:(h*255)|0], k=h>1?1+(h-1)*0.6:1, i=(y*W+x)*3;
      b[i]=c[0]*k; b[i+1]=c[1]*k; b[i+2]=c[2]*k;
    }
  }
  for(let i=0;i<o.emb;i++){
    const lap=1+(i%3), u=(p/C*lap+rnd(i,1))%1, x=rnd(i,2)*W+Math.sin(u*TAU*2+i)*7, y=62-u*(o.reach||58);
    disc(b,x,y,1.0,o.ec,(1-u)*0.9,true);
  }
}
P('fire','Flammes','AMBIANCE',
  "Un vrai brasier : deux octaves de bruit tournant sur un cylindre font monter des langues de feu sans couture, du noir au rouge, à l'orange puis au blanc incandescent, avec des braises qui s'envolent.",
  'Bruit fbm périodique + braises',8,
  [['#ff2200','Braise'],['#ffaa00','Flamme'],['#fff6c0','Cœur blanc']],
  function(b,t){
    const C=8, p=t%C;
    flamme(b,p,C,{pal:FIRE,fx:0.12,R:0.4,p1:42,k1:3,p2:25,k2:5,s:1,b0:-0.74,b1:1.5,amp:2.0,emb:30,ec:[255,170,50]});
    bloom(b,0.3,2,150);
  });
P('fireblue','Flammes bleues','AMBIANCE',
  "Les flammes d'un brûleur à gaz : jets fins alignés sur la rampe, bleu profond qui vire au cyan puis au blanc glacé à la base, plus courtes et plus nerveuses.",
  'Flammes bleues + jets de brûleur',8,
  [['#0040ff','Bleu profond'],['#00b0ff','Cyan'],['#d0f0ff','Blanc glacé']],
  function(b,t){
    const C=8, p=t%C;
    flamme(b,p,C,{pal:BLUEF,fx:0.14,R:0.35,p1:30,k1:5,p2:19,k2:8,s:20,b0:-0.8,b1:1.3,amp:1.7,jet:0.4,jp:8,emb:14,ec:[120,200,255],reach:40});
    bloom(b,0.3,2,140);
  });
P('firegreen','Flammes vertes','AMBIANCE',
  "Le feu du sorcier : hautes langues spectrales vertes, lentes et ondulantes, qui montent presque jusqu'en haut en laissant des esprits luminescents.",
  'Flammes vertes spectrales + esprits',8,
  [['#004000','Vert sombre'],['#00d040','Vert vif'],['#d0ffd0','Blanc spectral']],
  function(b,t){
    const C=8, p=t%C;
    flamme(b,p,C,{pal:GRNF,fx:0.09,R:0.3,p1:50,k1:2,p2:30,k2:3,s:40,b0:-0.82,b1:1.42,amp:2.0,emb:22,ec:[120,255,160]});
    bloom(b,0.3,2,140);
  });

/* ═══ PLASMA ═══════════════════════════════════════════════════════ */
const PLA=mkLut([[0,[255,0,170]],[0.33,[0,213,255]],[0.66,[255,230,0]],[1,[255,0,170]]]);
const PLC=mkLut([[0,[0,10,70]],[0.3,[0,64,255]],[0.55,[160,80,255]],[0.8,[0,213,255]],[1,[0,10,70]]]);
const SX=new Float32Array(W), SY=new Float32Array(H), SXY=new Float32Array(W+H);
function plasma(b,p,C,o){
  const a=p/C*TAU;
  for(let x=0;x<W;x++) SX[x]=Math.sin(x*o.fx+a*o.k[0]);
  for(let y=0;y<H;y++) SY[y]=Math.sin(y*o.fy+a*o.k[1]);
  for(let i=0;i<W+H;i++) SXY[i]=Math.sin(i*o.fd+a*o.k[2]);
  const sh=p/C*o.shift;
  for(let y=0;y<H;y++) for(let x=0;x<W;x++){
    const i=y*W+x;
    const v=(SX[x]+SY[y]+SXY[x+y]+Math.sin(DIST[i]*o.fr-a*o.k[3]))*0.125+0.5;
    let u=v+sh; u-=Math.floor(u);
    if(o.fold) u=tri(u);
    const c=o.pal[(u*255)|0], j=i*3;
    b[j]=c[0]; b[j+1]=c[1]; b[j+2]=c[2];
  }
}
P('plasma','Plasma','AMBIANCE',
  "Quatre sinusoïdes (horizontale, verticale, diagonale et radiale) interfèrent et la palette magenta, cyan et jaune glisse sans fin : le plasma classique, en pleine définition.",
  'Interférences + palette tournante',8,
  [['#ff00aa','Magenta'],['#00d5ff','Cyan'],['#ffe600','Jaune']],
  function(b,t){
    const C=8, p=t%C;
    plasma(b,p,C,{pal:PLA,fx:0.11,fy:0.17,fd:0.08,fr:0.12,k:[2,3,1,2],shift:1});
    bloom(b,0.2,3,150);
  });
P('plasmacool','Plasma froid','AMBIANCE',
  "Le champ de plasma restreint aux bleus profonds, violets et cyans : plus lent, plus large et plus posé, avec des remous qui se replient sur eux-mêmes.",
  'Plasma bleu-violet replié',10,
  [['#0040ff','Bleu'],['#a050ff','Violet'],['#00d5ff','Cyan']],
  function(b,t){
    const C=10, p=t%C;
    plasma(b,p,C,{pal:PLC,fx:0.07,fy:0.1,fd:0.05,fr:0.08,k:[1,2,1,1],shift:1,fold:true});
    bloom(b,0.25,3,140);
  });

/* ═══ ETOILES ═══════════════════════════════════════════════════════ */
P('starfield','Champ d\'étoiles','AMBIANCE',
  "Un défilement à trois profondeurs : poussière lointaine presque immobile, étoiles moyennes, et les plus proches qui filent en traînées lumineuses, devant une nébuleuse et une planète baguée.",
  'Parallaxe 3 plans + traînées + nébuleuse',9,
  [['#ffffff','Étoiles'],['#8fa8d0','Poussière'],['#000008','Espace']],
  function(b,t){
    const C=9, p=t%C, a=p/C*TAU;
    vgrad(b,[0,0,10],[6,4,22]);
    glow(b,30,18,34,[70,30,120],0.45); glow(b,104,44,30,[20,60,120],0.4);
    const ring=(t0,t1)=>{ const q=[]; for(let k=0;k<=12;k++){ const t=t0+(t1-t0)*k/12, ex=26*Math.cos(t), ey=6*Math.sin(t); q.push(102+ex*Math.cos(-0.35)-ey*Math.sin(-0.35), 50+ex*Math.sin(-0.35)+ey*Math.cos(-0.35)); } polyline(b,q,1.8,[160,168,214],0.6); };
    ring(Math.PI,TAU);
    disc(b,102,50,14,(x,y)=>mix([130,140,200],[14,14,36],clamp((x-92)/26+(y-40)/40,0,1)));
    ring(0,Math.PI);
    const lay=[[90,1,1.0,0.5],[50,3,1.7,0.8],[12,8,2.8,1]];
    lay.forEach(([n,lap,r,al],ly)=>{
      for(let i=0;i<n;i++){
        const u=(rnd(i,ly*7+1)-p/C*lap*(W+30)/(W+30)+1000)%1, x=u*(W+30)-15, y=rnd(i,ly*7+2)*H;
        const tw=0.6+0.4*Math.sin(a*(1+i%3)+i), col=ly===2?(i%2?[200,220,255]:[255,230,190]):[220,230,255];
        if(ly===2){ line(b,x,y,x+10+ i%5*2,y,r*0.8,col,al*0.5,true); disc(b,x,y,r*0.8,col,al,true); }
        else if(r>1.5) disc(b,x,y,r*0.6,col,al*tw,true); else addPx(b,x,y,col[0],col[1],col[2],al*tw);
      }
    });
    bloom(b,0.25,2,110);
  });

/* ── Hyperespace : la vitesse est la derivee d'une phase entiere sur le cycle ── */
P('starwarp','Vitesse lumière','AMBIANCE',
  "Les étoiles s'étirent : de simples points qui dérivent depuis le centre, elles accélèrent, filent en longs traits bleutés, l'hyperespace s'embrase au cœur puis ralentit.",
  'Accélération + traits radiaux + flash',7,
  [['#ffffff','Étoiles'],['#8fb8ff','Traînées'],['#000006','Espace']],
  function(b,t){
    const C=7, p=t%C, u=p/C, spd=0.5+0.5*(1-Math.cos(u*TAU));
    const phi=3*u+9*(u-Math.sin(u*TAU)/TAU), cx=64, cy=32;
    clear(b,0,0,6);
    glow(b,cx,cy,10+24*spd,[90,140,255],0.1+0.4*spd*spd);
    for(let i=0;i<150;i++){
      const z=(phi*(0.5+rnd(i,3)*0.5)+rnd(i,1))%1, an=rnd(i,2)*TAU;
      const len=0.012+0.1*spd, r1=Math.pow(z,2.2)*95, r0=Math.pow(Math.max(0,z-len),2.2)*95;
      const al=Math.min(1,z*3), col=mix([255,255,255],[130,170,255],spd);
      line(b,cx+Math.cos(an)*r0,cy+Math.sin(an)*r0*0.75,cx+Math.cos(an)*r1,cy+Math.sin(an)*r1*0.75,0.8+z*1.2,col,al,true);
    }
    if(spd>0.85) glow(b,cx,cy,10,[255,255,255],(spd-0.85)*3);
    bloom(b,0.35,2,100);
  });

/* ═══ ARC-EN-CIEL, RESPIRATION, ONDES ═══════════════════════════════ */
P('rainbow','Arc-en-ciel','AMBIANCE',
  "Des arcs de teintes pleine saturation naissent sous la dalle et s'élèvent en ondulant comme un immense arc-en-ciel, traversés d'un éclat qui glisse en diagonale.",
  'Arcs concentriques ondulants',6,
  [['#ff0000','Rouge'],['#00ff00','Vert'],['#0000ff','Bleu']],
  function(b,t){
    const C=6, p=t%C, a=p/C*TAU, sw=p/C*(W+140)-70;
    for(let y=0;y<H;y++){
      const wy=Math.sin(y*0.13+a)*0.035;
      for(let x=0;x<W;x++){
        const d=Math.hypot(x-64,(y-92)*1.15)*0.0105+wy+Math.sin(x*0.05-a*2)*0.02;
        let h=d-p/C; h-=Math.floor(h);
        const sh=1+0.35*Math.exp(-Math.pow((x+y*0.6-sw)/9,2)), c=HUE[(h*256)|0], i=(y*W+x)*3;
        b[i]=c[0]*sh*0.85; b[i+1]=c[1]*sh*0.85; b[i+2]=c[2]*sh*0.85;
      }
    }
    bloom(b,0.25,3,170);
  });

P('breathe','Respiration','AMBIANCE',
  "Un orbe de lumière inspire et expire au rythme d'une respiration lente : il gonfle en bleu, blanchit au sommet, se contracte puis s'éteint, avec ses anneaux guides et ses mots INSPIREZ / EXPIREZ.",
  'Orbe pulsant + anneaux guides + texte',8,
  [['#6a8cff','Orbe'],['#ffffff','Cœur'],['#02040c','Fond']],
  function(b,t){
    const C=8, p=t%C, a=p/C*TAU, br=0.5-0.5*Math.cos(a), e=br*br*(3-2*br);
    vgrad(b,[2,4,14],[8,10,30]);
    const r=10+20*e, col=mix([60,100,255],[190,210,255],e);
    glow(b,64,32,26+22*e,[70,100,255],0.25+0.35*e);
    for(let k=0;k<3;k++) ring(b,64,32,r+8+k*9+e*4,0.6,col,(0.3-k*0.08)*(0.4+0.6*e),true);
    disc(b,64,32,r,(x,y)=>{ const d=Math.hypot(x-64,y-32)/r; return mix(col,[255,255,255],Math.pow(clamp(1-d,0,1),2.2)*(0.25+0.6*e)); },0.95);
    glow(b,64,32,r*0.7,[200,215,255],0.22*e);
    const txt=p<C/2?'INSPIREZ':'EXPIREZ', w=vtextW(txt,7), al=Math.sin((p%(C/2))/(C/2)*Math.PI);
    vtext(b,txt,64-w/2,55,7,[150,175,255],{a:al*0.9,th:1.2});
    for(let i=0;i<16;i++){ const u=(p/C*(1+i%2)+rnd(i,1))%1, an=rnd(i,2)*TAU, rr=r+4+u*28; disc(b,64+Math.cos(an)*rr,32+Math.sin(an)*rr*0.8,0.9,[170,190,255],(1-u)*0.6,true); }
    bloom(b,0.15,3,180);
  });

P('sinewave','Onde','AMBIANCE',
  "Cinq sinusoïdes néon, cyan et violettes, ondulent d'un bord à l'autre avec leur halo ; leur amplitude respire et leurs phases se croisent en nœuds lumineux.",
  'Sinusoïdes néon superposées',6,
  [['#43d8ff','Cyan'],['#b026ff','Violet'],['#03060e','Fond']],
  function(b,t){
    const C=6, p=t%C, a=p/C*TAU;
    vgrad(b,[2,4,12],[6,8,22]);
    for(let x=0;x<W;x+=8) rect(b,x,0,1,H,[40,60,110],0.12);
    for(let y=0;y<H;y+=8) rect(b,0,y,W,1,[40,60,110],0.12);
    for(let w=0;w<5;w++){
      const col=mix([67,216,255],[176,38,255],w/4), A=9+5*Math.sin(a+w*1.1), k=TAU/(52+w*14)*(w%2?1:-1), ph=a*(w%2?1:-1)*(1+(w>2?1:0));
      let py=null;
      for(let x=0;x<=W;x+=2){
        const y=32+A*Math.sin(x*k*1.0+ph+w)+4*Math.sin(x*TAU/64*(1+w%2)-a*(w%3+1));
        if(py!==null){ line(b,x-2,py,x,y,5,col,0.14,true); line(b,x-2,py,x,y,1.8,col,0.7,true); }
        py=y;
      }
    }
    bloom(b,0.4,2,90);
  });

const RS=[[64,32,1.0,2],[24,16,0.7,3],[104,48,0.7,3]];
const RD=RS.map(([sx,sy])=>{ const d=new Float32Array(N); for(let y=0;y<H;y++) for(let x=0;x<W;x++) d[y*W+x]=Math.hypot(x-sx,(y-sy)*1.2); return d; });
const RPAL=mkLut([[0,[0,10,40]],[0.45,[0,70,160]],[0.75,[67,216,255]],[0.92,[210,245,255]],[1,[255,255,255]]]);
P('ripple','Ondes concentriques','AMBIANCE',
  "Trois sources font naître des ondes qui s'étendent, s'atténuent et interfèrent sur l'eau sombre : creux bleu nuit, crêtes cyan et éclats blancs là où elles se croisent.",
  'Interférences d\'ondes + relief',7,
  [['#43d8ff','Crête'],['#ffffff','Éclat'],['#02060f','Creux']],
  function(b,t){
    const C=7, p=t%C, a=p/C*TAU;
    for(let i=0;i<N;i++){
      let v=0;
      for(let s=0;s<3;s++){ const d=RD[s][i]; v+=RS[s][2]*Math.sin(d*0.42-a*RS[s][3])*Math.exp(-d*0.022); }
      v=clamp(v*0.5+0.5,0,1);
      const c=RPAL[(v*v*255)|0], j=i*3; b[j]=c[0]; b[j+1]=c[1]; b[j+2]=c[2];
    }
    bloom(b,0.3,2,150);
  });

/* ═══ LAMPE A LAVE : metaballs ═══════════════════════════════════════ */
const LAV=mkLut([[0,[26,4,0]],[0.35,[160,20,0]],[0.6,[255,64,0]],[0.82,[255,140,10]],[1,[255,214,90]]]);
const BL=[]; for(let i=0;i<7;i++) BL.push({x:14+i*16+rnd(i,1)*6, r:8+rnd(i,2)*6, k:1+(i%3), ph:rnd(i,3)*TAU, k2:1+(i%2), ph2:rnd(i,4)*TAU});
P('lavalamp','Lampe à lave','AMBIANCE',
  "De grosses bulles de cire chaude se détachent du fond de la lampe, montent en se déformant, fusionnent et retombent : métaballes rouges, orange et or sur fond de braise.",
  'Métaballes + dégradé de chaleur',10,
  [['#ff4000','Cire chaude'],['#ffb000','Cœur'],['#1a0400','Fond']],
  function(b,t){
    const C=10, p=t%C, a=p/C*TAU, bx=[], by=[], br=[];
    for(const q of BL){ bx.push(q.x+7*Math.sin(a*q.k2+q.ph2)); by.push(34-30*Math.cos(a*q.k+q.ph)*(0.8+0.2*Math.sin(a+q.ph))); br.push(q.r*q.r); }
    bx.push(64,30,100); by.push(76,78,76); br.push(21*21,18*18,17*17);
    const n=bx.length;
    for(let y=0;y<H;y++) for(let x=0;x<W;x++){
      let f=0;
      for(let k=0;k<n;k++){ const dx=x-bx[k], dy=y-by[k]; f+=br[k]/(dx*dx+dy*dy+1); }
      const v=f<1?f*0.32:0.32+(Math.min(f,3.2)-1)*0.31, c=LAV[(v*255)|0], i=(y*W+x)*3;
      b[i]=c[0]; b[i+1]=c[1]; b[i+2]=c[2];
    }
    bloom(b,0.3,3,120);
  });

/* ── KITT ── */
P('kitt','Scanner K2000','RETRO',
  "La calandre de la voiture fantastique : le faisceau rouge va et vient entre ses 24 modules, laissant une longue traînée, sa lueur éclaire le capot noir et chromé.",
  'Faisceau ping-pong + traînée + reflet',3,
  [['#ff0000','Rouge'],['#ff8080','Cœur'],['#0a0000','Fond']],
  function(b,t){
    const C=3, p=t%C, a=p/C*TAU, head=11.5+11.5*Math.sin(a), dir=Math.cos(a);
    vgrad(b,[8,8,10],[2,2,4]);
    rrect(b,6,14,116,36,6,[14,14,18]); rrect(b,6,14,116,36,6,[110,114,124],0.9,false,1.2);
    glow(b,6+head*4.7+8,32,46,[255,0,0],0.28);
    for(let i=0;i<24;i++){
      const d=i-head, back=dir>=0?d<0:d>0;
      const k=Math.exp(-Math.abs(d)*(back?0.28:1.1))*(Math.abs(d)<0.5?1:0.95);
      const x=11+i*4.7;
      rect(b,x,19,3.6,26,[34,4,4]);
      if(k>0.02){ rect(b,x,19,3.6,26,[255,20,10],clamp(k,0,1)); rect(b,x+0.8,24,2,16,[255,170,150],clamp(k*1.1-0.3,0,1)); glow(b,x+1.8,32,6,[255,30,10],0.4*k); }
    }
    for(let i=0;i<24;i++){ const d=i-head, k=Math.exp(-Math.abs(d)*0.35)*0.22; rect(b,11+i*4.7,53,3.6,8,[255,10,10],k,true); }
    bloom(b,0.4,3,90);
  });

/* ── Spirale ── */
P('spiral','Spirale','AMBIANCE',
  "Trois bras de spirale magenta et cyan tournent autour du centre en se resserrant et en s'écartant, avec un cœur lumineux et un moiré de teintes qui glisse.",
  'Bras polaires tournants',7,
  [['#ff00aa','Magenta'],['#00d5ff','Cyan'],['#000008','Fond']],
  function(b,t){
    const C=7, p=t%C, a=p/C*TAU, br=1+0.25*Math.sin(a*2);
    for(let i=0;i<N;i++){
      const r=RAD[i], v=Math.sin(3*ANG[i]+r*0.22*br-a*2)*0.5+0.5, w=v*v*v;
      const hh=0.5+0.5*Math.sin(ANG[i]+r*0.05+a), core=Math.exp(-r*0.06);
      const k=w*(0.35+0.65*Math.min(1,r*0.05))+core*0.5;
      const j=i*3;
      b[j]=(255*(1-hh)+0*hh)*k+core*80; b[j+1]=(0*(1-hh)+213*hh)*k+core*40; b[j+2]=(170*(1-hh)+255*hh)*k+core*80;
    }
    bloom(b,0.3,2,120);
  });

/* ── Tunnel ── */
P('tunnel','Tunnel','AMBIANCE',
  "Des anneaux lumineux foncent vers toi dans un tunnel en perspective, striés de rayons, cyan puis blancs en approchant, avec un point de fuite qui scintille au fond.",
  'Anneaux en perspective + rayons',5,
  [['#43d8ff','Anneaux'],['#ffffff','Éclats'],['#000006','Fond']],
  function(b,t){
    const C=5, p=t%C, a=p/C*TAU;
    for(let i=0;i<N;i++){
      const r=RAD[i]+1.5, depth=26/r;
      const ring=Math.pow(0.5+0.5*Math.sin(depth*TAU*0.9-a*3),4), spoke=0.5+0.5*Math.sin(ANG[i]*12+depth*2);
      const fog=Math.min(1,r*0.045), k=(ring*0.75+0.12*spoke*fog)*fog, wh=Math.pow(k,2.5);
      const j=i*3;
      b[j]=(40*k+255*wh); b[j+1]=(200*k+255*wh); b[j+2]=(255*k+255*wh);
    }
    glow(b,64,32,8,[160,230,255],0.5+0.3*Math.sin(a*6));
    bloom(b,0.3,2,130);
  });

/* ── ADN ── */
P('dna','Double hélice','AMBIANCE',
  "Deux brins d'ADN, l'un cyan et l'autre rose, s'enroulent en hélice à travers la dalle : sphères en perspective qui passent devant et derrière, barreaux nucléotidiques entre elles.",
  'Hélice 3D + barreaux + profondeur',7,
  [['#43d8ff','Brin A'],['#ff2b6b','Brin B'],['#040810','Fond']],
  function(b,t){
    const C=7, p=t%C, a=p/C*TAU;
    vgrad(b,[2,4,12],[8,10,26]);
    glow(b,64,32,50,[60,70,140],0.15);
    const k=TAU/42, R=19, cy=32;
    const A=x=>({y:cy+R*Math.sin(x*k-a),z:Math.cos(x*k-a)}), B=x=>({y:cy-R*Math.sin(x*k-a),z:-Math.cos(x*k-a)});
    const bead=(x,s,col)=>{ const r=2.6+1.6*(s.z*0.5+0.5), f=0.4+0.6*(s.z*0.5+0.5); glow(b,x,s.y,r*1.6,col,0.25*f); disc(b,x,s.y,r,(px,py)=>mix(scale(col,f),[255,255,255],clamp(0.5-Math.hypot(px-x+r*0.3,py-s.y+r*0.3)/r*0.6,0,0.4))); };
    for(let pass=0;pass<2;pass++){
      for(let x=1;x<W;x+=3){
        const sa=A(x), sb=B(x), zA=sa.z, front=pass===0?(zA<0):(zA>=0);
        if(front) bead(x,sa,[67,216,255]); else bead(x,sb,[255,43,107]);
      }
      if(pass===0) for(let x=4;x<W;x+=7){ const sa=A(x), sb=B(x); line(b,x,sa.y,x,sb.y,1.3,[200,210,255],0.5); }
    }
    bloom(b,0.3,2,110);
  });

/* ── Bulles ── */
P('bubbles','Bulles','AMBIANCE',
  "Des bulles de toutes tailles remontent du fond en ondulant, translucides avec leur reflet blanc et leur anneau brillant, sous les faisceaux de lumière d'une eau bleu profond.",
  'Bulles translucides + rayons de lumière',9,
  [['#7fdcff','Bulle'],['#ffffff','Reflet'],['#001424','Eau profonde']],
  function(b,t){
    const C=9, p=t%C, a=p/C*TAU;
    vgrad(b,[0,70,110],[0,12,30]);
    for(let i=0;i<5;i++){ const x=16+i*28+8*Math.sin(a+i), w=6+3*Math.sin(a*2+i);
      poly(b,[x-w*0.5,0,x+w*0.5,0,x+w*2.4+10,H,x-w*1.2+10,H],[120,210,255],0.07+0.03*Math.sin(a*2+i*2),true); }
    for(let i=0;i<30;i++){
      const lap=1+(i%3), u=(p/C*lap+rnd(i,1))%1, r=2+rnd(i,2)*8, x=rnd(i,3)*W+Math.sin(u*TAU*3+i)*(3+r*0.3), y=H+r-u*(H+2*r);
      disc(b,x,y,r,[120,210,255],0.12);
      ring(b,x,y,r-0.5,0.9,[170,230,255],0.75);
      arc(b,x,y,r*0.62,Math.max(0.5,r*0.1),3.5,4.5,[255,255,255],0.8);
      if(r>5) disc(b,x+r*0.35,y+r*0.4,r*0.12,[255,255,255],0.5);
    }
    poly(b,[0,H,0,59,20,57,50,60,80,58,110,60,W,57,W,H],[16,36,40],0.9);
    bloom(b,0.2,2,160);
  });

/* ── Grille pulsee ── */
P('pulsegrid','Grille pulsée','AMBIANCE',
  "Une grille de points dont chacun gonfle et s'éclaire au passage de vagues diagonales et circulaires : cyan sombre au repos, blanc à la crête.",
  'Grille de points + vagues',6,
  [['#43d8ff','Points'],['#ffffff','Crête'],['#02040a','Fond']],
  function(b,t){
    const C=6, p=t%C, a=p/C*TAU;
    vgrad(b,[2,4,10],[4,8,18]);
    for(let gy=0;gy<11;gy++) for(let gx=0;gx<22;gx++){
      const x=3+gx*6, y=3+gy*6, v=clamp(0.5+0.35*Math.sin((x+y)*0.11-a*2)+0.25*Math.sin(Math.hypot(x-64,y-32)*0.13-a),0,1), e=v*v*v;
      const col=mix([20,90,130],[255,255,255],e*e), r=0.8+2.4*e;
      disc(b,x,y,r,col,0.35+0.65*e);
      if(e>0.55) glow(b,x,y,5,[67,216,255],0.4*e);
    }
    bloom(b,0.35,2,110);
  });

/* ── Mire ── */
const BARS=[[235,235,235],[235,235,16],[16,235,235],[16,235,16],[235,16,235],[235,16,16],[16,16,235]];
P('testbars','Mire','RETRO',
  "La mire de barres classique des anciens téléviseurs : sept barres de couleur, bandes inversées et dégradé de contrôle, avec le balayage blanc qui traverse l'image et la trame de lignes.",
  'Barres SMPTE + balayage + trame',5,
  [['#ffffff','Blanc'],['#ffd400','Jaune'],['#0066ff','Bleu']],
  function(b,t){
    const C=5, p=t%C, bw=W/7;
    for(let i=0;i<7;i++){ rect(b,i*bw,0,bw+0.5,42,BARS[i]); }
    const rev=[[16,16,235],[16,16,16],[235,16,235],[16,16,16],[16,235,235],[16,16,16],[235,235,235]];
    for(let i=0;i<7;i++) rect(b,i*bw,42,bw+0.5,6,rev[i]);
    rect(b,0,48,W*5/7,16,[20,20,60]); for(let x=0;x<W*5/7;x++) rect(b,x,48,1,16,[x*1.9*0.0+x*1.85,x*1.85,x*1.85]);
    rect(b,W*5/7,48,W/7,16,[235,235,235]); rect(b,W*6/7,48,W/7,16,[16,16,16]);
    rect(b,0,48,W*5/7,16,[255,255,255],0.0);
    const sx=p/C*(W+8)-4; rect(b,sx,0,3,H,[255,255,255],0.55,true);
    for(let y=0;y<H;y+=2) for(let i=y*W*3;i<(y*W+W)*3;i++) b[i]*=0.82;
    rect(b,2,2,40,9,[0,0,0],0.7); text3(b,'MIRE DE TEST',4,4,[255,255,255]);
    bloom(b,0.12,2,200);
  });

/* ── Balayage ── */
P('scanline','Balayage','RETRO',
  "Une ligne de scan verte balaie la dalle de gauche à droite en laissant derrière elle une rémanence phosphorescente : lignes de trame, mires de points et échos qui s'allument à son passage.",
  'Ligne de scan + rémanence + échos',4,
  [['#00ff41','Scan'],['#004d14','Rémanence'],['#000000','Fond']],
  function(b,t){
    const C=4, p=t%C, xs=p/C*(W+24)-12;
    clear(b,0,3,1);
    for(let y=0;y<H;y+=2){
      for(let x=0;x<W;x++){
        const d=xs-x, k=d>=0?Math.exp(-d/34):0, base=0.06;
        if(k>0.02||base) setPx(b,x,y,0,(base+k*0.55)*255*0.55,(base+k*0.55)*50);
      }
    }
    for(let gy=4;gy<H;gy+=8) for(let gx=4;gx<W;gx+=8){ const d=xs-gx, k=d>=0?Math.exp(-d/28):0; disc(b,gx,gy,0.9+k,[0,255,65],0.2+0.7*k,true); }
    for(let i=0;i<14;i++){ const x=8+rnd(i,1)*(W-20), y=6+rnd(i,2)*(H-16), d=xs-x, k=d>=0?Math.exp(-d/22):0;
      if(k>0.03) rect(b,x,y,4+rnd(i,3)*8,3,[0,255,65],k*0.9,true); }
    rect(b,xs-1,0,3,H,[170,255,190],0.95); rect(b,xs-6,0,7,H,[0,255,65],0.25,true);
    glow(b,xs,32,12,[0,255,65],0.3);
    bloom(b,0.35,2,110);
  });

/* ── Nuage de bruit : courbes de niveau sur champ fbm ── */
const NPAL=mkLut([[0,[6,6,24]],[0.35,[60,40,180]],[0.6,[127,95,255]],[0.85,[0,213,255]],[1,[210,250,255]]]);
const NG=new Float32Array(GW*(GY+1));
P('noisefield','Nuage de bruit','AMBIANCE',
  "Un champ de bruit qui bouillonne lentement : relief violet et cyan fait de trois octaves périodiques, souligné de fines courbes de niveau comme une carte topographique vivante.",
  'Bruit fbm + courbes de niveau',9,
  [['#7f5fff','Violet'],['#00d5ff','Cyan'],['#03040a','Fond']],
  function(b,t){
    const C=9, p=t%C, z=p/C*4;
    for(let j=0;j<=GY;j++) for(let i=0;i<=GX;i++){
      const x=i*2, y=j*2;
      const w=noise3(x*0.02,y*0.03,z,4,9);
      NG[j*GW+i]=0.65*noise3(x*0.032+w*1.2,y*0.052,z,4,1)+0.35*noise3(x*0.07+3,y*0.1+w,z*2,8,2);
    }
    for(let y=0;y<H;y++){
      const gy=y/2, j0=gy|0, fy=gy-j0, r0=j0*GW, r1=Math.min(GY,j0+1)*GW;
      for(let x=0;x<W;x++){
        const gx=x/2, i0=gx|0, fx=gx-i0, i1=Math.min(GX,i0+1);
        const v=(NG[r0+i0]*(1-fx)+NG[r0+i1]*fx)*(1-fy)+(NG[r1+i0]*(1-fx)+NG[r1+i1]*fx)*fy;
        const u=clamp((v-0.25)*1.9,0,1), c=NPAL[(u*255)|0], iso=Math.abs((v*9)%1-0.5), line=iso>0.44?(iso-0.44)/0.06:0;
        const i=(y*W+x)*3;
        b[i]=c[0]+line*90; b[i+1]=c[1]+line*110; b[i+2]=c[2]+line*120;
      }
    }
    bloom(b,0.25,2,170);
  });

})();


/* ═══════════════════════════════════════════════════════════════════════
   Utilitaires exportes
   ═══════════════════════════════════════════════════════════════════════ */

/** Retourne une animation par son id, ou undefined. */
function getAnim(id){ return ANIMS.find(a => a.id === id); }

/** Liste des ids disponibles, dans l'ordre de declaration. */
function listIds(){ return ANIMS.map(a => a.id); }

/**
 * Cree une instance jouable : buffer + state initialise + horloge propre.
 * Utiliser inst.step(dt) pour avancer d'une frame, puis lire inst.buf.
 */
function createInstance(id, opts){
  const a = getAnim(id);
  if(!a) throw new Error('Animation inconnue : ' + id + ' (dispo: ' + listIds().join(', ') + ')');
  const inst = {
    anim: a,
    buf: newBuf(),
    state: a.init ? a.init() : {},
    opts: Object.assign({}, a.opt ? { [a.opt.key]: a.opt.def } : {}, opts || {}),
    t: 0,
    step(dt){
      this.t += dt;
      this.anim.render(this.buf, this.t, dt, this.state, this.opts);
      return this.buf;
    },
    reset(){
      this.t = 0;
      this.state = this.anim.init ? this.anim.init() : {};
      clear(this.buf, 0, 0, 0);
    }
  };
  return inst;
}

module.exports = {
  W, H,
  ANIMS, getAnim, listIds, createInstance,
  newBuf, clear, setPx, addPx, putPx, voile, fill, vgrad,
  text3, text7, tw3, tw7, cells3, cells7, haloOf, sprite, vtext, vtextW,
  line, polyline, poly, disc, ring, arc, ellipse, rect, rrect, star, glow, bloom,
  scrollSpan, scrollLoop, scrollOnce, osc, cyc, q02, rnd, hsv, noise2, noise3, fbm3,
  clamp, lerp, mix, smooth, easeOut, easeIn, easeInOut,
  F3, F7, VF
};
