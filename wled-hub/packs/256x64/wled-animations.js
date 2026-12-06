/* ═══════════════════════════════════════════════════════════════════════
   wled-animations.js — bibliotheque d'animations pour dalle WLED 256x64 (deux dalles 128x64 cote a cote)
   Realise par domo-lab31 - Kenny3231

   Buffer 256x64 en Float32 (R,G,B par pixel, index = (y*256+x)*3).
   Meme contrat que le pack 32x8 : chaque animation expose
   render(buf, t, dt, state, opts), du calcul pur, aucune E/S.

   Ce pack n'est pas un agrandissement du 32x8 : 16384 LEDs permettent du
   vrai dessin. Le moteur apporte donc, en plus des polices pixel :
     - une police vectorielle lissee, a toute taille (vtext)
     - des formes anti-crenelees : segments, polygones, disques, anneaux,
       arcs, rectangles arrondis, ellipses
     - du bruit de valeur periodique (boucles GIF exactes), un bloom
   Toutes les animations declarent un `clip` ; celles faites avec P()
   bouclent exactement (tout derive de p = t % C, aleatoire par rnd()).
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const W = 256, H = 64;
/* Rendu net : en 256x64 les lueurs, flous et degrades font baveux sur la dalle.
   NET = true : pas de bloom ni de halo, lueur = disque plein, degrade = bandes. */
const NET = true;

/* ═════ Logos des clubs ═════
   Jamais embarques ici (ce sont les marques des clubs) : le hub les telecharge et
   les passe par setLogo(id, {w,h,rgba}). Sans logo, l'animation garde son sigle. */
const LOGOS={};
function setLogo(id,img){ if(img&&img.w&&img.h&&img.rgba) LOGOS[id]={img,fits:{}}; }
function logoFit(id,size){
  const e=LOGOS[id]; if(!e) return null;
  if(e.fits[size]) return e.fits[size];
  const im=e.img, sc=Math.min(size/im.w,size/im.h), tw=Math.max(1,Math.round(im.w*sc)), th=Math.max(1,Math.round(im.h*sc));
  const sx=im.w/tw, sy=im.h/th, out=new Float32Array(tw*th*4);
  for(let ty=0;ty<th;ty++) for(let tx=0;tx<tw;tx++){        // moyenne par surface, alpha pondere
    let r=0,g=0,bl=0,a=0,pw=0; const y0=ty*sy,y1=y0+sy,x0=tx*sx,x1=x0+sx;
    for(let y=Math.floor(y0);y<Math.min(im.h,Math.ceil(y1));y++){ const wy=Math.min(y1,y+1)-Math.max(y0,y);
      for(let x=Math.floor(x0);x<Math.min(im.w,Math.ceil(x1));x++){ const w=wy*(Math.min(x1,x+1)-Math.max(x0,x)), o=(y*im.w+x)*4, al=im.rgba[o+3]/255;
        r+=im.rgba[o]*al*w; g+=im.rgba[o+1]*al*w; bl+=im.rgba[o+2]*al*w; a+=al*w; pw+=w; } }
    const o=(ty*tw+tx)*4; if(a>0){ out[o]=r/a; out[o+1]=g/a; out[o+2]=bl/a; } out[o+3]=pw?a/pw:0;
  }
  return (e.fits[size]={w:tw,h:th,d:out});
}
/** Logo du club `id` tenant dans size x size, centre en (cx,cy). Bords francs (pas de fondu). Faux si absent. */
function drawLogo(b,id,cx,cy,size,k=1){
  const f=logoFit(id,Math.round(size)); if(!f) return false;
  if(k<=0) return true;
  const X0=Math.round(cx-f.w/2), Y0=Math.round(cy-f.h/2);
  for(let y=0;y<f.h;y++){ const yy=Y0+y; if(yy<0||yy>=H) continue;
    for(let x=0;x<f.w;x++){ const xx=X0+x; if(xx<0||xx>=W) continue;
      const o=(y*f.w+x)*4; if(f.d[o+3]<0.5) continue; const i=(yy*W+xx)*3;
      b[i]+=(f.d[o]-b[i])*k; b[i+1]+=(f.d[o+1]-b[i+1])*k; b[i+2]+=(f.d[o+2]-b[i+2])*k; } }
  return true;
}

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
    const c=mix(c0,c1,NET ? Math.floor(y*4/H)/3 : y/(H-1));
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
  if(NET) return;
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
  if(NET){                                   // coeur de la lueur seulement, en aplat
    const R=r*0.6, kk=Math.min(1,k);
    if(r>3 || R<0.5 || kk<0.15) return;      // grande lueur = ambiance : supprimee
    for(let y=Math.max(0,Math.floor(cy-R));y<=Math.min(H-1,Math.ceil(cy+R));y++)
      for(let x=Math.max(0,Math.floor(cx-R));x<=Math.min(W-1,Math.ceil(cx+R));x++)
        if((x-cx)*(x-cx)+(y-cy)*(y-cy)<=R*R){ const i=(y*W+x)*3; b[i]+=col[0]*kk; b[i+1]+=col[1]*kk; b[i+2]+=col[2]*kk; }
    return;
  }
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
  if(NET) return;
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
const XS=[40,88,136,184,232].map(x=>x-8);
function portique(b,lit,k){
  for(let i=0;i<5;i++){
    const x=XS[i];
    rrect(b,x-13,3,26,44,6,[18,19,24],k);
    rrect(b,x-13,3,26,44,6,[52,54,64],k,false,1.2);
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
        const y=4+n*4.3, sp=260+rnd(n,3)*200;
        if(y>6&&y<58) continue;   // les traînées restent hors de la zone des titres
        const hx=((e*sp+rnd(n,7)*300)%340)-40;
        const l=40+rnd(n,9)*50;
        line(b,hx-l,y,hx,y,1.6,[255,140,80],0.25*f,true);
        line(b,hx-l*0.4,y,hx,y,1.2,[255,255,255],0.8*f,true);
      }
      const q=easeOut((e-0.1)/0.35);
      const s=24*q, tw=vtextW('LIGHTS OUT',s);
      if(q>0){
        vtext(b,'LIGHTS OUT',W/2-tw/2,24-s/2,s,[255,40,20],{a:0.35*f,th:s*0.36,add:true});
        vtext(b,'LIGHTS OUT',W/2-tw/2,24-s/2,s,[255,255,255],{a:f});
      }
      const w2=vtextW('AND AWAY WE GO',11);
      vtext(b,'AND AWAY WE GO',W/2-w2/2,44,11,[255,200,60],{a:f*clamp((e-0.5)/0.3,0,1),th:1.8});
      glow(b,W/2,24,80,[255,40,20],0.2*f);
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
     deux icones    a gauche, une zone de texte a droite
     trois icones   a gauche, une zone de texte a droite                 */
function zonesCompose(cote, nb){
  const n=Math.max(0,Math.min(3,nb|0)), S=48;
  if(n===0) return {S, icones:[], zones:[[0,W-1]]};
  if(n===1){
    if(cote==='left')  return {S, icones:[6],      zones:[[60,W-1]]};
    if(cote==='right') return {S, icones:[W-54],   zones:[[0,W-61]]};
    const gx=(W-S)>>1;
    return {S, icones:[gx], zones:[[0,gx-3],[gx+S+3,W-1]]};
  }
  // Deux ou trois icones : chacune au centre de sa part de largeur, du
  // texte reste possible a droite quand il y a la place.
  if(n===2) return {S, icones:[6,62], zones:[[116,W-1]]};
  return {S, icones:[6,62,118], zones:[[172,W-1]]};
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
      const S=z.zones.length>1?18:24, y=(H-S)/2;
      const col=px=>couleurTexte(o,i,px,t,x0,x1);
      const w=vtextW(txt,S);
      if(w<=large) vtext(b,txt,x0+(large-w)/2,y,S,col,{x0,x1});
      else { const boucle=txt+'   '; vtext(b,boucle,scrollLoop(vtextW(boucle,S),x0,x1,t,spd),y,S,col,{x0,x1}); }
    }
  }
});

})();

/* ═════ F1 — 27 animations (dalle 256x64) ═════
   Realise par domo-lab31 - Kenny3231 */
(()=>{

/* ── Petits outils locaux ── */
const px=(b,x,y,c,k=1)=>{ const i=(y*W+x)*3; b[i]=c[0]*k; b[i+1]=c[1]*k; b[i+2]=c[2]*k; };
const fitS=(s,w,mx)=>Math.min(mx,mx*w/vtextW(s,mx));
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

/* ── Sprites memoises : le dessin fixe est fait une fois (noir + blanc -> alpha), puis rejoue.
   Pur : meme sortie a froid et a chaud, aucun etat visible d'une image a l'autre. ── */
const SPR=new Map(); let SCA=null, SCB=null;
function memoSpr(key,draw){
  let s=SPR.get(key); if(s) return s;
  if(!SCA){ SCA=newBuf(); SCB=newBuf(); }
  clear(SCA,0,0,0); clear(SCB,255,255,255); draw(SCA); draw(SCB);
  let x0=W,y0=H,x1=-1,y1=-1;
  for(let y=0;y<H;y++) for(let x=0;x<W;x++){ const i=(y*W+x)*3;
    if(SCB[i]-SCA[i]<254.2 || SCB[i+1]-SCA[i+1]<254.2 || SCB[i+2]-SCA[i+2]<254.2){ if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; } }
  if(x1<0) return (SPR.set(key,{w:0,h:0,ox:0,oy:0,d:new Float32Array(0)}),SPR.get(key));
  const w=x1-x0+1, h=y1-y0+1, d=new Float32Array(w*h*4);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    const i=((y+y0)*W+x+x0)*3, o=(y*w+x)*4;
    d[o]=SCA[i]; d[o+1]=SCA[i+1]; d[o+2]=SCA[i+2];
    d[o+3]=clamp(1-((SCB[i]-SCA[i])+(SCB[i+1]-SCA[i+1])+(SCB[i+2]-SCA[i+2]))/765,0,1);
  }
  s={w,h,ox:x0,oy:y0,d}; SPR.set(key,s); return s;
}
/* Rejoue un sprite : (rx,ry) = origine de dessin, (dx,dy) = ou la poser, k = opacite. */
function blit(b,s,rx,ry,dx,dy,k){
  k=k==null?1:k; if(k<=0||!s.w) return;
  const ox=Math.round(dx)+s.ox-rx, oy=Math.round(dy)+s.oy-ry;
  const j0=Math.max(0,-oy), j1=Math.min(s.h,H-oy), i0=Math.max(0,-ox), i1=Math.min(s.w,W-ox);
  for(let j=j0;j<j1;j++){ let o=(j*s.w+i0)*4, q=((oy+j)*W+ox+i0)*3;
    for(let i=i0;i<i1;i++,o+=4,q+=3){ const a=s.d[o+3]; if(a<=0.004) continue; const m=1-a*k;
      b[q]=b[q]*m+s.d[o]*k; b[q+1]=b[q+1]*m+s.d[o+1]*k; b[q+2]=b[q+2]*m+s.d[o+2]*k; } }
}

/* ── La monoplace F1 2026 de profil (vers la droite) ──
   (x,y) = coin arriere gauche au niveau du sol, s = echelle (1 = 77 px de long). */
function roue(b,cx,cy,r,rot,tyre){
  disc(b,cx,cy,r,[12,12,15]);
  ring(b,cx,cy,r*0.8,Math.max(0.5,r*0.07),tyre,0.9);
  disc(b,cx,cy,r*0.6,[118,124,136]);
  disc(b,cx,cy,r*0.47,[34,36,44]);
  for(let i=0;i<5;i++){ const a=rot+i*TAU/5; line(b,cx,cy,cx+Math.cos(a)*r*0.5,cy+Math.sin(a)*r*0.5,Math.max(0.8,r*0.13),[176,182,194]); }
  disc(b,cx,cy,r*0.15,[214,218,226]);
}
const MR=5.8;                       // rayon des deux roues (memes diametres)
function carBody(b,x,y,s,liv,acc){
  const X=u=>x+u*s, Y=h=>y-h*s, T=a=>a.map((v,i)=>i%2?Y(v):X(v));
  const hi=liv.map(v=>Math.min(255,v*1.12+14)), lo=scale(liv,0.42), dk=scale(liv,0.5), edge=scale(liv,0.3);
  const lw=k=>Math.max(0.9,k*s);
  const sh=(top,hgt)=>(qx,qy)=>mix(hi,lo,clamp((qy-Y(top))/(hgt*s),0,1));
  // ombre au sol
  ellipse(b,X(39),Y(-0.2),47*s,2.1*s,[0,0,0],0.28);
  ellipse(b,X(39),Y(0),40*s,1.2*s,[0,0,0],0.5);
  // aileron arriere : pylone, trois plans, plaque
  poly(b,T([4.6,3.4, 7.6,3.4, 7.2,10, 5,10]),[34,36,44]);
  poly(b,T([0,15.2, 10.6,15.2, 10.9,12.6, 9.4,8.6, 0.8,8.6]),sh(15.2,6.6));
  polyline(b,T([0,15.2, 10.6,15.2, 10.9,12.6, 9.4,8.6, 0.8,8.6, 0,15.2]),lw(0.35),edge,0.9);
  poly(b,T([0.2,15.1, 10.5,15.1, 10.6,13.9, 0.2,13.9]),acc);                       // volet haut (DRS)
  poly(b,T([0.6,12.2, 10.7,12.2, 10.7,11.4, 0.6,11.4]),[16,18,24],0.85);          // fente
  poly(b,T([1,10.4, 9.8,10.4, 9.7,9.5, 1.1,9.5]),dk);                             // plan bas
  // plancher et diffuseur
  poly(b,T([7.2,4.8, 14,2.8, 64,2.8, 68,1.7, 66.2,0.9, 8.6,0.9]),[16,16,21]);
  line(b,X(14),Y(2.7),X(64),Y(2.7),lw(0.3),[60,62,74],0.8);
  // structure centrale : couvercle moteur, airbox, cockpit, nez
  poly(b,T([8.4,3.4, 8.1,6.4, 13,7.7, 19,9.9, 23.6,12.5, 26,13.6, 30,13.6, 30.9,11.6, 31.8,9.7, 43,9.0, 50,7.8, 58,6.6, 66,5.6, 73.5,4.9, 76,4.5, 75.6,3.8, 68,3.4, 60,2.9, 50,2.8, 14,2.8]),
    (qx,qy)=>mix(scale(hi,0.92),scale(lo,1.1),clamp((qy-Y(13.6))/(11*s),0,1)));
  poly(b,T([44,8.6, 58,6.5, 66,5.5, 76,4.45, 75.8,4.05, 66,4.7, 58,5.7, 44,7.6]),acc,0.95);   // bande de nez
  line(b,X(9),Y(6.1),X(13),Y(7.4),lw(0.3),[190,196,206],0.5);                      // reflet couvercle
  line(b,X(14),Y(8.0),X(23),Y(11.3),lw(0.3),[255,255,255],0.28);
  line(b,X(46),Y(8.5),X(72),Y(5.4),lw(0.35),[255,255,255],0.3);                   // reflet de nez
  // sortie d'echappement
  ellipse(b,X(8.4),Y(5.2),0.8*s,0.8*s,[18,18,22]);
  // pontons (premier plan)
  poly(b,T([11,3.0, 12.4,5.2, 20,6.6, 29,7.5, 38,7.7, 43,7.2, 45.6,5.8, 45.9,3.8, 44,2.8, 14,2.8]),sh(7.7,5));
  poly(b,T([14,2.8, 44,2.8, 45.6,3.7, 13.2,3.6]),[0,0,0],0.3);                     // dessous du ponton
  poly(b,T([15,4.4, 32,5.8, 42.5,6.1, 42.5,5.3, 32,5.0, 15.5,3.7]),acc,0.95);     // bande de livree
  polyline(b,T([12.6,5.3, 20,6.7, 29,7.6, 38,7.8, 43,7.3]),lw(0.5),[255,255,255],0.4);   // reflet du ponton
  poly(b,T([43.4,4.0, 45.7,4.4, 45.8,6.1, 43.6,6.4]),[8,8,12]);                    // entree de ponton
  arc(b,X(45.2),Y(5.2),1.3*s,0.35,-1.2,1.2,[130,136,150],0.7);
  // entree d'air du moteur
  ellipse(b,X(29.9),Y(12.4),1.0*s,1.3*s,[8,8,12]);
  // cockpit, casque
  ellipse(b,X(36),Y(9.2),5.4*s,1.5*s,[8,8,12]);
  disc(b,X(34.8),Y(10.9),2.4*s,acc);
  ellipse(b,X(36.1),Y(11.0),1.3*s,0.85*s,[10,14,26]);
  ellipse(b,X(33.9),Y(11.9),0.8*s,0.45*s,[255,255,255],0.55);
  // halo
  polyline(b,T([41.8,8.8, 38.8,12.9, 34.4,13.6, 31.2,10.0]),lw(0.95),[168,174,186]);
  polyline(b,T([41.4,9.0, 38.6,12.7]),lw(0.35),[236,240,246],0.6);
  // suspensions
  const wf=[57.5,MR], wr=[16.5,MR];
  for(const [px2,py2] of [[48,7.9],[49.2,3.5]]) line(b,X(px2),Y(py2),X(wf[0]),Y(wf[1]),lw(0.75),[62,66,78]);
  line(b,X(52.2),Y(9.4),X(wf[0]),Y(wf[1]+1.2),lw(0.6),[104,110,124]);
  line(b,X(24.2),Y(8.2),X(wr[0]),Y(wr[1]),lw(0.75),[62,66,78]);
  line(b,X(23.6),Y(3.8),X(wr[0]),Y(wr[1]),lw(0.7),[62,66,78]);
  // aileron avant : pylones, deux plans, plaque d'extremite fine
  const cb=mix(liv,[18,20,26],0.7);
  poly(b,T([66.6,3.7, 68,3.7, 68,1.6, 66.6,1.6]),[38,40,50]);
  poly(b,T([71.6,4.2, 73,4.1, 73,1.6, 71.6,1.6]),[38,40,50]);
  poly(b,T([64.2,0.8, 77.4,1.3, 77.6,2.2, 64.4,1.9]),cb);                          // plan principal
  line(b,X(64.4),Y(1.95),X(77.5),Y(2.25),lw(0.3),[150,156,170],0.8);
  poly(b,T([66.4,2.7, 76.4,3.2, 76.5,4.0, 66.6,3.5]),sh(4,1.5));                    // volet
  line(b,X(66.6),Y(3.5),X(76.5),Y(4.0),lw(0.3),acc,0.95);
  poly(b,T([74.2,0.6, 78.4,0.8, 78.6,3.4, 77.8,4.5, 75.8,4.5, 74.2,2.6]),sh(4.5,4));   // plaque d'extremite
  polyline(b,T([74.2,0.6, 78.4,0.8, 78.6,3.4, 77.8,4.5, 75.8,4.5, 74.2,2.6, 74.2,0.6]),lw(0.3),edge,0.9);
  line(b,X(75.4),Y(4.2),X(77.6),Y(4.2),lw(0.4),acc);
}
function monoplace(b,x,y,s,liv,acc,rot,tyre){
  tyre=tyre||[225,6,0];
  const rx=Math.round(8+8*s), ry=52, X0=Math.round(x), Y0=Math.round(y);
  const spr=memoSpr('car|'+s+'|'+liv+'|'+acc,bb=>carBody(bb,rx,ry,s,liv,acc));
  blit(b,spr,rx,ry,X0,Y0,1);
  roue(b,X0+16.5*s,Y0-MR*s,MR*s,rot,tyre);
  roue(b,X0+57.5*s,Y0-MR*s,MR*s,rot,tyre);
}


const MX=W/2;

/* ── Max Verstappen : le 3 sur le soleil Red Bull, nom lisible a droite ── */
P('max','Max Verstappen','RED BULL RACING',
  "Le numéro géant sur un soleil jaune Red Bull avec son halo rouge qui pulse, à droite le nom en grand sur trois lignes, et un balayage en damier qui traverse toute la dalle à chaque tour.",
  'Soleil + halo pulsant + nom en grand + wipe damier',10,
  [['#0e1f4a','Navy RBR'],['#ffffff','Chiffre'],['#e10600','Halo rouge']],
  function(b,t,dt,st,o){
    const C=10, p=t%C, num=(o&&o.num)||'3';
    vgrad(b,[8,16,48],[3,6,22]);
    const pul=0.88+0.12*osc(t,C,6), cx=62;
    disc(b,cx,32,36,[255,190,0],0.13*pul,true);
    ring(b,cx,32,36+3*pul,1.2,[255,200,40],0.35,true);
    traits(b,p,C,18,[60,110,255],0.35,50,4,60,2);
    const sw=(p/C)*(W+H*1.2+80)-40;
    for(let y=0;y<H;y++) for(let x=0;x<W;x++){
      const d=x+y*1.2-sw; if(d>-28&&d<28){ const sh=Math.exp(-d*d/110), i=(y*W+x)*3; b[i]+=22*sh; b[i+1]+=40*sh; b[i+2]+=90*sh; }
    }
    const S=num.length>1?42:48, w=vtextW(num,S), x=cx-w/2, y=32-S/2;
    vtext(b,num,x,y,S,[225,10,0],{th:S*0.5,a:0.3*pul,add:true});
    vtext(b,num,x,y,S,[255,70,40],{th:S*0.32,a:0.3,add:true});
    vtext(b,num,x,y,S,[255,255,255],{th:S*0.2});
    const x0=124;
    rect(b,x0,10,4,44,[225,10,0]);
    vtext(b,'MAX',x0+12,8,24,[255,255,255],{th:4});
    vtext(b,'MAX',x0+12,8,24,[225,10,0],{th:10,a:0.2*pul,add:true});
    vtext(b,'VERSTAPPEN',x0+12,36,12,[255,238,205],{th:2.1});
    vtext(b,'RED BULL RACING',x0+12,51,8,[255,70,50],{th:1.4});
    rect(b,0,62,W,1.5,[225,10,0],0.9);
    if(p>C-2.2){
      const wx=(p-(C-2.2))/2.2*(W+60)-30;
      for(let xx=Math.max(0,Math.floor(wx-24));xx<=Math.min(W-1,Math.floor(wx));xx++) for(let yy=0;yy<H;yy++){
        const c=((Math.floor(xx/6)+Math.floor(yy/6))&1)?245:8; px(b,xx,yy,[c,c,c+4]);
      }
      for(let yy=0;yy<H;yy++) addPx(b,Math.round(wx+1),yy,255,255,255,0.9);
    }
    bloom(b,0.3,2,90);
  },{opt:{key:'num',label:'N°',values:['3','33','1'],def:'3'}});

/* ── Red Bull Racing : la voiture traverse en grand, puis le nom ── */
{
  const PASS=4.2, TT='RED BULL RACING   ', S=28, tW=vtextW(TT,S);
  const D=q02(scrollSpan(tW,0,W-1)/52), C=Math.round((PASS+D)*5)/5;
  P('rbr','Red Bull Racing','F1 CAR',
    "La monoplace bleu nuit, deux fois plus grande, traverse la dalle panoramique à pleine vitesse, roues qui tournent, traînées et étincelles sous le fond plat — puis le nom de l'écurie défile en très grandes lettres.",
    'Grande monoplace + traînées + étincelles + titre',C,
    [['#2048b4','Carrosserie'],['#e10600','Rouge RBR'],['#ffc400','Jaune casque']],
    function(b,t){
      const p=t%C;
      vgrad(b,[2,4,16],[8,14,40]);
      for(let i=0;i<7;i++){ const x=((i*46+(p/C)*46*2)%(W+60))-30; rect(b,x,18,18,22,[24,34,76],0.9); }
      rect(b,0,52,W,12,[26,28,36]); rect(b,0,52,W,1,[70,74,90]);
      const off=((p/C)*Math.round(C*2.5)%1)*24;
      for(let x=-24;x<W+24;x+=24) rect(b,x+off,58,12,2,[96,98,112]);
      if(p<PASS){
        const cx=-170+(p/PASS)*(W+240), cy=56, fr=Math.floor(p*25);
        for(let k=0;k<9;k++){ const y=cy-3-k*3.6; line(b,cx-130,y,cx,y,1.6,[60,110,255],(0.2+0.3*rnd(k,fr%6))*(1-k/12),true); }
        monoplace(b,cx,cy,1.9,[32,64,176],[225,6,0],(p/PASS)*TAU*8,[255,210,0]);
        for(let s=0;s<8;s++) if(rnd(fr,s)<0.6) addPx(b,cx+14+rnd(fr,s+9)*120,cy+1,255,150+rnd(fr,s+20)*90,30,0.95);
        glow(b,cx+150,cy-18,8,[255,200,120],0.35);
      } else {
        const q=p-PASS, x=scrollOnce(tW,0,W-1,q,D), y=14;
        vtext(b,TT,x,y,S,[225,10,0],{th:S*0.42,a:0.3,add:true});
        vtext(b,TT,x,y,S,[255,255,255],{th:S*0.2});
        for(let i=0;i<8;i++) addPx(b,(x+tW*0.3+i*60)%W,y+S+6,255,200,0,0.5);
      }
      bloom(b,0.3,2,100);
      voile(b,Math.min(clamp(p/0.25,0,1),clamp((C-p)/0.3,0,1)));
    });
}

/* ── DRS : l'aileron arriere qui s'ouvre, la voiture qui file ── */
function aileronDRS(b,x,y,open){
  const g=mix([150,156,170],[40,255,120],open), s=1.2;
  const X=v=>x+v*s, Y=v=>y+v*s;
  poly(b,[X(2),Y(6),X(44),Y(6),X(44),Y(46),X(2),Y(46)],[18,22,30],0.85);          // plaque d'extremite
  polyline(b,[X(2),Y(6),X(44),Y(6),X(44),Y(46),X(2),Y(46),X(2),Y(6)],1.6,[70,76,92]);
  rrect(b,X(5),Y(34),37*s,4.5*s,2,[150,156,170]);                                  // plan fixe
  const L=34*s, a=0.45*open, hx=X(42), hy=Y(26);
  line(b,hx,hy,hx-L*Math.cos(a),hy-L*Math.sin(a),5,g);                            // volet mobile
  disc(b,hx,hy,2.8,[230,234,240]);
  if(open>0.4) for(let i=0;i<3;i++){ const k=open*0.5, xx=X(40)-((i*12)%36)*s; polyline(b,[xx,Y(12),xx-6,Y(15),xx,Y(18)],1.6,[60,255,140],k,true); }
}
P('drs','DRS activé','F1',
  "Le fond vert pulse sous des chevrons qui filent sur toute la largeur : à gauche l'aileron arrière ouvre son volet, au centre « DRS ENABLED » s'allume en grand, à droite la monoplace profite de la ligne droite.",
  'Aileron animé + titre + monoplace + chevrons',8,
  [['#00c853','Vert DRS'],['#7bffb0','Chevrons'],['#ffffff','Texte']],
  function(b,t){
    const C=8, p=t%C;
    const pul=0.45+0.55*Math.abs(osc(t,C,4));
    vgrad(b,[0,10+22*pul,6+10*pul],[0,3,2]);
    for(let i=0;i<14;i++){ const x=((i*24+(p/C)*72)%(W+48))-24; polyline(b,[x,-4,x+16,32,x,68],5,[40,220,100],0.22,true); }
    const open=easeInOut(fenetre(p,0.8,C-0.8,1.0)), on=open>0.5?1:0.35;
    traits(b,p,C,14,[120,255,170],0.4*on,40,8,56,3);
    aileronDRS(b,4,2,open);
    vtext(b,'DRS',72,8,30,[40,255,120],{th:11,a:0.28*on,add:true});
    vtext(b,'DRS',72,8,30,[255,255,255],{a:0.4+0.6*on,th:5.6});
    rect(b,72,41,90,1.6,[60,255,140],0.35+0.5*on);
    vtext(b,'ENABLED',72,46,11,[190,255,215],{a:0.3+0.7*on,th:2});
    monoplace(b,172,58,1.0,[30,160,90],[255,255,255],(p/C)*TAU*40,[255,214,0]);
    bloom(b,0.35,2,70);
    fin(b,p,C,0.25);
  });

/* ── Arret au stand ── */
function voitureDessus(b,x,y,s,liv,acc,wc){
  const X=v=>x+v*s, Y=v=>y+v*s, T=a=>a.map((v,i)=>i%2?Y(v):X(v));
  rect(b,X(-33),Y(-9),6*s,18*s,acc);
  rect(b,X(24),Y(-12),6*s,24*s,scale(liv,0.6));
  for(const [wx,wy,ww,wh,k] of [[10,-17,11,7,0],[10,10,11,7,1],[-20,-17.5,13,7.5,2],[-20,10,13,7.5,3]]){
    line(b,X(wx+ww/2),Y(wy<0?wy+wh:wy),X(wx+ww/2),Y(wy<0?-5:5),2*s,[90,94,106]);
    rrect(b,X(wx),Y(wy),ww*s,wh*s,1.6*s,[50,52,62]);
    rrect(b,X(wx),Y(wy),ww*s,wh*s,1.6*s,[140,144,158],1,false,1);
    disc(b,X(wx+ww/2),Y(wy+wh/2),2.6*s,wc[k]);
    glow(b,X(wx+ww/2),Y(wy+wh/2),5*s,wc[k],0.55);
  }
  poly(b,T([-28,-5.5, -12,-8.5, 2,-6, 25,-2.4, 25,2.4, 2,6, -12,8.5, -28,5.5]),(qx,qy)=>mix(scale(liv,1.2),scale(liv,0.6),clamp((qy-Y(-8.5))/(17*s),0,1)));
  poly(b,T([-12,-1.6, 22,-0.8, 22,0.8, -12,1.6]),acc,0.9);
  disc(b,X(-3),Y(0),3.4*s,acc); disc(b,X(-3),Y(0),1.7*s,[10,12,20]);
}
P('pitstop','Arrêt au stand','BOX BOX',
  "« BOX BOX BOX » traverse la dalle en lettres jaunes géantes, puis la monoplace vue de dessus passe aux mains des mécaniciens : chaque roue vire du rouge au vert pendant que le chrono grimpe en grand à droite.",
  'Défilement + voiture de dessus + chrono + feux de roues',10,
  [['#ffd400','Jaune stand'],['#ffffff','Chrono'],['#e10600','Roues']],
  function(b,t){
    const C=10, p=t%C;
    vgrad(b,[22,14,0],[6,3,0]);
    for(let x=0;x<W;x+=16) rect(b,x+((p*20)%16)-16,61,8,2,[120,90,0],0.7);
    if(p<3.8){
      const TXT='BOX BOX BOX   ', S=36, tW=vtextW(TXT,S), x=scrollOnce(tW,0,W-1,p,3.8), y=14;
      vtext(b,TXT,x,y,S,[255,200,0],{th:S*0.4,a:0.28,add:true});
      vtext(b,TXT,x,y,S,[225,170,0],{th:S*0.2});
      rect(b,0,6,W,2,[255,200,0],0.5); rect(b,0,57,W,2,[255,200,0],0.5);
    } else {
      const q=p-3.8, val=clamp(q/3.2,0,1)*2.41;
      const wc=[0,1,2,3].map(i=>{ const done=q>0.9+i*0.55; return done?[0,230,110]:(Math.floor(q*9+i)%2?[255,20,10]:[110,10,6]); });
      voitureDessus(b,70,31,1.5,[30,70,200],[255,210,0],wc);
      rect(b,140,6,1.5,50,[120,90,0],0.7);
      const s=val.toFixed(2), col=q>3.35?[0,225,110]:[210,210,210], SZ=fitS('0.00',W-156-8,36);
      vtext(b,s,152,8,SZ,col,{th:SZ*0.18});
      vtext(b,s,152,8,SZ,[255,200,0],{th:SZ*0.38,a:q>3.35?0.3:0.12,add:true});
      vtext(b,'SEC',152,48,8,[255,200,0],{th:1.5});
      vtext(b,q>3.35?'GO !':'PIT STOP',192,48,8,q>3.35?[0,255,130]:[255,80,60],{th:1.5});
    }
    bloom(b,0.18,2,110);
    voile(b,Math.min(clamp((C-p)/0.3,0,1),clamp(p/0.2,0,1)));
  });

/* ── Podium ── */
function pilote(b,cx,by,suit,casque,lev,tro){
  const arm=(sx,sy)=>line(b,cx+sx*4,by-13,cx+sx*(6+lev*3),by-13-sy,2.2,suit);
  rrect(b,cx-5,by-14,10,14,3,suit);
  arm(-1,lev*10); arm(1,lev*10);
  if(!lev){ line(b,cx-5,by-12,cx-7,by-5,2.2,suit); line(b,cx+5,by-12,cx+7,by-5,2.2,suit); }
  disc(b,cx,by-18,4.6,casque); ellipse(b,cx+1.4,by-18,2.6,1.6,[12,14,24]);
  if(tro){ const ty=by-31; poly(b,[cx-4,ty,cx+4,ty,cx+3,ty+6,cx+1,ty+8,cx-1,ty+8,cx-3,ty+6],[255,215,0]); rect(b,cx-2,ty+8,4,3,[255,215,0]); glow(b,cx,ty+3,6,[255,230,120],0.6); }
}
P('podium','Podium','P1 P2 P3',
  "Sous les projecteurs, les trois marches montent l'une après l'autre au centre de la scène ; les pilotes y prennent place, le vainqueur brandit sa coupe, des banderoles P1 P2 P3 s'allument sur les côtés et les confettis tombent sur toute la largeur.",
  'Marches + pilotes + projecteurs + confettis',10,
  [['#ffd700','Or'],['#c0c0c0','Argent'],['#cd7f32','Bronze']],
  function(b,t){
    const C=10, p=t%C;
    vgrad(b,[10,10,26],[2,2,8]);
    for(let i=0;i<5;i++){ const cx=22+i*53, col=i%2?[255,235,160]:[210,215,235]; poly(b,[cx-3,0,cx+3,0,cx+26,64,cx-26,64],col,0.06,true); }
    const bx=MX-60, steps=[{x:bx,w:40,h:21,c:[200,204,216],n:'2',d:1.0,su:[255,128,0],ca:[255,170,60]},
                 {x:bx+40,w:40,h:28,c:[255,205,30],n:'1',d:0.3,su:[30,64,176],ca:[230,20,10]},
                 {x:bx+80,w:40,h:16,c:[205,127,50],n:'3',d:1.7,su:[225,10,10],ca:[255,214,0]}];
    for(const s of steps){
      const g=easeOut((p-s.d)/0.9), h=s.h*g; if(h<=0.2) continue;
      rect(b,s.x,64-h,s.w,h,(qx,qy)=>mix(scale(s.c,0.95),scale(s.c,0.5),clamp((qy-(64-h))/Math.max(1,h),0,1)));
      rect(b,s.x,64-h,s.w,2.4,scale(s.c,1.25)); rect(b,s.x,64-h,1.2,h,scale(s.c,1.2),0.6);
      if(p>s.d+0.9) ctr(b,s.n,s.x+s.w/2,64-h+3.5,8,[20,16,24],{th:1.8,a:0.9*clamp((p-s.d-0.9)/0.3,0,1)});
      if(p>s.d+0.9){ const pop=easeOut((p-s.d-0.9)/0.4); pilote(b,s.x+s.w/2,64-h,s.su,s.ca,s.n==='1'?pop:0,s.n==='1'&&pop>0.5); }
    }
    const lab=[['P2',36,[200,204,216]],['P3',W-36,[205,127,50]]];
    for(const [s,x,c] of lab){ const k=smooth(2.4,3.2,p); ctr(b,s,x,20,22,c,{th:4,a:0.9*k}); ctr(b,s,x,20,22,c,{th:9,a:0.2*k,add:true}); }
    const a=fenetre(p,3.4,C-0.5,0.6);
    if(a>0) for(let k=0;k<180;k++){
      const ph=((p/C)*3+rnd(k,1))%1, x=rnd(k,2)*W+Math.sin(ph*TAU*2+k)*4, y=ph*(H+10)-5;
      rect(b,x,y,2.4,1.5,hsv(rnd(k,3),0.8,1),a*0.95);
    }
    bloom(b,0.3,2,110);
    fin(b,p,C,0.35);
  });

/* ── Gommes ── */
function pneu(b,cx,cy,r,rot,col,lettre){
  disc(b,cx,cy,r,[16,16,20]);
  for(let i=0;i<28;i++){ const a=rot+i*TAU/28, c=Math.cos(a), s=Math.sin(a);
    line(b,cx+c*(r-3.4),cy+s*(r-3.4),cx+c*(r-0.6),cy+s*(r-0.6),1.8,[40,40,48]); }
  ring(b,cx,cy,r*0.74,2.0,col); ring(b,cx,cy,r*0.74,3.4,col,0.25,true);
  disc(b,cx,cy,r*0.56,[116,122,134]); disc(b,cx,cy,r*0.46,[42,44,52]);
  for(let i=0;i<6;i++){ const a=rot*0.5+i*TAU/6; line(b,cx,cy,cx+Math.cos(a)*r*0.5,cy+Math.sin(a)*r*0.5,2.2,[160,166,180]); }
  disc(b,cx,cy,r*0.3,[12,12,16]);
  ctr(b,lettre,cx,cy-r*0.2,r*0.4,col,{th:2.6});
}
P('tyres','Gommes','COMPOUND',
  "Les trois composés défilent tour à tour : à gauche un pneu vu de face avec sa bande de couleur et ses branches qui tournent, au centre le nom du mélange en grand avec sa devise, à droite les trois pneus en rang dont le choix du moment brille.",
  'Pneu animé + libellés + rang des trois composés',9,
  [['#e10600','Tendre'],['#ffd400','Medium'],['#f0f0f0','Dur']],
  function(b,t){
    const C=9, p=t%C;
    const set=[{c:[236,16,8],l:'S',n:'TENDRE',s:'GRIP MAXI'},{c:[255,212,0],l:'M',n:'MEDIUM',s:'EQUILIBRE'},{c:[240,240,246],l:'H',n:'DUR',s:'ENDURANCE'}];
    const i=Math.floor(p/3), s=set[i], q=p%3, k=fenetre(q,0,3,0.4), slide=(1-easeOut(q/0.7))*50;
    vgrad(b,[8,8,14],[3,3,6]);
    glow(b,46,32,36,s.c,0.18*k);
    rect(b,0,60,W,4,[22,22,28]);
    pneu(b,46-slide,32,28,p*TAU/C*4,s.c,s.l);
    const x=80+slide*0.6;
    vtext(b,s.n,x,12,15,s.c,{th:3,a:k});
    vtext(b,s.n,x,12,15,s.c,{th:7,a:0.2*k,add:true});
    vtext(b,s.s,x,44,8,[200,204,216],{th:1.6,a:k});
    rect(b,x,38,90*easeOut(q/0.8),2,s.c,k);
    for(let j=0;j<3;j++){ const on=j===i, cx=W-60+j*24-12; pneu(b,cx,34,on?12:9,p*2+j,set[j].c,set[j].l); if(!on) disc(b,cx,34,9,[0,0,0],0.45); if(on) ring(b,cx,34,15,0.9,[255,255,255],k*0.8); }
    bloom(b,0.25,2,100);
    fin(b,p,C,0.25);
  });

/* ── Secteurs ── */
P('sectors','Secteurs','TIMING',
  "Trois grandes colonnes de chronométrage sur toute la largeur : chaque secteur se remplit, s'éclaire en violet, vert ou jaune et affiche son temps et son écart, puis le tour complet s'inscrit en bas.",
  'Barres de progression + temps + écarts + tour',8,
  [['#b026ff','Violet'],['#00e676','Vert'],['#ffd400','Jaune']],
  function(b,t){
    const C=8, p=t%C;
    vgrad(b,[8,8,18],[2,2,8]);
    const res=[[176,38,255],[0,230,118],[255,212,0]], tm=['27.842','31.205','28.119'], dl=['-0.213','-0.087','+0.142'];
    for(let s=0;s<3;s++){
      const x0=10+s*82, w=74, st=0.4+s*1.6, g=clamp((p-st)/1.5,0,1), done=p>st+1.5;
      vtext(b,'S'+(s+1),x0,5,11,[220,224,236],{th:2});
      if(done) vtext(b,dl[s],x0+w-vtextW(dl[s],8),8,8,res[s],{th:1.5});
      rrect(b,x0,19,w,14,4,[14,14,24]); rrect(b,x0,19,w,14,4,[70,74,96],1,false,1);
      const col=done?res[s]:[120,132,170];
      if(g>0) rrect(b,x0+1,20,Math.max(2,w*g-2),12,3,(qx)=>mix(scale(col,0.7),col,clamp((qx-x0)/w,0,1)));
      if(done){ glow(b,x0+w/2,26,40,col,(0.35+0.3*Math.abs(osc(t,C,6)))*0.5); vtext(b,tm[s],x0,37,13,[255,255,255],{th:2.2}); }
    }
    const tot=smooth(5.6,6.2,p);
    vtext(b,'TOUR  1:27.166',10,53,8,[210,150,255],{th:1.5,a:0.22+0.78*tot});
    bloom(b,0.35,2,90);
    fin(b,p,C,0.3);
  });

/* ── Lights out ── */
P('lightsout','Lights out','AWAY WE GO',
  "Cinq feux rouges s'allument un à un au-dessus d'un damier sombre, tiennent, puis s'éteignent : la réplique culte du départ défile en immenses lettres blanches cernées de noir, avec une lueur rouge.",
  'Séquence des feux + damier + défilement géant',14,
  [['#ffffff','Texte'],['#2a2a30','Damier'],['#0a0a0c','Fond']],
  function(b,t){
    const C=14, p=t%C;
    damier(b,8,(p/C)*32,[30,30,36],[8,8,10],1);
    const lit=p<0.8?0:(p<6.4?Math.min(5,Math.floor((p-0.8)/0.9)+1):0);
    for(let i=0;i<5;i++){ const cx=MX-48+i*24, on=i<lit;
      disc(b,cx,10,5.8,on?[255,40,24]:[46,8,8]); ring(b,cx,10,5.8,0.6,[110,110,120],0.5);
      if(on) glow(b,cx,10,9,[255,30,10],0.7); }
    if(p>=6.4&&p<7.2) glow(b,MX,10,60,[255,60,30],0.35*(1-(p-6.4)/0.8));
    const TXT='LIGHTS OUT AND AWAY WE GO   ', S=24, tW=vtextW(TXT,S), x=scrollLoop(tW,0,W-1,p,scrollSpan(tW,0,W-1)/C), y=24;
    vtext(b,TXT,x,y,S,[255,30,10],{th:S*0.5,a:0.2,add:true});
    vtext(b,TXT,x,y,S,[0,0,0],{th:S*0.34,a:0.9});
    vtext(b,TXT,x,y,S,[255,255,255]);
    bloom(b,0.3,2,110);
  });

/* ── Radio equipe ── */
P('teamradio','Radio équipe','RADIO',
  "Un grand casque radio clignote à gauche, le message de l'équipe défile en grandes lettres claires, et le spectre audio danse en barres colorées sur toute la largeur.",
  'Casque + défilement + égaliseur',8,
  [['#00d1ff','Barres'],['#ffffff','Texte'],['#0a2540','Fond']],
  function(b,t){
    const C=8, p=t%C;
    vgrad(b,[4,14,34],[2,6,18]);
    for(let i=0;i<84;i++){
      const ph=p/C*TAU, v=0.5+0.5*(0.6*Math.sin(i*0.7+ph*3)+0.4*Math.sin(i*1.9-ph*5))*Math.sin(i*0.21+ph*2), h=3+Math.abs(v)*16, x=2+i*3;
      for(let y=63;y>63-h;y--){ const u=(63-y)/22; rect(b,x,y,2.2,1,mix([0,140,255],[170,250,255],u),0.95); }
    }
    for(let i=0;i<3;i++) arc(b,40,22,18+i*5,0.8,-0.9,0.9,[0,209,255],0.5-i*0.14,true);
    arc(b,26,24,17,2,Math.PI,TAU,[170,176,190]);
    rrect(b,8,22,8,16,3,[210,214,226]); rrect(b,36,22,8,16,3,[210,214,226]);
    line(b,16,42,24,48,1.5,[170,176,190]); disc(b,25,48.5,2,[0,209,255]);
    disc(b,74,9,2.6,[255,40,40],Math.floor(p*2)%2?1:0.25); vtext(b,'TEAM RADIO',84,5,9,[0,209,255],{th:1.6});
    const TXT='SIMPLY LOVELY   ', S=20, tW=vtextW(TXT,S), x=scrollLoop(tW,64,W-1,p,scrollSpan(tW,64,W-1)/C);
    vtext(b,TXT,x,19,S,[0,209,255],{th:S*0.4,a:0.22,add:true,x0:64,x1:W-1});
    vtext(b,TXT,x,19,S,[255,255,255],{x0:64,x1:W-1});
    bloom(b,0.3,2,80);
  });

/* ── Champion du monde ── */
function coupe(b,cx,cy,s,t,C){
  const g=(qx,qy)=>mix([255,236,120],[200,130,10],clamp((qx-(cx-16*s))/(32*s),0,1)*0.6+clamp((qy-(cy-26*s))/(50*s),0,1)*0.4);
  arc(b,cx-15*s,cy-16*s,6*s,1.5*s,Math.PI*0.5,Math.PI*1.5,[230,170,20]);
  arc(b,cx+15*s,cy-16*s,6*s,1.5*s,-Math.PI*0.5,Math.PI*0.5,[230,170,20]);
  poly(b,[cx-14*s,cy-26*s,cx+14*s,cy-26*s,cx+13*s,cy-13*s,cx+9*s,cy-4*s,cx+3*s,cy+2*s,cx-3*s,cy+2*s,cx-9*s,cy-4*s,cx-13*s,cy-13*s],g);
  rect(b,cx-2.5*s,cy+2*s,5*s,11*s,g); rrect(b,cx-12*s,cy+13*s,24*s,7*s,2*s,g); rrect(b,cx-8*s,cy+10*s,16*s,4*s,1.5*s,g);
  const sw=((t/C)*3%1)*60-20;
  for(let y=cy-26*s;y<cy+20*s;y++) for(let x=cx-14*s;x<=cx+14*s;x++){ const d=x+y*0.6-(cx-14*s)-sw*s; if(Math.abs(d)<4*s) addPx(b,x,y,255,250,200,0.5*(1-Math.abs(d)/(4*s))); }
  line(b,cx-9*s,cy-23*s,cx-8*s,cy-12*s,1.8*s,[255,250,220],0.5);
}
P('champion','Champion du monde','TITLE',
  "La coupe d'or dessinée en vectoriel scintille à gauche sous des rayons qui tournent, des étoiles s'allument sur toute la largeur, et « WORLD CHAMPION » traverse la dalle en grandes lettres dorées.",
  'Coupe + rayons + étoiles + défilement',10,
  [['#ffd700','Or'],['#fff3b0','Éclat'],['#ffffff','Texte']],
  function(b,t){
    const C=10, p=t%C;
    vgrad(b,[22,14,2],[6,3,0]);
    for(let i=0;i<12;i++){ const a=p/C*TAU+i*TAU/12; polyline(b,[48,32,48+Math.cos(a)*100,32+Math.sin(a)*100],5,[255,200,40],0.07,true); }
    glow(b,48,28,32,[255,190,40],0.5*(0.8+0.2*osc(t,C,5)));
    coupe(b,48,34,1.15,p,C);
    for(let k=0;k<22;k++){
      const ph=(cyc(p,C,1.5)+k/22)%1, x=rnd(k,5)*W, y=4+rnd(k,6)*56, f=Math.sin(ph*Math.PI);
      star(b,x,y,2+3*f,0.6+0.6*f,4,ph*2,[255,248,200],f*0.8,true);
    }
    const TXT='WORLD CHAMPION   ', S=28, tW=vtextW(TXT,S), X0=100, x=scrollLoop(tW,X0,W-1,p,scrollSpan(tW,X0,W-1)/C);
    vtext(b,TXT,x,18,S,[255,200,30],{th:S*0.4,a:0.25,add:true,x0:X0,x1:W-1});
    vtext(b,TXT,x,18,S,[255,244,196],{x0:X0,x1:W-1});
    bloom(b,0.4,2,90);
  });

/* ── Position en piste ── */
P('gridpos','Position en piste','F1',
  "La position grimpe de P20 à P1 en très grand ; chaque gain claque en vert avec une flèche, un « +1 » et allume la case correspondante sur la grille de vingt voitures qui s'étire sur toute la largeur.",
  'Compteur géant + grille de 20 cases + éclat',9,
  [['#ffffff','Position'],['#00e676','Gain'],['#0a1a3c','Fond']],
  function(b,t){
    const C=9, p=t%C;
    vgrad(b,[6,14,40],[2,4,16]);
    const n=Math.max(1,20-Math.floor(p/0.45)), ph=(p%0.45)/0.45, gain=ph<0.35&&n<20, f=gain?1-ph/0.35:0, s='P'+n, S=36;
    if(gain) glow(b,MX,24,60,[0,230,118],0.45*f);
    vtext(b,s,MX-vtextW(s,S)/2,6,S,mix([255,255,255],[0,230,118],f),{th:7});
    if(gain){ const y=8-ph*8; poly(b,[W-44,y+22,W-31,y+6,W-18,y+22],[0,230,118],f); vtext(b,'+1',182,16,14,[0,230,118],{th:2.4,a:f}); }
    vtext(b,'GRID',10,6,12,[120,140,200],{th:2});
    vtext(b,'POSITION',10,24,8,[90,106,160],{th:1.5});
    for(let i=0;i<20;i++){
      const cur=i===n-1, passed=i>n-1, x=8+i*12.2;
      rrect(b,x,50,10,12,2,cur?[255,255,255]:(passed?[0,120,64]:[28,34,60]));
      if(cur) glow(b,x+5,56,6,gain?[0,230,118]:[255,255,255],0.7);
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
  'Chronomètre + titre + temps qui grimpe',9,
  [['#b026ff','Violet'],['#ffffff','Texte'],['#1a0030','Fond']],
  function(b,t){
    const C=9, p=t%C, pul=0.4+0.6*Math.abs(osc(t,C,4));
    vgrad(b,[46+34*pul,0,84+40*pul],[10,0,22]);
    const sw=(p/C)*(W+H+60)-30;
    for(let y=0;y<H;y++) for(let x=0;x<W;x++){ const d=x+y*0.9-sw; if(d>-14&&d<14){ const sh=Math.exp(-d*d/36)*0.5, i=(y*W+x)*3; b[i]+=120*sh; b[i+1]+=30*sh; b[i+2]+=200*sh; } }
    const g=clamp(p/5,0,1), tt=g*87.341, m=Math.floor(tt/60), sec=tt-m*60;
    chrono(b,36,36,22,g*TAU*3,[210,120,255]);
    vtext(b,'FASTEST LAP',76,7,15,[220,150,255],{th:7,a:0.3,add:true});
    vtext(b,'FASTEST LAP',76,7,15,[255,255,255],{th:2.6});
    const s=m+':'+(sec<10?'0':'')+sec.toFixed(3);
    vtext(b,s,76,27,22,g>=1?[255,255,255]:[230,190,255],{th:3.4});
    vtext(b,'MEILLEUR TOUR EN COURSE',76,53,7,[200,150,255],{th:1.2});
    if(g>=1){ const f=Math.exp(-(p-5)*1.6); glow(b,MX,32,90,[190,80,255],0.22*f); }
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
  polyline(b,T([21,10.6, 21,13.4, 31,13.4, 31,9.6]),0.5*s,[60,66,80],0.8); line(b,X(29.5),Y(11.2),X(27.5),Y(11.2),0.6*s,[60,66,80],0.8);
  rrect(b,X(35),Y(3.4),12*s,2.6*s,1,[30,30,36]);
  const l=gauche>0?[255,190,0]:[90,60,0], r=gauche>0?[90,60,0]:[255,190,0];
  rrect(b,X(35.4),Y(3.6),5*s,2.2*s,0.8,l); rrect(b,X(41.6),Y(3.6),5*s,2.2*s,0.8,r);
  const lx=gauche>0?X(37.9):X(44.1);
  glow(b,lx,Y(4.6),14*s,[255,190,0],0.9*k);
  for(const [wx,wy] of [[16,17],[56,17]]){ disc(b,X(wx),Y(wy),5.2*s,[14,14,18]); disc(b,X(wx),Y(wy),3*s,[150,156,168]); disc(b,X(wx),Y(wy),1.2*s,[40,42,50]); }
  return lx;
}
P('safetycar','Voiture de sécurité','F1',
  "La voiture de sécurité roule à gauche sur la piste, sa rampe de gyrophares ambre claque tour à tour en inondant la dalle de lumière, et « SAFETY CAR » s'affiche en grand à droite sous un bandeau jaune qui défile.",
  'Voiture + gyrophares alternés + titre + bandeau',8,
  [['#ffd400','Jaune'],['#ffffff','Texte'],['#2a2000','Fond']],
  function(b,t){
    const C=8, p=t%C, ph=Math.floor(p*4)%2, fl=1-((p*4)%1)*0.5;
    vgrad(b,[24+6*fl,18,0],[8,6,0]);
    rect(b,0,50,W,14,[30,30,36]); rect(b,0,50,W,1.2,[110,100,40]);
    const off=((p/C)*Math.round(C*2.5)%1)*24;
    for(let x=-24;x<W+24;x+=24) rect(b,x+off,58,12,2,[120,110,50],0.8);
    const lx=voitureSC(b,8,58,1.7,ph?1:-1,fl);
    poly(b,[lx,30,lx+(ph?-110:110),10,lx+(ph?-110:110),70],[255,190,0],0.1*fl,true);
    vtext(b,'SAFETY',152,6,15,[255,190,0],{th:7,a:0.25,add:true}); vtext(b,'SAFETY',152,6,15,[255,255,255],{th:2.8});
    vtext(b,'CAR',152,26,20,[255,190,0],{th:4});
    const TXT='SAFETY CAR - SAFETY CAR - SAFETY CAR   ', S=8, tW=vtextW(TXT,S), x=scrollLoop(tW,150,W-1,p,scrollSpan(tW,150,W-1)/C);
    vtext(b,TXT,x,52,S,[255,220,120],{th:1.4,x0:150,x1:W-1});
    bloom(b,0.35,2,100);
  });

/* ── Les drapeaux ── */
function drapeau(b,p,C,fn,lab,labCol){
  const x1=W-10;
  for(let x=10;x<x1;x++){
    const u=(x-10)/(x1-10), ph=u*TAU*2.4-(p/C)*TAU*2, yo=Math.sin(ph)*6*(0.25+0.75*u), sh=0.8+0.22*Math.cos(ph+0.5), top=8+yo, bot=40+yo;
    for(let y=Math.max(0,Math.floor(top));y<=Math.min(H-1,Math.ceil(bot));y++){
      const cov=clamp(y+1-top,0,1)*clamp(bot-y,0,1); if(cov<=0) continue;
      const c=fn(u,(y-top)/(bot-top)); setPx(b,x,y,c[0]*sh,c[1]*sh,c[2]*sh,cov);
    }
  }
  rect(b,4,2,4,52,(qx,qy)=>[150-(qx-4)*30,154-(qx-4)*30,166-(qx-4)*30]); disc(b,6,3,2.6,[220,224,236]);
  if(lab){ const S=8; ctr(b,lab,MX,50,S,labCol,{th:1.5}); }
}
P('redflag','Drapeau rouge','F1',
  "Le drapeau rouge ondule sur toute la largeur de la dalle, accroché à sa hampe, avec ses plis ombrés : séance interrompue.",
  'Toile ondulante + plis + libellé',6,
  [['#e10600','Rouge'],['#7a0300','Ombre'],['#000000','Fond']],
  function(b,t){ const C=6, p=t%C; vgrad(b,[8,2,2],[2,0,0]); drapeau(b,p,C,(u,v)=>[225-30*v,6,0],'SESSION INTERROMPUE',[255,120,100]); bloom(b,0.25,2,100); });
P('greenflag','Drapeau vert','F1',
  "Le drapeau vert ondule en plis lumineux sur toute la largeur : la piste est dégagée, on peut repartir à l'attaque.",
  'Toile ondulante + plis + libellé',6,
  [['#00c853','Vert'],['#00381a','Ombre'],['#000000','Fond']],
  function(b,t){ const C=6, p=t%C; vgrad(b,[0,8,3],[0,2,1]); drapeau(b,p,C,(u,v)=>[0,200-40*v,83-20*v],'PISTE DÉGAGÉE',[120,255,170]); bloom(b,0.25,2,100); });
P('blueflag','Drapeau bleu','F1',
  "Le drapeau bleu ondule sur toute la largeur : une voiture plus rapide arrive, il faut la laisser passer.",
  'Toile ondulante + plis + libellé',6,
  [['#0066ff','Bleu'],['#001a40','Ombre'],['#000000','Fond']],
  function(b,t){ const C=6, p=t%C; vgrad(b,[2,6,16],[0,1,4]); drapeau(b,p,C,(u,v)=>[0,90-20*v,255-50*v],'LAISSEZ PASSER',[130,180,255]); bloom(b,0.25,2,100); });
P('chequered','Drapeau à damier','F1',
  "Le damier ondule sur toute la largeur, plis ombrés et reflets, un éclat d'or balaie la toile : la course est finie.",
  'Toile à damier + plis + éclat',6,
  [['#ffffff','Blanc'],['#000000','Noir'],['#ffd400','Éclat']],
  function(b,t){
    const C=6, p=t%C;
    vgrad(b,[10,10,14],[2,2,4]);
    drapeau(b,p,C,(u,v)=>(((Math.floor(u*30)+Math.floor(v*7))&1)?[238,238,244]:[8,8,10]),'FIN DE COURSE',[255,212,0]);
    const sx=((p/C)%1)*(W+40)-20; for(let y=0;y<H;y++) addPx(b,sx+y*0.3,y,255,212,0,0.25);
    bloom(b,0.3,2,110);
  });

/* ── Jauge de carburant ── */
P('fuelgauge','Jauge de carburant','F1',
  "Un grand cadran en demi-cercle à gauche dont l'aiguille descend du vert au rouge, le pourcentage en grand au centre, et à droite un réservoir de segments qui se vide, avec RÉSERVE qui clignote sur les derniers litres.",
  'Cadran + pourcentage + réservoir + alerte',9,
  [['#00e676','Plein'],['#ff3b30','Réserve'],['#141820','Fond']],
  function(b,t){
    const C=9, p=t%C, g=1-clamp(p/7.5,0,1)*0.93, low=g<0.22;
    vgrad(b,[8,10,18],[3,4,8]);
    const cx=64, cy=58, r=46, ang=Math.PI+g*Math.PI;
    const Z=[[Math.PI,Math.PI*1.22,[255,59,48]],[Math.PI*1.22,Math.PI*1.5,[255,212,0]],[Math.PI*1.5,TAU,[0,230,118]]];
    for(const [a0,a1,c] of Z){ arc(b,cx,cy,r,5,a0,a1,c,0.2); const e=Math.min(a1,ang); if(e>a0) arc(b,cx,cy,r,5,a0,e,c,1); }
    for(let i=0;i<=10;i++){ const a=Math.PI+i*Math.PI/10, c=Math.cos(a), s=Math.sin(a); line(b,cx+c*(r-8),cy+s*(r-8),cx+c*(r-14),cy+s*(r-14),1.4,[190,196,210]); }
    const a2=ang+Math.sin(p/C*TAU*9)*0.012;
    line(b,cx,cy,cx+Math.cos(a2)*(r-16),cy+Math.sin(a2)*(r-16),3,[255,255,255]);
    disc(b,cx,cy,5,[220,224,236]); disc(b,cx,cy,2.4,[30,34,44]);
    vtext(b,'E',4,51,8,[255,90,80],{th:1.5}); vtext(b,'F',cx+r+8,51,8,[0,230,118],{th:1.5});
    const col=low?[255,59,48]:(g<0.5?[255,212,0]:[0,230,118]), blink=!low||Math.floor(p*6)%2;
    vtext(b,Math.round(g*100)+'%',134,8,22,col,{th:3.8,a:blink?1:0.65});
    const on=Math.floor(p*3)%2;
    if(low){ vtext(b,'RESERVE',134,36,10,[255,59,48],{th:1.8,a:on?1:0.55}); glow(b,cx,cy-10,40,[255,40,30],0.25*(on?1:0.3)); }
    else vtext(b,'FUEL',134,36,10,[160,168,190],{th:1.8});
    for(let i=0;i<10;i++){ const on2=(i+0.5)/10<=g; rrect(b,W-34,6+i*5.4,24,4,1.4,on2?col:[22,26,38]); }
    bloom(b,0.3,2,90);
    fin(b,p,C,0.25);
  });

/* ── Radar ── */
P('speedtrap','Radar','F1',
  "Le compteur monte jusqu'à 340 km/h en chiffres immenses à droite du titre, les traînées s'allongent et s'accélèrent sur toute la largeur, une barre de quatre-vingts segments se remplit et le radar flashe au maximum.",
  'Compteur + traînées + barre + flash',8,
  [['#ffffff','Chiffres'],['#43d8ff','Traînées'],['#06101c','Fond']],
  function(b,t){
    const C=8, p=t%C, g=smooth(0.3,5.4,p);
    vgrad(b,[2,8,18],[1,3,8]);
    traits(b,p,C,70,[67,216,255],0.2+0.7*g,14+g*90,2,62,3);
    const s=String(Math.round(g*340)), S=28, nx=194-vtextW(s,S), fl=p>5.4?Math.exp(-(p-5.4)*2.4):0;
    rrect(b,6,3,104,36,5,[2,8,18],0.78);
    rrect(b,112,24,128,31,5,[2,8,18],0.7);
    vtext(b,'SPEED TRAP',10,6,11,[67,216,255],{th:1.9});
    vtext(b,'VITESSE DE POINTE',10,24,7,[67,170,220],{th:1.2});
    vtext(b,s,nx,26,S,[67,216,255],{th:S*0.36,a:0.2+0.2*fl,add:true});
    vtext(b,s,nx,26,S,[255,255,255],{th:4.6});
    vtext(b,'KM/H',200,40,12,[120,200,255],{th:2.2});
    for(let i=0;i<80;i++){ const on=i<g*80, c=i<56?[40,170,255]:(i<70?[255,255,255]:[255,70,60]); rect(b,6+i*3.1,57,2.2,5,on?c:[16,26,44]); }
    if(fl>0.02) for(let i=0;i<b.length;i++) b[i]+=25*fl;
    bloom(b,0.3,2,100);
    fin(b,p,C,0.3);
  });

/* ── Rapport engage ── */
P('gearshift','Rapport engagé','F1',
  "Le rapport engagé s'affiche en grand à gauche et passe de 1 à 8 ; une longue barre de régime de quarante-quatre segments suit le compte-tours du vert au rouge, et la rangée des huit rapports se tient sous elle.",
  'Rapport + barre de régime + flash',8,
  [['#ffffff','Rapport'],['#00e676','Régime'],['#ff3b30','Zone rouge']],
  function(b,t){
    const C=8, p=t%C, n=Math.min(8,1+Math.floor(p/C*8)), q=(p/C*8)%1;
    vgrad(b,[8,8,16],[2,2,6]);
    const pop=q<0.12?1+0.08*(1-q/0.12):1, S=38*pop, rpm=7000+q*5000, fillr=(rpm-4000)/8000;
    vtext(b,'GEAR',10,5,9,[150,158,180],{th:1.6});
    vtext(b,String(n),44-vtextW(String(n),S)/2,18,S,[255,255,255],{th:6.4});
    if(q<0.12) vtext(b,String(n),44-vtextW(String(n),S)/2,18,S,[0,230,118],{th:9,a:0.3*(1-q/0.12),add:true});
    for(let i=0;i<44;i++){
      const u=i/43, on=u<=fillr, c=u>0.82?[255,59,48]:(u>0.6?[255,212,0]:[0,230,118]);
      rect(b,84+i*3.7,7,2.8,20,on?c:scale(c,0.1));
      if(on&&i===Math.floor(fillr*43)) glow(b,85+i*3.7,17,8,c,0.6);
    }
    vtext(b,Math.round(rpm/10)*10+' RPM',84,31,10,[200,206,222],{th:1.8});
    for(let i=1;i<=8;i++){ const on=i===n, x=88+(i-1)*20; vtext(b,String(i),x,46,10,on?[255,255,255]:[90,96,120],{th:on?2:1.4}); if(on) rect(b,x-1,58,8,1.6,[0,230,118]); }
    if(q>0.93) for(let i=0;i<b.length;i++) b[i]+=70;
    bloom(b,0.3,2,90);
    fin(b,p,C,0.2);
  });

/* ── Rev lights ── */
P('revlights','Rev lights','F1',
  "La rampe de quinze LED du volant s'étire sur toute la largeur de la dalle avec ses halos : vert, jaune, rouge au rythme du compte-tours en grands chiffres, puis un flash bleu clignotant au moment du shift.",
  'Rampe de LED + compte-tours + flash bleu',4,
  [['#00e676','Vert'],['#ffd400','Jaune'],['#ff3b30','Rouge']],
  function(b,t){
    const C=4, p=t%C, q=p/C, n=Math.round(q*15), sh=q>0.9&&Math.floor(p*16)%2;
    vgrad(b,[6,6,12],[1,1,4]);
    rrect(b,4,4,W-8,56,14,[14,14,22]); rrect(b,4,4,W-8,56,14,[50,54,72],1,false,1.4);
    for(let k=0;k<15;k++){
      const x=24+k*(W-48)/14, on=k<n, c=sh?[110,70,255]:(k<5?[0,230,118]:(k<10?[255,212,0]:[255,59,48]));
      disc(b,x,16,5,on||sh?c:scale(c,0.1)); if(on||sh) glow(b,x,16,9,c,0.6);
    }
    if(q>0.9&&sh) ctr(b,'SHIFT',MX,26,22,[150,120,255],{th:3.8});
    else { const rpm=4000+Math.round(q*8200), s=String(rpm).replace(/(\d)(\d{3})$/,'$1 $2'); ctr(b,s,MX,26,22,[255,255,255],{th:3.8}); }
    vtext(b,'RPM',24,52,8,[130,138,164],{th:1.5});
    vtext(b,'GEAR '+(1+Math.min(7,Math.floor(q*8))),W-24-vtextW('GEAR 8',8),52,8,[130,138,164],{th:1.5});
    bloom(b,0.35,2,80);
  });

/* ── Tour en cours ── */
P('laptimer','Tour en cours','F1',
  "Un damier sombre glisse en fond derrière un grand panneau de bord : le numéro de tour avance en grand à gauche, le chrono du tour défile à droite et la barre de course se remplit en bas.",
  'Damier + compteur de tours + chrono + barre',9,
  [['#ffffff','Texte'],['#2a2a30','Damier'],['#000000','Fond']],
  function(b,t){
    const C=9, p=t%C;
    damier(b,8,(p/C)*16,[26,26,32],[6,6,8],1);
    const lap=12+Math.floor(p/1.5), q=p%1.5, flash=q<0.25?1-q/0.25:0;
    rrect(b,12,5,W-24,54,10,[6,8,14],0.92); rrect(b,12,5,W-24,54,10,[200,206,224],0.6,false,1.2);
    vtext(b,'LAP',26,11,8,[170,178,200],{th:1.5});
    const s=lap+'/58', SL=fitS('00/58',104,24);
    vtext(b,s,26,22,SL,[255,255,255],{th:SL*0.16});
    if(flash>0) vtext(b,s,26,22,SL,[255,212,0],{th:SL*0.4,a:0.4*flash,add:true});
    const sec=(p*13.7)%90, tt=Math.floor(sec/60)+':'+(sec%60<10?'0':'')+(sec%60).toFixed(1), ST=fitS('0:00.0',84,20);
    vtext(b,'TEMPS',148,11,8,[170,178,200],{th:1.5});
    vtext(b,tt,148,22,ST,[0,230,118],{th:ST*0.16});
    rrect(b,26,49,W-52,4,2,[30,34,52]); rrect(b,26,49,Math.max(3,(W-52)*lap/58),4,2,[255,212,0]);
    bloom(b,0.25,2,110);
    fin(b,p,C,0.25);
  });

/* ── Depassement ── */
P('overtake','Dépassement','F1',
  "Deux grandes monoplaces vues de profil roulent roue contre roue : la bleue, sur la ligne extérieure, déborde la rouge et la dépasse sur toute la largeur de la dalle, entre tribunes et vibreurs qui défilent.",
  'Deux monoplaces + parallaxe + vibreurs',9,
  [['#2f6fff','Attaquant'],['#e10600','Attaqué'],['#000308','Piste']],
  function(b,t){
    const C=9, p=t%C;
    vgrad(b,[6,10,30],[22,18,34]);
    const o1=((p/C)*Math.round(C*3)%1)*12;
    for(let x=-12;x<W+12;x+=12) rect(b,x+o1,6,7,6,[40,44,70],0.8);
    rect(b,0,13,W,2,[60,64,96],0.6); rect(b,0,30,W,34,[26,28,36]);
    const o5=(((p/C)*Math.round(C*5))%1);
    for(let x=-16;x<W+16;x+=16) rect(b,x+o5*16,43,8,1.6,[80,82,100],0.7);
    for(let x=-12;x<W+12;x+=12){ const c=((Math.floor((x+o5*12)/12))&1)?[225,20,20]:[240,240,244]; rect(b,x+o5*12,60,12,4,c); }
    const bx=lerp(-130,W+20,smooth(0.4,7.4,p)), rx=MX-60+8*osc(t,C,2), near=Math.abs(bx-rx)<70;
    monoplace(b,bx,38,1.0,[40,100,255],[255,255,255],(p/C)*TAU*40,[255,214,0]);
    for(let k=0;k<5;k++) line(b,bx-50-k*10,28+k*2,bx,28+k*2,1.4,[80,140,255],0.3,true);
    monoplace(b,rx,62,1.55,[218,12,8],[255,214,0],(p/C)*TAU*40,[240,240,246]);
    if(near){ const f=Math.floor(p*10)%2?1:0.55; ctr(b,'OVERTAKE !',MX,5,15,[255,255,255],{th:2.6,a:f}); lueur(b,'OVERTAKE !',MX,5,15,[255,80,40],0.4*f); }
    bloom(b,0.25,2,110);
    fin(b,p,C,0.2);
  });

/* ── Course sous la pluie ── */
P('rainrace','Course sous la pluie','F1',
  "La pluie tombe en biais sur la piste détrempée, « WET RACE » s'affiche en haut, les phares du paddock se reflètent en longues traînées, des anneaux naissent dans les flaques et une monoplace en pneus pluie traverse en soulevant son panache d'eau.",
  'Pluie + reflets + flaques + gerbes + titre',9,
  [['#8fc6ff','Pluie'],['#1a3050','Piste'],['#ffffff','Gerbes']],
  function(b,t){
    const C=9, p=t%C;
    vgrad(b,[8,14,28],[26,40,66]);
    rect(b,0,34,W,30,(qx,qy)=>mix([18,26,42],[8,12,22],(qy-34)/30)); rect(b,0,33,W,1.2,[90,110,150],0.6);
    for(let i=0;i<18;i++){ const x=8+i*14.2+rnd(i,1)*8, c=i%2?[255,200,120]:[255,255,255];
      glow(b,x,32,3,c,0.8); line(b,x,34,x+rnd(i,2)*2-1,54,2.4,c,0.14+0.08*Math.sin(p/C*TAU*3+i),true); }
    for(let k=0;k<18;k++){ const ph=((p/C)*2+rnd(k,5))%1; ring(b,6+rnd(k,6)*(W-12),40+rnd(k,7)*20,1+ph*6,0.6,[150,180,230],(1-ph)*0.6,true); }
    const tw=vtextW('WET RACE',15), ta=fenetre(p,0.2,C-0.2,0.5);
    vtext(b,'WET RACE',MX-tw/2,6,15,[150,200,255],{th:6,a:0.25*ta,add:true});
    vtext(b,'WET RACE',MX-tw/2,6,15,[235,245,255],{th:2.4,a:ta});
    const e=smooth(0.3,7.7,p), cx=-150+e*(W+180);
    if(p>0.3&&p<7.7){
      for(let k=0;k<50;k++){ const ph=((p*4)+rnd(k,1))%1, x=cx+14-ph*80-rnd(k,2)*10, y=58-ph*rnd(k,3)*22-rnd(k,4)*3; disc(b,x,y,1.6+ph*3,[200,220,255],(1-ph)*0.45,true); }
      monoplace(b,cx,58,1.8,[38,86,200],[255,200,0],(p/C)*TAU*40,[30,110,255]);
      poly(b,[cx+142,44,cx+240,34,cx+240,56],[255,240,200],0.12,true); glow(b,cx+138,48,5,[255,240,200],0.9);
    }
    for(let k=0;k<150;k++){ const ph=((p/C)*5+rnd(k,1))%1, x=rnd(k,2)*(W+40)-ph*14, y=ph*(H+16)-8; line(b,x,y,x-3,y-8,0.9,[150,200,255],0.5,true); }
    bloom(b,0.25,2,110);
    fin(b,p,C,0.25);
  });

/* ── Limiteur de stand ── */
P('pitlimiter','Limiteur de stand','F1',
  "Deux panneaux 80 km/h cerclés de rouge palpitent de part et d'autre de « PIT LIMITER », les bandes de danger orange et noir défilent en haut et en bas sur toute la largeur : le limiteur est enclenché.",
  'Panneaux + bandes de danger + clignotement',6,
  [['#ff8c00','Orange'],['#ffffff','Texte'],['#1a0e00','Fond']],
  function(b,t){
    const C=6, p=t%C, f=Math.floor(p*4)%2;
    vgrad(b,f?[52,22,0]:[16,8,0],[8,3,0]);
    const off=((p/C)*Math.round(C*3)%1)*16;
    for(const y0 of [0,57]) for(let x=-24;x<W+24;x+=16){ const xx=x+off; poly(b,[xx,y0+7,xx+8,y0+7,xx+16,y0,xx+8,y0],[255,140,0]); poly(b,[xx+8,y0+7,xx+16,y0+7,xx+24,y0,xx+16,y0],[10,6,0]); }
    const r=24*(f?1.04:1);
    for(const cx of [36,W-36]){ disc(b,cx,32,r+3,[255,140,0],f?0.35:0.12,true); disc(b,cx,32,r,[245,245,248]); ring(b,cx,32,r-4,3.4,[225,10,10]); ctr(b,'80',cx,23,18,[10,10,14],{th:3.6}); }
    vtext(b,'PIT',MX-vtextW('PIT',22)/2,10,22,[255,140,0],{th:9,a:0.28*(f?1:0.4),add:true});
    ctr(b,'PIT',MX,10,22,[255,255,255],{th:4.2,a:f?1:0.9});
    ctr(b,'LIMITER',MX,36,16,[255,170,40],{th:3,a:f?1:0.85});
    bloom(b,0.3,2,90);
  });

/* ── Championnat constructeurs ── */
P('constructors','Championnat','F1',
  "Huit colonnes d'écuries montent à leurs couleurs avec leur total de points qui compte, reflets sur chaque barre et titre à gauche ; une couronne dorée vient se poser sur le leader, McLaren, titrée avec le numéro 1.",
  'Barres comparées + points + couronne',8,
  [['#ff8000','McLaren'],['#00d2be','Mercedes'],['#c0c0c0','Autres']],
  function(b,t){
    const C=8, p=t%C;
    vgrad(b,[6,6,16],[2,2,8]);
    vtext(b,'CHAMPIONNAT',8,6,9,[220,226,246],{th:1.7}); vtext(b,'CONSTRUCTEURS',8,24,8,[150,160,190],{th:1.5});
    vtext(b,'APRES 24 GP',8,38,6,[110,120,150],{th:1.1});
    const T=[['MCL',640,[255,128,0]],['MER',540,[0,210,190]],['FER',420,[225,6,0]],['RBR',300,[47,111,255]],['WIL',210,[40,140,255]],['ALP',120,[255,110,190]],['HAA',90,[240,240,245]],['AMR',60,[0,150,110]]];
    const BY=54, HM=32, X0=112, DX=17;
    rect(b,X0-2,BY,W-X0-6,1.2,[70,74,96]);
    T.forEach(([n,pts,c],i)=>{
      const g=easeOut((p-0.3-i*0.22)/1.3), h=pts/640*HM*g, x=X0+i*DX;
      if(h>0.3){
        rect(b,x,BY-h,15,h,(qx,qy)=>mix(scale(c,1.1),scale(c,0.45),clamp((qy-(BY-h))/Math.max(1,h),0,1)));
        rect(b,x,BY-h,15,1.6,scale(c,1.3)); rect(b,x+1.5,BY-h,2,h,[255,255,255],0.25);
        const sN=String(Math.round(pts*g)); vtext(b,sN,x+7.5-vtextW(sN,6)/2,BY-h-9,6,[255,255,255],{th:1});
      }
      text3(b,n,x+7.5-tw3(n)/2+1,BY+3,c);
    });
    const cg=smooth(2.4,3.4,p);
    if(cg>0){ const x=X0+7.5, y=BY-HM-22-(1-cg)*8; poly(b,[x-6,y+8,x-7,y,x-3,y+4,x,y-2,x+3,y+4,x+7,y,x+6,y+8],[255,212,40],cg); glow(b,x,y+4,7,[255,220,80],0.5*cg); }
    bloom(b,0.3,2,100);
    fin(b,p,C,0.3);
  });

/* ── Panneau de stand ── */
P('pitboard','Panneau de stand','F1',
  "Le panneau de stand noir cerclé de blanc, tenu au bord de la piste, affiche P1 et l'écart qui fond ; à droite l'ordre de rentrer et le pneu à chausser, et une monoplace file derrière en traversant toute la dalle.",
  'Panneau + écart + infos + monoplace de passage',9,
  [['#ffffff','Chiffres'],['#00e676','Écart'],['#101418','Panneau']],
  function(b,t){
    const C=9, p=t%C;
    vgrad(b,[18,22,30],[8,10,14]);
    rect(b,0,0,W,8,[40,46,58]); for(let x=0;x<W;x+=16) rect(b,x,0,2,8,[24,28,36]);
    rect(b,0,50,W,14,[30,32,38]); rect(b,0,50,W,1.2,[110,116,130]);
    for(let x=-24;x<W+24;x+=24) rect(b,x+((p/C)*Math.round(C*3)%1)*24,59,12,2,[100,104,118],0.8);
    const bob=Math.sin(p/C*TAU*2)*1.2, y0=9+bob;
    rect(b,86,48,4,4,[110,116,130]);
    rrect(b,12,y0,160,38,6,[8,10,14]); rrect(b,12,y0,160,38,6,[236,238,244],1,false,2);
    vtext(b,'P1',24,y0+5,18,[255,255,255],{th:3.2});
    const gap='+'+(2.4-clamp(p/C,0,1)*1.9).toFixed(1), SG=fitS('+0.0',70,18);
    vtext(b,gap,86,y0+5,SG,[0,230,118],{th:3});
    vtext(b,'ECART',90,y0+25,7,[150,160,180],{th:1.2});
    vtext(b,'BOX',184,10,14,[255,255,255],{th:2.4});
    vtext(b,'AU TOUR 14',184,28,fitS('AU TOUR 14',W-184-6,8),[255,212,0],{th:1.3});
    vtext(b,'MEDIUM',184,37,8,[160,170,190],{th:1.3});
    if(p>5.4&&p<8){ const x=-100+(p-5.4)/2.6*(W+150); for(let k=0;k<5;k++) line(b,x-50-k*10,56+k*1.4,x,56+k*1.4,1.4,[200,210,230],0.25,true); monoplace(b,x,63,0.95,[200,10,10],[255,214,0],(p/C)*TAU*40); }
    bloom(b,0.25,2,110);
    fin(b,p,C,0.25);
  });

})();

/* ═════ F1 2026 — 21 pilotes et 11 ecuries (32 animations, dalle 256x64) ═════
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

/* ── Sprites memoises : le dessin fixe est fait une fois (noir + blanc -> alpha), puis rejoue.
   Pur : meme sortie a froid et a chaud, aucun etat visible d'une image a l'autre. ── */
const SPR=new Map(); let SCA=null, SCB=null;
function memoSpr(key,draw){
  let s=SPR.get(key); if(s) return s;
  if(!SCA){ SCA=newBuf(); SCB=newBuf(); }
  clear(SCA,0,0,0); clear(SCB,255,255,255); draw(SCA); draw(SCB);
  let x0=W,y0=H,x1=-1,y1=-1;
  for(let y=0;y<H;y++) for(let x=0;x<W;x++){ const i=(y*W+x)*3;
    if(SCB[i]-SCA[i]<254.2 || SCB[i+1]-SCA[i+1]<254.2 || SCB[i+2]-SCA[i+2]<254.2){ if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; } }
  if(x1<0) return (SPR.set(key,{w:0,h:0,ox:0,oy:0,d:new Float32Array(0)}),SPR.get(key));
  const w=x1-x0+1, h=y1-y0+1, d=new Float32Array(w*h*4);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    const i=((y+y0)*W+x+x0)*3, o=(y*w+x)*4;
    d[o]=SCA[i]; d[o+1]=SCA[i+1]; d[o+2]=SCA[i+2];
    d[o+3]=clamp(1-((SCB[i]-SCA[i])+(SCB[i+1]-SCA[i+1])+(SCB[i+2]-SCA[i+2]))/765,0,1);
  }
  s={w,h,ox:x0,oy:y0,d}; SPR.set(key,s); return s;
}
/* Rejoue un sprite : (rx,ry) = origine de dessin, (dx,dy) = ou la poser, k = opacite. */
function blit(b,s,rx,ry,dx,dy,k){
  k=k==null?1:k; if(k<=0||!s.w) return;
  const ox=Math.round(dx)+s.ox-rx, oy=Math.round(dy)+s.oy-ry;
  const j0=Math.max(0,-oy), j1=Math.min(s.h,H-oy), i0=Math.max(0,-ox), i1=Math.min(s.w,W-ox);
  for(let j=j0;j<j1;j++){ let o=(j*s.w+i0)*4, q=((oy+j)*W+ox+i0)*3;
    for(let i=i0;i<i1;i++,o+=4,q+=3){ const a=s.d[o+3]; if(a<=0.004) continue; const m=1-a*k;
      b[q]=b[q]*m+s.d[o]*k; b[q+1]=b[q+1]*m+s.d[o+1]*k; b[q+2]=b[q+2]*m+s.d[o+2]*k; } }
}

/* ── La monoplace F1 2026 de profil (vers la droite) ──
   (x,y) = coin arriere gauche au niveau du sol, s = echelle (1 = 77 px de long). */
function roue(b,cx,cy,r,rot,tyre){
  disc(b,cx,cy,r,[12,12,15]);
  ring(b,cx,cy,r*0.8,Math.max(0.5,r*0.07),tyre,0.9);
  disc(b,cx,cy,r*0.6,[118,124,136]);
  disc(b,cx,cy,r*0.47,[34,36,44]);
  for(let i=0;i<5;i++){ const a=rot+i*TAU/5; line(b,cx,cy,cx+Math.cos(a)*r*0.5,cy+Math.sin(a)*r*0.5,Math.max(0.8,r*0.13),[176,182,194]); }
  disc(b,cx,cy,r*0.15,[214,218,226]);
}
const MR=5.8;                       // rayon des deux roues (memes diametres)
function carBody(b,x,y,s,liv,acc){
  const X=u=>x+u*s, Y=h=>y-h*s, T=a=>a.map((v,i)=>i%2?Y(v):X(v));
  const hi=liv.map(v=>Math.min(255,v*1.12+14)), lo=scale(liv,0.42), dk=scale(liv,0.5), edge=scale(liv,0.3);
  const lw=k=>Math.max(0.9,k*s);
  const sh=(top,hgt)=>(qx,qy)=>mix(hi,lo,clamp((qy-Y(top))/(hgt*s),0,1));
  // ombre au sol
  ellipse(b,X(39),Y(-0.2),47*s,2.1*s,[0,0,0],0.28);
  ellipse(b,X(39),Y(0),40*s,1.2*s,[0,0,0],0.5);
  // aileron arriere : pylone, trois plans, plaque
  poly(b,T([4.6,3.4, 7.6,3.4, 7.2,10, 5,10]),[34,36,44]);
  poly(b,T([0,15.2, 10.6,15.2, 10.9,12.6, 9.4,8.6, 0.8,8.6]),sh(15.2,6.6));
  polyline(b,T([0,15.2, 10.6,15.2, 10.9,12.6, 9.4,8.6, 0.8,8.6, 0,15.2]),lw(0.35),edge,0.9);
  poly(b,T([0.2,15.1, 10.5,15.1, 10.6,13.9, 0.2,13.9]),acc);                       // volet haut (DRS)
  poly(b,T([0.6,12.2, 10.7,12.2, 10.7,11.4, 0.6,11.4]),[16,18,24],0.85);          // fente
  poly(b,T([1,10.4, 9.8,10.4, 9.7,9.5, 1.1,9.5]),dk);                             // plan bas
  // plancher et diffuseur
  poly(b,T([7.2,4.8, 14,2.8, 64,2.8, 68,1.7, 66.2,0.9, 8.6,0.9]),[16,16,21]);
  line(b,X(14),Y(2.7),X(64),Y(2.7),lw(0.3),[60,62,74],0.8);
  // structure centrale : couvercle moteur, airbox, cockpit, nez
  poly(b,T([8.4,3.4, 8.1,6.4, 13,7.7, 19,9.9, 23.6,12.5, 26,13.6, 30,13.6, 30.9,11.6, 31.8,9.7, 43,9.0, 50,7.8, 58,6.6, 66,5.6, 73.5,4.9, 76,4.5, 75.6,3.8, 68,3.4, 60,2.9, 50,2.8, 14,2.8]),
    (qx,qy)=>mix(scale(hi,0.92),scale(lo,1.1),clamp((qy-Y(13.6))/(11*s),0,1)));
  poly(b,T([44,8.6, 58,6.5, 66,5.5, 76,4.45, 75.8,4.05, 66,4.7, 58,5.7, 44,7.6]),acc,0.95);   // bande de nez
  line(b,X(9),Y(6.1),X(13),Y(7.4),lw(0.3),[190,196,206],0.5);                      // reflet couvercle
  line(b,X(14),Y(8.0),X(23),Y(11.3),lw(0.3),[255,255,255],0.28);
  line(b,X(46),Y(8.5),X(72),Y(5.4),lw(0.35),[255,255,255],0.3);                   // reflet de nez
  // sortie d'echappement
  ellipse(b,X(8.4),Y(5.2),0.8*s,0.8*s,[18,18,22]);
  // pontons (premier plan)
  poly(b,T([11,3.0, 12.4,5.2, 20,6.6, 29,7.5, 38,7.7, 43,7.2, 45.6,5.8, 45.9,3.8, 44,2.8, 14,2.8]),sh(7.7,5));
  poly(b,T([14,2.8, 44,2.8, 45.6,3.7, 13.2,3.6]),[0,0,0],0.3);                     // dessous du ponton
  poly(b,T([15,4.4, 32,5.8, 42.5,6.1, 42.5,5.3, 32,5.0, 15.5,3.7]),acc,0.95);     // bande de livree
  polyline(b,T([12.6,5.3, 20,6.7, 29,7.6, 38,7.8, 43,7.3]),lw(0.5),[255,255,255],0.4);   // reflet du ponton
  poly(b,T([43.4,4.0, 45.7,4.4, 45.8,6.1, 43.6,6.4]),[8,8,12]);                    // entree de ponton
  arc(b,X(45.2),Y(5.2),1.3*s,0.35,-1.2,1.2,[130,136,150],0.7);
  // entree d'air du moteur
  ellipse(b,X(29.9),Y(12.4),1.0*s,1.3*s,[8,8,12]);
  // cockpit, casque
  ellipse(b,X(36),Y(9.2),5.4*s,1.5*s,[8,8,12]);
  disc(b,X(34.8),Y(10.9),2.4*s,acc);
  ellipse(b,X(36.1),Y(11.0),1.3*s,0.85*s,[10,14,26]);
  ellipse(b,X(33.9),Y(11.9),0.8*s,0.45*s,[255,255,255],0.55);
  // halo
  polyline(b,T([41.8,8.8, 38.8,12.9, 34.4,13.6, 31.2,10.0]),lw(0.95),[168,174,186]);
  polyline(b,T([41.4,9.0, 38.6,12.7]),lw(0.35),[236,240,246],0.6);
  // suspensions
  const wf=[57.5,MR], wr=[16.5,MR];
  for(const [px2,py2] of [[48,7.9],[49.2,3.5]]) line(b,X(px2),Y(py2),X(wf[0]),Y(wf[1]),lw(0.75),[62,66,78]);
  line(b,X(52.2),Y(9.4),X(wf[0]),Y(wf[1]+1.2),lw(0.6),[104,110,124]);
  line(b,X(24.2),Y(8.2),X(wr[0]),Y(wr[1]),lw(0.75),[62,66,78]);
  line(b,X(23.6),Y(3.8),X(wr[0]),Y(wr[1]),lw(0.7),[62,66,78]);
  // aileron avant : pylones, deux plans, plaque d'extremite fine
  const cb=mix(liv,[18,20,26],0.7);
  poly(b,T([66.6,3.7, 68,3.7, 68,1.6, 66.6,1.6]),[38,40,50]);
  poly(b,T([71.6,4.2, 73,4.1, 73,1.6, 71.6,1.6]),[38,40,50]);
  poly(b,T([64.2,0.8, 77.4,1.3, 77.6,2.2, 64.4,1.9]),cb);                          // plan principal
  line(b,X(64.4),Y(1.95),X(77.5),Y(2.25),lw(0.3),[150,156,170],0.8);
  poly(b,T([66.4,2.7, 76.4,3.2, 76.5,4.0, 66.6,3.5]),sh(4,1.5));                    // volet
  line(b,X(66.6),Y(3.5),X(76.5),Y(4.0),lw(0.3),acc,0.95);
  poly(b,T([74.2,0.6, 78.4,0.8, 78.6,3.4, 77.8,4.5, 75.8,4.5, 74.2,2.6]),sh(4.5,4));   // plaque d'extremite
  polyline(b,T([74.2,0.6, 78.4,0.8, 78.6,3.4, 77.8,4.5, 75.8,4.5, 74.2,2.6, 74.2,0.6]),lw(0.3),edge,0.9);
  line(b,X(75.4),Y(4.2),X(77.6),Y(4.2),lw(0.4),acc);
}
function monoplace(b,x,y,s,liv,acc,rot,tyre){
  tyre=tyre||[225,6,0];
  const rx=Math.round(8+8*s), ry=52, X0=Math.round(x), Y0=Math.round(y);
  const spr=memoSpr('car|'+s+'|'+liv+'|'+acc,bb=>carBody(bb,rx,ry,s,liv,acc));
  blit(b,spr,rx,ry,X0,Y0,1);
  roue(b,X0+16.5*s,Y0-MR*s,MR*s,rot,tyre);
  roue(b,X0+57.5*s,Y0-MR*s,MR*s,rot,tyre);
}

/* Taille de texte ajustee : la plus grande <= mx dont la largeur tient dans w. */
const fitS=(s,w,mx)=>Math.min(mx,mx*w/vtextW(s,mx));

/* ═══ Un pilote : numero geant a gauche, « PRENOM - ECURIE » puis nom en grand a droite,
   le tout au-dessus de la voie ; la monoplace de la livree traverse en dessous.
   Fond et textes sont figes (sprites) : seuls halo, traits et voiture sont recalcules. ═══ */
const C_PIL=10;
for(const [id,prenom,nom,num,ek] of PILOTES26){
  const e=EC26[ek], C=C_PIL;
  const PRE=prenom.toUpperCase(), NOM=nom.toUpperCase();
  const S=30, nw=vtextW(num,S), cxN=42, nx=cxN-nw/2, ny=7;
  const X0=94, AV=W-X0-6, LIG=PRE+' - ';
  const S1=fitS(LIG+e.n,AV,10), SN=fitS(NOM,AV,17);
  P(id,prenom+' '+nom,e.n+' #'+num,
    `Le ${num} en géant avec un halo aux couleurs de ${NOMS26[ek]}, « ${prenom} - ${e.n} » et le nom du pilote en grand à côté, et la monoplace de la livrée qui traverse toute la dalle dans ses traînées, sous le texte.`,
    'Numéro + nom + monoplace qui traverse',C,
    [[hex(e.c1),'Livrée'],[hex(e.c3),'Accent'],['#ffffff','Numéro']],
    function(b,t){
      const p=t%C, pul=0.86+0.14*osc(t,C,Math.round(C/1.4));
      blit(b,memoSpr('pil-bg|'+id,bb=>{
        vgrad(bb,mix(e.c2,e.c1,0.2),scale(e.c2,0.45));
        poly(bb,[96,0,W,0,W,64,60,64],e.c1,0.12);
        line(bb,98,0,66,64,3,e.c3,0.3,true);
      }),0,0,0,0,1);
      traits(b,p,C,34,e.c1,0.5,40,0,60,3);
      glow(b,cxN,ny+S/2,S*0.75,e.c3,0.4*pul);
      blit(b,memoSpr('pil-tx|'+id,bb=>{
        vtext(bb,num,nx,ny,S,e.c3,{th:S*0.16+3,a:0.9});
        vtext(bb,num,nx,ny,S,(qx,qy)=>mix([255,255,255],clair(e.c1,0.45),clamp((qy-ny)/S,0,1)),{th:S*0.16+1});
        rect(bb,X0-9,8,2,33,e.c1);
        const x2=vtext(bb,LIG,X0,7,S1,clair(e.tx,0.6),{th:S1*0.19});
        vtext(bb,e.n,x2,7,S1,[255,255,255],{th:S1*0.19});
        vtext(bb,NOM,X0,23,SN,[0,0,0],{th:SN*0.19+2.4,a:0.45});
        vtext(bb,NOM,X0,23,SN,[255,255,255],{th:SN*0.19});
      }),0,0,0,0,1);
      rect(b,0,52,W,12,[20,20,26]); rect(b,0,52,W,1,clair(e.c1,0.2),0.8);
      const off=((p/C)*Math.round(C*2.2)%1)*24;
      for(let x=-24;x<W+24;x+=24) rect(b,x+off,61,12,1.6,[100,100,116],0.8);
      const cx=-115+(p/C)*(W+120), fr=Math.floor(p*25);
      for(let k=0;k<5;k++){ const y=61-k*3.4; line(b,cx-70,y,cx,y,1.4,e.c1,(0.12+0.2*rnd(k,fr%5))*(1-k/7),true); }
      monoplace(b,cx,63,1.4,e.c1,e.c3,(p/C)*TAU*40);
      for(let s=0;s<3;s++) if(rnd(fr,s)<0.5) addPx(b,cx+8+rnd(fr,s+9)*60,63,255,150+rnd(fr,s+20)*90,30,0.9);
      bloom(b,0.3,2,110);
      voile(b,fenetre(p,0,C,0.3));
    });
}

/* ═══ Une ecurie : le nom de l'equipe reste en haut ; la monoplace traverse en grand dessous,
   puis se gare a gauche pendant que ses deux pilotes s'affichent a droite. ═══ */
const ECURIES26=[
  ['mclaren','McLaren','mclaren'],['ferrari','Scuderia Ferrari','ferrari'],
  ['mercedes','Mercedes-AMG','mercedes'],['astonmartin','Aston Martin','aston'],
  ['alpine','Alpine','alpine'],['williams','Williams Racing','williams'],
  ['racingbulls','Racing Bulls','rb'],['haas','Haas F1 Team','haas'],
  ['audi','Audi F1 Team','audi'],['cadillac','Cadillac F1 Team','cadillac'],
];
const PASS=3.6, DB=6.2, XR=159;
for(const [id,nom,ek] of ECURIES26){
  const e=EC26[ek], duo=PILOTES26.filter(q=>q[4]===ek), C=Math.round((PASS+DB)*5)/5;
  const ST=fitS(e.full,W-16,14), AV=W-XR-8;
  const noms=duo.map(q=>q[2].toUpperCase());
  const colN=vtextW('88',14)+8;
  const SR=Math.min(10,...noms.map(n=>14*AV/(colN+vtextW(n,14))));
  const cn=vtextW('88',SR)+8;
  P(id,nom,'F1 2026',
    `Le nom de ${NOMS26[ek]} reste affiché en haut pendant que sa monoplace traverse la dalle en grand dans ses traînées, puis se gare à gauche : les deux pilotes s'inscrivent à droite, ${duo.map(q=>'#'+q[3]+' '+titre(sansAccents(q[2]))).join(' et ')}.`,
    'Grande monoplace + traînées + titre + pilotes',C,
    [[hex(e.c1),'Livrée'],[hex(e.c3),'Accent'],[hex(e.c2),'Fond']],
    function(b,t){
      const p=t%C, q=p-PASS;
      vgrad(b,mix(e.c2,e.c1,0.22),scale(e.c2,0.4));
      blit(b,memoSpr('ec-ti|'+id,bb=>{
        vtext(bb,e.full,8,6,ST,[0,0,0],{th:ST*0.2+2.4,a:0.4});
        vtext(bb,e.full,8,6,ST,(qx,qy)=>mix([255,255,255],clair(e.c1,0.5),clamp((qy-6)/ST,0,1)),{th:ST*0.2});
      }),0,0,0,0,1);
      if(p<PASS){
        rect(b,0,52,W,12,[20,20,26]); rect(b,0,52,W,1.2,clair(e.c1,0.2),0.8);
        const off=((p/PASS)*9%1)*24;
        for(let x=-24;x<W+24;x+=24) rect(b,x+off,58,12,2,[100,100,116],0.8);
        const cx=-180+(p/PASS)*(W+200), cy=58, fr=Math.floor(p*25);
        for(let k=0;k<9;k++){ const y=cy-3-k*3.6; line(b,cx-140,y,cx,y,1.6,e.c1,(0.1+0.25*rnd(k,fr%7))*(1-k/11),true); }
        monoplace(b,cx,cy,2.2,e.c1,e.c3,(p/PASS)*TAU*10);
        for(let s=0;s<8;s++) if(rnd(fr,s)<0.6) addPx(b,cx+14+rnd(fr,s+9)*120,cy+1,255,150+rnd(fr,s+20)*90,30,0.95);
      } else {
        traits(b,q,DB,16,e.c1,0.3,40,0,40,2);
        rect(b,0,52,XR-10,12,[20,20,26]); rect(b,0,52,XR-10,1.2,clair(e.c1,0.2),0.8);
        for(let x=-24;x<XR-10;x+=24){ const xx=x+((q/DB)*3%1)*24; if(xx>=0&&xx+12<=XR-10) rect(b,xx,58,12,2,[100,100,116],0.8); }
        const ax=lerp(-160,6,easeOut(q/0.9));
        monoplace(b,ax,60+osc(t,C,3)*0.4,1.85,e.c1,e.c3,(q/DB)*TAU*20);
        rect(b,XR-5,30,1.4,28,e.c1,0.8*clamp(q/0.5,0,1));
        rect(b,8,ST+11,(W-16)*easeOut(q/0.7),1.6,e.c1,0.9); rect(b,8,ST+13.5,(W-16)*easeOut(q/0.9),0.8,e.c3,0.8);
        duo.forEach((d,i)=>{
          const y=30+i*17, a=clamp((q-0.4-i*0.25)/0.35,0,1);
          blit(b,memoSpr('ec-dr|'+id+'|'+i,bb=>{
            vtext(bb,d[3],XR,y,SR,e.c3,{th:SR*0.2+0.6});
            vtext(bb,noms[i],XR+cn,y,SR,[255,255,255],{th:SR*0.19});
          }),0,0,0,0,a);
        });
      }
      bloom(b,0.3,2,110);
      voile(b,fenetre(p,0,C,0.35));
    });
}

/* ═══ La grille 2026 : titre fixe en haut, onze cartes d'ecurie + la carte F1 qui defilent en boucle continue
   (la dalle est toujours pleine), sigle et deux numeros chacune. Cartes figees en sprites. ═══ */
{
  const ordre=['mclaren','ferrari','redbull','mercedes','aston','alpine','williams','rb','haas','audi','cadillac'];
  const CW=80, cw=72, cartes=[null].concat(ordre), TOT=cartes.length*CW, C=q02(TOT/70), v=TOT/C;
  const carte=(ek)=>memoSpr('grille2|'+ek,bb=>{
    const cx=2+cw/2;
    if(!ek){
      rrect(bb,2,16,cw,44,5,[14,14,22]); rrect(bb,2,16,cw,44,5,[90,90,120],1,false,1);
      ctr(bb,'F1',cx,20,22,[235,235,235],{th:4});
      ctr(bb,'2026',cx,45,11,[230,30,30],{th:2});
      return;
    }
    const e=EC26[ek], nums=(ek==='redbull'?['3']:[]).concat(PILOTES26.filter(q=>q[4]===ek).map(q=>q[3]));
    rrect(bb,2,16,cw,44,5,(qx,qy)=>mix(mix(e.c2,e.c1,0.3),scale(e.c2,0.6),(qy-16)/44));
    rect(bb,3,17,cw-2,3,e.c1);
    ctr(bb,e.ab,cx,22,8,e.tx,{th:1.5});
    nums.slice(0,2).forEach((n,k)=>{ const x=cx+(k?18:-18);
      vtext(bb,n,x-vtextW(n,16)/2,34,16,e.c3,{th:6,a:0.22,add:true});
      ctr(bb,n,x,34,16,[225,225,225],{th:2.8}); });
    rect(bb,3,55,cw-2,3,e.c1);
  });
  P('grille2026','Grille F1 2026','F1 2026',
    "Sous le titre « F1 2026 », douze cartes d'écuries défilent en boucle sur toute la largeur de la dalle, chacune à ses couleurs avec son sigle et ses deux numéros : les vingt-deux voitures de la saison, de McLaren à Cadillac.",
    'Titre fixe + cartes d’écurie en défilement continu',C,
    [['#ff8000','McLaren'],['#e10a0a','Ferrari'],['#1e41aa','Red Bull']],
    function(b,t){
      const p=t%C;
      vgrad(b,[14,14,26],[4,4,10]);
      rect(b,0,14,W,1,[200,30,40],0.8);
      const T='F1 2026  -  GRILLE DES PILOTES', ST=fitS(T,W-24,8);
      vtext(b,T,W/2-vtextW(T,ST)/2,4.5,ST,[225,225,225],{th:ST*0.18});
      const off=p*v;
      cartes.forEach((ek,i)=>{ const x=(((i*CW-off)%TOT)+TOT)%TOT-CW; if(x<W) blit(b,carte(ek),2,0,x,0,1); });
      bloom(b,0.25,2,110);
    });
}

})();

/* ═════ RUGBY — 13 clubs du Top 14, deux generiques, dix animations (dalle 256x64) ═════
   Realise par domo-lab31 - Kenny3231
   Le Stade Toulousain a sa propre animation (`stade`). Chaque club a un
   motif a lui pour que deux clubs aux memes couleurs ne se confondent pas.
   Phase A : motif panoramique et sigle en grand. Phase B : le blason a
   gauche, le nom du club en grand a droite, sur le motif assombri. */
(()=>{

const MX=W/2;
const titre=s=>s.toLowerCase().replace(/(^|[\s-])\S/g,m=>m.toUpperCase());
const ctr=(b,s,cx,y,size,col,o)=>vtext(b,s,cx-vtextW(s,size)/2,y,size,col,o);
const mc=(a,b,t)=>[lerp(a[0],b[0],t),lerp(a[1],b[1],t),lerp(a[2],b[2],t)];
const lum=c=>c[0]+c[1]+c[2];
const fin=(b,p,C,f)=>voile(b,fenetre(p,0,C,f||0.3));
const fit=(s,avail,max)=>Math.min(max,max*avail/vtextW(s,max));
/* ── Sprites memoises : le dessin fixe est fait une fois (noir + blanc -> alpha), puis rejoue.
   Pur : meme sortie a froid et a chaud, aucun etat visible d'une image a l'autre. ── */
const SPR=new Map(); let SCA=null, SCB=null;
function memoSpr(key,draw){
  let s=SPR.get(key); if(s) return s;
  if(!SCA){ SCA=newBuf(); SCB=newBuf(); }
  clear(SCA,0,0,0); clear(SCB,255,255,255); draw(SCA); draw(SCB);
  let x0=W,y0=H,x1=-1,y1=-1;
  for(let y=0;y<H;y++) for(let x=0;x<W;x++){ const i=(y*W+x)*3;
    if(SCB[i]-SCA[i]<254.2 || SCB[i+1]-SCA[i+1]<254.2 || SCB[i+2]-SCA[i+2]<254.2){ if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; } }
  if(x1<0) return (SPR.set(key,{w:0,h:0,ox:0,oy:0,d:new Float32Array(0)}),SPR.get(key));
  const w=x1-x0+1, h=y1-y0+1, d=new Float32Array(w*h*4);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    const i=((y+y0)*W+x+x0)*3, o=(y*w+x)*4;
    d[o]=SCA[i]; d[o+1]=SCA[i+1]; d[o+2]=SCA[i+2];
    d[o+3]=clamp(1-((SCB[i]-SCA[i])+(SCB[i+1]-SCA[i+1])+(SCB[i+2]-SCA[i+2]))/765,0,1);
  }
  s={w,h,ox:x0,oy:y0,d}; SPR.set(key,s); return s;
}
/* Rejoue un sprite : (rx,ry) = origine de dessin, (dx,dy) = ou la poser, k = opacite. */
function blit(b,s,rx,ry,dx,dy,k){
  k=k==null?1:k; if(k<=0||!s.w) return;
  const ox=Math.round(dx)+s.ox-rx, oy=Math.round(dy)+s.oy-ry;
  const j0=Math.max(0,-oy), j1=Math.min(s.h,H-oy), i0=Math.max(0,-ox), i1=Math.min(s.w,W-ox);
  for(let j=j0;j<j1;j++){ let o=(j*s.w+i0)*4, q=((oy+j)*W+ox+i0)*3;
    for(let i=i0;i<i1;i++,o+=4,q+=3){ const a=s.d[o+3]; if(a<=0.004) continue; const m=1-a*k;
      b[q]=b[q]*m+s.d[o]*k; b[q+1]=b[q+1]*m+s.d[o+1]*k; b[q+2]=b[q+2]*m+s.d[o+2]*k; } }
}


const tint=(b,c,a)=>{ if(a<=0) return; const m=1-a; for(let i=0;i<b.length;i+=3){ b[i]=b[i]*m+c[0]*a; b[i+1]=b[i+1]*m+c[1]*a; b[i+2]=b[i+2]*m+c[2]*a; } };
const cap=c=>{ if(Math.min(...c)>200) return [190,190,194]; const m=Math.max(...c), k=m>225?225/m:1; return c.map(v=>v*k); };   // blanc casse 190, couleurs franches : 16 384 LEDs eblouissent
const motifClub=(k,b,p)=>MOTIFS14[k.m](b,p,cap(k.c1),cap(k.c2));
function lignes(txt){
  const w=txt.split(' '); if(w.length===1) return [txt];
  let best=null;
  for(let i=1;i<w.length;i++){ const a=w.slice(0,i).join(' '), c=w.slice(i).join(' '), m=Math.max(a.length,c.length); if(!best||m<best.m) best={m,l:[a,c]}; }
  return best.l;
}
/* Bandeau de chevrons rouge/noir (ou aux couleurs c1,c2) en haut et en bas. */
function liseres(b,off,c1,c2,h,al){
  h=h||7; al=al==null?1:al;
  for(const y0 of [0,H-h]) for(let x=-32;x<W+32;x+=32){ const xx=x+off;
    poly(b,[xx,y0+h,xx+16,y0+h,xx+24,y0,xx+8,y0],c1,al); poly(b,[xx+16,y0+h,xx+32,y0+h,xx+40,y0,xx+24,y0],c2,al); }
}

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
/* Trajectoire de Bezier quadratique (x,y) et sa pente. */
function bez(P0,P1,P2,e){
  const u=1-e;
  return [u*u*P0[0]+2*e*u*P1[0]+e*e*P2[0], u*u*P0[1]+2*e*u*P1[1]+e*e*P2[1],
    Math.atan2(2*u*(P1[1]-P0[1])+2*e*(P2[1]-P1[1]), 2*u*(P1[0]-P0[0])+2*e*(P2[0]-P1[0]))];
}

/* ═════ Les motifs des clubs (plein cadre 256x64) ═════ */
const tour=cx=>{ const L=[[-13,64],[-10.5,54],[-7,44],[-4.6,35],[-3,27],[-1.8,18],[-1,9],[-0.4,2]], pts=[];
  for(const [dx,y] of L) pts.push(cx+dx,y); for(let i=L.length-1;i>=0;i--) pts.push(cx-L[i][0],L[i][1]); return pts; };
const HERM=[0,-6, 3.4,-0.4, 1.4,0.4, 3.2,5.4, 0,3, -3.2,5.4, -1.4,0.4, -3.4,-0.4];
const TOURX=W-52, TOUR=tour(TOURX);
const MOTIFS14={
  /* UBB : chevrons blancs qui avancent sur le bordeaux */
  chevrons(b,p,c1,c2){
    fill(b,(x,y)=>{
      const v=(((x+Math.abs(y-32)*1.15-p*24)%26)+26)%26, k=smooth(0,1.4,v)*(1-smooth(7,8.4,v))*0.85;
      return [lerp(c1[0],c2[0],k),lerp(c1[1],c2[1],k),lerp(c1[2],c2[2],k)];
    });
  },
  /* Toulon : diagonale rouge et noir qui bat au rythme du pilou-pilou */
  pilou(b,p,c1,c2){
    const bt=p%0.85, beat=Math.exp(-bt*5), kk=0.55+0.45*beat;
    fill(b,(x,y)=>{ const a=clamp(0.5-((x-MX+y*1.4)-45)/1.6,0,1), c=mc(c2,c1,a); return [c[0]*kk,c[1]*kk,c[2]*kk]; });
    for(const cx of [W*0.2,W*0.8]){ ring(b,cx,32,(bt/0.85)*72,2.2,c1,0.55*beat,true); ring(b,cx,32,(bt/0.85)*50,1.2,[255,255,255],0.25*beat,true); }
  },
  /* Clermont : chaine des Puys bleue sur ciel jaune, fumee qui s'eleve */
  volcans(b,p,c1,c2){
    blit(b,memoSpr('volc|'+c1+'|'+c2,bb=>{
      vgrad(bb,scale(mc(c1,[230,60,0],0.55),0.7),scale(c1,0.88));
      disc(bb,W*0.8,16,9,[255,250,200],0.8); glow(bb,W*0.8,16,14,[255,230,120],0.6);
      const cone=(cx,h,w,c)=>poly(bb,[cx-w,64,cx-w*0.17,64-h,cx-w*0.07,64-h+3,cx+w*0.07,64-h+3,cx+w*0.17,64-h,cx+w,64],c);
      for(const [f,h,w] of [[0.15,34,34],[0.45,30,32],[0.78,34,36]]) cone(W*f,h,w,mc(c2,c1,0.5));
      for(const [f,h,w] of [[0.3,42,40],[0.62,44,40],[0.92,38,34],[0.02,24,24]]) cone(W*f,h,w,scale(c2,0.85));
    }),0,0,0,0,1);
    for(const [f,h] of [[0.3,42],[0.62,44]]) for(let k=0;k<6;k++){ const u=((p*0.35+k/6)%1); disc(b,W*f+Math.sin(u*6+k)*3.5,64-h-u*20,2+u*6,[210,210,220],(1-u)*0.5); }
    glow(b,W*0.3,23,4,[255,140,40],0.7); glow(b,W*0.62,21,4,[255,140,40],0.7);
  },
  /* La Rochelle : houle noire sur le jaune, ecume a la crete, goelands */
  vagues(b,p,c1,c2){
    vgrad(b,scale(c1,1.1),scale(c1,0.8));
    disc(b,W*0.22,14,8,[255,255,230],0.7);
    for(let j=0;j<5;j++){
      const base=24+j*8, am=3+j*0.9, col=mc([60,52,8],c2,j/4);
      for(let x=0;x<W;x++){
        const cr=base+am*Math.sin(x*(0.05+j*0.008)-p*(2.6+j*0.5)+j*1.7)+am*0.4*Math.sin(x*0.13+p*2+j);
        for(let y=Math.max(0,Math.floor(cr));y<H;y++) setPx(b,x,y,col[0],col[1],col[2],y===Math.floor(cr)?1-(cr-Math.floor(cr)):1);
        addPx(b,x,Math.round(cr),255,255,255,0.5);
      }
    }
    for(let g=0;g<3;g++){ const x=((g*90+p*14)%(W+40))-20, y=8+g*5+Math.sin(p*3+g)*2; polyline(b,[x-5,y+2,x,y-1,x+5,y+2],1.1,[40,40,44],0.8); }
  },
  /* Racing 92 : cerceaux ciel et blanc qui descendent */
  cerceaux(b,p){
    const NAV=[6,18,62], CIEL=[70,168,250], BLC=[192,196,204];
    fill(b,(x,y)=>{
      const v=(((y-p*15)%20)+20)%20, s=smooth(0,0.8,v)*(1-smooth(6.6,7.4,v)), w=smooth(8.6,9.4,v)*(1-smooth(12.6,13.4,v)), sh=0.84+0.16*Math.cos((x-MX)/MX*1.3);
      return [(NAV[0]+(CIEL[0]-NAV[0])*s+(BLC[0]-NAV[0])*w)*sh,(NAV[1]+(CIEL[1]-NAV[1])*s+(BLC[1]-NAV[1])*w)*sh,(NAV[2]+(CIEL[2]-NAV[2])*s+(BLC[2]-NAV[2])*w)*sh];
    });
  },
  /* Stade Francais : ciel rose, skyline, tour Eiffel qui scintille sous des projecteurs */
  eiffel(b,p,c1,c2){
    vgrad(b,scale(c1,1.1),mc(c1,c2,0.7));
    for(const [cx,ph] of [[TOURX,0],[40,2]]){ const a=Math.sin(p*1.6+ph)*0.5, ex=cx+Math.sin(a)*80, ey=3-Math.cos(a)*80;
      poly(b,[cx-1,3,cx+1,3,ex+8,ey,ex-8,ey],[255,255,235],0.14,true); }
    for(let i=0;i<30;i++){ const x=i*9.2, h=6+rnd(i,1)*16; rect(b,x,64-h,8,h,scale(c2,0.55)); }
    poly(b,TOUR,c2);
    const cx=TOURX;
    rect(b,cx-7.5,44,15,1.6,scale(c2,1.5)); rect(b,cx-3.3,27,6.6,1.4,scale(c2,1.5)); rect(b,cx-1.6,14,3.2,1.2,scale(c2,1.5));
    for(const [x0,y0,x1,y1] of [[-11,54,6,44],[11,54,-6,44],[-7,44,3,35],[7,44,-3,35],[-4,35,3.5,27],[4,35,-3.5,27]])
      line(b,cx+x0,y0,cx+x1,y1,0.8,scale(c2,2.2),0.7);
    arc(b,cx,64,9,1.1,Math.PI,TAU,scale(c1,0.5),0.8);
    const f=Math.floor(p*10);
    for(let k=0;k<12;k++) if(rnd(f,k)<0.7){ const y=rnd(f,k+30)*58, w=1+(y/64)*11; glow(b,cx+(rnd(f,k+50)*2-1)*w*0.85,y,2.2,[255,255,220],0.9); }
    for(let k=0;k<20;k++) if(rnd(f,k+70)<0.3) glow(b,rnd(k,9)*W,40+rnd(k,8)*20,1.6,[255,240,200],0.7);
  },
  /* Castres : rayons blancs qui tournent sur le bleu */
  rayons(b,p,c1,c2){
    fill(b,(x,y)=>{
      const a=Math.atan2((y-32)*2.2,x-MX)/TAU+0.5, u=(((a*18+p*0.45)%1)+1)%1;
      const k=smooth(0,0.08,u)*(1-smooth(0.42,0.5,u)), r=clamp(Math.hypot(x-MX,(y-32)*2.2)/150,0,1), v=1-0.25*r;
      return [lerp(c1[0],c2[0],k)*v,lerp(c1[1],c2[1],k)*v,lerp(c1[2],c2[2],k)*v];
    });
  },
  /* Pau : Pyrenees enneigees sur fond vert, en lent travelling */
  pyrenees(b,p,c1,c2){
    vgrad(b,mc(c1,[120,200,220],0.35),scale(c1,0.5));
    const L=[[38,17,2.2],[48,14,5],[58,10,9]];
    L.forEach(([base,am,sp],j)=>{
      const rock=scale(mc([70,92,96],c1,0.35),0.65+j*0.15);
      for(let x=0;x<W;x++){
        const u=x+p*sp+j*40;
        const h=am*(0.55*Math.abs(Math.sin(u*0.04+j*2))+0.3*Math.abs(Math.sin(u*0.09+1+j))+0.15*Math.abs(Math.sin(u*0.2)));
        const top=base-h, sd=(5.5-j*1.3)*(0.4+h/am);
        for(let y=Math.max(0,Math.floor(top));y<H;y++){
          const cov=y===Math.floor(top)?1-(top-y):1, sn=(y-top)<sd;
          setPx(b,x,y,sn?200-j*10:rock[0],sn?204-j*8:rock[1],sn?210-j*5:rock[2],cov);
        }
      }
    });
  },
  /* Bayonne : deux avirons croises qui rament sur l'eau */
  avirons(b,p,c1,c2){
    vgrad(b,mc(c1,[8,30,110],0.3),mc(c1,[8,30,110],0.7));
    for(let y=40;y<H;y+=3) for(let x=0;x<W;x+=2){ const k=0.5+0.5*Math.sin(x*0.3+y*0.5-p*4); addPx(b,x,y,255,255,255,0.05+0.07*k); }
    const sw=Math.sin(p*3.2)*0.04;
    for(const s of [1,-1]){
      const ax=6, bx=W-6, ya=s>0?58:6, yb=s>0?6:58, yb2=yb-sw*40*s;
      line(b,ax,ya+sw*40*s,bx,yb2,3.4,[235,225,200]);
      const ux=bx-ax, uy=yb2-(ya+sw*40*s), l=Math.hypot(ux,uy);
      line(b,bx-ux/l*22,yb2-uy/l*22,bx,yb2,10,c2);
      line(b,bx-ux/l*20,yb2-uy/l*20,bx-ux/l*4,yb2-uy/l*4,3,scale(c1,0.7),0.8);
      line(b,ax+ux/l*22,ya+sw*40*s+uy/l*22,ax,ya+sw*40*s,10,c2);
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
      const v=(((x+Math.sin(y*0.14+p*3)*3-p*14)%20)+20)%20, k=smooth(9.5,10.5,v)*(1-smooth(14.5,15.5,v));
      const c=mc(c1,c2,clamp(k,0,1)), sh=0.92+0.08*Math.sin(v/20*TAU+1.5);
      return [c[0]*sh,c[1]*sh,c[2]*sh];
    });
  },
  /* Perpignan : la senyera catalane, or et sang, qui flotte */
  senyera(b,p,c1,c2){
    clear(b,0,0,0);
    for(let x=0;x<W;x++){
      const ph=x*0.055-p*3.6, yo=Math.sin(ph)*3.4+Math.sin(x*0.13+p*2.2)*1.3, sh=0.82+0.2*Math.cos(ph);
      for(let y=0;y<H;y++){
        const v=clamp((y-yo)/(64/9),0,8.99), c=(Math.floor(v)&1)?c1:c2;
        setPx(b,x,y,c[0]*sh,c[1]*sh,c[2]*sh);
      }
    }
  },
  /* Stade Toulousain : la Ville rose au crepuscule, Saint-Sernin, Capitole, Pont-Neuf sur la Garonne */
  toulouse(b,p,c1,c2){
    const BR=[132,42,70], BRL=[206,92,80], PIERRE=[238,196,170], NUIT=[40,12,38], OR=[255,200,90];
    vgrad(b,[64,20,86],[252,150,124]);
    for(let i=0;i<5;i++){ const x=((i*64+p*3)%(W+90))-45, y=7+i*6; rect(b,x,y,36-i*3,2,[176,76,98]); rect(b,x+8,y-2,18-i*2,2,[176,76,98]); }
    const fen=(x,y,w,h,k)=>rect(b,x,y,w,h,rnd(k,Math.floor(p*0.35)+(k%3))<0.78?OR:NUIT);
    /* Saint-Sernin : chevet etage et clocher octogonal a cinq etages */
    const sx=46;
    poly(b,[6,46,6,40,14,36,22,40,22,36,30,32,38,36,38,46],BR);
    rect(b,sx-8,34,16,14,BR); rect(b,sx-7,26,14,9,BR); rect(b,sx-6,19,12,8,BR); rect(b,sx-5,13,10,7,BR); rect(b,sx-4,9,8,5,BR);
    poly(b,[sx-4,9,sx,-4,sx+4,9],BR);
    for(const [y,w] of [[36,16],[28,14],[21,12],[15,10]]){ fen(sx-w/2+2,y,3,5,y); fen(sx+w/2-5,y,3,5,y+1); }
    rect(b,sx+10,34,22,12,BR); poly(b,[sx+10,34,sx+21,26,sx+32,34],BR);
    /* Capitole : facade a huit colonnes, fronton, donjon et fanion rouge */
    const cx0=176;
    rect(b,cx0,31,70,16,BRL); poly(b,[cx0+18,31,cx0+35,23,cx0+52,31],BRL); poly(b,[cx0+25,31,cx0+35,26,cx0+45,31],BR);
    rect(b,cx0+70,14,10,33,BR); poly(b,[cx0+70,14,cx0+75,5,cx0+80,14],BR);
    rect(b,cx0+74,2,1,4,c1); poly(b,[cx0+75,2,cx0+75+4+Math.sin(p*2.4)*1.2,3.5,cx0+75,5],c1);
    for(let i=0;i<8;i++){ const x=cx0+6+i*8; rect(b,x,33,2,14,PIERRE); fen(x+3,35,3,5,i); fen(x+3,41,3,4,i+9); }
    rect(b,cx0-2,31,74,1.5,PIERRE); rect(b,cx0-2,46,74,1,[90,28,48]);
    fen(cx0+73,17,3,5,21); fen(cx0+73,25,3,5,22);
    /* Garonne et reflets qui ondulent */
    rect(b,0,54,W,10,NUIT);
    for(let k=0;k<46;k++){
      const row=k%5, y=55+row*2, x=(((rnd(k,3)*W+Math.sin(p*0.9+k)*3+p*(1.2+row*0.5))%W)+W)%W, w=3+rnd(k,5)*7;
      rect(b,x,y,w,1,[[255,190,90],[198,76,70],[238,196,170],[140,40,70],[198,76,70]][(k+row)%5]);
    }
    /* Pont-Neuf : tablier de brique et arches au-dessus de l'eau */
    rect(b,0,43,W,12,BR); rect(b,0,42,W,1.5,BRL);
    for(let i=0;i<7;i++){ const cx=-4+i*40, n=14, pts=[];
      for(let a=0;a<=n;a++){ const t=Math.PI+a*Math.PI/n; pts.push(cx+Math.cos(t)*15, 55+Math.sin(t)*9); }
      pts.push(cx+15,56,cx-15,56); poly(b,pts,NUIT);
      rect(b,cx+17,43,6,12,[88,26,48]); }
    for(const x of [30,86,142,198]) rect(b,x,38,2,4,PIERRE);
  },
  /* Vannes :hermines bretonnes qui glissent sur le blanc */
  hermine(b,p,c1,c2){
    vgrad(b,[22,56,190],[10,30,120]);
    const off=p*9, NX=13, PX=22*NX;
    for(let j=0;j<5;j++) for(let i=0;i<NX;i++){
      const x=(((i*22+(j&1?11:0)+off)%PX)+PX)%PX-22, y=(((j*18+off*0.5)%90)+90)%90-9;
      if(x<-12||x>W+12||y<-9||y>H+9) continue;
      poly(b,HERM.map((v,k)=>k%2?y+v*1.5:x+v*1.5),[205,208,216]);
    }
  },
};
const CLUBS14=[
  {id:'ubb',nom:'Union Bordeaux-Bègles',sigle:'UBB',slo:'ALLEZ UBB',
   c1:[125,0,45],c2:[240,240,240],sig:[255,255,255],bgB:[60,0,22],txB:[255,255,255],m:'chevrons',
   motif:'des chevrons blancs qui avancent sur le bordeaux'},
  {id:'toulon',nom:'RC Toulon',sigle:'RCT',slo:'PILOU PILOU',
   c1:[215,10,20],c2:[10,10,12],sig:[255,255,255],bgB:[10,8,8],txB:[255,40,40],m:'pilou',
   motif:'une diagonale rouge et noir qui bat au rythme du pilou-pilou, deux ondes de choc'},
  {id:'clermont',nom:'ASM Clermont Auvergne',sigle:'ASM',slo:'LES JAUNARDS',
   c1:[255,200,0],c2:[0,50,140],sig:[255,255,255],bgB:[0,36,105],txB:[255,205,0],m:'volcans',
   motif:'la chaîne des Puys bleue sur un ciel jaune, fumerolles et soleil'},
  {id:'larochelle',nom:'Stade Rochelais',sigle:'SR',slo:'LES MARITIMES',
   c1:[255,205,0],c2:[10,10,12],sig:[10,10,12],bgB:[8,8,10],txB:[255,205,0],m:'vagues',
   motif:'une houle noire à cinq plans sur un ciel jaune, écume, soleil et goélands'},
  {id:'racing92',nom:'Racing 92',sigle:'R92',slo:'CIEL ET BLANC',
   c1:[110,185,240],c2:[245,248,252],sig:[10,30,90],bgB:[8,24,70],txB:[120,195,245],m:'cerceaux',
   motif:'des cerceaux ciel et blanc qui descendent'},
  {id:'stadefrancais',nom:'Stade Français Paris',sigle:'SF',slo:'PARIS',
   c1:[235,60,150],c2:[10,25,95],sig:[255,255,255],bgB:[10,20,80],txB:[255,90,170],m:'eiffel',
   motif:'la tour Eiffel qui scintille sous des projecteurs, devant une skyline, sur un ciel rose'},
  {id:'castres',nom:'Castres Olympique',sigle:'CO',slo:'LE CO',
   c1:[0,75,175],c2:[245,245,250],sig:[255,255,255],bgB:[0,36,96],txB:[255,255,255],m:'rayons',
   motif:'des rayons blancs qui tournent sur le bleu'},
  {id:'pau',nom:'Section Paloise',sigle:'SP',slo:'BEARN',
   c1:[0,130,65],c2:[245,245,245],sig:[255,255,255],bgB:[0,52,26],txB:[255,255,255],m:'pyrenees',
   motif:'les Pyrénées enneigées en trois plans, sur fond vert'},
  {id:'bayonne',nom:'Aviron Bayonnais',sigle:'AB',slo:'CIEL ET BLANC',
   c1:[90,175,235],c2:[250,250,252],sig:[10,40,95],bgB:[10,36,86],txB:[110,190,245],m:'avirons',
   motif:'deux grands avirons croisés qui rament sur l\'eau'},
  {id:'lyon',nom:'Lyon OU',sigle:'LOU',slo:'LYON OLYMPIQUE UNIVERSITAIRE',
   c1:[205,10,30],c2:[10,10,12],sig:[255,255,255],bgB:[10,10,12],txB:[255,255,255],m:'diagonale',
   motif:'des bandes diagonales rouge, blanc et noir'},
  {id:'montpellier',nom:'Montpellier HR',sigle:'MHR',slo:'MONTPELLIER HERAULT RUGBY',
   c1:[28,96,225],c2:[245,245,250],sig:[255,255,255],bgB:[10,28,78],txB:[255,255,255],m:'bandes',
   motif:'des rayures bleu et blanc qui ondulent'},
  {id:'perpignan',nom:'USA Perpignan',sigle:'USAP',slo:'SANG ET OR',
   c1:[170,0,20],c2:[255,190,0],sig:[255,255,255],bgB:[56,0,8],txB:[255,195,0],m:'senyera',
   motif:'la senyera catalane, sang et or, qui flotte'},
  {id:'vannes',nom:'RC Vannes',sigle:'RCV',slo:'RUGBY CLUB VANNETAIS',
   c1:[25,75,205],c2:[245,245,250],sig:[25,75,205],bgB:[10,30,90],txB:[255,255,255],m:'hermine',
   motif:'des hermines bretonnes qui glissent sur le blanc'},
];

/* ═════ Generique Top 14 ═════ */
{
  const COUL=[[[210,10,20],[12,12,14]]].concat(CLUBS14.map(k=>[k.c1,k.c2]));
  const A1=2.4, A2=2.8, A3=3.2, C=A1+A2+A3;
  const barres=(b,p,k)=>COUL.forEach(([c1,c2],i)=>{
    const h=easeOut((p-i*0.07)/0.7)*52, x=12+i*17.2;
    if(h<=0.3) return;
    for(let y=64-h;y<64;y+=1){ const c=(Math.floor((64-y)/4)&1)?c2:c1; rect(b,x,y,14.4,1,[c[0]*k*0.55,c[1]*k*0.55,c[2]*k*0.55],clamp(64-y,0,1)); }
    rect(b,x,64-h,14.4,1.6,[255,255,255],0.5*k); rect(b,x+2,64-h,2.4,h,[255,255,255],0.2*k);
  });
  P('top14','Générique Top 14','TOP 14',
    "Les quatorze clubs de la saison 2026-2027 montent en larges barres rayées à leurs couleurs sur toute la dalle, « TOP14 » s'allume en grand sous un reflet d'or qui le traverse, puis le titre se pose à gauche et la saison s'inscrit à droite.",
    'Barres + titre doré + saison',C,
    [['#d4a017','Or'],['#ffffff','Titre'],['#0a0a14','Fond']],
    function(b,t){
      const p=t%C;
      vgrad(b,[6,6,20],[2,2,8]);
      if(p<A1) barres(b,p,1);
      else if(p<A1+A2){
        const q=p-A1, sw=-30+q/A2*(W+60);
        barres(b,99,0.18);
        const S=44, x=MX-vtextW('TOP14',S)/2, y=9;
        vtext(b,'TOP14',x,y,S,[255,200,60],{th:S*0.5,a:0.25,add:true});
        vtext(b,'TOP14',x,y,S,[20,14,4],{th:S*0.2+3.5,a:0.9});
        vtext(b,'TOP14',x,y,S,(qx,qy)=>{ const d=qx+qy*0.4-sw, g=clamp(Math.exp(-d*d/160),0,1); return mix([205,205,205],[235,180,60],g); },{th:S*0.2});
      } else {
        const q=p-A1-A2, k=Math.min(clamp(q/0.4,0,1),clamp((A3-q)/0.3,0,1));
        for(const y0 of [0,58]) COUL.forEach(([c1,c2],i)=>{ rect(b,12+i*17.2,y0,14.4,6,c1); rect(b,12+i*17.2,y0+2,14.4,2,c2); });
        const S=28, x=16;
        vtext(b,'TOP14',x,18,S,[255,200,60],{th:S*0.5,a:0.2*k,add:true});
        vtext(b,'TOP14',x,18,S,[255,224,130],{th:S*0.2,a:k});
        rect(b,x+vtextW('TOP14',S)+10,14,2,36,[212,160,23],k);
        const xr=x+vtextW('TOP14',S)+24;
        vtext(b,'SAISON',xr,16,fit('SAISON',W-xr-12,14),[255,255,255],{th:2.4,a:k});
        vtext(b,'2026-2027',xr,34,fit('2026-2027',W-xr-12,12),[255,200,60],{th:2.1,a:k});
      }
      voile(b,fenetre(p,0,C,0.25)); bloom(b,0.12,2,140);
    });
}

/* ═════ Generique Champions Cup ═════ */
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
  const A1=3.2, D=4.0, C=A1+D, CX=64;
  P('championscup','Générique Champions Cup','RUGBY EUROPE',
    "Nuit étoilée sur toute la largeur : la coupe d'or monte au centre sous un reflet, se range à gauche, et « Champions Cup » s'inscrit à droite en grandes lettres dorées.",
    'Étoiles + coupe + titre',C,
    [['#e6b422','Or'],['#1a1446','Nuit'],['#ffffff','Étoiles']],
    function(b,t){
      const p=t%C;
      vgrad(b,[4,4,26],[16,12,56]);
      for(let i=0;i<150;i++){ const k=0.2+0.8*Math.max(0,Math.sin((cyc(p,C,1.6)+rnd(i,3))*TAU)); addPx(b,rnd(i,1)*W,rnd(i,2)*H,190*k,190*k,255*k,1); }
      const rise=easeOut(p/1.1), mv=easeInOut((p-2.2)/0.9);
      const cx=lerp(MX,CX,mv), cy=lerp(70,36,rise), s=lerp(1.35,1.15,mv);
      glow(b,cx,cy-10,36*s,[255,200,60],0.35*rise);
      for(let i=0;i<10;i++){ const a=p*0.5+i*TAU/10; polyline(b,[cx,cy-8,cx+Math.cos(a)*120,cy-8+Math.sin(a)*120],4,[255,210,80],0.06*rise,true); }
      coupe(b,cx,cy,s,cyc(p,C,2.2)*60-20);
      const a=smooth(A1-0.6,A1,p), XT=122, avail=W-XT-10;
      if(a>0){
        vtext(b,'CHAMPIONS',XT,5,fit('CHAMPIONS',avail,22),[255,200,60],{th:7,a:0.22*a,add:true});
        vtext(b,'CHAMPIONS',XT,5,fit('CHAMPIONS',avail,22),[255,224,130],{th:2.6,a});
        vtext(b,'CUP',XT,28,20,[255,255,255],{th:4,a}); vtext(b,'CUP',XT,28,20,[255,200,60],{th:9,a:0.2*a,add:true});
        rect(b,XT,24.5,avail*a,1.6,[255,200,60],0.9);
        vtext(b,"COUPE D'EUROPE",XT,52,8,[200,190,255],{th:1.4,a});
      }
      voile(b,fenetre(p,0,C,0.3)); bloom(b,0.3,2,110);
    });
}

/* ═════ Les clubs ═════
   Un seul rendu continu : le motif tourne sans coupure, le sigle s'efface en fondu enchaine
   pendant que le blason, le nom et le slogan apparaissent sur le motif assombri. */
const PH14=3.2, DB14=4.4;
/* Nom d'affichage de chaque club : une ou deux lignes, coupees a la main. */
const NOMS14={
  ubb:['UNION','BORDEAUX-BÈGLES'], toulon:['RC TOULON'], clermont:['ASM CLERMONT','AUVERGNE'],
  larochelle:['STADE','ROCHELAIS'], racing92:['RACING 92'], stadefrancais:['STADE','FRANÇAIS'],
  castres:['CASTRES','OLYMPIQUE'], pau:['SECTION','PALOISE'], bayonne:['AVIRON','BAYONNAIS'],
  lyon:['LYON OLYMPIQUE','UNIVERSITAIRE'], montpellier:['MONTPELLIER','HÉRAULT RUGBY'],
  perpignan:['USA','PERPIGNAN'], vannes:['RC VANNES'],
};
const SLO14={ubb:'ALLEZ UBB', toulon:'PILOU PILOU', clermont:'LES JAUNARDS', larochelle:'LES MARITIMES', racing92:'CIEL ET BLANC',
  stadefrancais:'ALLEZ PARIS', castres:'ALLEZ LE CO', pau:'BÉARN', bayonne:'CIEL ET BLANC', lyon:'LOU RUGBY',
  montpellier:'ALLEZ MHR', perpignan:'SANG ET OR', vannes:'RUGBY CLUB VANNETAIS'};
for(const k of CLUBS14){
  const C=Math.round((PH14+DB14)*5)/5;
  const w40=vtextW(k.sigle,40), SS=40*Math.min(1,150/w40), sx=MX-vtextW(k.sigle,SS)/2, sy=32-SS/2;
  const out=lum(k.sig)>380?scale(k.bgB,0.7):[200,204,212];
  const L=NOMS14[k.id], slo=SLO14[k.id], XN=78, AV=W-XN-8;
  const SN=Math.min(...L.map(l=>fit(l,AV,L.length>1?11:18))), GP=L.length>1?Math.round(SN*0.55):0, tot=L.length*SN+(L.length-1)*GP, hb=tot+6+8, y0=32-hb/2;
  const lc=lum(k.c1)>420, sigB=lc?[20,20,26]:[255,255,255];
  const txB=k.id==='bayonne'?[235,245,255]:k.txB, sloc=mc(txB,[255,255,255],0.5);
  const NOM=sansAccents(k.nom).toUpperCase();
  P(k.id,k.nom,'TOP 14',
    `Le sigle ${k.sigle} en grand, cerné, sur ${k.motif}, puis, en fondu enchaîné, le blason à gauche et « ${titre(L.join(' '))} » en grandes lettres à droite avec la devise du club, entre deux liserés aux couleurs du club.`,
    'Motif panoramique + sigle + nom du club',C,
    [[hex(k.c1),'Couleur 1'],[hex(k.c2),'Couleur 2'],[hex(k.bgB),'Fond']],
    function(b,t){
      const p=t%C, kk=smooth(3.0,3.6,p);
      motifClub(k,b,p);
      if(p<3.0 && !drawLogo(b,k.id,MX,32,60,1-smooth(2.4,2.8,p))) blit(b,memoSpr('cA|'+k.id,bb=>{
        vtext(bb,k.sigle,sx,sy,SS,out,{th:SS*0.2+6});
        vtext(bb,k.sigle,sx,sy,SS,k.sig,{th:SS*0.2});
      }),0,0,0,0,1-smooth(2.4,2.8,p));
      if(kk>0){
        tint(b,k.bgB,0.86*kk);
        liseres(b,((p-PH14)*18+640)%32,k.c1,k.c2,6,kk);
        const lg=!!LOGOS[k.id];
        blit(b,memoSpr((lg?'cBL|':'cB|')+k.id,bb=>{
          if(!lg){ disc(bb,40,32,21.5,scale(k.bgB,0.5)); disc(bb,40,32,19.8,k.c1); ring(bb,40,32,19.8,1.2,k.c2);
            const sz=fit(k.sigle,28,20); ctr(bb,k.sigle,40,32-sz/2,sz,sigB,{th:sz*0.2}); }
          rect(bb,XN-9,12,2,40,k.c1);
          L.forEach((l,i)=>{ const y=y0+i*(SN+GP);
            vtext(bb,l,XN,y,SN,[0,0,0],{th:SN*0.2+2.2,a:0.4}); vtext(bb,l,XN,y,SN,txB,{th:SN*0.2}); });
          vtext(bb,slo,XN,y0+tot+6,8,sloc,{th:1.4});
        }),0,0,0,0,kk);
        if(lg) drawLogo(b,k.id,40,32,46,kk);
      }
      bloom(b,0.2,2,130);
      voile(b,fenetre(p,0,C,0.25));
    });
}

/* ═════ RUGBY / STADE TOULOUSAIN ═════ */
{
  const C=Math.round((PH14+DB14)*5)/5, XN=78, AV=W-XN-8, SN=Math.min(fit('STADE',AV,13),fit('TOULOUSAIN',AV,13));
  const K={c1:[210,10,30],c2:[16,0,4],bgB:[10,0,4],m:'toulouse'};
  P('stade','Stade Toulousain','ROUGE ET NOIR',
    "Le blason du Stade en grand (le monogramme ST sans logo) sur la Ville rose au crépuscule, avec le clocher de Saint-Sernin, la façade du Capitole et le Pont-Neuf sur la Garonne, puis, en fondu enchaîné, le blason à gauche et « STADE TOULOUSAIN » en grandes lettres à droite entre deux liserés rouge et noir.",
    'Toulouse + blason + liserés + nom',C,
    [['#d20a1e','Rouge ST'],['#ffffff','Texte'],['#000000','Noir']],
    function(b,t){
      const p=t%C, kk=smooth(3.0,3.6,p), ka=1-smooth(2.4,2.8,p);
      motifClub(K,b,p);
      if(p<3.0 && !drawLogo(b,'stade',MX,32,60,ka)) blit(b,memoSpr('st-a',bb=>{ const S=44, x=MX-vtextW('ST',S)/2, y=10;
        vtext(bb,'ST',x,y,S,[0,0,0],{th:S*0.2+4,a:0.8}); vtext(bb,'ST',x,y,S,[255,255,255],{th:S*0.2}); }),0,0,0,0,ka);
      if(kk>0){
        tint(b,K.bgB,0.86*kk);
        liseres(b,((p-PH14)*18+640)%32,K.c1,K.c2,6,kk);
        const lg=!!LOGOS.stade;
        blit(b,memoSpr(lg?'st-bL':'st-b',bb=>{
          if(!lg){ disc(bb,40,32,21.5,[10,0,2]); disc(bb,40,32,19.8,[190,6,24]); ring(bb,40,32,19.8,1.2,[255,255,255]);
            ctr(bb,'ST',40,32-10,20,[255,255,255],{th:4}); }
          rect(bb,XN-9,16,2,32,[210,10,30]);
          [['STADE',16],['TOULOUSAIN',16+SN+6]].forEach(([l,y])=>{ vtext(bb,l,XN,y,SN,[0,0,0],{th:SN*0.2+2.2,a:0.4}); vtext(bb,l,XN,y,SN,[255,252,252],{th:SN*0.2}); });
        }),0,0,0,0,kk);
        if(lg) drawLogo(b,'stade',40,32,46,kk);
      }
      bloom(b,0.2,2,130);
      voile(b,fenetre(p,0,C,0.25));
    });
}

/* ── Essai : la chandelle franchit la ligne, ESSAI ! eclate ── */
P('essai','Essai','RUGBY',
  "La nuit sur le stade panoramique : le ballon ovale décrit sa chandelle sur toute la longueur du terrain, franchit la ligne d'en-but et s'écrase derrière les poteaux — « ESSAI ! » éclate en immenses lettres sur un flash rouge, avec ondes et confettis.",
  'Ballon + trajectoire + flash + confettis',9,
  [['#ffffff','Ballon'],['#d20a1e','Rouge ST'],['#0a0a0a','Fond']],
  function(b,t){
    const C=9, p=t%C, LX=W-52, PX=W-16;
    vgrad(b,[6,8,24],[18,14,36]);
    for(let i=0;i<110;i++){ const x=2+(i%55)*4.6, y=7+Math.floor(i/55)*5; disc(b,x,y,1.4,mix([60,60,90],[200,200,230],rnd(i,Math.floor(p*3))),0.8); }
    rect(b,0,34,W,2,[24,26,44]);
    for(const fx of [20,W/3,2*W/3,W-20]) glow(b,fx,3,9,[255,250,220],0.6);
    for(let y=36;y<H;y++) for(let x=0;x<W;x++){ const st=(Math.floor((x+y*0.7)/14)&1)?1:0.82, g=0.55+0.45*(y-36)/28; const i=(y*W+x)*3; b[i]=14*st*g; b[i+1]=74*st*g; b[i+2]=28*st*g; }
    for(let x=24;x<LX;x+=40) rect(b,x,36,1.2,28,[200,220,200],0.18);
    rect(b,LX,36,2,28,[236,238,244]);
    rect(b,PX,16,2.6,48,[236,238,244]); rect(b,PX-10,16,2.6,48,[236,238,244]); rect(b,PX-10,29,12.6,2.4,[236,238,244]);
    const P0=[10,54], P1=[LX*0.5,-30], P2=[LX+14,56];
    if(p<3.4){
      const e=p/3.4, [bx,by,ang]=bez(P0,P1,P2,e);
      for(let k=1;k<10;k++){ const [tx,ty]=bez(P0,P1,P2,Math.max(0,e-k*0.03)); disc(b,tx,ty,2.8-k*0.22,[200,205,230],0.3-k*0.03,true); }
      ellipse(b,bx,57,6*(1-clamp((57-by)/70,0,1)*0.5),1.3,[0,0,0],0.4*(1-clamp((57-by)/70,0,1)));
      ballon(b,bx,by,10,ang);
    } else {
      const q=p-3.4, f=easeOut(q/0.35)*(q>4.4?clamp((5.6-q)/1.2,0,1):1);
      if(q<0.35) for(let i=0;i<b.length;i++) b[i]+=70*(1-q/0.35);
      ballon(b,LX+14,57-Math.abs(Math.sin(q*9))*9*Math.exp(-q*2.4),10,0.2+q*3);
      for(let y=0;y<H;y++) for(let x=0;x<W;x++){ const d=Math.hypot((x-MX)/3.2,y-30)/50; const i=(y*W+x)*3; const g=f*Math.max(0,1-d)*0.8; b[i]=b[i]*(1-f*0.5)+210*g; b[i+1]=b[i+1]*(1-f*0.5)+10*g; b[i+2]=b[i+2]*(1-f*0.5)+30*g; }
      for(let k=0;k<3;k++) ring(b,MX,30,q*90-k*14,1.8,[255,255,255],Math.max(0,0.7-q*0.22)*(q>k*0.1?1:0),true);
      const S=30*easeOut(q/0.4);
      if(S>1){ ctr(b,'ESSAI !',MX-8,30-S/2,S,[255,40,50],{th:S*0.45,a:0.3*f,add:true}); ctr(b,'ESSAI !',MX-8,30-S/2,S,[255,255,255],{th:S*0.2,a:f}); }
      for(let k=0;k<130;k++){ const u=((q*0.4+rnd(k,1))%1), x=rnd(k,2)*W, y=u*(H+10)-5; rect(b,x,y,2.4,1.5,k%2?[255,255,255]:[225,20,40],f*0.9); }
    }
    bloom(b,0.25,2,120);
    fin(b,p,C,0.3);
  });

/* ── Tableau d'affichage ── */
P('scoreboard','Tableau d\'affichage','RUGBY',
  "Le grand tableau du stade sur toute la largeur : TOULOUSE à gauche, les visiteurs à droite, chrono au centre, scores en gros chiffres à trame de LED ; l'essai transformé fait grimper le score de sept points dans un flash rouge.",
  'Scores géants + chrono + points qui montent',10,
  [['#d20a1e','Rouge ST'],['#ffffff','Score'],['#000000','Noir']],
  function(b,t){
    const C=10, p=t%C, hit=p>=5.2, fl=hit&&p<6.2?1-(p-5.2)/1.0:0;
    vgrad(b,[8,8,12],[2,2,4]);
    liseres(b,(p*12)%32,[210,10,30],[20,0,4],6,1);
    const mn=62+Math.floor(p/C*3+1e-6), sc=Math.floor(p*6)%60, tt=mn+':'+(sc<10?'0':'')+sc;
    ctr(b,tt,MX,12,13,[255,200,60],{th:2.4});
    for(const [x0,nom,sv,col] of [[12,'TOULOUSE',hit?31:24,[210,10,30]],[W-96,'VISITEURS',17,[60,70,100]]]){
      rrect(b,x0,8,84,40,6,[6,6,10]); rrect(b,x0,8,84,40,6,col,0.9,false,1.6);
      if(x0===12&&fl>0) glow(b,x0+42,28,44,[255,40,50],0.7*fl);
      ctr(b,String(sv),x0+42,13,28,[255,255,255],{th:4.8});
      for(let y=9;y<47;y+=2) rect(b,x0+3,y,78,0.7,[0,0,0],0.35);
      ctr(b,nom,x0+42,50,8,[170,176,196],{th:1.4});
    }
    if(hit&&fl>0) vtext(b,'+7',MX-vtextW('+7',14)/2,31,14,[255,220,60],{th:2.6,a:fl});
    bloom(b,0.25,2,120);
    fin(b,p,C,0.3);
  });

/* ── Haka ── */
function haka(b,x,yb,s,lev,bras,rim){
  const y0=yb-26*s, c=[6,6,10];
  poly(b,[x-6.6*s,yb,x-5.6*s,y0+8.4*s,x+5.6*s,y0+8.4*s,x+6.6*s,yb],rim,0.85);
  disc(b,x,y0+3.6*s,5*s,rim,0.85);
  poly(b,[x-6*s,yb,x-5*s,y0+9*s,x+5*s,y0+9*s,x+6*s,yb],c);
  disc(b,x,y0+4*s,4.4*s,c);
  line(b,x-5*s,y0+11*s,x-9*s,y0+(bras?-1:14)*s,3*s,c); line(b,x+5*s,y0+11*s,x+9*s,y0+(bras?-1:14)*s,3*s,c);
}
P('haka','Haka','RUGBY',
  "Le haka frappe en rythme : deux rangs de silhouettes noires, cernées de lumière rouge, bondissent sur chaque appui devant un mur de projecteurs incandescents, des spirales maories pulsent de part et d'autre, la terre résonne en ondes et « KA MATE » claque en grand, bras levés.",
  'Silhouettes + projecteurs + ondes + percussion',6,
  [['#000000','Noir'],['#e8e8f0','Frappe'],['#1a1a20','Fond']],
  function(b,t){
    const C=6, p=t%C, bt=(p*6)%1, hit=Math.exp(-bt*7);
    vgrad(b,[40,0,8],[230,60,40]);
    for(let i=0;i<8;i++){ const x=16+i*32; poly(b,[x-2,0,x+2,0,x+16,64,x-16,64],[255,210,170],0.07+0.05*hit,true); }
    for(const cx of [34,W-34]) for(let i=0;i<4;i++) arc(b,cx,24,5+i*6,1,i*1.3+(cx>MX?1:0),i*1.3+4.2+(cx>MX?1:0),[255,255,255],0.1+0.08*hit,true);
    for(let k=0;k<2;k++){ const u=((p*6+k*0.5)%1); ring(b,MX,66,u*90,1.8,[255,200,160],(1-u)*0.35*hit,true); }
    const j=Math.round(Math.max(0,hit*2.6));
    for(let i=0;i<16;i++){ const yb=(i&1?74:72)-j; haka(b,10+i*15.6,yb,i&1?1.35:1.55,hit,(Math.floor(p*6)+i)%2,[220,40,48]); }
    const sh=hit*1.4*(Math.floor(p*12)%2?1:-1), S=17+hit*1.5;
    ctr(b,'KA MATE',MX+sh,8,S,[255,60,40],{th:S*0.4,a:0.3,add:true});
    ctr(b,'KA MATE',MX+sh,8,S,[255,255,255],{th:S*0.2});
    bloom(b,0.25,2,110);
  });

/* ── Drop ── */
P('dropgoal','Drop','RUGBY',
  "Au crépuscule, le ballon s'envole en chandelle depuis le milieu de terrain, traverse toute la dalle, passe au-dessus de la barre entre les poteaux — les drapeaux se lèvent et « DROP ! » clignote en grand, rouge et blanc.",
  'Trajectoire + poteaux + drapeaux',8,
  [['#ffffff','Ballon'],['#d20a1e','Poteaux'],['#04120a','Pelouse']],
  function(b,t){
    const C=8, p=t%C, PX=W-62;
    vgrad(b,[10,18,60],[255,120,50]);
    disc(b,40,48,13,[255,210,140],0.5); glow(b,40,48,22,[255,160,80],0.6);
    for(let y=44;y<H;y++) for(let x=0;x<W;x++){ const st=(Math.floor((x+y*0.6)/14)&1)?1:0.8, g=0.55+0.45*(y-44)/20; const i=(y*W+x)*3; b[i]=8*st*g; b[i+1]=64*st*g; b[i+2]=24*st*g; }
    const post=[236,238,244], red=[210,10,30];
    rect(b,PX-12,10,3,54,post); rect(b,PX+12,10,3,54,post); rect(b,PX-12,36,27,3,red);
    const P0=[8,54], P1=[PX*0.55,-30], P2=[W-4,42], e=clamp(p/4.4,0,1);
    if(p<4.8){
      const [bx,by,ang]=bez(P0,P1,P2,e);
      for(let k=1;k<10;k++){ const [tx,ty]=bez(P0,P1,P2,Math.max(0,e-k*0.028)); disc(b,tx,ty,2.6-k*0.2,[255,230,200],0.3-k*0.03,true); }
      ballon(b,bx,by,10,ang);
    }
    const g=clamp((p-3.7)/0.4,0,1);
    if(g>0){ glow(b,PX+1,28,22,[255,255,255],0.5*Math.exp(-(p-3.7)*1.6));
      for(const fx of [PX-11,PX+13.5]){ rect(b,fx,3,0.9,7,[220,220,230]); poly(b,[fx+0.9,3,fx+8,5.5,fx+0.9,8],[245,245,250],g); } }
    if(p>4.6){ const on=Math.floor(p*7)%2, S=24;
      ctr(b,'DROP !',100,6,S,[0,0,0],{th:S*0.2+3,a:0.7});
      ctr(b,'DROP !',100,6,S,on?[255,255,255]:[255,225,90],{th:S*0.2}); }
    bloom(b,0.25,2,130);
    fin(b,p,C,0.3);
  });

/* ── Melee : vue de profil, deux paquets de huit joueurs lies qui poussent, le ballon est introduit par le demi ── */
const GYM=59, PEAU=[232,188,150];
function avant(b,sx,i,dir,col,col2,bob){
  const sy=GYM-16-i*1.2-bob, hx=sx-dir*11, hy=GYM-21-i*1.5-bob, kx=hx+dir*5, ky=hy+(GYM-hy)*0.45;
  for(const o of [-2.2,1.6]){                                              // deux jambes : cuisse en short, mollet en chaussette
    const sh=o<0?0.6:1;
    line(b,hx+o,hy,kx+o,ky,5.4,scale([22,22,34],sh)); line(b,kx+o,ky,hx-dir*2.5+o,GYM,4,scale(col,0.8*sh)); line(b,kx+o+dir*0.3,ky+(GYM-ky)*0.45,hx-dir*1.6+o,ky+(GYM-ky)*0.6,4,scale(col2,0.7*sh));
    ellipse(b,hx-dir*2.5+o+dir*1.2,GYM,2.6,1.3,[14,14,18]);
  }
  line(b,hx,hy+0.9,sx,sy+0.9,8.6,scale(col,0.55));                         // torse : ombre puis maillot
  line(b,hx,hy,sx,sy,7.6,col);
  for(const t of [0.3,0.58,0.84]){ const cx=lerp(hx,sx,t), cy=lerp(hy,sy,t); line(b,cx,cy-3.4,cx,cy+3.4,1.5,col2,0.85); }
  disc(b,sx+dir*3.3,sy-1.2,3.5,scale(col,0.5));                            // serre-tete
  disc(b,sx+dir*4.1,sy-0.7,2.7,PEAU);
}
function paquet2(b,fs,dir,col,col2,ph){
  for(let i=7;i>=0;i--){
    const sx=fs-dir*i*10.5, bob=Math.sin(ph*TAU*4-i*0.6)*0.9;
    if(i<7){ const fx=fs-dir*(i+1)*10.5+0; line(b,sx-dir*9,GYM-18-i*1.2-bob,fx-dir*2,GYM-19-(i+1)*1.2,2.8,col); }   // bras lies sur le coequipier
    avant(b,sx,i,dir,col,col2,bob);
  }
}
P('melee','Mêlée','RUGBY',
  "Vue de profil sous les projecteurs : deux paquets de huit joueurs aux épaules liées, rouges à gauche et bleus à droite, s'engagent ; le demi de mêlée introduit le ballon, puis les avants poussent à tour de rôle dans la poussière et le ballon ressort derrière le pack rouge. Un bandeau en haut porte les libellés MÊLÉE et POUSSÉE avec l'indicateur de poussée.",
  'Deux paquets de profil + ballon introduit + poussée',7,
  [['#d20a1e','Pack rouge'],['#2350c0','Pack bleu'],['#0c5420','Pelouse']],
  function(b,t){
    const C=7, p=t%C;
    const sep=18*(1-easeOut((p-0.2)/1.1))+18*easeIn((p-(C-1.2))/1.0);
    const A=8*smooth(2.2,3.0,p)*(1-smooth(5.2,5.8,p)), push=A*Math.sin((p-2.6)*1.9), ph=p/C;
    vgrad(b,[10,12,26],[22,26,48]);
    for(let i=0;i<90;i++){ const x=2+rnd(i,1)*(W-4), y=19+rnd(i,2)*22, k=0.4+0.6*Math.max(0,Math.sin((cyc(p,C,1.4)+rnd(i,3))*TAU)); addPx(b,x,y,90*k,90*k,120*k,0.7); }
    for(const fx of [30,MX,W-30]) glow(b,fx,19,16,[255,244,210],0.35);
    for(let y=44;y<H;y++) for(let x=0;x<W;x++){ const st=(Math.floor((x+y*0.4)/18)&1)?1:0.84, g=0.6+0.4*(y-44)/20; const i=(y*W+x)*3; b[i]=12*st*g; b[i+1]=88*st*g; b[i+2]=32*st*g; }
    rect(b,0,44,W,1.2,[170,200,170],0.35);
    ellipse(b,MX+push,GYM+1.5,98,3,[0,0,0],0.3);
    paquet2(b,MX-6-sep+push,1,[210,14,34],[255,255,255],ph);
    paquet2(b,MX+6+sep+push,-1,[36,86,200],[236,240,255],ph+0.2);
    // demi de melee au premier plan : il penche et lance le ballon dans le tunnel
    const hx0=MX-1, ht=smooth(1.3,1.9,p)*(1-smooth(2.3,2.8,p));
    const hb=Math.sin(ph*TAU*2)*0.6;
    if(p>0.3&&p<5.8){
      const o=Math.min(1,fenetre(p,0.3,5.8,0.5));
      line(b,hx0-4,GYM-1,hx0-1,GYM-8,3.6,[230,230,238],0.9*o); line(b,hx0+3,GYM-1,hx0+2,GYM-8,3.6,[200,204,216],0.9*o);
      line(b,hx0-3,GYM-8+hb,hx0+3+ht*3,GYM-13+hb,8,[210,14,34],o); line(b,hx0-2,GYM-9+hb,hx0+2+ht*3,GYM-14+hb,2,[255,255,255],0.7*o);
      disc(b,hx0+5+ht*3,GYM-14+hb,3,PEAU,o);
      line(b,hx0+3+ht*3,GYM-12+hb,hx0+7+ht*6,GYM-8+hb,2.4,PEAU,o);
    }
    // ballon : lance du demi vers le tunnel, puis ressort derriere le pack rouge
    if(p>=1.4&&p<2.1){ const e=(p-1.4)/0.7; ballon(b,lerp(hx0+9,MX+push,e),lerp(GYM-9,GYM-9,e)-Math.sin(e*Math.PI)*7,6,e*3); }
    if(p>=5.3&&p<6.3){ const e=(p-5.3)/1.0, bx=lerp(MX,MX-70,easeOut(e)); ballon(b,bx,GYM-3-Math.abs(Math.sin(e*7))*5*(1-e),6,-e*14); }
    for(let q=0;q<30;q++){ const u=((ph*2+rnd(q,1))%1), side=q&1?1:-1, x=MX+push+side*(rnd(q,2)*70+4), y=GYM-1-u*12; disc(b,x,y,1+u*2.4,[190,178,140],(1-u)*0.35*smooth(1.8,2.4,p)*(1-smooth(5.4,6,p)),true); }
    // bandeau reserve aux libelles
    rect(b,0,0,W,17,[6,6,12]); rect(b,0,17,W,1.4,[210,14,34]);
    vtext(b,'MÊLÉE',8,6,9,[255,255,255],{th:1.7});
    const PW=vtextW('POUSSÉE',9); vtext(b,'POUSSÉE',W-8-PW,6,9,[255,255,255],{th:1.7});
    rrect(b,MX-44,6.5,88,4,2,[30,32,48]); rrect(b,MX-44,6.5,44+push*5,4,2,[210,14,34],push<0?1:0.0);
    rect(b,MX-0.7,4,1.4,9,[200,204,220],0.8);
    const mk=MX+push*5; rect(b,mk-1.5,4.5,3,8,push>=0?[70,130,255]:[255,60,70]);
    bloom(b,0.2,2,150);
    fin(b,p,C,0.3);
  });

/* ── Chrono de match ── */
P('matchclock','Chrono de match','RUGBY',
  "Le chronomètre géant du stade file de la 60e à la 80e minute au centre d'un tableau sombre, avec les scores de TOULOUSE et des visiteurs de part et d'autre, entre deux liserés rouge et noir, et la barre de la seconde mi-temps qui se remplit en bas.",
  'Chrono géant + scores + barre de mi-temps',8,
  [['#ffffff','Chrono'],['#d20a1e','Liseré'],['#000000','Fond']],
  function(b,t){
    const C=8, p=t%C, tot=3600+Math.floor(p/C*1200+1e-6);
    vgrad(b,[6,6,10],[0,0,0]);
    liseres(b,(p*16)%32,[210,10,30],[20,0,4],6,1);
    const mm=Math.floor(tot/60), ss=Math.floor((((p/C)*20+1e-6)%1)*60), s=mm+':'+(ss<10?'0':'')+ss;
    ctr(b,'2E MI-TEMPS',MX,10,8,[170,176,196],{th:1.5});
    const S=28, y=22; vtext(b,s,MX-vtextW(s,S)/2,y,S,[255,255,255],{th:4.8});
    vtext(b,s,MX-vtextW(s,S)/2,y,S,[255,60,70],{th:10,a:0.12,add:true});
    if(!drawLogo(b,'stade',32,17,15)) ctr(b,'ST',32,12,11,[210,10,30],{th:2});
    ctr(b,'31',32,26,20,[255,255,255],{th:3.4});
    ctr(b,'ADV',W-32,12,11,[150,160,200],{th:2}); ctr(b,'17',W-32,26,20,[255,255,255],{th:3.4});
    rrect(b,24,53,W-48,3,1.5,[26,26,36]); rrect(b,24,53,Math.max(3,(W-48)*(p/C)),3,1.5,[210,10,30]);
    for(let i=0;i<=4;i++) rect(b,24+i*(W-48)/4-0.5,51,1,2,[150,150,170]);
    bloom(b,0.25,2,120);
    fin(b,p,C,0.3);
  });

/* ── Carton ── */
function carte(b,cx,cy,col,ang){
  const w=15, h=21, c=Math.cos(ang), s=Math.sin(ang), pts=[];
  for(const [x,y] of [[-w,-h],[w,-h],[w,h],[-w,h]]) pts.push(cx+x*c-y*s, cy+x*s+y*c);
  poly(b,pts.map(v=>v+3),[0,0,0],0.4);
  poly(b,pts,(qx,qy)=>mix(scale(col,1.15),scale(col,0.8),clamp((qy-(cy-h))/(2*h),0,1)));
  polyline(b,pts.concat(pts.slice(0,2)),1,scale(col,0.55),0.9);
  line(b,cx-w*0.6*c+h*0.6*s,cy-w*0.6*s-h*0.6*c,cx-w*0.3*c-h*0.1*s,cy-w*0.3*s+h*0.1*c,2.2,[255,255,255],0.4);
}
P('carton','Carton','RUGBY',
  "L'arbitre brandit le carton jaune puis le rouge : la carte tombe du haut du cadre, rebondit en se balançant sous un cône de lumière, un flash éclaire la dalle et CARTON JAUNE ou ROUGE s'inscrit en grand à droite avec la sanction.",
  'Carton qui tombe + flash + libellé',6,
  [['#ffd400','Jaune'],['#d20a1e','Rouge'],['#000000','Fond']],
  function(b,t){
    const C=6, p=t%C, j=p<3, q=j?p:p-3, col=j?[255,212,0]:[210,10,30], CX=50;
    vgrad(b,[10,10,14],[0,0,0]);
    poly(b,[CX,0,CX-32,64,CX+32,64],col,0.07,true);
    const fall=q<0.5?easeIn(q/0.5):1, bounce=q>=0.5?Math.exp(-(q-0.5)*5)*Math.abs(Math.sin((q-0.5)*9))*8:0;
    const cy=lerp(-30,33,fall)-bounce, ang=Math.sin(q*3)*0.1*Math.exp(-q*0.8);
    glow(b,CX,34,32,col,0.35*clamp((q-0.4)/0.3,0,1));
    carte(b,CX,cy,col,ang);
    if(q>0.45&&q<0.75) for(let i=0;i<b.length;i++) b[i]+=60*(1-(q-0.45)/0.3);
    const a=clamp((q-0.6)/0.4,0,1), X=96;
    vtext(b,'CARTON',X,8,14,[255,255,255],{th:2.4,a});
    rect(b,X,26,140*a,1.8,col,0.9);
    vtext(b,j?'JAUNE':'ROUGE',X,31,18,col,{th:3.4,a});
    vtext(b,j?'JAUNE':'ROUGE',X,31,18,col,{th:8,a:0.25*a,add:true});
    vtext(b,j?'10 MINUTES AU BANC':'EXCLUSION DÉFINITIVE',X,52,8,[200,204,220],{th:1.4,a});
    bloom(b,0.3,2,110);
    voile(b,fenetre(p%3,0,3,0.2));
  });

/* ── Bouclier de Brennus ── */
P('brennus','Bouclier de Brennus','RUGBY',
  "Le bouclier de bois et de métal doré brille à gauche sous les projecteurs : cadre ouvragé, rivets, médaillon 1892, et un reflet qui glisse lentement sur toute sa surface, avec son nom en grandes lettres à droite.",
  'Bouclier vectoriel + reflets + projecteurs',8,
  [['#d4a017','Bois doré'],['#fff3b0','Reflet'],['#12000a','Fond']],
  function(b,t){
    const C=8, p=t%C, cx=62, cy=32, rx=44, ry=24;
    vgrad(b,[24,2,12],[6,0,4]);
    for(const x of [30,cx+40]){ poly(b,[x-6,0,x+6,0,x+30,64,x-30,64],[255,240,200],0.06,true); }
    ellipse(b,cx+2,cy+3,rx+2,ry+2,[0,0,0],0.5);
    ellipse(b,cx,cy,rx,ry,(qx,qy)=>mix([255,226,120],[150,104,10],clamp((qx-(cx-rx))/(2*rx)*0.6+clamp((qy-(cy-ry))/(2*ry),0,1)*0.5,0,1)));
    ellipse(b,cx,cy,rx-5,ry-4,(qx,qy)=>{ const g=Math.sin(qx*0.9+Math.sin(qy*0.2)*2)*0.5+0.5; return mix([74,28,14],[112,52,26],g); });
    for(let i=0;i<30;i++){ const a=i*TAU/30; disc(b,cx+Math.cos(a)*(rx-2.4),cy+Math.sin(a)*(ry-2),1.1,[255,244,190]); }
    rrect(b,cx-20,cy-13,40,26,4,[220,170,30]); rrect(b,cx-20,cy-13,40,26,4,[255,240,170],1,false,1);
    ctr(b,'1892',cx,cy-10,7,[60,30,6],{th:1.3});
    ctr(b,'TOP 14',cx,cy+3,8,[60,30,6],{th:1.4});
    for(const sx of [-31,31]) star(b,cx+sx,cy,4.5,1.8,5,0,[255,230,130]);
    const sw=((p/C)%1)*(2*rx+90)-40;
    for(let y=cy-ry-1;y<=cy+ry+1;y++) for(let x=cx-rx-1;x<=cx+rx+1;x++){
      if(Math.hypot((x-cx)/rx,(y-cy)/ry)>1) continue;
      const d=x-sw+y*0.9-(cx-rx), g=Math.exp(-d*d/70); if(g>0.02) addPx(b,x,y,255,243,176,0.6*g);
    }
    const XT=118, AV=W-XT-8;
    vtext(b,'BOUCLIER',XT,10,fit('BOUCLIER',AV,15),[255,226,120],{th:2.6});
    vtext(b,'DE BRENNUS',XT,29,fit('DE BRENNUS',AV,15),[255,226,120],{th:2.6});
    rect(b,XT,46,AV*0.9,1.4,[212,160,23],0.9);
    vtext(b,'DEPUIS 1892',XT,49,8,[212,160,23],{th:1.4});
    for(let k=0;k<10;k++){ const f=Math.max(0,Math.sin((cyc(p,C,1.3)+k/10)*TAU)); glow(b,cx+(rnd(k,1)-0.5)*2*rx,cy+(rnd(k,2)-0.5)*2*ry,2.4,[255,244,190],f); }
    bloom(b,0.3,2,120);
    fin(b,p,C,0.3);
  });

/* ── Ola ── */
P('supporters','Ola','RUGBY',
  "La ola parcourt les tribunes sur toute la largeur : quatre rangs de silhouettes sombres cernées de lumière rouge se lèvent l'un après l'autre, bras en l'air, sous les projecteurs, pendant qu'une banderole défile en haut sur un bandeau.",
  'Vague de supporters + bras levés + banderole',6,
  [['#d20a1e','Rouge'],['#c8c8c8','Écharpes'],['#0a0a0c','Tribune']],
  function(b,t){
    const C=6, p=t%C;
    vgrad(b,[14,10,20],[4,4,10]);
    for(const x of [10,MX,W-10]) glow(b,x,0,18,[255,250,225],0.4);
    rect(b,0,2,W,15,[110,8,20]); rect(b,0,17,W,1,[230,60,70],0.8);
    const BAN='ALLEZ LE STADE   ', SB=10, tW=vtextW(BAN,SB), bx=scrollLoop(tW,0,W-1,p,scrollSpan(tW,0,W-1)/C);
    vtext(b,BAN,bx,4,SB,[235,235,235],{th:1.8,x0:0,x1:W-1});
    const DK=[[24,22,34],[30,24,36],[20,24,38],[34,22,30]];
    for(let r=0;r<4;r++){
      const y=29+r*8, n=32-(r&1);
      for(let i=0;i<n;i++){
        const x=4+i*8+(r&1?4:0), ph=(((x/W)-(p/C))%1+1)%1, up=Math.pow(Math.max(0,Math.sin(ph*Math.PI*2.4*2)),1.4)*(ph<0.21||(ph>0.5&&ph<0.71)?1:0);
        const yy=y-up*3, c=DK[(i+r)%4], rim=(i+r)%3?[235,60,72]:[215,215,215];
        for(const [dy,col,a] of [[-1.5,rim,1],[0,c,1]]){
          rrect(b,x-3.5,yy+dy,7,8,2,col,a);
          line(b,x-3,yy+2+dy,x-4.5,yy+2-up*9+dy,2,col,a); line(b,x+3,yy+2+dy,x+4.5,yy+2-up*9+dy,2,col,a);
          disc(b,x,yy-3+dy,3.2,col,a);
        }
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
  /* Port 256x64 : la scene 128x64 est composee au centre (DX), les fonds et
     les lueurs occupent toute la largeur SW ; W vaut 128 a l'interieur. */
  const SW=W, OX=(SW-128)/2; let DX=0;
  const P0=P, line0=line, polyline0=polyline, poly0=poly, disc0=disc, ring0=ring, arc0=arc, glow0=glow, star0=star, ellipse0=ellipse, rect0=rect, rrect0=rrect, vtext0=vtext, text30=text3, text70=text7, sprite0=sprite, setPx0=setPx, addPx0=addPx, fill0=fill;
  ((W)=>{
  const sh=c=>typeof c==='function'?(x,y)=>c(x-DX,y):c;
  const shp=p=>p.map((v,i)=>i%2?v:v+DX);
  const sho=o=>o&&(o.x0!=null||o.x1!=null)?Object.assign({},o,{x0:o.x0==null?o.x0:o.x0+DX,x1:o.x1==null?o.x1:o.x1+DX}):o;
  const line=(b,x0,y0,x1,y1,...r)=>line0(b,x0+DX,y0,x1+DX,y1,...r);
  const polyline=(b,p,...r)=>polyline0(b,shp(p),...r);
  const poly=(b,p,c,...r)=>poly0(b,shp(p),sh(c),...r);
  const disc=(b,x,y,r,c,...q)=>disc0(b,x+DX,y,r,sh(c),...q);
  const ring=(b,x,...r)=>ring0(b,x+DX,...r);
  const arc=(b,x,...r)=>arc0(b,x+DX,...r);
  const glow=(b,x,...r)=>glow0(b,x+DX,...r);
  const star=(b,x,...r)=>star0(b,x+DX,...r);
  const ellipse=(b,x,y,rx,ry,c,...r)=>ellipse0(b,x+DX,y,rx,ry,sh(c),...r);
  const rect=(b,x,y,w,h,c,...r)=>rect0(b,x+DX,y,w,h,sh(c),...r);
  const rrect=(b,x,y,w,h,r,c,...q)=>rrect0(b,x+DX,y,w,h,r,sh(c),...q);
  const vtext=(b,s,x,y,z,c,o)=>vtext0(b,s,x+DX,y,z,sh(c),sho(o));
  const text3=(b,s,x,y,c,o)=>text30(b,s,x+DX,y,sh(c),sho(o));
  const text7=(b,s,x,y,c,o)=>text70(b,s,x+DX,y,sh(c),sho(o));
  const sprite=(b,rows,x,y,...r)=>sprite0(b,rows,x+DX,y,...r);
  const setPx=(b,x,...r)=>setPx0(b,x+DX,...r);
  const addPx=(b,x,...r)=>addPx0(b,x+DX,...r);
  const fill=(b,fn)=>fill0(b,(x,y)=>fn(x-DX,y));
  const side=(b,s,x,y,z,c,th)=>{ vtext(b,s,x+1,y+1,z,[0,0,0],{th:th||z*.2,a:.6}); vtext(b,s,x,y,z,c,{th:th||z*.2}); };
  const P=(id,n,tag,desc,fx,C,cols,render,extra)=>P0(id,n,tag,desc,fx,C,cols,function(b,t,...r){ DX=OX; return render.call(this,b,t,...r); },extra);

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
      "Le casque s'allume en clignotant, la plaque faciale se relève puis se referme d'un coup sec ; « IRON MAN » s'étale en grandes lettres d'or à côté, balayé par un reflet.",
      'Casque vectoriel + plaque mobile + titre panoramique',C,
      [['#be1618','Rouge'],['#ecb228','Or'],['#d7f8ff','Yeux']],
      function(b,t){
        DX=0;
        const p=t%C;
        fill(b,(x,y)=>mix([34,8,8],[6,2,3],clamp(Math.hypot((x-70)*.7,y-30)/100,0,1)));
        let eye=0, lift=0;
        if(p<1.3) eye=rnd(Math.floor(p*14),7)<p/1.3?1:.1;
        else if(p<8.4) eye=.93+.07*osc(t,C,6);
        else eye=1-clamp((p-8.4)/.5,0,1);
        if(p>=4&&p<4.7) lift=easeOut((p-4)/.7);
        else if(p>=4.7&&p<5.9) lift=1;
        else if(p>=5.9&&p<6.15) lift=1-easeIn((p-5.9)/.25);
        casque(b,72,6,1.06,{eye:p>=4.7&&p<5.9?.55:eye,lift});
        if(p>=6.15&&p<6.4) glow(b,72,32,40,[255,220,170],.66*(1-(p-6.15)/.25));
        const sw=cyc(p,C,3), r0=0.35+.65*fenetre(p,0.6,8.6,.5), X=124, S=Math.min(22,Math.floor((SW-X-8)/(vtextW('IRON MAN',10)/10)));
        const sheen=px=>{ const d=px-(X+sw*220); const g=Math.exp(-d*d/160); return mix([205,140,30],[255,240,170],g); };
        vtext(b,'IRON MAN',X,6,S,[255,70,30],{th:S*.45,a:.18*r0,add:true});
        vtext(b,'IRON MAN',X,6,S,sheen,{th:S*.22,a:r0});
        rect(b,X,6+S+5,SW-X-8,1.4,[190,22,24],.9*r0);
        vtext(b,'MARK III',X,6+S+11,9,[255,160,110],{th:1.6,a:r0});
        text7(b,'PROPULSION OK',X,6+S+24,[200,110,80],{a:r0});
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
        const p=t%C, pul=(.8+.2*Math.sin(p/C*TAU*3))*(.4+.6*fenetre(p,0,C,2)), rot=p/C*TAU;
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
        DX=0;
        for(const sg of [-1,1]){ const x0=SW/2+sg*34; line(b,x0,CY2,sg<0?4:SW-4,CY2,1.4,[20,70,100],.8); line(b,x0,CY2-6,sg<0?24:SW-24,CY2-6,.8,[20,70,100],.6); line(b,x0,CY2+6,sg<0?24:SW-24,CY2+6,.8,[20,70,100],.6);
          for(let k=0;k<5;k++){ const q=(cyc(p,C,1.5)+k/5)%1, x=x0+sg*q*(SW/2-40); disc(b,x,CY2,1.6,[160,240,255],(1-q)*.9*pul,true); glow(b,x,CY2,4,[100,220,255],.5*(1-q)); } }
        vtext(b,'STARK',10,16,10,[120,200,230],{a:.8,th:1.8}); vtext(b,'INDUSTRIES',SW-10-vtextW('INDUSTRIES',10),16,10,[120,200,230],{a:.8,th:1.8});
        text7(b,'ARC REACTOR',14,44,[90,160,200]); text7(b,'OUTPUT 3 GJ/S',SW-14-tw7('OUTPUT 3 GJ/S'),44,[90,160,200]);
        DX=OX;
        bloom(b,.5,3,70);
      });
  }

  /* ── 3. Répulseur ── */
  {
    const C=4, HX=76, HY=32;
    const DOIGTS=[[10,9],[18,5],[26,4],[34,6]];
    P('repulsor','Répulseur','MARVEL',
      "La paume du gantelet se charge en anneau, l'énergie converge sur le répulseur, puis le rayon traverse toute la dalle avec son onde de choc avant de refroidir.",
      'Charge + rayon + onde de choc + étincelles',C,
      [['#78dcff','Cyan'],['#ffffff','Cœur'],['#be1618','Gantelet']],
      function(b,t){
        DX=0;
        const p=t%C;
        vgrad(b,[4,8,16],[2,3,8]);
        const ch0=p<1.6?easeInOut(p/1.6):p<2.4?1:Math.max(0,1-(p-2.4)/1.4);
        for(let x=0;x<SW;x+=16) line(b,x,0,x,H,.5,[30,80,120],.25+.25*ch0,true);
        for(let y=8;y<H;y+=16) line(b,0,y,SW,y,.5,[30,80,120],.25+.25*ch0,true);
        glow(b,HX,HY,44,[40,120,200],.5*ch0);
        if(p>=1.6&&p<2.0) glow(b,SW/2,HY,70,[120,200,255],.6*(1-(p-1.6)/.4));
        const ch=p<1.6?easeInOut(p/1.6):p<2.4?1:Math.max(0,1-(p-2.4)/1.4);
        const fl=.85+.15*rnd(Math.floor(p*25+1e-4),3);
        // rayon d'abord (derriere la main)
        if(p>=1.6&&p<2.8){
          const q=p-1.6, front=HX+clamp(q/.16,0,1)*(SW-HX), f=fenetre(p,1.6,2.8,.3)*fl;
          for(const [hh,col,a] of [[17,[40,140,255],.35],[11,[110,210,255],.6],[5,[200,235,250],.85]]){
            poly(b,[HX+6,HY-hh*.45,front,HY-hh,front+4,HY,front,HY+hh,HX+6,HY+hh*.45],col,a*f,true);
          }
          if(q>.1) ring(b,HX+(SW-HX)*clamp((q-.16)/.16,0,1)+8,HY,(q-.16)*110,1.5,[180,235,255],.6*f*Math.max(0,1-q*.9),true);
          for(let k=0;k<22;k++){ const f2=Math.floor(p*25+1e-4); const x=HX+10+rnd(f2,k)*(SW-HX-20), y=HY+(rnd(f2,k+9)-.5)*34; line(b,x,y,x+4,y+(rnd(f2,k+5)-.5)*4,1,[255,255,255],.8*f,true); }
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

  /* ── 4. Unibeam (natif 256x64 : DX=0) ── */
  {
    const C=5, CX=66, RY=50;
    P('unibeam','Unibeam','MARVEL',
      "Le buste d'Iron Man à gauche : le réacteur de poitrine monte en puissance et pulse, puis libère un rayon qui naît au centre du torse, s'élargit et traverse toute la dalle vers la droite.",
      'Charge + rayon issu du réacteur + secousse',C,
      [['#ffffff','Cœur'],['#64d2ff','Rayon'],['#be1618','Armure']],
      function(b,t){
        DX=0;
        const p=t%C, f25=Math.floor(p*25+1e-4);
        const tir=p>=2&&p<3.5, ox=tir?(rnd(f25,1)-.5)*2:0, oy=tir?(rnd(f25,2)-.5)*2:0;
        const ch=p<2?easeIn(p/2):p<3.5?1:Math.max(0,1-(p-3.5)/1.2);
        const pu=p<2?.55+.45*Math.abs(Math.sin(p*p*8)):1;
        vgrad(b,[8,6,14],[3,3,9]);
        glow(b,CX,RY,40,[40,120,200],.2+.25*ch);
        const cx=CX+ox, ry=RY+oy;
        // buste
        const grad=(px,py)=>mix([200,40,36],[96,8,12],clamp((py-34)/30*.8+Math.abs(px-cx)/90,0,1));
        poly(b,[cx-36,40,cx-24,35,cx-8,33,cx+8,33,cx+24,35,cx+36,40,cx+34,66,cx-34,66],grad);
        for(const sg of [-1,1]){ disc(b,cx+sg*31,41+oy*0,9,(px,py)=>mix([214,52,42],[110,12,14],clamp((py-33)/18,0,1))); ring(b,cx+sg*31,41,9,.7,[236,178,40],.9); }
        poly(b,[cx-9,33,cx+9,33,cx+7,38,cx-7,38],[236,178,40]);
        poly(b,[cx-20,40,cx-8,37,cx+8,37,cx+20,40,cx+19,64,cx-19,64],(px,py)=>mix([250,208,80],[150,95,12],clamp((py-37)/27,0,1)),.97);
        polyline(b,[cx-20,40,cx-8,37,cx+8,37,cx+20,40,cx+19,64],1,[110,66,10]);
        // rayon : part du reacteur, s'elargit jusqu'au bord droit
        if(tir||p>=3.5&&p<3.9){
          const f=(p<3.5?fenetre(p,2,3.5,.18):1-(p-3.5)/.4)*(.9+.1*rnd(f25,2));
          for(let x=Math.floor(cx);x<SW;x++){
            const u=(x-cx)/(SW-cx), e=smooth(0,.12,u), wv=1+.08*Math.sin(x*.3-p*45);
            for(const [hh0,hh1,col,a] of [[3,24,[30,90,220],.4],[2.2,17,[60,140,230],.4],[1.4,11,[110,180,235],.38],[.8,5,[200,230,250],.4]]){
              const h=lerp(hh0,hh1,Math.pow(u,.7))*e*wv+ (1-e)*hh0*.6; rect(b,x,ry-h,1,2*h,col,a*f,true);
            }
          }
          for(let k=0;k<40;k++){ const L=SW-cx-20, x=cx+16+((rnd(f25,k)*L+(p-2)*160)%L), y=ry+(rnd(f25,k+7)-.5)*2*(2+(x-cx)*.07); line(b,x,y,x+9,y,1,[240,250,255],.6*f,true); }
        }
        disc(b,cx+31,41,9,(px,py)=>mix([214,52,42],[110,12,14],clamp((py-33)/18,0,1))); ring(b,cx+31,41,9,.7,[236,178,40],.9);
        { const a=.3+.7*ch; vtext(b,'UNIBEAM',140,6,12,[120,215,255],{th:2,a}); text7(b,'PUISSANCE '+Math.round(ch*100)+'%',140,22,[180,230,255],{a}); if(!tir) line(b,cx+12,ry,SW-6,ry,1,[100,200,255],.25*ch,true); }
        casque(b,cx,6+oy,.57,{eye:1});
        ring(b,cx,ry,10,1.4,[236,178,40]); disc(b,cx,ry,8.6,[16,22,34]);
        for(let k=0;k<10;k++){ const a=k/10*TAU; line(b,cx+Math.cos(a)*4.4,ry+Math.sin(a)*4.4,cx+Math.cos(a)*7.6,ry+Math.sin(a)*7.6,1.5,[100,200,235],.5+.5*ch); }
        disc(b,cx,ry,3.4+3*ch,[150,235,255],.35+.65*pu*ch+.1,true);
        disc(b,cx,ry,1.8+2.4*ch,[230,250,255],ch*.9,true);
        glow(b,cx,ry,6+12*ch,[110,215,255],1.1*ch*pu);
        bloom(b,tir?.12:.35,2,tir?170:90);
      });
  }


  /* ── 6. Assemblage de l'armure ── */
  {
    const C=7;
    const ORIG={shell:[-70,-6],crown:[0,-46],cheekL:[-80,40],cheekR:[80,40],faceL:[-90,10],faceR:[90,10],eyeL:[-40,-60],eyeR:[40,-60]};
    P('suitup','Assemblage de l\'armure','MARVEL',
      "Les plaques rouges et or arrivent de partout dans un halo et s'emboîtent en casque à gauche ; à droite, le tableau MARK 85 coche chaque pièce posée, les yeux s'allument, puis l'armure se disperse.",
      'Plaques en vol + emboîtement + tableau de pose',C,
      [['#be1618','Rouge'],['#ecb228','Or'],['#d7f8ff','Yeux']],
      function(b,t){ DX=0;
        const p=t%C;
        bgRadial(b,88,32,110,[24,8,10],[4,3,8]);
        for(let x=0;x<W;x+=8) line(b,x,0,x,H,.4,[40,20,24],.5);
        const kk=n=>{ const i=PIECES.indexOf(n); return p<3.4?easeOut((p-.2-i*.16)/1.5):p<5.6?1:1-easeIn((p-5.6-i*.06)/.9); };
        const eye=p>3.0&&p<5.4?clamp((p-3.0)/.3,0,1):0;
        const flash=fenetre(p,2.9,3.5,.12)*.5+fenetre(p,5.3,5.6,.15)*.25;
        const off=n=>{ const k=kk(n), o=ORIG[n]; return [o[0]*(1-k),o[1]*(1-k)]; };
        ring(b,88,32,27,.8,[255,150,70],.25+.15*osc(t,C,7),true); arc(b,88,32,27,1,p/C*TAU*2,p/C*TAU*2+1.4,[255,190,110],.5,true);
        casque(b,88,7,1.1,{eye,off,alpha:n=>clamp(kk(n)*1.4,0,1)});
        // lignes de vitesse des plaques
        for(const n of PIECES){ const k=kk(n); if(k>.02&&k<.98){ const o=off(n); line(b,88,32,88+o[0],32+o[1],.8,[255,190,90],.35*(1-k),true); glow(b,88+o[0]*.96,32+o[1]*.96,4,[255,170,60],.7*(1-k)); } }
        if(flash>0) glow(b,88,34,34,[255,210,150],flash*1.6);
        DX=0;
        side(b,'MARK 85',144,5,13,[255,180,110]);
        const NM=['COQUE','COURONNE','PLAQUES','YEUX'], IX=['shell','crown','faceL','eyeL'];
        for(let i=0;i<4;i++){ const k=clamp(kk(IX[i]),0,1), y=25+i*9; text7(b,NM[i],144,y,[220,150,110]); rect(b,196,y+2,52,3,[40,20,20]); rect(b,196,y+2,52*k,3,k>=.99?[120,255,160]:[255,170,60]); }
        bloom(b,.4,2,90);
      });
  }

  /* ── 7. J.A.R.V.I.S. ── */
  {
    const C=8, CX=40, CY2=32;
    const LIGNES=['EN LIGNE','ARMURE MK85','REACTEUR 100','ARMEMENT PRET'];
    P('jarvis','J.A.R.V.I.S.','MARVEL',
      "L'interface de l'armure : réticule circulaire à arcs tournants, ligne de balayage, journal système qui s'écrit ligne à ligne et onde de voix sous le nom de l'IA.",
      'HUD + balayage + journal + onde vocale',C,
      [['#3cc8ff','HUD'],['#ffffff','Texte'],['#020a14','Fond']],
      function(b,t){
        DX=0;
        const p=t%C, rot=p/C*TAU;
        fill(b,(x,y)=>{ const e=Math.min(1,Math.hypot((x-SW/2)*.5,(y-32)*1.5)/80); return [2,8+8*(1-e),18+16*(1-e)]; });
        for(let x=0;x<SW;x+=8) line(b,x,0,x,H,.4,[20,70,100],.35);
        for(let y=0;y<H;y+=8) line(b,0,y,SW,y,.4,[20,70,100],.35);
        // reticule
        ring(b,CX,CY2,27,.8,[40,150,200],.7);
        arc(b,CX,CY2,24,1.4,rot,rot+1.7,[60,200,255],.95,true); arc(b,CX,CY2,24,1.4,rot+Math.PI,rot+Math.PI+1.7,[60,200,255],.95,true);
        arc(b,CX,CY2,19,.9,-rot*1.6,-rot*1.6+2.6,[140,230,255],.85,true);
        ring(b,CX,CY2,14,.6,[60,170,220],.7);
        arc(b,CX,CY2,10,1.6,rot*2.2,rot*2.2+.9,[200,245,255],.95,true);
        for(let k=0;k<36;k++){ const a=k/36*TAU, l=k%3===0?4:2; line(b,CX+Math.cos(a)*27,CY2+Math.sin(a)*27,CX+Math.cos(a)*(27-l),CY2+Math.sin(a)*(27-l),.7,[90,200,255],.8,true); }
        line(b,CX-6,CY2,CX+6,CY2,.8,[200,245,255],.9,true); line(b,CX,CY2-6,CX,CY2+6,.8,[200,245,255],.9,true);
        disc(b,CX,CY2,2,[255,255,255],.7+.3*Math.sin(p/C*TAU*8),true);
        const sy=cyc(p,C,2)*H; line(b,0,sy,SW,sy,1.2,[60,190,255],.3,true);
        // titre + journal
        const TS=12, tw=vtextW('J.A.R.V.I.S.',TS), LX=84;
        vtext(b,'J.A.R.V.I.S.',LX,6,TS,[60,200,255],{th:4.6,a:.2,add:true});
        vtext(b,'J.A.R.V.I.S.',LX,6,TS,[200,245,255],{th:1.8});
        line(b,LX,22,LX+tw,22,.8,[60,190,255],.8,true);
        for(let i=0;i<LIGNES.length;i++){
          const st=.6+i*1.05, q=(p-st)*22; if(q<=0) continue;
          const s=LIGNES[i], n=Math.min(s.length,Math.floor(q));
          text7(b,'> '+s.slice(0,n),LX,26+i*8.5,n===s.length?[120,220,255]:[255,255,255]);
          if(n===s.length) disc(b,LX+96,29.5+i*8.5,1.6,[80,255,160],.9,true);
        }
        { const RX2=SW-36, a=rot*2;
          ring(b,RX2,32,27,.8,[40,150,200],.7); ring(b,RX2,32,18,.6,[40,150,200],.5); ring(b,RX2,32,9,.6,[40,150,200],.5);
          line(b,RX2-27,32,RX2+27,32,.5,[40,150,200],.5); line(b,RX2,5,RX2,59,.5,[40,150,200],.5);
          poly(b,[RX2,32,RX2+Math.cos(a)*27,32+Math.sin(a)*27,RX2+Math.cos(a-.5)*27,32+Math.sin(a-.5)*27],[60,200,255],.35,true);
          for(let k=0;k<5;k++){ const rr=8+((k*7)%17); disc(b,RX2+Math.cos(k*2.1+1)*rr,32+Math.sin(k*2.1+1)*rr,1.8,[255,120,100],.8*(.4+.6*Math.abs(Math.sin(rot*2+k))),true); }
        }
        for(let i=0;i<48;i++){ const h=1+2.4*Math.abs(Math.sin(p/C*TAU*(3+i%4)+i*.9))*Math.abs(Math.sin(i*.35+p/C*TAU)); rect(b,LX+i*2.5,63-h,1.6,h,[60,200,255],.85,true); }
        bloom(b,.35,2,90);
      });
  }

  /* ── 8. I am Iron Man ── */
  {
    const T='I AM IRON MAN', S=34, TW=vtextW(T+'   ',S), SNAP=2.2, D=q02(scrollSpan(TW,0,SW-1)/62), C=Math.round((D+SNAP)*5)/5;
    const PIERRES=[[170,60,255],[60,140,255],[255,40,40],[255,140,20],[40,230,90],[255,220,40]];
    P('iamironman','I am Iron Man','MARVEL',
      "La réplique qui a tout commencé défile en or sur le rouge du réacteur ; puis le claquement de doigts : éclair blanc et six éclats aux couleurs des Pierres.",
      'Défilement + éclair + éclats',C,
      [['#ffc832','Or'],['#ffffff','Éclair'],['#aa3cff','Pierres']],
      function(b,t){
        DX=0;
        const p=t%C;
        if(p<D){
          fill(b,(x,y)=>{ const d=Math.hypot((x-SW/2)*.35,y-32); const g=Math.exp(-d*d/500); return [42+40*g,5+8*g,6+32*g]; });
          const x=scrollOnce(TW,0,SW-1,p,D), y=(H-S)/2;
          const sheen=px=>mix([215,150,30],[255,238,170],.5+.5*Math.sin(px*.12));
          vtext(b,T,x,y,S,[255,60,20],{th:S*.4,a:.22,add:true});
          vtext(b,T,x,y,S,sheen,{th:S*.2});
          disc(b,SW/2,32,18,[120,200,255],.12,true);
          ring(b,SW/2,32,14,.8,[120,200,255],.25,true);
        } else {
          const q=(p-D)/SNAP, k=easeOut(q*1.4);
          clear(b,2,2,6);
          disc(b,SW/2,32,k*150,[200,215,255],.3*Math.max(0,1-q*1.5),true);
          PIERRES.forEach((c,i)=>{
            const a=i/6*TAU+.5, r=4+q*130;
            for(let m=0;m<6;m++){ const r2=r-m*3; if(r2>0) disc(b,SW/2+Math.cos(a)*r2*1.5,32+Math.sin(a)*r2*.8,3-m*.4,c,Math.max(0,1-q*1.05)*(1-m*.14),true); }
            glow(b,SW/2+Math.cos(a)*r*2.3,32+Math.sin(a)*r*.8,5,c,.7*Math.max(0,1-q));
          });
          const w=vtextW('SNAP',22);
          vtext(b,'SNAP',SW/2-w/2,22,22,[255,255,255],{a:clamp(q*3,0,1)*Math.max(0,1-(q-.55)*3)});
          if(q>.7){ const m=smooth(.7,1,q); for(let y=0;y<H;y++) for(let x=0;x<SW;x++){ const i=(y*SW+x)*3, d=Math.hypot((x-SW/2)*.35,y-32), g=Math.exp(-d*d/500); b[i]=lerp(b[i],42+40*g,m); b[i+1]=lerp(b[i+1],5+8*g,m); b[i+2]=lerp(b[i+2],6+32*g,m); } }
        }
        bloom(b,.4,2,100);
      });
  }

  /* ── 9. Armure Hot Rod ── */
  {
    const C=6; let HB=null;
    P('hotrod','Armure Hot Rod','MARVEL',
      "Gros plan sur les plaques de l'armure : rouge candy en dégradé, bande d'or chevronnée, joints biseautés, rivets, et deux reflets qui glissent sur le métal.",
      'Texture + biseaux + reflets',C,
      [['#be1618','Rouge'],['#ecb228','Or'],['#ffffff','Reflet']],
      function(b,t){
        DX=0;
        const p=t%C, s1=cyc(p,C,3)*(SW+100)-60, s2=cyc(p,C,6)*(SW+100)-60;
        if(!HB){ HB=newBuf(); fill0(HB,(x,y)=>{
          const gold=y>=24&&y<=40; let c;
          if(gold){ const v=(y-24)/16; c=mix([255,222,110],[140,86,12],Math.abs(v-.35)*1.4); if(y===24||y===40) c=[90,52,8]; }
          else { const v=y<24?y/24:(y-40)/24; c=mix([240,56,44],[96,8,10],y<24?v*.9:1-v*.9+.1); if(x%32===0||x%32===31) c=mix(c,[40,4,6],.6); if(x%32===1) c=mix(c,[255,140,120],.35); if(y%32===0) c=mix(c,[40,4,6],.55); }
          return c; }); }
        b.set(HB);
        for(let y=0;y<H;y++) for(let x=0;x<SW;x++){ const d1=(x+y*.7-s1), d2=(x+y*.7-s2); const g=.55*Math.exp(-d1*d1/50)+.3*Math.exp(-d2*d2/18); if(g>.004){ const i=(y*SW+x)*3; b[i]+=255*g; b[i+1]+=240*g; b[i+2]+=215*g; } }
        for(let x=16;x<SW;x+=32) for(const y of [8,16,48,56]){ disc(b,x,y,2.2,[60,8,8]); disc(b,x-.4,y-.5,1.4,[255,170,150],.9); }
        for(const cx of [32,SW-32]){ const lt=.55+.45*osc(t,C,3); disc(b,cx,32,25,[10,4,6],.55); casque(b,cx,8,.9,{eye:lt}); }
        { const w=vtextW('STARK  MARK XLII',10); vtext(b,'STARK  MARK XLII',SW/2-w/2,27,10,[95,10,12],{th:2}); }
        bloom(b,.2,2,160);
      });
  }

  /* ── 10. Armure nanotech ── */
  {
    const C=7, SRC=[50,50], HX=Math.round(SW*.62), HT=6, HS=1.05;
    const TMP=new Float32Array(SW*H*3);
    const PARTS=Array.from({length:150},(_,i)=>({a:rnd(i,71)*TAU, r:rnd(i,72), d:rnd(i,73)*.5, tx:HX+(rnd(i,74)-.5)*34*HS, ty:HT+4+rnd(i,75)*44*HS}));
    const AMB=Array.from({length:70},(_,i)=>({x:rnd(i,81)*SW,y:6+rnd(i,82)*52,f:1+Math.floor(rnd(i,83)*3),ph:rnd(i,84)*TAU}));
    P('nanotech','Armure nanotech','MARVEL',
      "Des nanoparticules jaillissent du réacteur et filent en spirale vers l'épaule ; le casque se matérialise grain par grain, scintille au passage d'un reflet, puis se dissout.",
      'Particules en spirale + matérialisation',C,
      [['#be1618','Rouge'],['#ecb228','Or'],['#9fb4d0','Nanoparticules']],
      function(b,t){
        DX=0;
        const p=t%C;
        bgRadial(b,SW*.5,34,150,[8,10,22],[2,3,8]);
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
        for(let y=0;y<H;y++) for(let x=0;x<SW;x++){
          const i=(y*SW+x)*3; if(TMP[i]+TMP[i+1]+TMP[i+2]<1) continue;
          const n=noise2(x*.28,y*.28,3)*.7+.3*(1-y/H*.6)*0+ (1-(y-HT)/(50*HS))*.3*0;
          const m=lim-n;
          if(m<=0) continue;
          const f=clamp(m*8,0,1), edge=1-clamp(m*5,0,1);
          const d=x+y*.6-sw, sp=.7*Math.exp(-d*d/40);
          b[i]=lerp(b[i],TMP[i]+60*edge*f+200*sp,f); b[i+1]=lerp(b[i+1],TMP[i+1]+80*edge*f+190*sp,f); b[i+2]=lerp(b[i+2],TMP[i+2]+110*edge*f+180*sp,f);
        }
        for(const q of AMB){ const tw=.4+.6*Math.abs(Math.sin(p/C*TAU*q.f+q.ph)); disc(b,q.x,q.y+3*Math.sin(p/C*TAU+q.ph),1.2,[150,175,215],.5*tw,true); }
        // spirale de particules
        for(const q of PARTS){
          const u=clamp((p-q.d)/(3.4-q.d*.6),0,1), e=easeInOut(u);
          const gone=p>4.8?clamp((p-4.8-q.d)/1.2,0,1):0;
          if(u<=0||u>=1&&gone===0) continue;
          const sp=(1-e)*(30+q.r*50), a=q.a+e*5;
          const x=lerp(SRC[0],q.tx,e)+Math.cos(a)*sp*.7, y=lerp(SRC[1],q.ty,e)+Math.sin(a)*sp*.5;
          const f=u<1?1:1-gone;
          disc(b,x,y,1.5,[190,210,235],.9*f,true); glow(b,x,y,3,[130,180,230],.4*f);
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
        for(let i=0;i<9;i++){ const yy=40+i*i*.32+i; line(b,-OX,yy,SW,yy,.5,[40,90,130],.35); }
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
        if(lock&&Math.floor(p*6)%2===0) vtext(b,'LOCK',rx+gap+7,ry-3.5,7,[255,60,40],{th:1.4});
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
        DX=0;
        for(let x=4;x<SW-3;x+=8){ if(x>DX&&x<DX+126) continue; line(b,x,2,x,(x>>3)%4===0?7:4,.7,hc,.7,true); }
        for(const sx of [10,SW-10]){ for(let i=0;i<7;i++){ line(b,sx-3,10+i*7,sx+3,10+i*7,.7,hc,.6,true); } }
        text7(b,'SPD 340',14,52,[160,230,255],{a:.8}); text7(b,'HDG 042',SW-14-tw7('HDG 042'),52,[160,230,255],{a:.8}); text7(b,'SUIT 98%',14,10,[160,230,255],{a:.8}); text7(b,'PWR 100%',SW-14-tw7('PWR 100%'),10,[160,230,255],{a:.8});
        polyline(b,[2,16,2,2,16,2],1.2,hc,.8,true); polyline(b,[SW-3,16,SW-3,2,SW-17,2],1.2,hc,.8,true); polyline(b,[2,47,2,61,16,61],1.2,hc,.8,true); polyline(b,[SW-3,47,SW-3,61,SW-17,61],1.2,hc,.8,true);
        DX=OX;
        text7(b,'N 042',50,10,[160,230,255],{a:.8});
        for(let i=0;i<6;i++){ line(b,3,14+i*6,i%2?7:10,14+i*6,.7,hc,.7,true); } text7(b,'ALT',3,52,[160,230,255],{a:.8});
        text7(b,lock?'RNG '+String(Math.round(180-lk*40)).padStart(3,'0'):'SCAN',80,52,lock?[255,120,100]:[160,230,255],{a:.9});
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
        DX=0;
        const p=t%C;
        vgrad(b,[8,10,18],[2,3,6]);
        rect(b,0,38,SW,26,[12,14,22]); line(b,0,38,SW,38,.8,[50,60,80],.8);
        const lum=.5+.5*Math.sin(p/C*TAU);
        for(let i=0;i<9;i++){
          const cx=SW/2+(i-4)*27, on=p<2.4?clamp((p-i*.25)/.2,0,1):p<4.2?.82+.18*Math.sin(p/C*TAU*6):clamp((5.8-(8-i)*.2-p)/.2,0,1);
          casque(b,cx,5,.58,{eye:on,pal:SUITS[i%5]});
          ellipse(b,cx,39,12,2.2,[0,0,0],.5);
          rrect(b,cx-9,37,18,2,1,SUITS[i%5].G,.5);
        }
        const w=vtextW('IRON LEGION',14);
        vtext(b,'IRON LEGION',SW/2-w/2,45,14,[255,90,40],{th:5,a:.14+.1*lum,add:true});
        vtext(b,'IRON LEGION',SW/2-w/2,45,14,(px)=>mix([235,55,45],[250,215,110],clamp((px-SW/2+w/2)/w,0,1)),{th:2.6});
        bloom(b,.35,2,100);
      });
  }
  })(128);

  /* ── Vol de nuit (natif 256x64) : Iron Man de face au-dessus de la ville ── */
  {
    const C=6;
    const couche=(seed,hMin,hMax,wMin,wMax)=>{ const r=[]; let x=0; while(x<W){ const w=wMin+Math.floor(rnd(x,seed)*(wMax-wMin)), h=hMin+rnd(x,seed+1)*(hMax-hMin); r.push([x,w,h]); x+=w; } return r; };
    const L1=couche(11,8,22,8,16), L2=couche(23,16,34,7,13);
    function ville(b,L,off,dark,lit,seed){
      for(let rep=-1;rep<=1;rep++) for(const [x0,w,h] of L){
        const x=x0-off+rep*W; if(x>W||x+w<0) continue;
        rect(b,x,H-h,w,h+1,dark);
        if(lit>0) for(let wy=H-h+3;wy<H-1;wy+=4) for(let wx=x0+1.5;wx<x0+w-1;wx+=3) if(rnd(Math.floor(wx)*7+seed,Math.floor(wy))<.3) rect(b,wx-x0+x,wy,1.6,2,[255,205,100],lit);
      }
    }
    const RED=[206,28,28], DRK=[116,12,18], GLD=[240,184,44], CYN=[170,240,255];
    function iron(b,X,Y,s,th,fl,p){
      const c=Math.cos(th), sn=Math.sin(th);
      const T=(u,v)=>[X+(u*c-v*sn)*s, Y+(u*sn+v*c)*s];
      const Q=pts=>{ const r=[]; for(let i=0;i<pts.length;i+=2){ const q=T(pts[i],pts[i+1]); r.push(q[0],q[1]); } return r; };
      const L=(u0,v0,u1,v1,w,col,a)=>{ const p0=T(u0,v0), p1=T(u1,v1); line(b,p0[0],p0[1],p1[0],p1[1],w*s,col,a==null?1:a); };
      const D=(u,v,r,col,a,ad)=>{ const q=T(u,v); disc(b,q[0],q[1],r*s,col,a==null?1:a,ad); };
      const G=(u,v,r,col,k)=>{ const q=T(u,v); glow(b,q[0],q[1],r*s,col,k); };
      const shade=(base,dark)=>(px,py)=>mix(base,dark,clamp((px-X)/(26*s)*.5+.5,0,1)*.6);
      // flammes : bottes et paumes
      for(const u of [-4,4]){ const len=14+4*Math.sin(p*TAU*6+u)+fl*3; G(u,26,5,[255,170,70],.8);
        poly(b,Q([u-2.6,25,u+2.6,25,u+1,25+len,u-1,25+len*.8]),[255,150+60*rnd(Math.floor(p*30),u|0),70],.85,true);
        poly(b,Q([u-1.3,25,u+1.3,25,u,25+len*.55]),[255,245,200],.9,true); }
      // bras tendus vers le bas-exterieur, paumes lumineuses
      for(const sg of [-1,1]){ L(sg*13,-8,sg*23,2,6.2,DRK); L(sg*23,2,sg*27,13,5.4,DRK); L(sg*13,-8,sg*23,2,5,RED); L(sg*23,2,sg*27,13,4.2,RED); L(sg*12.4,-9,sg*22.4,1,1.3,[255,120,96],.8); L(sg*22.4,3,sg*26.2,12,1.1,[255,120,96],.7); D(sg*23,2,3.1,GLD,.9); D(sg*27.6,14.6,3,GLD); G(sg*28,16,5,CYN,1); D(sg*28,16,1.8,[235,252,255],1,true); }
      // jambes jointes + bottes
      poly(b,Q([-8,7,8,7,6.8,22,.5,22,-.5,22,-6.8,22]),(px,py)=>mix([214,40,34],DRK,clamp((py-Y)/(22*s)*.6+Math.abs(px-X)/(10*s)*.5,0,1)));
      L(0,9,0,22,.9,DRK,.8);
      poly(b,Q([-7.6,19,-.6,19,-.6,26,-8,26]),GLD); poly(b,Q([.6,19,7.6,19,8,26,.6,26]),GLD);
      // torse
      poly(b,Q([-13,-9,-6,-11,6,-11,13,-9,10,0,7,8,-7,8,-10,0]),(px,py)=>mix([232,56,44],[120,12,16],clamp((py-Y)/(20*s)+.4+Math.abs(px-X)/(40*s),0,1)));
      poly(b,Q([-9,8,9,8,7,12,-7,12]),GLD);
      poly(b,Q([-9,-6,-3,-8,3,-8,9,-6,6,2,-6,2]),GLD,.95);
      D(0,-3,3.4,[18,24,36]); D(0,-3,2.4,CYN,1,true); D(0,-3,1.2,[240,255,255],1,true); G(0,-3,6,[120,225,255],.8);
      // epaules
      for(const sg of [-1,1]){ D(sg*14,-8.6,5.4,RED); polyline(b,[...T(sg*14-5,-8.6),...T(sg*14,-14),...T(sg*14+5,-8.6)],1.2*s,GLD,.9); }
      // casque : coque, plaque faciale doree, yeux
      ellipse(b,...T(0,-19),7.4*s,8.2*s,RED);
      poly(b,Q([-5.6,-22,5.6,-22,5.8,-16,3.6,-12,-3.6,-12,-5.8,-16]),(px,py)=>mix([250,204,80],[170,112,20],clamp((py-Y+22*s)/(10*s),0,1)));
      poly(b,Q([-4.6,-19.4,-1,-18.4,-1,-17,-4.8,-17.6]),[220,248,255]); poly(b,Q([4.6,-19.4,1,-18.4,1,-17,4.8,-17.6]),[220,248,255]);
      G(-3,-18,2.6,[150,230,255],.9); G(3,-18,2.6,[150,230,255],.9);
      L(0,-22,0,-12.4,.7,[110,66,10],.7);
      L(-3,-14,3,-14,.7,[110,66,10],.7);
    }
    P('ironflight','Vol de nuit','MARVEL',
      "Iron Man de face fend le ciel nocturne au-dessus d'une ville : casque, réacteur, paumes lumineuses et bottes qui crachent la flamme, sur deux plans de gratte-ciel en parallaxe.",
      'Vol + flammes + traînée + parallaxe',C,
      [['#be1618','Armure'],['#bfe6ff','Propulseurs'],['#ffd064','Fenêtres']],
      function(b,t){
        const p=t%C, ph=p/C*TAU;
        vgrad(b,[2,4,16],[28,22,48]);
        for(let k=0;k<110;k++){ const tw=.35+.65*Math.abs(Math.sin(ph*(1+k%3)+k)); addPx(b,rnd(k,40)*W,rnd(k,41)*34,200*tw,210*tw,255*tw,.8); }
        disc(b,W-34,12,6,[225,225,205],.8); disc(b,W-32,11,5,[26,24,48],.5);
        ville(b,L2,p/C*W*1,[10,10,26],.9,5);
        ville(b,L1,p/C*W*2,[4,4,12],1,9);
        const X=128+84*Math.sin(ph), Y=33+1.6*Math.sin(ph*2+1), th=.14*Math.cos(ph);
        for(let q=1;q<22;q++){ const pp=ph-q*.07, f=Math.pow(.86,q); glow(b,128+84*Math.sin(pp),Y+24+3*Math.sin(pp*2+1),3.4*f+.6,[255,170,80],.5*f); }
        iron(b,X,Y,1,th,Math.abs(Math.cos(ph)),p);
        bloom(b,.35,2,110);
      });
  }
})();

/* ═════ SUPER-HEROS & DEADPOOL — 19 animations ═════
   Realise par domo-lab31 - Kenny3231
   Fan-art stylise en formes vectorielles : studio rouge, orage de Thor,
   toile, bouclier, gant de l'infini, bat-signal... et le masque de Deadpool. */
(()=>{
  /* Port 256x64 : la scene 128x64 est composee au centre (DX), les fonds et
     les lueurs occupent toute la largeur SW ; W vaut 128 a l'interieur. */
  const SW=W, OX=(SW-128)/2; let DX=0;
  const P0=P, line0=line, polyline0=polyline, poly0=poly, disc0=disc, ring0=ring, arc0=arc, glow0=glow, star0=star, ellipse0=ellipse, rect0=rect, rrect0=rrect, vtext0=vtext, text30=text3, text70=text7, sprite0=sprite, setPx0=setPx, addPx0=addPx, fill0=fill;
  ((W)=>{
  const sh=c=>typeof c==='function'?(x,y)=>c(x-DX,y):c;
  const shp=p=>p.map((v,i)=>i%2?v:v+DX);
  const sho=o=>o&&(o.x0!=null||o.x1!=null)?Object.assign({},o,{x0:o.x0==null?o.x0:o.x0+DX,x1:o.x1==null?o.x1:o.x1+DX}):o;
  const line=(b,x0,y0,x1,y1,...r)=>line0(b,x0+DX,y0,x1+DX,y1,...r);
  const polyline=(b,p,...r)=>polyline0(b,shp(p),...r);
  const poly=(b,p,c,...r)=>poly0(b,shp(p),sh(c),...r);
  const disc=(b,x,y,r,c,...q)=>disc0(b,x+DX,y,r,sh(c),...q);
  const ring=(b,x,...r)=>ring0(b,x+DX,...r);
  const arc=(b,x,...r)=>arc0(b,x+DX,...r);
  const glow=(b,x,...r)=>glow0(b,x+DX,...r);
  const star=(b,x,...r)=>star0(b,x+DX,...r);
  const ellipse=(b,x,y,rx,ry,c,...r)=>ellipse0(b,x+DX,y,rx,ry,sh(c),...r);
  const rect=(b,x,y,w,h,c,...r)=>rect0(b,x+DX,y,w,h,sh(c),...r);
  const rrect=(b,x,y,w,h,r,c,...q)=>rrect0(b,x+DX,y,w,h,r,sh(c),...q);
  const vtext=(b,s,x,y,z,c,o)=>vtext0(b,s,x+DX,y,z,sh(c),sho(o));
  const text3=(b,s,x,y,c,o)=>text30(b,s,x+DX,y,sh(c),sho(o));
  const text7=(b,s,x,y,c,o)=>text70(b,s,x+DX,y,sh(c),sho(o));
  const sprite=(b,rows,x,y,...r)=>sprite0(b,rows,x+DX,y,...r);
  const setPx=(b,x,...r)=>setPx0(b,x+DX,...r);
  const addPx=(b,x,...r)=>addPx0(b,x+DX,...r);
  const fill=(b,fn)=>fill0(b,(x,y)=>fn(x-DX,y));
  const side=(b,s,x,y,z,c,th)=>{ vtext(b,s,x+1,y+1,z,[0,0,0],{th:th||z*.2,a:.6}); vtext(b,s,x,y,z,c,{th:th||z*.2}); };
  const P=(id,n,tag,desc,fx,C,cols,render,extra)=>P0(id,n,tag,desc,fx,C,cols,function(b,t,...r){ DX=OX; return render.call(this,b,t,...r); },extra);

  const mir=h=>{ const r=[]; for(const q of h) r.push(q[0],q[1]); for(let i=h.length-1;i>=0;i--) r.push(-h[i][0],h[i][1]); return r; };
  const tf=(pts,cx,cy,s)=>{ const r=new Array(pts.length); for(let i=0;i<pts.length;i+=2){ r[i]=cx+pts[i]*s; r[i+1]=cy+pts[i+1]*s; } return r; };
  const bg2=(b,cx,cy,r,c0,c1)=>fill(b,(x,y)=>mix(c0,c1,clamp(Math.hypot((x-cx)*.7,y-cy)/r,0,1)));
  const CACHE={};
  const bgc=(b,key,cx,cy,r,c0,c1,k=.7)=>{ if(!CACHE[key]){ const a=newBuf(); fill0(a,(x,y)=>mix(c0,c1,clamp(Math.hypot((x-cx)*k,y-cy)/r,0,1))); CACHE[key]=a; } b.set(CACHE[key]); };
  /* rayons de lumiere en un passage par pixel (additif) : n rayons, demi-largeur angulaire hw */
  const rays=(b,cx,cy,n,rot,hw,col,a)=>{ const st=TAU/n;
    for(let y=0;y<H;y++) for(let x=0;x<SW;x++){ const dx=x-cx, dy=y-cy, d=Math.hypot(dx,dy); if(d<2) continue;
      let m=(((Math.atan2(dy,dx)-rot)%st)+st)%st; m=Math.min(m,st-m);
      const k=clamp((hw-m)*d+.5,0,1)*a; if(k>0){ const i=(y*SW+x)*3; b[i]+=col[0]*k; b[i+1]+=col[1]*k; b[i+2]+=col[2]*k; } } };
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
    polyline(b,T(DP_SHELL.concat(DP_SHELL.slice(0,2))),Math.max(.9,1.1*s),[30,0,4],.9*a);
    for(const sg of [-1,1]) line(b,cx+sg*8*s,Y(5),cx+sg*17*s,Y(12),Math.max(.7,.8*s),[110,8,14],.5*a);
  }

  /* ── Poing de Hulk : de face, quatre phalanges, pouce en travers, avant-bras ── */
  function poing(b,x,y,s,a){
    a=a==null?1:a;
    const g=(px,py)=>{ const l=clamp(1-(py-(y-18*s))/(44*s)+(px-x)/(120*s),0,1); return [26+34*l,92+84*l,20+26*l]; };
    const DK=[6,34,6], LT=[190,255,150];
    poly(b,[x-15*s,y+10*s,x+15*s,y+10*s,x+21*s,y+60*s,x-21*s,y+60*s],g,a);               // avant-bras
    line(b,x-4*s,y+24*s,x-6*s,y+50*s,Math.max(.9,1.2*s),DK,.5*a);
    rrect(b,x-23*s,y-15*s,46*s,26*s,9*s,g,a);                                              // paume / dos de la main
    for(let k=0;k<4;k++){ const fx=x-22*s+k*11.4*s;
      rrect(b,fx,y-7*s,11.6*s,29*s,5.4*s,DK,a); rrect(b,fx+1.2*s,y-5.8*s,9.2*s,26.6*s,4.4*s,g,a);   // doigt replie
      line(b,fx+2*s,y+4*s,fx+9.6*s,y+4*s,Math.max(1,1.3*s),DK,.95*a);                      // plis des phalanges
      line(b,fx+2*s,y+12*s,fx+9.6*s,y+12*s,Math.max(1,1.3*s),DK,.95*a);
      disc(b,fx+5.8*s,y-2*s,2.4*s,LT,.3*a,true);                                         // reflet de phalange
  }
    line(b,x-21*s,y+1*s,x-5*s,y+14*s,11*s,DK,a); line(b,x-21*s,y+1*s,x-5*s,y+14*s,8.6*s,[62,150,44],a);   // pouce en travers
    line(b,x-19*s,y-.5*s,x-8*s,y+8*s,2*s,LT,.35*a,true);
  }

  /* ── Eclair deterministe : zigzag de (x0,y0) a (x1,y1), graine sd ── */
  function eclair(b,x0,y0,x1,y1,sd,w,col,a,branches){
    const n=9, pts=[x0,y0];
    for(let i=1;i<n;i++){ const k=i/n, jx=(rnd(sd,i)-.5)*16*Math.sin(k*Math.PI)*1.4, jy=0; pts.push(lerp(x0,x1,k)+jx,lerp(y0,y1,k)+jy); }
    pts.push(x1,y1);
    polyline(b,pts,w*3,col,.3*a,true); polyline(b,pts,w,[255,255,255],a,true);
    if(branches) for(let k=0;k<3;k++){ const i=2+Math.floor(rnd(sd,50+k)*7)*1, bx=pts[i*2], by=pts[i*2+1]; const dir=rnd(sd,60+k)<.5?-1:1; eclair(b,bx,by,bx+dir*(14+rnd(sd,70+k)*16),by+10+rnd(sd,80+k)*14,sd+7+k,w*.7,col,a*.7,false); }
  }

  /* 1 ── Marvel ── */
  {
    const C=6;
    const PAL=[[200,24,30],[190,190,200],[20,20,28],[210,150,30],[50,90,180],[210,100,50]];
    P('marvel','Marvel','STUDIOS INTRO',
      "Reprise de l'intro Marvel Studios : un déluge de pages de BD défile en colonnes sur le rouge signature, puis le logo se fige en blanc et un reflet spéculaire le traverse.",
      'Colonnes de vignettes + logo + spéculaire',C,
      [['#ec1d24','Rouge Marvel'],['#ffffff','Logo'],['#ff9c9c','Reflet']],
      function(b,t){
        DX=0;
        const p=t%C;
        clear(b,84,8,12);
        const lg=clamp((p-1.2)/1.2,0,1), fade=p>5.2?clamp(1-(p-5.2)/.7,0,1):1, L=easeOut(lg)*fade;
        const sc=p/C*16, TA=smooth(.6,1.4,p)*(1-smooth(C-.7,C,p));
        for(let c=0;c<SW/8;c++){
          const x0=c*8, hh=13+(c%3)*5, st=hh+3, fr=sc*(1+(c%3)*0)-Math.floor(sc);
          for(let k=-1;k<Math.ceil(H/st)+2;k++){
            const y=k*st-fr*st, col=mix(PAL[Math.floor(rnd(c*13+(((k+Math.floor(sc))%16+16)%16),5)*PAL.length)],[170,24,34],.6);
            rect(b,x0+.5,y,7,hh,col,.42*(1-.72*L)*TA);
            rect(b,x0+.5,y,7,1,[200,200,210],.25*(1-.72*L)*TA);
          }
        }
        const T='MARVEL', S=34, w=vtextW(T,S,{sp:1.2});
        if(lg>0){
          rect(b,SW/2-w/2-7,32-S/2-5,w+14,S+10,[170,18,26],clamp(lg*1.5,0,1)*fade);
          rect(b,SW/2-w/2-7,32-S/2-5,w+14,1.4,[215,215,220],.7*lg*fade); rect(b,SW/2-w/2-7,32+S/2+3.6,w+14,1.4,[215,215,220],.7*lg*fade);
          const sw=p>3.2&&p<4.8?(p-3.2)/1.6*(w+60)-30:-99;
          const col=px=>{ const d=px-(SW/2-w/2)-sw; const g=Math.exp(-d*d/90); return [225,225,230]; };
          vtext(b,T,SW/2-w/2,32-S/2,S,col,{th:S*.2,sp:1.2,a:clamp(lg*2,0,1)*fade});
          if(sw>-90){ const gl=(x,y)=>[255,255,255]; vtext(b,T,SW/2-w/2,32-S/2,S,[255,200,200],{th:S*.2,sp:1.2,a:.0}); for(let i=0;i<1;i++) line(b,SW/2-w/2+sw,32-S/2-4,SW/2-w/2+sw-14,32+S/2+4,3,[255,255,255],.18*fade,true); }
        }
        if(p>5.4) voile(b,1);
        bloom(b,.25,2,150);
      });
  }

  /* 2 ── Foudre ── */
  {
    const C=6;
    const NUA=Array.from({length:28},(_,i)=>({x:rnd(i,1)*(SW+30)-10,y:rnd(i,2)*26-4,r:14+rnd(i,3)*18,v:1+Math.floor(rnd(i,4)*2)}));
    function marteau(b,cx,cy,rot,s,g){
      const c=Math.cos(rot), sn=Math.sin(rot);
      const T=(x,y)=>[cx+(x*c-y*sn)*s, cy+(x*sn+y*c)*s];
      const Q=pts=>{ const r=[]; for(let i=0;i<pts.length;i+=2){ const q=T(pts[i],pts[i+1]); r.push(q[0],q[1]); } return r; };
      const ly=(px,py)=>(-(px-cx)*sn+(py-cy)*c)/s;                       // y local : degrade perpendiculaire au manche
      glow(b,cx,cy,22*s,[110,160,255],.45*g);
      // manche en cuir, bague, pommeau et sangle
      poly(b,Q([-3.4,10,3.4,10,3.4,40,-3.4,40]),(px,py)=>mix([128,88,48],[60,38,20],clamp(((px-cx)*c+(py-cy)*sn)/s/7+.5,0,1)));
      for(let y=14;y<38;y+=3.6){ const a=T(-3.4,y),b2=T(3.4,y+2.4); line(b,a[0],a[1],b2[0],b2[1],.9,[40,26,12],.85); }
      poly(b,Q([-5.5,10,5.5,10,5.5,13.5,-5.5,13.5]),[88,98,116]);
      poly(b,Q([-4.6,39,4.6,39,4.6,43,-4.6,43]),[170,180,198]);
      const sa=T(0,45.5); ring(b,sa[0],sa[1],2.6*s,.7,[200,206,220],.9);
      // tete : coque biseautee, face claire, reflet haut
      const OUT=[-22,-11,22,-11,25,-7,25,7,22,11,-22,11,-25,7,-25,-7];
      poly(b,Q(OUT),(px,py)=>mix([60,70,90],[150,162,182],clamp((ly(px,py)+11)/22,0,1)*.5+.1));
      poly(b,Q([-19,-8,19,-8,21,-5,21,5,19,8,-19,8,-21,5,-21,-5]),(px,py)=>{ const v=clamp((ly(px,py)+8)/16,0,1); return mix([226,234,246],[104,116,138],v); });
      poly(b,Q([-18,-7.6,18,-7.6,17,-5,-17,-5]),[250,252,255],.7);
      polyline(b,Q(OUT.concat(OUT.slice(0,2))),.9,[34,42,58],.9);
      for(const sg of [-1,1]){ const a=T(sg*22.5,-6.5),b2=T(sg*22.5,6.5); line(b,a[0],a[1],b2[0],b2[1],1.2,[44,54,72],.9); }
      // gravures : double filet et runes
      for(const yy of [-2.2,2.2]){ const a=T(-14,yy),b2=T(14,yy); line(b,a[0],a[1],b2[0],b2[1],.8,[62,74,96],.85); }
      for(let x=-11;x<=11;x+=5.5){ const a=T(x,-4.4),b2=T(x+1.4,-2.8); line(b,a[0],a[1],b2[0],b2[1],.8,[62,74,96],.8); }
      for(const sg of [-1,1]){ const c2=T(sg*14,0); disc(b,c2[0],c2[1],1.7*s,[70,200,255],.85*g,true); glow(b,c2[0],c2[1],4*s,[70,200,255],.6*g); }
    }
    P('thor','Foudre','MARVEL',
      "Un orage gronde sur trois plans de nuages : Mjolnir levé, tête biseautée et manche sanglé, attire les éclairs ramifiés ; les runes s'embrasent, les arcs électriques crépitent autour du marteau.",
      'Orage + éclairs ramifiés + marteau + flash',C,
      [['#ffffff','Éclair'],['#9ec9ff','Halo'],['#161a28','Nuages']],
      function(b,t){
        DX=0;
        const p=t%C, f25=Math.floor(p*25+1e-4);
        const strike=(p>=1.4&&p<1.9)||(p>=3&&p<3.4)||(p>=4.3&&p<5);
        const g=strike?1:.15+.1*Math.sin(p/C*TAU*4);
        vgrad(b,[8,10,22],[24,28,46]);
        const S1=strike?1:0;
        for(const n of NUA){ const x=((n.x-p/C*n.v*(SW+30))%(SW+30)+(SW+30))%(SW+30)-10; ellipse(b,x,n.y+4,n.r*1.3,n.r*.5,[20+30*S1,22+30*S1,38+34*S1],.9); ellipse(b,x+n.r*.3,n.y,n.r*.8,n.r*.4,[28+40*S1,32+40*S1,52+44*S1],.7); }
        // pluie
        for(let k=0;k<80;k++){ const x=rnd(k,9)*SW-6, y=((rnd(k,10)*64+p/C*64*(5+k%3))%72)-4; line(b,x,y,x-2,y+5,.6,[120,150,210],.35); }
        const MX=156, MY=24.5, HR=-.7, HS=.8;
        if(strike){ const slot=Math.floor(p*12); eclair(b,MX-30+rnd(slot,3)*60,0,MX-8,MY-10,slot*3+1,1.8,[150,190,255],1,true); for(const fx of [SW*.12,SW*.88]) if(rnd(slot,fx|0)<.8) eclair(b,fx+(rnd(slot,9)-.5)*40,0,fx,58,slot*5+(fx|0),1.3,[150,190,255],.85,true); }
        { const a=.7+.3*g; vtext(b,'THOR',22,16,18,[190,205,235],{th:3,a}); text7(b,'TONNERRE',22,42,[120,150,210],{a}); }
        marteau(b,MX,MY,HR,HS,g);
        if(strike) for(let k=0;k<6;k++){ const a=rnd(f25,k)*TAU, r=14+rnd(f25,k+20)*26; eclair(b,MX,MY,MX+Math.cos(a)*r*1.5,MY+Math.sin(a)*r*.7,f25*5+k,.9,[130,190,255],.8,false); }
        rect(b,0,60,SW,4,[6,8,16]);
        if(strike) flash(b,.07+.05*rnd(f25,7),[180,200,255]);
        if(p>=1.4&&p<1.55||p>=3&&p<3.12||p>=4.3&&p<4.45) flash(b,.14,[200,215,255]);
        bloom(b,.35,2,120);
      });
  }

  /* 3 ── Toile ── */
  {
    const C=6, NS=9, RL=124;
    const rayon=i=>{ const a=i/(NS-1)*Math.PI/2; return [Math.cos(a),Math.sin(a)]; };
    function toile(b,ox,sg,wk,fade){
      const col=[225,228,240];
      for(let i=0;i<NS;i++){ const [c,s]=rayon(i), k=clamp(wk*NS*1.2-i*.5,0,1)*fade; if(k>0) line(b,ox,0,ox+sg*c*RL*k,s*RL*k,1,col,.85*k); }
      for(let r=1;r<=9;r++){ const rr=r*13.5, k=clamp(wk*10-r*.55,0,1)*fade; if(k<=0) continue;
        for(let i=0;i<NS-1;i++){ const [c0,s0]=rayon(i), [c1,s1]=rayon(i+1); const mx=(c0+c1)/2*rr*.9, my=(s0+s1)/2*rr*.9;
          const kk=clamp(k*3-i*.3,0,1); if(kk<=0) continue;
          line(b,ox+sg*c0*rr,s0*rr,ox+sg*mx,my,.8,col,.7*kk); line(b,ox+sg*mx,my,ox+sg*c1*rr,s1*rr,.8,col,.7*kk); } }
    }
    P('spidey','Toile','MARVEL',
      "Deux toiles se tissent rayon par rayon depuis les coins haut de la dalle, leurs fils se creusent entre les rayons, puis l'araignée rouge descend de son fil au centre et se pose dans un halo.",
      'Toiles procédurales + araignée + fil',C,
      [['#e8e8f0','Fils'],['#d40000','Araignée'],['#0b1020','Fond']],
      function(b,t){
        DX=0;
        const p=t%C;
        fill(b,(x,y)=>mix([22,10,26],[4,5,12],clamp(Math.hypot((x-SW/2)*.5,y-30)/90,0,1)));
        const wk=easeOut(clamp(p/3.2,0,1)), fade=p>5.2?clamp(1-(p-5.2)/.7,0,1):1;
        toile(b,0,1,wk,fade); toile(b,SW,-1,wk,fade);
        const dr=easeOut(clamp((p-.3)/1.6,0,1))*(1-easeIn(clamp((p-5.1)/.8,0,1))), sx=SW/2, k=1.7, sy=lerp(-34,29,dr)+Math.sin(p/C*TAU*2)*1.5*dr;
        if(dr>.005){
          line(b,sx,0,sx,sy,.8,[220,224,240],.85*fade);
          glow(b,sx,sy,22,[210,10,10],.5*dr*fade);
          const R=[210,12,16], D=[34,3,8];
          const leg=(sg,kk,y0,y1,ex,ey,w,col)=>polyline(b,[sx+sg*3*k,sy+y0*k,sx+sg*(8+kk*1.6)*k,sy+(y1-3)*k,sx+sg*ex*k,sy+ey*k],w,col,fade);
          for(const pass of [0,1]) for(const sg of [-1,1]){ const w=pass?1.5*k*.8:1.5*k*.8+1.6, col=pass?R:D;
            leg(sg,0,-3,-8,15,-13,w,col); leg(sg,1,-1,-3,19,-3,w,col); leg(sg,2,1,1,19,10,w,col); leg(sg,3,3,6,14,19,w,col); }
          ellipse(b,sx,sy+3*k,5.2*k+.9,7.6*k+.9,D,fade); ellipse(b,sx,sy-5*k,3.4*k+.9,3.4*k+.9,D,fade);
          ellipse(b,sx,sy+3*k,5.2*k,7.6*k,R,fade); ellipse(b,sx,sy-5*k,3.4*k,3.4*k,R,fade);
          poly(b,[sx,sy-1*k,sx-3*k,sy+3*k,sx,sy+8*k,sx+3*k,sy+3*k],[40,6,10],.6*fade);
          for(const sg of [-1,1]){ disc(b,sx+sg*1.5*k,sy-6*k,1.2*k,[255,255,255],fade,true); disc(b,sx+sg*3*k,sy-4.4*k,.7*k,[255,255,255],.8*fade,true); }
          for(const [dx,kk] of [[-80,1],[80,2]]){ const yy=lerp(0,26+kk*3,dr); line(b,sx+dx,0,sx+dx,yy,.6,[210,214,230],.6*fade); disc(b,sx+dx,yy+2,2.4,[120,140,200],.8*fade); }
        }
        bloom(b,.25,2,150);
      });
  }

  /* 4 ── Bouclier ── */
  {
    const C=6;
    P('shield','Bouclier','HEROS',
      "Le bouclier étoilé en métal brossé occupe la gauche, rayons de lumière sur toute la dalle ; à droite « CAPTAIN AMERICA » en grandes lettres au-dessus d'une bande rouge et blanche.",
      'Bouclier métallique + rayons + titre',C,
      [['#d40000','Rouge'],['#0b4ea2','Bleu'],['#ffffff','Étoile']],
      function(b,t){ DX=0;
        const p=t%C, rot=p/C*TAU, br=1+.04*Math.sin(p/C*TAU*2), R0=30*br;
        bgc(b,'shield',64,32,150,[28,34,60],[6,8,18]);
        rays(b,64,32,28,rot*.25,.06,[60,76,130],.14);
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
        const gx=64+Math.cos(rot-.9)*R0*.6, gy=32+Math.sin(rot-.9)*R0*.6; glow(b,gx,gy,6,[255,255,255],.35);
        DX=0;
        side(b,'CAPTAIN',142,5,16,[230,50,50]); side(b,'AMERICA',142,25,16,[245,245,250]);
        for(let i=0;i<12;i++) rect(b,142+i*9,45,9,3,i%2?[245,245,250]:[210,30,40]); rect(b,142,45,34,3,[30,70,160]);
        text7(b,'LE PREMIER VENGEUR',142,53,[190,200,230]);
        bloom(b,.3,2,130);
      });
  }

  /* 5 ── Smash ── */
  {
    const C=5;
    const FISS=Array.from({length:16},(_,i)=>{ const a=i/16*TAU+rnd(i,3)*.5; const pts=[]; let r=0; for(let k=0;k<7;k++){ r+=8+rnd(i,k+10)*10; const aa=a+(rnd(i,k+20)-.5)*.4; pts.push([Math.cos(aa)*r*3.4,Math.sin(aa)*r]); } return pts; });
    P('hulk','Smash','HEROS',
      "Le poing vert fonce sur le spectateur : secousse, le sol se fissure sur toute la largeur, éclats et onde de choc ; « SMASH! » jaillit à gauche en lettres vertes.",
      'Poing de face + fissures + éclats + secousse',C,
      [['#3ad12a','Vert Hulk'],['#b6ff9c','Impact'],['#0a1a08','Sol']],
      function(b,t){
        DX=0;
        const p=t%C, f25=Math.floor(p*25+1e-4);
        const q=clamp((p-.7)/.48,0,1);
        const hit=p>=1.18, hq=hit?(p-1.18):0;
        const shake=hit&&hq<.7?(1-hq/.7):0;
        const ox=(rnd(f25,1)-.5)*6*shake, oy=(rnd(f25,2)-.5)*6*shake;
        vgrad(b,[12,26,12],[4,10,4]);
        for(let x=0;x<SW;x+=16) line(b,x+ox,0,x+ox,H,.5,[18,40,16],.6);
        const FX=170, cx=FX+ox, cy=52+oy;
        const out=p>3.6?easeIn((p-3.6)/.9):0;
        const gk=hit?clamp(hq/.5,0,1):0, fd=p>3.8?1-clamp((p-3.8)/1.1,0,1):1;
        if(gk>0) for(const f of FISS){ let px=cx, py=cy; for(let k=0;k<f.length;k++){ const kk=clamp(gk*f.length-k,0,1); if(kk<=0) break; const pr=k?f[k-1]:[0,0]; const nx=cx+lerp(pr[0],f[k][0],kk), ny=cy+lerp(pr[1],f[k][1],kk); const w=3.4-k*.35; line(b,px,py,nx,ny,w+1.2,[2,6,2],fd); line(b,px,py,nx,ny,w*.45,[150,255,120],.7*fd,true); px=nx; py=ny; } }
        if(hit){ ring(b,cx,cy,hq*130,2.4,[190,255,160],Math.max(0,1-hq*1.2),true); ring(b,cx,cy,hq*85,1.4,[110,230,90],Math.max(0,1-hq*1.5),true); disc(b,cx,cy,Math.max(0,16-hq*34),[200,240,170],1,true);
          for(let k=0;k<40;k++){ const a=rnd(k,5)*TAU, sp=26+rnd(k,6)*60, x=cx+Math.cos(a)*sp*hq*3.4, y=cy+Math.sin(a)*sp*hq*.8+hq*hq*40*rnd(k,8); const r=2+rnd(k,9)*3; if(hq<1.8) poly(b,[x-r,y,x,y-r,x+r,y,x,y+r*.8],[70+60*rnd(k,2),110,60],Math.max(0,1-hq/1.8)); }
          flash(b,Math.max(0,.2-hq),[190,255,170]); }
        // poing : grossit vers la camera, puis se retire
        const fs=lerp(.45,1.2,easeIn(q))*(1-out*.6), fy=lerp(26,25,q)+out*8;
        if(p<4.6) poing(b,FX+ox,fy+oy,fs,1-out);
        glow(b,FX+ox,fy+oy+6,22*fs,[90,255,70],.18*(1-out));
        // texte a gauche du poing, jamais dessus
        if(hit&&hq>.12&&p<4.3){ const s=18*easeOut((hq-.12)/.2)+Math.sin(hq*40)*.4*Math.max(0,1-hq*3), w=vtextW('SMASH!',s);
          const a=p>3.6?1-clamp((p-3.6)/.7,0,1):1, tx=76-w/2+ox, ty=23+oy;
          vtext(b,'SMASH!',tx,ty,s,[20,70,16],{th:s*.5,a:.7*a});
          vtext(b,'SMASH!',tx,ty,s,[150,255,100],{th:s*.28,a:a});
          vtext(b,'SMASH!',tx,ty,s,[240,255,220],{th:s*.1,a:a}); }
        bloom(b,.25,2,170);
      });
  }

  /* 6 ── Pierres d'infinité ── */
  {
    const C=8;
    const PIERRES=[[170,60,255],[60,140,255],[255,40,40],[255,140,20],[40,230,90],[255,220,40]];
    const POS=[[0,8],[1,14],[2,17],[3,14],[4,9],[5,-1]];       // sert d'index seulement
    const PX=[[-23,-15],[-8,-21],[8,-21],[23,-15],[-30,6],[0,-2]];
    P('infinity','Pierres d\'infinité','HEROS',
      "Le gantelet doré s'illumine : les six Pierres s'allument une à une, chacune dans sa couleur et son halo, puis le claquement de doigts blanchit tout et les éclats s'éparpillent.",
      'Gantelet + six pierres + claquement',C,
      [['#8a2be2','Pierre'],['#ff8c00','Orange'],['#ffffff','Éclair']],
      function(b,t){ DX=0;
        const p=t%C, cx=76, cy=53;
        bgc(b,'inf',cx,30,150,[24,14,30],[4,3,8]);
        const snap=p>=5.8, sq=snap?(p-5.8)/2.2:0;
        const G=(px,py)=>mix([222,184,92],[96,62,8],clamp((py-cy+30)/64*.9+(px-cx)/120+.1,0,1));
        const shake=snap&&sq<.12?(rnd(Math.floor(p*25+1e-4),1)-.5)*4:0;
        for(let i=0;i<4;i++){ const x=cx-24+i*16; rrect(b,x-6+shake,cy-42+(i===1||i===2?-4:0),12,30,5.5,G); for(const y of [-28,-20]) line(b,x-6+shake,cy+y,x+6+shake,cy+y,1,[110,70,10],.8); }
        rrect(b,cx-30+shake,cy-18,60,40,10,G);
        rrect(b,cx-30+shake,cy-18,60,40,10,[230,200,120],.5,false,1);
        line(b,cx-28+shake,cy-2,cx-47+shake,cy-11,12,[120,78,10]); line(b,cx-28+shake,cy-2,cx-47+shake,cy-11,9.6,[205,168,84]);  // pouce arrondi
        line(b,cx-30+shake,cy-4,cx-44+shake,cy-11,2,[235,215,150],.5);
        rrect(b,cx-26+shake,cy+22,52,12,3,(px,py)=>mix([215,176,88],[120,76,10],clamp((py-cy-22)/12,0,1)));
        for(let k=0;k<6;k++) line(b,cx-24+k*9.6+shake,cy+22,cx-24+k*9.6+shake,cy+34,.9,[110,70,10],.8);
        PIERRES.forEach((c,i)=>{
          const on=snap?1-clamp(sq*2.5,0,1):clamp((p-.6-i*.75)/.35,0,1);
          const [dx,dy]=PX[i], x=cx+dx+shake, y=cy+dy, r=i===5?5.5:4.4;
          disc(b,x,y,r+1.4,[60,40,10]);
          disc(b,x,y,r,[c[0]*.18+10,c[1]*.18+10,c[2]*.18+10]);
          if(on>0){ disc(b,x,y,r*(.6+.4*on),c,on,true); disc(b,x-.8,y-.9,r*.35,[255,255,255],on*.9,true); glow(b,x,y,r*2.6,c,.9*on*(.85+.15*Math.sin(p*9+i))); }
        });
        if(snap){ flash(b,Math.max(0,.1-sq*.4),[140,150,200]);
          PIERRES.forEach((c,i)=>{ const a=i/6*TAU+.4, r=sq*80; const x=cx+Math.cos(a)*r*3.2, y=34+Math.sin(a)*r*.8; for(let m=0;m<6;m++) disc(b,x-Math.cos(a)*m*3,y-Math.sin(a)*m*1.8,2.8-m*.35,c,Math.max(0,1-sq)*(1-m*.14),true); }); }
        side(b,'INFINITY',142,5,13,[255,215,120]);
        const NM=['ESPRIT','ESPACE','POUVOIR','TEMPS','REALITE','AME'];
        PIERRES.forEach((c,i)=>{ const on=snap?1-clamp(sq*2.5,0,1):clamp((p-.6-i*.75)/.35,0,1), col=i<3?0:1, row=i%3, x=142+col*56, y=25+row*11;
          disc(b,x+3,y+3.5,2.8,[40,30,50]); if(on>0){ disc(b,x+3,y+3.5,2.8,c,on,true); glow(b,x+3,y+3.5,6,c,.7*on); }
          text7(b,NM[i],x+10,y,on>.5?[255,240,210]:[110,100,120]); rect(b,x+10,y+9,40,1.6,[40,30,50]); rect(b,x+10,y+9,40*on,1.6,c); });
        bloom(b,.4,2,110);
      });
  }

  /* 7 ── Bat-signal ── */
  {
    const C=8;
    const VILLE=(()=>{ const r=[]; let x=0; while(x<SW){ const w=5+Math.floor(rnd(x,4)*8), h=6+Math.floor(rnd(x,5)*14); r.push([x,w,h]); x+=w; } return r; })();
    const CH=[[0,-.7,-3.4],[0,.8,-2],[0,1.6,-1.2]];
    const BAT=mir([[0,-5],[2,-7],[3,-5],[8,-6],[15,-3],[22,-2],[27,2],[21,2.6],[18,.6],[14,3.4],[10,1.4],[7,7],[4,3.6],[2,2.6],[0,4]]);
    P('batsignal','Bat-signal','HEROS',
      "Le projecteur du toit découpe un faisceau dans la nuit de Gotham et plaque la chauve-souris sur les nuages qui dérivent, au-dessus de la ville en silhouette.",
      'Faisceau + nuages en bruit + silhouette',C,
      [['#ffd400','Faisceau'],['#0d1018','Nuit'],['#ffffff','Halo']],
      function(b,t){
        DX=0;
        const p=t%C, CX=Math.round(SW*.66), CY2=24, RX=54, RY=31;
        vgrad(b,[4,6,14],[18,20,32]);
        // nuages (bruit en z periodique)
        for(let y=0;y<46;y+=2) for(let x=0;x<SW;x+=2){
          const n=fbm3(x*.045+Math.sin(p/C*TAU)*1.2,y*.08,p/C*2,2,2,5); const v=Math.max(0,n-.42)*1.6;
          if(v>0){ const w=(1-y/44); rect(b,x,y,2,2,[40*v*w+10,42*v*w+12,62*v*w+18],.9); }
        }
        // faisceau
        const lx=44, ly=60;
        poly(b,[lx-3,ly,lx+3,ly,CX+RX*.9,CY2-6,CX-RX*.2,CY2+RY*.9],(x,y)=>{ const d=clamp((ly-y)/(ly-CY2),0,1); return [255,230,110]; },.16,true);
        poly(b,[lx-2,ly,lx+2,ly,CX+RX*.7,CY2-2,CX-RX*.1,CY2+RY*.7],[255,236,140],.3,true);
        // projection sur les nuages
        const pulse=.85+.15*Math.sin(p/C*TAU*3);
        ellipse(b,CX,CY2,RX,RY,(x,y)=>{ const n=fbm3(x*.05+Math.sin(p/C*TAU)*1.2,y*.09,p/C*2,2,2,5); const l=.6+.7*n; return [255*l,225*l,110*l]; },.9*pulse,true);
        ellipse(b,CX,CY2,RX+6,RY+5,[255,220,100],.12,true);
        // chauve-souris
        const wing=1+.03*Math.sin(p/C*TAU*2);
        poly(b,tf(BAT,CX,CY2,1.85*wing),[8,8,10]);
        // toit + projecteur
        rect(b,0,60,90,4,[4,4,8]); ellipse(b,lx,59.5,6,3.4,[40,40,56]); ellipse(b,lx,58.6,4,1.6,[255,240,170]);
        glow(b,lx,58,10,[255,230,120],.8);
        for(const [x,w,h] of VILLE){ rect(b,x,H-h,w,h,[3,3,8]); if(x>90) for(let y=H-h+3;y<H-1;y+=4) if(rnd(x,y)<.3) rect(b,x+1.5,y,1.4,1.6,[250,200,90],.8); }
        bloom(b,.4,3,110);
      });
  }

  /* 8 ── Ecusson ── */
  {
    const C=6;
    const ECU=mir([[0,0],[24,0],[29,8],[22,44],[0,62]]);
    P('superman','Écusson','HEROS',
      "L'écusson rouge et jaune pulse dans son halo bleu à gauche, rayons sur toute la largeur ; « SUPER MAN » en grandes lettres à droite.",
      'Écusson + rayons + titre',C,
      [['#d40000','Rouge'],['#ffd400','Jaune'],['#0b4ea2','Bleu']],
      function(b,t){ DX=0;
        const p=t%C, pu=.85+.15*Math.sin(p/C*TAU*2), rot=p/C*TAU;
        bgc(b,'sup',64,32,140,[28,70,150],[4,10,34]);
        rays(b,64,32,26,rot*.5,.05,[110,170,255],.14);
        glow(b,64,32,28,[70,140,255],.7*pu);
        const s=.9*(1+.03*Math.sin(p/C*TAU*2));
        poly(b,tf(ECU,64,2+0,s),[255,212,0]);
        poly(b,tf(ECU,64,4.6,s*.89),(x,y)=>mix([230,36,30],[140,8,10],clamp((y-6)/50,0,1)));
        const S=30, w=vtextW('S',S);
        vtext(b,'S',64-w/2+1,14,S,[60,6,6],{th:S*.34,slant:.18,a:.6});
        vtext(b,'S',64-w/2,13,S,[255,222,40],{th:S*.3,slant:.18});
        vtext(b,'S',64-w/2,13,S,[255,248,190],{th:S*.1,slant:.18,a:.8});
        const sw=cyc(p,C,3)*200-40; for(const h of [1]) poly(b,[sw,0,sw+7,0,sw-14,64,sw-21,64],[255,255,255],.1,true);
        DX=0;
        side(b,'SUPER',142,6,18,[255,222,40]); side(b,'MAN',142,28,18,[235,50,40]);
        text7(b,'HOMME DE DEMAIN',142,51,[170,200,255]);
        bloom(b,.35,2,130);
      });
  }

  /* 9 ── Bolide écarlate ── */
  {
    const C=4;
    const ECL=[10,0,-4,17,4,17,-8,34,16,10,7,10,14,0];
    const RED=[224,30,30], DRK=[110,10,14], GLD=[255,205,40];
    /* coureur de profil : (x,y) = bassin, s = echelle, ph = phase de foulee, a = opacite */
    function coureur(b,x,y,s,ph,a,glowK){
      const sx=x+7*s, sy=y-14*s;                       // epaule
      const limb=(x0,y0,t1,l1,t2,l2,w,col)=>{ const kx=x0+Math.sin(t1)*l1*s, ky=y0+Math.cos(t1)*l1*s, fx=kx+Math.sin(t2)*l2*s, fy=ky+Math.cos(t2)*l2*s; line(b,x0,y0,kx,ky,w*s,col,a); line(b,kx,ky,fx,fy,w*s*.85,col,a); return [fx,fy]; };
      for(const sg of [1,-1]){                                     // bras arriere puis jambes
        const q=Math.sin(ph+(sg>0?0:Math.PI));
        limb(sx,sy+1*s,-.2+q*.9,8,-.2+q*.9+1.5-.4*q,8,5,DRK);
      }
      for(const sg of [-1,1]){
        const q=Math.sin(ph+(sg>0?0:Math.PI));
        const th=q*.95+.15, f=limb(x,y,th,12,th-.95+.55*q,12,6.6,sg>0?RED:DRK);
        disc(b,f[0],f[1],2.8*s,sg>0?GLD:[150,110,20],a);
      }
      line(b,x,y,sx,sy,10*s,RED,a); line(b,x-1*s,y-2*s,sx-1*s,sy+1*s,2*s,GLD,a*.9);   // torse + ceinture
      poly(b,tf(ECL,sx-2.6*s,sy+2.6*s,.28*s),GLD,a);                                    // eclair de poitrine
      disc(b,sx+3.4*s,sy-6*s,4.3*s,RED,a); line(b,sx+1*s,sy-9.5*s,sx-3*s,sy-13*s,1.6*s,GLD,a); line(b,sx+1*s,sy-6.5*s,sx-4.5*s,sy-9*s,1.6*s,GLD,a);  // capuche + ailettes
      line(b,sx+4*s,sy-6.5*s,sx+7*s,sy-6.2*s,1.3*s,[255,255,255],a);
      for(const sg of [1,0]){ const q=Math.sin(ph+(sg?0:Math.PI)); limb(sx,sy+1*s,-.2+q*.9,8,-.2+q*.9+1.5-.4*q,8,5,RED); }
      if(glowK) glow(b,x+4*s,y-8*s,16*s,[255,150,40],glowK*a);
    }
    P('speedster','Bolide écarlate','HEROS',
      "Un sprinter rouge en pleine foulée traverse la dalle plus vite que l'œil : capuche à ailettes, éclair doré sur la poitrine, images rémanentes derrière lui et grand éclair pulsant dans le fond.",
      'Coureur + rémanences + éclair de fond',C,
      [['#ff2b2b','Écarlate'],['#ffd400','Éclair'],['#1a0000','Fond']],
      function(b,t){
        DX=0;
        const p=t%C, f25=Math.floor(p*25+1e-4), u=p/C;
        vgrad(b,[24,2,4],[8,1,2]);
        const pu=.6+.4*Math.sin(u*TAU*2);
        glow(b,SW/2,32,50,[255,60,30],.35*pu);
        poly(b,tf(ECL,SW/2-26,6,3.4),[255,150,30],.14+.1*pu,true);                // grand eclair de fond
        for(let k=0;k<34;k++){ const y=4+k*1.7, sp=1+k%3, x=((u*sp*(SW+130)+rnd(k,1)*(SW+130))%(SW+130))-60; line(b,x-70,y,x,y,.9,[255,80,50],.28,true); }
        const hx=SW/2+34+Math.sin(u*TAU)*52, cy=33+Math.sin(u*TAU*3)*1.5, ph=u*TAU*8;
        line(b,0,cy-2,hx,cy-2,8,[255,50,40],.18,true); line(b,Math.max(0,hx-150),cy-2,hx,cy-2,3,[255,200,80],.45,true);
        for(let k=4;k>=1;k--) coureur(b,hx-k*19,cy,1.2,ph-k*.5,.25*(1-k/5),0);
        coureur(b,hx,cy,1.2,ph,1,.45);
        for(let k=0;k<6;k++){ const a=rnd(f25,k)*TAU; eclair(b,hx,cy-6,hx+Math.cos(a)*(14+rnd(f25,k+9)*18)-8,cy-6+Math.sin(a)*(10+rnd(f25,k+9)*10),f25*9+k,.8,[255,210,70],.8,false); }
        for(let k=0;k<18;k++){ const x=hx-14-rnd(k,3)*80, y=cy+22+rnd(k,4)*10; disc(b,x,y,1.2+rnd(k,5)*1.5,[220,180,130],.3*clamp(1-(hx-x)/95,0,1)); }
        bloom(b,.3,2,120);
      });
  }

  /* 10 ── Symbiote ── */
  {
    const C=7;
    const TEN=Array.from({length:64},(_,i)=>{ const e=i%4; const x0=e===0?rnd(i,1)*SW:e===1?-4:e===2?SW+4:rnd(i,2)*SW, y0=e===0?-4:e===1||e===2?rnd(i,3)*64:68; const d0=Math.hypot(SW/2-x0,32-y0); return {x0,y0,a:Math.atan2(32-y0,SW/2-x0)+(rnd(i,4)-.5)*1.1,len:d0*(.45+rnd(i,5)*.4)+20,ph:rnd(i,6)*TAU,d:rnd(i,7)*1.6,w:3+rnd(i,8)*4}; });
    const TEETH=Array.from({length:10},(_,i)=>i);
    P('venom','Symbiote','HEROS',
      "Le symbiote noir envahit la dalle en tentacules veinés de blanc sur fond violet ; deux yeux blancs en amande s'ouvrent au centre, la gueule dentée s'ouvre dessous, puis tout se retire.",
      'Tentacules + yeux + dents',C,
      [['#0a0a0c','Symbiote'],['#e8e8f0','Veines'],['#3a0050','Violet']],
      function(b,t){
        DX=0;
        const p=t%C;
        bg2(b,SW/2,32,150,[58,10,90],[10,2,22]);
        const grow=.42+.58*(p<3?easeInOut(p/3):p<5?1:1-easeInOut((p-5)/2));
        for(const tn of TEN){
          const g=clamp(grow*1.3-tn.d*.25,0,1); if(g<=0) continue;
          let x=tn.x0, y=tn.y0; const steps=12, L=tn.len*g;
          for(let k=0;k<steps;k++){ const u=k/steps, sg=L/steps;
            const a=tn.a+Math.sin(u*5+tn.ph+p/C*TAU)*.55; const nx=x+Math.cos(a)*sg, ny=y+Math.sin(a)*sg;
            const w=tn.w*(1-u*.85)*(.4+.6*g);
            line(b,x,y,nx,ny,w,[4,3,8],1);
            if(w>2.6&&(k&1)) line(b,x-w*.28,y-w*.28,nx-w*.28,ny-w*.28,.7,[210,200,230],.55);
            x=nx; y=ny; }
          disc(b,x,y,tn.w*.2,[4,3,8]);
        }
        DX=0;
        // masse centrale : tete large, yeux en amande, gueule dentee
        const e=clamp((grow-.55)/.35,0,1), cx=SW/2;
        if(e>0){
          ellipse(b,cx,29,48*e,27*e,[4,3,8],.96);
          const k=easeOut(e);
          for(const sg of [-1,1]){
            const eye=[[3,26],[27,12],[36,19],[11,32]].map(q=>[cx+sg*q[0],q[1]]).flat();
            poly(b,eye.map((v,i)=>i%2?32+(v-32)*k:v),[250,250,255],k);
            glow(b,cx+sg*20,23,10,[230,230,255],.4*k);
          }
          const op=clamp((grow-.8)/.2,0,1)*(.7+.3*Math.sin(p/C*TAU*5));
          if(op>0){ const mw=34, my=33;
            polyline(b,[cx-mw,my,cx-mw*.5,my-2+op*5,cx,my+op*8,cx+mw*.5,my-2+op*5,cx+mw,my],2.6,[240,240,250],op);
            polyline(b,[cx-mw+2,my+2,cx-mw*.5,my+7+op*10,cx,my+10+op*13,cx+mw*.5,my+7+op*10,cx+mw-2,my+2],2.6,[240,240,250],op);
            for(const i of TEETH){ const x=cx-mw+4+i*(2*mw-8)/9, sy=my+1+Math.abs(x-cx)*.04; line(b,x,sy+1,x+1,sy+4+op*8,1.6,[245,245,255],op*.9); } }
        }
        bloom(b,.25,2,150);
      });
  }

  /* 11 ── I am Groot ── */
  {
    const T='I AM GROOT', S=19, X0=72, TW=vtextW(T,S), C=8;
    const FEU=Array.from({length:44},(_,i)=>({x:rnd(i,1)*SW,y:rnd(i,2)*H,r:6+rnd(i,3)*9,a:rnd(i,4)*TAU,v:1+Math.floor(rnd(i,5)*3)}));
    function groot(b,cx,cy,sw,bl){
      const DK=[34,18,8], MD=[110,70,32];
      // epaules, cou
      poly(b,[cx-24,64,cx-18,50,cx+18,50,cx+24,64],DK); poly(b,[cx-21,64,cx-16,52,cx+16,52,cx+21,64],(px,py)=>mix([120,78,36],[70,42,18],clamp((px-cx)/40+.5,0,1)));
      // tete d'ecorce
      rrect(b,cx-19,cy-23,38,45,13,DK);
      rrect(b,cx-17.5,cy-21.5,35,42,12,(px,py)=>mix([188,128,64],[84,50,22],clamp((px-cx)/36+.5+(py-cy)/110,0,1)));
      for(let k=-2;k<=2;k++){ const x=cx+k*6.5; polyline(b,[x,cy-20,x+1.4,cy-10,x-1.2,cy,x+1,cy+10,x,cy+19],.9,DK,.55); }
      for(const [u,v,l] of [[-12,-14,6],[10,6,7],[-9,12,5],[13,-10,5]]) line(b,cx+u,cy+v,cx+u+l,cy+v+1.4,.9,DK,.7);
      // arcade sourciliere, yeux enfonces, nez, bouche
      poly(b,[cx-16,cy-10,cx-3,cy-8,cx-3,cy-5,cx-16,cy-7],DK); poly(b,[cx+16,cy-10,cx+3,cy-8,cx+3,cy-5,cx+16,cy-7],DK);
      for(const sg of [-1,1]){ const ex=cx+sg*9, ey=cy-2; ellipse(b,ex,ey,5.6,4.6*(1-bl),[22,10,4]); if(bl<.5){ ellipse(b,ex,ey,3.6,3.4,[70,36,12]); disc(b,ex-1,ey-1.2,1.3,[255,245,220]); } }
      poly(b,[cx-1.8,cy+2,cx+1.8,cy+2,cx+2.6,cy+8,cx-2.6,cy+8],[120,76,34]); line(b,cx,cy+2,cx,cy+8,.9,DK,.8);
      polyline(b,[cx-7,cy+13,cx-3,cy+15.5,cx+3,cy+15.5,cx+7,cy+13],1.5,[30,14,6]);
      // couronne de branches et feuilles
      for(const [dx,a0,l] of [[-9,-2.3,10],[0,-1.57,9],[9,-.85,10]]){ const ang=a0+.1*Math.sin(sw+dx), bx=cx+dx, by=cy-22, tx=bx+Math.cos(ang)*l*.5, ty=by+Math.sin(ang)*l*.8;
        line(b,bx,by,tx,ty,2.4,[96,60,26]);
        poly(b,[tx,ty,tx-3.4,ty-3.4,tx,ty-6,tx+3.4,ty-3.4],[72,172,62]); line(b,tx,ty,tx,ty-5.6,.7,[200,255,150],.7); }
    }
    P('groot','I am Groot','HEROS',
      "Le visage d'écorce de Groot (arcade sourcilière, yeux enfoncés, nez, sourire, couronne de branches) cligne à gauche ; « I AM GROOT » en lettres d'écorce veinées de nervures dorées reste entier à droite, sur un feuillage dense qui ondule, avec des lucioles de sève.",
      'Visage de Groot + texte écorce + feuillage + lucioles',C,
      [['#8b5a2b','Écorce'],['#4caf50','Feuilles'],['#0a1405','Fond']],
      function(b,t){
        DX=0;
        const p=t%C, ph=p/C;
        vgrad(b,[8,22,8],[3,10,5]);
        for(const f of FEU){ const x=f.x, y=f.y;
          poly(b,[x,y-f.r,x+f.r*.55,y,x,y+f.r,x-f.r*.55,y],mix([20,70,20],[60,160,60],rnd(f.r,3)),.8);
          line(b,x,y-f.r,x,y+f.r,.6,[10,40,12],.8); }
        rect(b,X0-8,0,SW-X0+8,H,[3,10,5],.55);
        const x=X0+(SW-X0-TW)/2+4, y=(H-S)/2;
        const bark=(px,py)=>{ const n=Math.sin(px*.5+py*.12+ph*TAU)*.5+.5; return mix([150,98,38],[244,184,86],n*(1-(py-y)/S*.5)); };
        vtext(b,T,x,y,S,[0,0,0],{th:S*.38,a:.5});
        vtext(b,T,x+1,y+1,S,[40,22,8],{th:S*.3});
        vtext(b,T,x,y,S,bark,{th:S*.25});
        const bl=fenetre(p,5.2,5.5,.1);
        groot(b,36,38,ph*TAU*2,clamp(bl,0,1));
        for(let k=0;k<40;k++){ const a=Math.sin(ph*TAU*(1+k%3)+k)*.5+.5, fx=(rnd(k,11)*SW+ p/C*SW*(k%2?1:-1)+SW)%SW, fy=rnd(k,12)*H+Math.sin(ph*TAU+k)*4; glow(b,fx,fy,2.4,[190,255,120],.8*a); }
        bloom(b,.25,2,150);
      });
  }

  /* 12 ── Wakanda ── */
  {
    const T='WAKANDA FOREVER', S=13, X0=70, TW=vtextW(T,S), C=6;
    P('wakanda','Wakanda','HEROS',
      "Un motif tribal de vibranium violet pulse en vagues sous le cri « WAKANDA FOREVER » qui défile en entier ; au centre, les bras croisés du salut brillent dans leur halo.",
      'Motif vibranium + salut + défilement',C,
      [['#8a2be2','Vibranium'],['#ffffff','Texte'],['#12001f','Fond']],
      function(b,t){
        DX=0;
        const p=t%C, ph=p/C*TAU;
        fill(b,(x,y)=>{ const u=((x+y)%16)<8?1:0, v=((x-y+SW/2)%16)<8?1:0; const d=Math.hypot(x-SW/2,y-32); const wave=.5+.5*Math.sin(d*.18-ph*2); const m=(u^v)?1:.0; return [10+60*wave*m,2+10*wave*m,26+90*wave*m]; });
        for(let x=-8;x<SW+8;x+=16) for(let y=-8;y<H+8;y+=16){ const f=.5+.5*Math.sin(Math.hypot(x-SW/2,y-32)*.12-ph*2); polyline(b,[x,y-6,x+6,y,x,y+6,x-6,y,x,y-6],.9,[170,100,255],.18+.3*f,true); }
        const x=X0+(SW-X0-TW)/2, y=(H-S)/2, o={x0:X0,x1:SW-1}, shn=cyc(p,C,3)*(TW+60)-30;
        rect(b,X0-4,y-5,SW-X0+4,S+10,[8,2,20],.65);
        vtext(b,T,x,y,S,[150,70,255],Object.assign({th:S*.4,a:.25,add:true},o));
        vtext(b,T,x,y,S,px=>mix([225,225,235],[255,255,255],Math.exp(-Math.pow(px-x-shn,2)/200)),Object.assign({th:S*.18},o));
        line(b,X0-4,y-5,SW,y-5,.8,[170,100,255],.7,true); line(b,X0-4,y+S+5,SW,y+S+5,.8,[170,100,255],.7,true);
        // emblème : bras croisés (poings fermés sur la poitrine)
        const k=.7+.3*Math.sin(ph*2), ex=36, ey=32;
        glow(b,ex,ey,26,[150,70,255],.7*k);
        disc(b,ex,ey,23,[16,4,36],.9); ring(b,ex,ey,23,1,[190,130,255],.9*k,true);
        const arm=(sg)=>{ const x0=ex-sg*16, y0=ey+13, x1=ex+sg*11, y1=ey-11;
          poly(b,[x0-5.4*sg,y0+7.4,x0+6.4*sg,y0-5,x1+3.4*sg,y1+6.4,x1-8*sg,y1-1.4],[56,22,110]);
          poly(b,[x0-4.2*sg,y0+6.2,x0+5.2*sg,y0-4.2,x1+2.4*sg,y1+5.4,x1-6.8*sg,y1-.6],[232,218,255]);
          line(b,x0+sg*2,y0-3,x1-sg*3,y1+1.6,1,[160,130,220],.7);
          rrect(b,x1-7,y1-8,14,13,4.6,[56,22,110]); rrect(b,x1-5.8,y1-6.8,11.6,10.6,3.8,[250,242,255]);
          for(const q of [-3,0,3]) line(b,x1+q,y1-5.4,x1+q,y1,.8,[140,110,200],.9);
          line(b,x0+sg*.4,y0-1,x0+sg*4.2,y0+3.6,1.8,[236,178,40],.9); };
        arm(1); arm(-1);
        bloom(b,.35,2,100);
      });
  }

  /* 13 ── Réduction ── */
  {
    const C=8, LN=Math.log;
    const CASQ=mir([[0,0],[8,.5],[13,5],[15,15],[14,26],[10,34],[0,38]]);
    P('antman','Réduction','HEROS',
      "Le casque d'Ant-Man passe de l'infiniment petit à l'infiniment grand à gauche ; à droite le facteur d'échelle et une jauge de particules Pym suivent le zoom.",
      'Zoom exponentiel + relevé des échelles',C,
      [['#d40000','Casque'],['#4a90d9','Particules'],['#05070c','Fond']],
      function(b,t){ DX=0;
        const p=t%C, m=.5-.5*Math.cos(p/C*TAU);                  // 0 -> 1 -> 0, continu
        const s=Math.exp(lerp(LN(.1),LN(1.3),m));
        bg2(b,64,32,70,[10,18,40],[2,3,8]);
        for(let i=-6;i<=6;i++){ line(b,64+i*7*s*.6,0,64+i*7*s*.6,H,.4,[30,70,140],.4); }
        for(let i=0;i<8;i++){ const yy=((i/8+p/C)%1); line(b,0,yy*H,W,yy*H,.4,[30,70,140],.3); }
        const top=32-16.5*s;
        poly(b,tf(CASQ,64,top,s),(px,py)=>{ const l=clamp(1-(py-top)/(38*s)+(px-64)/(60*s)*.3,0,1); return [90+140*l,8+16*l,12+24*l]; });
        poly(b,tf([-15,24,-14,16,-6,10,0,12,6,10,14,16,15,24,10,34,0,38,-10,34],64,top,s),[200,205,215],.0);
        for(const sg of [-1,1]) poly(b,tf([2,20,13,14,14,18,10,24,3,25].map((v,i)=>i%2?v:sg*v),64,top,s),(px,py)=>mix([230,236,246],[120,130,150],clamp((py-top)/(38*s),0,1)));
        poly(b,tf([-8,28,8,28,6,35,-6,35],64,top,s),[190,196,208]);
        for(let k=0;k<4;k++) line(b,64-5*s,top+(29+k*1.6)*s,64+5*s,top+(29+k*1.6)*s,Math.max(.4,.5*s),[80,86,100],.8);
        line(b,64,top,64,top+10*s,Math.max(.5,.9*s),[110,10,14],.8);
        for(const sg of [-1,1]){ line(b,64+sg*5*s,top+1*s,64+sg*8*s,top-5*s,Math.max(.8,1*s),[200,205,215]); disc(b,64+sg*8*s,top-5*s,Math.max(.7,1.3*s),[255,200,60]); }
        const g=Math.exp(-Math.pow((m-.5)*7,2)); const gp=Math.exp(-Math.pow(m*7,2))+Math.exp(-Math.pow((1-m)*7,2));
        glow(b,64,32,24*s*.5+4,[90,160,255],.5);
        for(let k=0;k<20;k++){ const a=k/20*TAU+p*.8, r=(8+(k%5)*5)*Math.max(.3,Math.min(s,2.5))+3; disc(b,64+Math.cos(a)*r*1.6,32+Math.sin(a)*r,1.1,[110,180,255],.8,true); }
        ring(b,64,32,14+gp*40,1.2,[110,180,255],.6*gp,true); ring(b,64,32,14+g*20,1.2,[110,180,255],.5*g,true);
        const mult=Math.round(s*3*100)/100;
                DX=0;
        rect(b,134,0,SW-134,H,[6,10,22],.9); line(b,134,0,134,H,1,[60,120,200],.8);
        side(b,'ANT-MAN',142,6,16,[255,90,80]);
        side(b,'X '+(mult<1?mult.toFixed(2):mult.toFixed(1)),142,25,18,[130,200,255]);
        text7(b,'PARTICULES PYM',142,48,[120,170,230]); rect(b,142,57,100,3,[30,40,70]); rect(b,142,57,100*m,3,[90,160,255]);
        bloom(b,.3,2,130);
      });
  }

  /* 14 ── Deadpool ── */
  {
    const T='MAXIMUM EFFORT', S=12, C=6;
    P('deadpool','Deadpool','MAXIMUM EFFORT',
      "Le masque tient toute la hauteur à gauche, ses yeux se plissent régulièrement ; « DEADPOOL » en grosses lettres blanches ombrées de rouge, « MAXIMUM EFFORT » qui défile dessous, et un coup de katana blanc tranche la dalle en diagonale à chaque cycle.",
      'Masque + clignement + katana + défilement',C,
      [['#be0c14','Rouge masque'],['#f5f5fa','Yeux'],['#ffffff','Katana']],
      function(b,t){
        DX=0;
        const p=t%C;
        fill(b,(x,y)=>{ const v=1-Math.min(1,x/70); return [18+40*v,3+5*v,6+10*v]; });
        for(let y=0;y<H;y+=4) line(b,0,y,SW,y,.4,[60,6,10],.35);
        const sq=fenetre(p,C*.38,C*.38+.4,.12);
        masque(b,34,4,.93,{sq});
        const DS=Math.min(26,Math.floor((SW-80)/(vtextW('DEADPOOL',10)/10)));
        vtext(b,'DEADPOOL',73,7,DS,[190,10,20],{th:DS*.34,a:.85});
        vtext(b,'DEADPOOL',72,6,DS,[250,250,255],{th:DS*.17});
        const ry=6+DS+5; rect(b,70,ry,SW-78,1.2,[190,10,20],.9);
        const tw=vtextW(T,S), tx=70+(SW-78-tw)/2, sw=cyc(p,C,3)*(tw+60)-30;
        vtext(b,T,tx,ry+7,S,px=>mix([255,200,50],[255,250,210],Math.exp(-Math.pow(px-tx-sw,2)/200)),{th:2.2});
        const k=clamp((p-(C-.95))/.45,0,1);
        if(k>0&&k<1){ const sx=-30+k*(SW+80); for(let q=0;q<9;q++){ const f=Math.pow(.62,q); line(b,sx-q*3-(64)*.5,64,sx-q*3+34-(64)*.5+32*0,0,2.2*f+.4,[255,255,255],f,true); }
          line(b,sx-32,64,sx+2,0,5,[255,255,255],.25,true); flash(b,.2*Math.sin(k*Math.PI),[255,255,255]); }
        bloom(b,.2,2,170);
      });
  }

  /* 15 ── Chimichanga ── */
  {
    const T='CHIMICHANGA', S=32, X0=64, TW=vtextW(T+'   ',S), C=q02(scrollSpan(TW,X0,SW-1)/64);
    P('chimichanga','Chimichanga','DEADPOOL',
      "Le masque mâchouille à gauche, la mâchoire qui s'écrase et rebondit en rythme, pendant que « CHIMICHANGA » traverse la dalle en lettres dorées ; des miettes volent à chaque bouchée.",
      'Masque qui mâche + défilement + miettes',C,
      [['#c40c16','Rouge'],['#ffd400','Doré'],['#1a0204','Fond']],
      function(b,t){
        DX=0;
        const p=t%C, ch=Math.abs(Math.sin(p/C*TAU*Math.round(C*1.6)));
        fill(b,(x,y)=>{ const v=1-Math.min(1,x/60); return [22+36*v,3+4*v,6+10*v]; });
        const sy=1-.07*ch;
        masque(b,33,4+58*.07,.88,{sq:.35*ch,sy});
        for(let k=0;k<10;k++){ const q=(cyc(p,C,.6)+k/10)%1; const x=33+(rnd(k,1)-.5)*40*q, y=44+q*14*(1+rnd(k,2)); disc(b,x,y,1.2,[230,170,60],(1-q)*.9*ch); }
        const x=scrollLoop(TW,X0,SW-1,p,scrollSpan(TW,X0,SW-1)/C), y=(H-S)/2;
        const gold=(px,py)=>mix([255,236,120],[210,120,20],clamp((py-y)/S,0,1));
        vtext(b,T+'   ',x+1.5,y+1.5,S,[120,10,16],{th:S*.3,x0:X0,x1:SW-1});
        vtext(b,T+'   ',x,y,S,gold,{th:S*.2,x0:X0,x1:SW-1});
        for(let i=0;i<12;i++) rect(b,X0+i,0,1,H,[22,3,6],1-i/12);
        rect(b,X0-3,0,2,H,[190,10,20],.8);
        bloom(b,.2,2,160);
      });
  }

  /* 16 ── Régénération ── */
  {
    const C=8;
    const TROUS=Array.from({length:90},(_,i)=>({x:rnd(i,1)*SW,y:rnd(i,2)*H,r:2.5+rnd(i,3)*6,d:rnd(i,4)*2.4}));
    P('regen','Régénération','DEADPOOL',
      "La dalle se crible de trous noirs aux bords déchiquetés, puis une vague de guérison rose balaie l'écran de gauche à droite et recolle la chair, trou après trou.",
      'Impacts + vague de guérison',C,
      [['#c40c16','Rouge'],['#ff7a86','Guérison'],['#000000','Trous']],
      function(b,t){
        DX=0;
        const p=t%C;
        fill(b,(x,y)=>{ const v=1-Math.abs(x-SW/2)/150; const g=((x>>3)+(y>>3))&1; return [150*v+30+g*6,10+g*2,16+g*3]; });
        masque(b,SW/2,2,1.05,{sq:fenetre(p,6.9,7.4,.15)*.9});
        const wave=p<3.4?-30:(p-3.4)/3*(SW+60)-30;
        for(const h of TROUS){
          const born=clamp((p-h.d*.6)/.4,0,1), x=h.x;
          const heal=clamp((wave-x)/22,0,1);
          const r=h.r*born*(1-heal);
          if(r<=.2) continue;
          disc(b,x,h.y,r+1.2,[210,50,70],.7);
          disc(b,x,h.y,r,[0,0,0]);
          for(let k=0;k<6;k++){ const a=rnd(h.d*50|0,k)*TAU+k; line(b,x+Math.cos(a)*r*.7,h.y+Math.sin(a)*r*.7,x+Math.cos(a)*(r+3),h.y+Math.sin(a)*(r+3),.8,[0,0,0],.9); }
        }
        if(wave>-20&&wave<SW+30){ const fx=wave; poly(b,[fx-10,0,fx+6,0,fx-2,H,fx-18,H],[255,130,150],.25,true); line(b,fx,0,fx-8,H,1.6,[255,210,220],.7,true); glow(b,fx,32,16,[255,110,140],.5); }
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
        for(let y=0;y<H;y+=3) line(b,-OX,y,W+OX,y,.3,[90,6,10],.3);
        const a=p/C*TAU*1;
        const blink=fenetre(p,3.7,4.1,.1)+fenetre(p,4.4,4.7,.08), bl=clamp(blink,0,1);
        for(const sg of [-1,1]){
          const cx=64+sg*56, cy=32;
          const patch=[[-30,6],[10,-14],[34,-4],[30,14],[2,22],[-28,16]].map(q=>[sg*q[0],q[1]]);
          const eyeP=[[-24,6],[8,-9],[27,-2],[24,10],[2,16],[-22,12]].map(q=>[sg*q[0],q[1]]);
          const sq=1-.86*bl;
          poly(b,tf(patch.flat(),cx,cy,1.3),[6,5,8]);
          polyline(b,tf(patch.flat().concat([patch[0][0],patch[0][1]]),cx,cy,1.3),1.6,[100,8,12],.9);
          poly(b,tf(eyeP.flat(),cx,cy,1.3).map((v,i)=>i%2?cy-2+(v-cy+2)*sq:v),[252,252,255]);
          const px=cx+Math.cos(a+sg*.5)*5*sg*0+Math.cos(a)*7*sg*-1*0+Math.cos(a+(sg>0?0:.0))*8, py=cy-1+Math.sin(a)*4;
          const dil=p>2.6&&p<3.6?1.4:1;
          ellipse(b,cx+Math.cos(a)*8*1,cy-1+Math.sin(a)*4,4.2*dil,4.2*dil*sq,[8,6,10],1);
          disc(b,cx+Math.cos(a)*8-1,cy-2+Math.sin(a)*4,.9,[255,255,255],sq,false);
        }
        line(b,64,6,64,26,5,[110,8,14],.8);
        bloom(b,.2,2,170);
      });
  }

  /* 18 ── Impacts ── */
  {
    const C=8, N=60;
    const IMP=Array.from({length:N},(_,i)=>({x:8+rnd(i,1)*(SW-16),y:5+rnd(i,2)*54,r:2.4+rnd(i,3)*2.6,d:.25+i*.1}));
    P('bullets','Impacts','DEADPOOL',
      "Un mur rouge de plaques rivetées : les balles arrivent en traçantes dorées et le criblent un impact après l'autre, éclats et fissures étoilées, puis un balayage refait le mur à neuf.",
      'Traçantes + impacts + réparation',C,
      [['#000000','Trous'],['#c40c16','Mur'],['#ffd400','Traçantes']],
      function(b,t){
        DX=0;
        const p=t%C;
        fill(b,(x,y)=>{ const g=((x%32)<1||(y%32)<1)?.5:1; const sh=1-((y%32)/32)*.3; return [150*sh*g+20,18*sh*g,26*sh*g+4]; });
        for(let x=0;x<SW;x+=32) for(let y=0;y<H;y+=32){ disc(b,x+4,y+4,1.3,[255,150,140],.7); disc(b,x+28,y+4,1.3,[255,150,140],.7); disc(b,x+4,y+28,1.3,[255,150,140],.7); disc(b,x+28,y+28,1.3,[255,150,140],.7); }
        const heal=p>6.4?(p-6.4)/1.4:0, hx=heal*(SW+30)-15;
        for(const h of IMP){
          const q=p-h.d; if(q<0) continue;
          if(heal>0&&hx>h.x) continue;
          const arr=clamp(q/.12,0,1);
          if(q<.12){ const sx=SW+10, sy=h.y+(h.x-60)*.0; line(b,lerp(sx,h.x,arr)+30*(1-arr)*0,h.y,lerp(sx,h.x,arr)+40,h.y,1.3,[255,220,90],.9,true); }
          else {
            const f=Math.max(0,1-(q-.12)/.18);
            for(let k=0;k<7;k++){ const a=k/7*TAU+h.d, L=h.r*2.4+rnd(Math.floor(h.d*10),k)*5; line(b,h.x,h.y,h.x+Math.cos(a)*L,h.y+Math.sin(a)*L,.7,[20,2,4],.85); }
            disc(b,h.x,h.y,h.r+1.3,[240,120,100],.55); disc(b,h.x,h.y,h.r,[0,0,0]);
            if(f>0){ glow(b,h.x,h.y,6+h.r,[255,210,90],.9*f); disc(b,h.x,h.y,h.r+2*f,[255,240,170],f,true); for(let k=0;k<5;k++){ const a=rnd(Math.floor(h.d*10),k+20)*TAU, r=(1-f)*12; disc(b,h.x+Math.cos(a)*r,h.y+Math.sin(a)*r,.9,[255,200,80],f,true); } }
          }
        }
        if(heal>0&&hx<SW+20) { poly(b,[hx-8,0,hx+4,0,hx-4,H,hx-16,H],[255,150,150],.3,true); line(b,hx,0,hx-6,H,1.4,[255,230,220],.7,true); }
        bloom(b,.3,2,150);
      });
  }

  /* 19 ── Chimichanga qui tourne ── */
  {
    const C=6;
    P('taco','Chimichanga qui tourne','DEADPOOL',
      "Le chimichanga doré tourne sur son axe à gauche, vapeur et sauce aux extrémités ; « CHIMI-CHANGA » s'affiche en grand à droite.",
      'Rotation 3D + vapeur + titre',C,
      [['#e8b64c','Croûte'],['#8b2f1d','Sauce'],['#1a0a04','Fond']],
      function(b,t){ DX=0;
        const p=t%C, th=p/C*TAU, cx=64, cy=34, L=76, R=19;
        bgc(b,'taco',64,36,80,[44,22,12],[10,4,2]);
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
        DX=0;
        side(b,'CHIMI-',142,5,17,[255,210,90]); side(b,'CHANGA',142,26,17,[255,170,60]);
        text7(b,'CROUSTILLANT',142,49,[255,200,150]);
        bloom(b,.25,2,150);
      });
  }
  })(128);
})();

/* ═════ JEUX VIDEO — 34 animations ═════
   Realise par domo-lab31 - Kenny3231
   Deux styles : pixel art retro net (sprites echelle 2 : pacman, invaders,
   snake, pong, briques, creeper...) et HUD modernes lisses (vtext) pour
   les ecrans de partie, de stream et d'attente. */
(()=>{
  /* Port 256x64 : la scene 128x64 est composee au centre (DX), les fonds et
     les lueurs occupent toute la largeur SW ; W vaut 128 a l'interieur. */
  const SW=W, OX=(SW-128)/2; let DX=0;
  const P0=P, line0=line, polyline0=polyline, poly0=poly, disc0=disc, ring0=ring, arc0=arc, glow0=glow, star0=star, ellipse0=ellipse, rect0=rect, rrect0=rrect, vtext0=vtext, text30=text3, text70=text7, sprite0=sprite, setPx0=setPx, addPx0=addPx, fill0=fill;
  ((W)=>{
  const sh=c=>typeof c==='function'?(x,y)=>c(x-DX,y):c;
  const shp=p=>p.map((v,i)=>i%2?v:v+DX);
  const sho=o=>o&&(o.x0!=null||o.x1!=null)?Object.assign({},o,{x0:o.x0==null?o.x0:o.x0+DX,x1:o.x1==null?o.x1:o.x1+DX}):o;
  const line=(b,x0,y0,x1,y1,...r)=>line0(b,x0+DX,y0,x1+DX,y1,...r);
  const polyline=(b,p,...r)=>polyline0(b,shp(p),...r);
  const poly=(b,p,c,...r)=>poly0(b,shp(p),sh(c),...r);
  const disc=(b,x,y,r,c,...q)=>disc0(b,x+DX,y,r,sh(c),...q);
  const ring=(b,x,...r)=>ring0(b,x+DX,...r);
  const arc=(b,x,...r)=>arc0(b,x+DX,...r);
  const glow=(b,x,...r)=>glow0(b,x+DX,...r);
  const star=(b,x,...r)=>star0(b,x+DX,...r);
  const ellipse=(b,x,y,rx,ry,c,...r)=>ellipse0(b,x+DX,y,rx,ry,sh(c),...r);
  const rect=(b,x,y,w,h,c,...r)=>rect0(b,x+DX,y,w,h,sh(c),...r);
  const rrect=(b,x,y,w,h,r,c,...q)=>rrect0(b,x+DX,y,w,h,r,sh(c),...q);
  const vtext=(b,s,x,y,z,c,o)=>vtext0(b,s,x+DX,y,z,sh(c),sho(o));
  const text3=(b,s,x,y,c,o)=>text30(b,s,x+DX,y,sh(c),sho(o));
  const text7=(b,s,x,y,c,o)=>text70(b,s,x+DX,y,sh(c),sho(o));
  const sprite=(b,rows,x,y,...r)=>sprite0(b,rows,x+DX,y,...r);
  const setPx=(b,x,...r)=>setPx0(b,x+DX,...r);
  const addPx=(b,x,...r)=>addPx0(b,x+DX,...r);
  const fill=(b,fn)=>fill0(b,(x,y)=>fn(x-DX,y));
  const side=(b,s,x,y,z,c,th)=>{ vtext(b,s,x+1,y+1,z,[0,0,0],{th:th||z*.2,a:.6}); vtext(b,s,x,y,z,c,{th:th||z*.2}); };
  const P=(id,n,tag,desc,fx,C,cols,render,extra)=>P0(id,n,tag,desc,fx,C,cols,function(b,t,...r){ DX=OX; return render.call(this,b,t,...r); },extra);

  const bgv=(b,c0,c1)=>vgrad(b,c0,c1);
  const px=(b,x,y,w,h,col,a)=>rect(b,Math.round(x),Math.round(y),w,h,col,a==null?1:a);
  const centre=(b,s,y,size,col,o)=>{ const w=vtextW(s,size,o); vtext(b,s,SW/2-DX-w/2,y,size,col,o); return w; };
  const glowText=(b,s,x,y,size,col,gcol,o)=>{ vtext(b,s,x,y,size,gcol||col,Object.assign({th:size*.42,a:.2,add:true},o&&{x0:o.x0,x1:o.x1})); vtext(b,s,x,y,size,col,o); };
  /* rayons de soleil en un seul passage par pixel (n branches, rot radians) */
  const rays=(b,cx,cy,n,rot,col,a)=>{ const X0=cx+DX; for(let y=0;y<H;y++) for(let x=0;x<SW;x++){ const u=.5+.5*Math.cos(n*(Math.atan2(y-cy,x-X0)-rot)); const v=clamp((u-.6)*4,0,1)*a; if(v>.004){ const i=(y*SW+x)*3; b[i]+=col[0]*v; b[i+1]+=col[1]*v; b[i+2]+=col[2]*v; } } };
  const flashAll=(b,k,col)=>{ if(k>.01) for(let i=0;i<b.length;i+=3){ b[i]+=col[0]*k; b[i+1]+=col[1]*k; b[i+2]+=col[2]*k; } };
  const scan=(b,a)=>{ for(let y=0;y<H;y+=2) for(let x=0;x<SW;x++){ const i=(y*SW+x)*3; b[i]*=1-a; b[i+1]*=1-a; b[i+2]*=1-a; } };
  const vig=(b,k)=>{ for(let y=0;y<H;y++) for(let x=0;x<SW;x++){ const e=Math.max(Math.abs(x-SW/2)/(SW/2),Math.abs(y-32)/32); const f=1-k*e*e; const i=(y*SW+x)*3; b[i]*=f; b[i+1]*=f; b[i+2]*=f; } };
  const ORG=[249,158,26], CYA=[67,216,255];

  /* 1 ── Overwatch ── */
  P('overwatch','Overwatch','ORANGE GLOW',
    "Emblème orange pulsé au centre d'un fond ardoise à trame hexagonale, titre OVERWATCH en grand dessous et ligne de scan cyan qui balaie toute la largeur.",
    'Emblème + titre + scan panoramique',6,
    [['#f99e1a','Orange'],['#ffffff','Cœur'],['#43d8ff','Scan']],
    function(b,t){ DX=0;
      const C=6, p=t%C, pul=.85+.15*Math.sin(p/C*TAU*3);
      bgv(b,[10,13,24],[22,28,46]);
      for(let y=0;y<H+10;y+=10) for(let x=-6;x<SW+10;x+=12){ const ox=(Math.floor(y/10)%2)*6; const cx=x+ox, cy=y; polyline(b,[cx,cy-5,cx+5,cy-2.5,cx+5,cy+2.5,cx,cy+5,cx-5,cy+2.5,cx-5,cy-2.5,cx,cy-5],.6,[56,74,112],.7); }
      const sy=cyc(p,C,3)*(H+12)-6;
      rect(b,0,sy-1,SW,2,CYA,.4,true); rect(b,0,sy-6,SW,6,CYA,.08,true);
      const cx=SW/2, cy=22;
      glow(b,cx,cy,26,ORG,.5*pul);
      arc(b,cx,cy,13.5,3.8,-Math.PI/2+.42,-Math.PI/2-.42+TAU,[ORG[0]*pul,ORG[1]*pul,ORG[2]*pul]);
      arc(b,cx,cy,7,2.3,-Math.PI/2+.7,-Math.PI/2-.7+TAU,[255,196,80]);
      poly(b,[cx-5,cy-11,cx,cy-17,cx+5,cy-11,cx,cy-13],ORG);
      disc(b,cx,cy,2.4,[255,255,255],pul,true);
      glow(b,cx,cy,5,[255,230,160],.7);
      const T='OVERWATCH', S=15, w=vtextW(T,S);
      glowText(b,T,SW/2-w/2,42,S,[255,200,100],ORG,{th:2.6});
      bloom(b,.35,2,100);
    });

  /* 2 ── Convoi ── */
  P('payload','Convoi','OVERWATCH',
    "Le convoi traverse toute la dalle sur ses rails et dépasse trois points de contrôle qui s'allument ; barre de progression à gauche et grand pourcentage à droite.",
    'Convoi panoramique + points de contrôle',8,
    [['#f99e1a','Orange'],['#43d8ff','Cyan'],['#ffffff','Texte']],
    function(b,t){ DX=0;
      const C=8, p=t%C, pr=clamp(p/6.4,0,1), pct=Math.round(easeInOut(pr)*100);
      const fd=fenetre(p,0,C,.35);
      bgv(b,[12,16,28],[26,30,46]);
      const cx=8+easeInOut(pr)*(SW-52);
      // rails
      rect(b,0,54,SW,3,[44,50,66]); rect(b,0,53,SW,1,[110,120,150]);
      for(let x=-(((pr*400)%10));x<SW;x+=10) rect(b,x,57,4,3,[28,32,44]);
      // points de controle
      for(const [i,x] of [[0,Math.round(SW*.3)],[1,Math.round(SW*.62)],[2,Math.round(SW*.9)]]){ const on=cx>x; line(b,x,36,x,54,1.4,on?CYA:[70,80,100]); poly(b,[x,36,x+10,39,x,42],on?ORG:[90,70,40]); if(on) glow(b,x+4,39,7,ORG,.5); }
      // camion
      const k=1.15, y0=35;
      rrect(b,cx,y0,28*k,14*k,3,[60,70,92]); rrect(b,cx+18*k,y0-4*k,12*k,10*k,2,[90,104,134]); rect(b,cx+22*k,y0-2*k,6*k,4*k,[150,210,240]);
      rect(b,cx+1*k,y0+3*k,16*k,6*k,[22,26,38]); disc(b,cx+9*k,y0+6*k,3.4*k,[249,158,26],1,true); glow(b,cx+9*k,y0+6*k,8,ORG,.8);
      for(const wx of [4,14,24]){ disc(b,cx+wx*k,y0+14.6*k,3.4*k,[16,18,26]); disc(b,cx+wx*k,y0+14.6*k,1.4*k,[150,160,180]); }
      // HUD
      rrect(b,6,6,110,10,3,[16,20,34],.9); rrect(b,6,6,110,10,3,[90,100,130],.9,false,1);
      rrect(b,8,8,Math.max(0,106*easeInOut(pr)),6,2,ORG);
      for(const f of [.3,.62,.9]) line(b,8+106*f,7,8+106*f,15,.8,[255,255,255],.5);
      const s=String(pct)+'%', S=20, w=vtextW(s,S);
      vtext(b,s,SW-14-w,5,S,[255,200,100],{th:3.6,a:1});
      vtext(b,s,SW-14-w,5,S,ORG,{th:S*.4,a:.18,add:true});
      vtext(b,'CONVOI',8,20,7,[160,172,200],{th:1.2});
      if(pr>=1) flashAll(b,.25*Math.max(0,1-(p-6.4)*2),[255,200,100]);
      voile(b,fd);
      bloom(b,.3,2,120);
    });

  /* 3 ── Ultime prête ── */
  P('ultimate','Ultime prête','OVERWATCH',
    "La jauge circulaire se remplit à gauche pendant qu'un grand compteur grimpe à droite ; à 100 % le Q clignote, « PRETE » s'affiche et une onde orange traverse la dalle.",
    'Jauge radiale + compteur + onde',6,
    [['#f99e1a','Orange'],['#ffffff','Q'],['#141824','Fond']],
    function(b,t){ DX=0;
      const C=6, p=t%C, pr=easeInOut(clamp(p/3.4,0,1)), full=p>=3.4;
      bgv(b,[14,18,28],[8,10,18]);
      ring(b,64,32,21,3,[30,36,52]);
      arc(b,64,32,21,3,-Math.PI/2,-Math.PI/2+pr*TAU,full?[255,196,80]:ORG);
      for(let k=0;k<40;k++){ const a=k/40*TAU; line(b,64+Math.cos(a)*25,32+Math.sin(a)*25,64+Math.cos(a)*(25-(k%5?2:4)),32+Math.sin(a)*(25-(k%5?2:4)),.8,[90,100,130],.7); }
      if(!full){ const s=String(Math.round(pr*100)); const w=vtextW(s,16); vtext(b,s,64-w/2-3,24,16,[255,206,120],{th:2.6}); text7(b,'%',64+w/2,24,[255,160,60]); }
      else {
        const q=p-3.4, bl=Math.floor(q*5)%2===0||q>1.6, f=Math.max(0,1-q*.8);
        for(let k=0;k<3;k++){ const r=((q*1.4+k/3)%1)*170; ring(b,64,32,r,1.6,ORG,(1-r/170)*.6,true); }
        glow(b,64,32,20,ORG,.7+.2*Math.sin(q*14));
        disc(b,64,32,15,[40,22,6],.9); ring(b,64,32,15,1.4,[255,200,90],1);
        const qa=bl?1:.3, w=vtextW('Q',20); vtext(b,'Q',64-w/2,22,20,[255,236,190],{th:3.6,a:qa}); vtext(b,'Q',64-w/2,22,20,ORG,{th:8,a:.3*qa,add:true});
        flashAll(b,.2*f*f,[255,180,60]);
      }
        side(b,'ULTIME',142,5,16,[255,200,100]);
        if(!full) side(b,Math.round(pr*100)+'%',142,25,20,[255,236,190]);
        else if(Math.floor((p-3.4)*5)%2===0||p>5) { side(b,'PRETE',142,25,18,[255,226,160]); text7(b,'APPUYEZ SUR Q',142,49,[255,200,100]); }
      bloom(b,.35,2,110);
    });

  /* 4 ── Barre de vie ── */
  P('healthbar','Barre de vie','GAMING',
    "Une barre de vie segmentée sur toute la largeur encaisse quatre coups avec chiffres de dégâts qui s'envolent, du vert au rouge, puis une trousse de soin la remplit.",
    'Barre pleine largeur + dégâts + soin',7,
    [['#00e676','Vie'],['#ff3b30','Danger'],['#141820','Fond']],
    function(b,t){ DX=0;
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
      const x0=30+shk, y0=22, w=SW-60, h=18, f=clamp(shown/100,0,1);
      const col=f>.5?mix([255,200,0],[0,230,118],(f-.5)*2):mix([255,40,40],[255,200,0],f*2);
      rrect(b,x0-2,y0-2,w+4,h+4,5,[40,46,64]); rrect(b,x0,y0,w,h,3.5,[10,12,18]);
      rect(b,x0+1,y0+1,Math.max(0,(w-2)*clamp(trail/100,0,1)),h-2,[255,255,255],.85);
      rrect(b,x0+1,y0+1,Math.max(2,(w-2)*f),h-2,3,col);
      rect(b,x0+1,y0+1,Math.max(0,(w-2)*f),3,[255,255,255],.3);
      for(let k=1;k<20;k++) line(b,x0+k*w/20,y0,x0+k*w/20,y0+h,.7,[10,12,18],.8);
      const s=Math.round(shown)+' / 100', w2=vtextW(s,11);
      vtext(b,s,x0+w-w2,y0+h+5,11,[200,210,230],{th:1.7});
      text7(b,'JOUEUR 1',x0,y0+h+7,[150,162,190]);
      HITS.forEach(([ht,d],i)=>{ const q=p-ht; if(q>0&&q<.9&&p<4.8){ const y=y0-15-q*8; vtext(b,'-'+d,x0+w*(.14+i*.2),y,12,[255,130,110],{th:2.2,a:1-q/.9}); } });
      if(p>=4.8&&p<6.4){ const q=(p-4.8)/1.6; for(let k=0;k<8;k++){ const yy=y0+h-((q*1.3+k/8)%1)*(h+14); vtext(b,'+',x0+8+k*(w-16)/8,yy,9,[120,255,170],{th:1.4,a:(1-q)*.9}); } }
      if(f<.25&&p<4.8) vig(b,-1.2*Math.abs(Math.sin(p*7)));
      voile(b,fenetre(p,0,C,.25));
      bloom(b,.25,2,130);
    });

  /* 5 ── Réapparition ── */
  P('respawn','Réapparition','GAMING',
    "Un anneau décompte cinq secondes à gauche pendant que « RETOUR EN JEU », les secondes et une barre de progression défilent à droite ; à zéro, pilier de lumière et « FIGHT! ».",
    'Anneau + panneau de décompte + pilier',6,
    [['#43d8ff','Cyan'],['#ffffff','Chiffres'],['#0a1420','Fond']],
    function(b,t){ DX=0;
      const C=6, p=t%C;
      bgv(b,[8,14,24],[4,6,12]);
      if(p<5){
        const n=5-Math.floor(p), q=p%1;
        for(let k=0;k<36;k++){ const a=k/36*TAU-Math.PI/2; const on=k/36<1-q; line(b,64+Math.cos(a)*24,32+Math.sin(a)*24,64+Math.cos(a)*(24-(on?6:3)),32+Math.sin(a)*(24-(on?6:3)),1.6,on?CYA:[26,48,64],on?1:.7,on); }
        const s=String(n), S=26*(1+.12*Math.pow(1-q,3)), w=vtextW(s,S);
        vtext(b,s,64-w/2,32-S/2,S,[210,246,255],{th:S*.2,a:1-.4*q});
        vtext(b,s,64-w/2,32-S/2,S,CYA,{th:S*.5,a:.2,add:true});
        glow(b,64,32,34,CYA,.2);
      } else {
        const q=p-5, h=easeOut(q/.25);
        glow(b,64,32,20,CYA,.7*(1-q));
        poly(b,[64-14,64,64-5,0,64+5,0,64+14,64],[150,230,255],.4*(1-q*.5),true);
        poly(b,[64-6,64,64-2,0,64+2,0,64+6,64],[255,255,255],.9*(1-q*.5),true);
        ring(b,64,56,q*140,1.6,CYA,.6*(1-q),true);
        const S=22*easeOut(q/.2), w=vtextW('GO!',S);
        if(S>1) vtext(b,'GO!',64-w/2,32-S/2,S,[255,255,255],{th:S*.2,a:1-q*.6});
        flashAll(b,.3*Math.max(0,1-q*4),[160,230,255]);
      }
        DX=0;
        if(p<5){ side(b,'RETOUR EN JEU',142,7,9,[170,230,255]); side(b,(5-Math.floor(p))+' S',142,21,26,[210,246,255]); rect(b,142,53,100,3,[20,40,60]); rect(b,142,53,100*(p/5),3,CYA); }
        else side(b,'FIGHT!',142,18,24,[255,255,255]);
      bloom(b,.35,2,100);
    });

  /* 6 ── Tir à la tête ── */
  P('headshot','Tir à la tête','GAMING',
    "Vue de lunette au centre avec télémétrie sur les deux côtés : le réticule se cale sur la tête, le tir part, recul, marqueur rouge, crâne et « HEADSHOT ».",
    'Lunette + télémétrie + recul + marqueur',5,
    [['#ffffff','Réticule'],['#ff3b30','Impact'],['#0a0e14','Fond']],
    function(b,t){
      const C=5, p=t%C, f25=Math.floor(p*25+1e-4);
      const fire=p>=2.6, q=fire?p-2.6:0;
      const rec=fire&&q<.5?Math.exp(-q*9)*5:0;
      const dx=p<2.6?(1-easeOut(p/2.4))*18*Math.sin(p*3):0, dy=p<2.6?(1-easeOut(p/2.4))*12*Math.cos(p*2.2):0;
      bgv(b,[24,34,46],[10,14,20]);
      for(let x=-OX;x<W+OX;x+=8) line(b,x,40,x+4,64,.5,[40,54,72],.5);
      rect(b,-OX,48,SW,16,[12,16,22]);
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
      for(let y=0;y<H;y++) for(let x=0;x<SW;x++){ const d=Math.hypot(x-SW/2,y-32); if(d>R+2){ const i=(y*SW+x)*3; const k=clamp((d-R)/1.2,0,1); b[i]*=1-k; b[i+1]*=1-k; b[i+2]*=1-k; } }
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
      if(fire&&q>.35){ const a=clamp((q-.35)*3,0,1); const w=vtextW('HEADSHOT',10); vtext(b,'HEADSHOT',64-w/2,47,10,[255,70,56],{th:1.9,a}); }
      DX=0;
      for(const [x,y,tx] of [[10,8,'DISTANCE 312 M'],[10,17,'VENT 4 KT  O'],[10,26,'ZOOM X8']]) text7(b,tx,x,y,[120,160,200],{a:.85});
      for(const [y,tx] of [[8,'MUNITIONS 5/5'],[17,'SILENCIEUX'],[26,'RESPIRATION OK']]) text7(b,tx,SW-10-tw7(tx),y,[120,160,200],{a:.85});
      if(fire&&q>.35){ const a=clamp((q-.35)*3,0,1); vtext(b,'+100',SW-10-vtextW('+100',12),40,12,[255,230,120],{th:2,a}); disc(b,26,46,5.4,[240,240,250],a); rect(b,22.5,49.5,7,3.4,[240,240,250],a); disc(b,24,45.4,1.4,[10,10,14],a); disc(b,28,45.4,1.4,[10,10,14],a); }
      DX=OX;
      voile(b,fenetre(p,0,C,.2));
      bloom(b,.25,2,140);
    });

  /* 7 ── Chargement ── */
  P('loading','Chargement','GAMING',
    "Une longue barre de chargement vitrée se remplit sur toute la largeur avec reflet, grand pourcentage, roue crantée à gauche et astuces en dessous.",
    'Barre pleine largeur + reflet + astuces',6,
    [['#43d8ff','Cyan'],['#ffffff','Reflet'],['#0d1119','Fond']],
    function(b,t){ DX=0;
      const C=6, p=t%C, pr=clamp(easeInOut(p/4.6),0,1), pct=Math.round(pr*100);
      bgv(b,[12,16,26],[6,8,14]);
      const rot=p*3;
      for(let k=0;k<8;k++){ const a=rot+k/8*TAU, r0=8, r1=12; line(b,44+Math.cos(a)*r0,30+Math.sin(a)*r0,44+Math.cos(a)*r1,30+Math.sin(a)*r1,2.6,[200,230,255],.2+.8*((k/8+(1-(p*1.5)%1))%1)); }
      glow(b,44,30,14,CYA,.25);
      vtext(b,'CHARGEMENT',70,6,14,[210,240,255],{th:2});
      const s=pct+'%', w=vtextW(s,16); vtext(b,s,SW-30-w,22,16,CYA,{th:2.6});
      rrect(b,30,40,SW-60,10,5,[16,22,36]); rrect(b,30,40,SW-60,10,5,[70,90,130],1,false,1);
      const fw=Math.max(0,(SW-64)*pr);
      if(fw>3) rrect(b,32,42,fw,6,3,(x,y)=>mix([40,150,230],[130,230,255],clamp((x-32)/(SW-64),0,1)));
      const sw=cyc(p,C,1.5)*(SW+40)-20; for(let y=42;y<48;y++) for(let x=32;x<32+fw;x++){ const d=x-sw+(y-42)*1.2; const g=.55*Math.exp(-d*d/20); if(g>.02) addPx(b,x,y,255,255,255,g); }
      rect(b,32,42,fw,2,[255,255,255],.25);
      const tips=['ASTUCE : VISE LA TETE','ASTUCE : RECHARGE A COUVERT','ASTUCE : RESTE MOBILE'], ti=Math.min(2,Math.floor(p/2));
      text7(b,tips[ti],SW/2-tw7(tips[ti])/2,53,[120,140,180]);
      flashAll(b,pr>=1?.25*Math.max(0,1-(p-4.6)*3):0,[160,230,255]);
      voile(b,fenetre(p,0,C,.3));
      bloom(b,.3,2,120);
    });

  /* 8 ── Succès débloqué ── */
  {
    const T='SUCCES DEBLOQUE', S=11, SUB='50 G  -  SUCCES RARE', C=6;
    P('achievement','Succès débloqué','GAMING',
      "Un bandeau de notification pleine largeur glisse du bas avec sa coupe dorée ; « SUCCES DEBLOQUE » le traverse en entier, puis il repart.",
      'Toast pleine largeur + défilement',C,
      [['#ffd700','Or'],['#ffffff','Texte'],['#1a1400','Fond']],
      function(b,t){ DX=0;
        const p=t%C;
        bgv(b,[14,14,22],[6,6,12]);
        for(let k=0;k<70;k++){ const a=Math.sin(p/C*TAU*(1+k%3)+k)*.5+.5; addPx(b,rnd(k,1)*SW,rnd(k,2)*H,200,200,255,.25*a); }
        const sl=easeOut(clamp(p/.7,0,1))*(1-easeIn(clamp((p-(C-.7))/.6,0,1)));
        const y=lerp(72,15,sl);
        rrect(b,18,y,SW-36,34,17,[22,20,10]); rrect(b,18,y,SW-36,34,17,[255,215,0],1,false,1.4);
        glow(b,46,y+17,16,[255,215,0],.4*sl);
        // coupe
        const cx=46, cy=y+17;
        poly(b,[cx-7,cy-8,cx+7,cy-8,cx+5,cy+1,cx+2,cy+4,cx-2,cy+4,cx-5,cy+1],[255,215,0]);
        ring(b,cx-8,cy-4,3,.8,[255,215,0]); ring(b,cx+8,cy-4,3,.8,[255,215,0]);
        rect(b,cx-1,cy+4,2,3,[230,180,0]); rect(b,cx-5,cy+7,10,2.4,[255,215,0]);
        line(b,cx-4,cy-6,cx-3,cy-1,1,[255,250,200],.8);
        const sp=Math.exp(-Math.pow(cyc(p,C,1.2)-.5,2)*60); star(b,cx+4,cy-6,3.6*sp+.01,1,4,0,[255,255,255],sp,true);
        vtext(b,T,64,y+5,S,[255,244,200],{th:2});
        vtext(b,SUB,64,y+22,7,[255,215,0],{th:1.2,a:sl});
        bloom(b,.3,2,120);
      });
  }

  /* 9 ── Combo ── */
  P('combo','Combo','GAMING',
    "Le multiplicateur claque à gauche de x1 à x8 pendant que le panneau de droite affiche COMBO, le nombre de coups, les dégâts et le rang ; flammes et barre de temps sur toute la largeur.",
    'Paliers + panneau de rang + flammes',6,
    [['#ffd400','Jaune'],['#ff3b30','Rouge'],['#12060a','Fond']],
    function(b,t){ DX=0;
      const C=6, p=t%C, n=Math.min(8,1+Math.floor(p/.65)), q=(p%.65)/.65, heat=clamp((n-1)/7,0,1);
      const shk=q<.18?(rnd(Math.floor(p*40),n)-.5)*4*(1-q/.18):0;
      fill(b,(x,y)=>mix(mix([18,6,10],[60,8,8],heat),[8,2,4],y/64));
      for(let k=0;k<64;k++){ const x=rnd(k,1)*SW-DX, ph=(cyc(p,C,1.4)+rnd(k,2))%1, h=(8+heat*34)*(1-ph)*(.5+rnd(k,3)); poly(b,[x-4,64,x,64-h*(1+.4*Math.sin(k+p*8)),x+4,64],[255,80+120*(1-ph),20],.35*heat+.1,true); }
      glow(b,64,32,38,mix([255,200,0],[255,40,30],heat),.35+.3*heat);
      const S=32*(1+.25*Math.pow(1-q,3)), s='X'+n, w=vtextW(s,S), ty=34-S/2;
      vtext(b,s,64-w/2+shk,ty+shk,S,[40,6,6],{th:S*.34,a:.8});
      vtext(b,s,64-w/2+shk,ty+shk,S,mix([255,230,60],[255,70,50],heat),{th:S*.24});
      vtext(b,s,64-w/2+shk,ty+shk,S,[255,255,230],{th:S*.07,a:.8});
            const tl=1-((p%.65)/.65); rect(b,0,59,SW,3,[30,20,22]); rect(b,0,59,SW*tl,3,mix([255,230,60],[255,60,40],heat));
      for(let k=0;k<n*3;k++){ const a=rnd(k,5)*TAU, r=(q*40+rnd(k,6)*10); if(q<.5) disc(b,64+Math.cos(a)*r*1.5,32+Math.sin(a)*r,1.2,[255,230,120],1-q*2,true); }
        DX=0;
        side(b,'COMBO',142,5,16,[255,210,90]); side(b,n+' HITS',142,25,13,mix([255,230,60],[255,70,50],heat));
        text7(b,'DEGATS '+(n*n*125),142,45,[255,200,150]);
        { const rg=['D','C','B','A','S','SS','SS','SSS'][n-1];   // rang aligne a droite, sous le nombre de coups
          vtext(b,rg,SW-8-vtextW(rg,12,{th:2.6}),26,12,mix([255,230,60],[255,70,50],heat),{th:2.6}); }
      bloom(b,.35,2,110);
    });

  /* 10 ── Barre de mana ── */
  P('manabar','Barre de mana','GAMING',
    "Une jauge de mana liquide sur toute la largeur ondule ; un sort traverse la dalle en traînée d'éclats et la vide d'un coup, puis elle se régénère lentement.",
    'Jauge pleine largeur + sort + régénération',7,
    [['#3d6fd8','Mana'],['#a8c8ff','Reflet'],['#0a0e1c','Fond']],
    function(b,t){ DX=0;
      const C=7, p=t%C;
      const cast=p>=1.6&&p<1.8, level=p<1.6?1:p<1.8?1-(p-1.6)/.2:Math.min(1,.0+(p-1.8)/5);
      bgv(b,[10,14,30],[4,6,14]);
      const x0=30, y0=24, w=SW-60, h=18;
      rrect(b,x0-3,y0-3,w+6,h+6,8,[30,40,76]); rrect(b,x0,y0,w,h,6,[6,8,18]);
      const fw=Math.max(0,(w-2)*level);
      for(let x=0;x<fw;x++){ const wv=Math.sin(x*.22+p/C*TAU*6)*1.3+Math.sin(x*.13-p/C*TAU*4); const top=y0+2+h*.14+wv*.6; for(let y=Math.floor(top);y<y0+h-1;y++){ const k=(y-top)/h; const c=mix([120,170,255],[30,70,190],clamp(k*1.4,0,1)); setPx(b,x0+1+x,y,c[0],c[1],c[2]); } }
      for(let k=0;k<10;k++){ const bx=x0+4+((rnd(k,1)*fw+p*8)%Math.max(1,fw)), by=y0+h-2-((cyc(p,C,1.2)+rnd(k,2))%1)*(h-4); if(fw>6) disc(b,bx,by,1,[200,225,255],.7,true); }
      rrect(b,x0,y0,w,h,6,[160,190,255],.8,false,1);
      rect(b,x0+4,y0+2,w-8,2,[255,255,255],.2);
      centre(b,Math.round(level*120)+' / 120 MANA',y0+h+8,8,[150,180,240],{th:1.3});
      // sort
      if(p>=1.5&&p<2.7){ const q=(p-1.5)/1.2, x=lerp(20,SW+20,easeIn(q)); const y=12;
        for(let k=0;k<10;k++) disc(b,x-k*6,y+Math.sin(k+q*20)*2,3-k*.25,[120,180,255],(1-k/10)*.8,true);
        glow(b,x,y,12,[130,190,255],1); disc(b,x,y,4,[230,245,255],1,true);
        for(let k=0;k<6;k++) disc(b,x-8*k,y+Math.sin(k*2+p*30)*6,1,[200,230,255],.7,true); }
      if(cast) flashAll(b,.3,[100,150,255]);
      if(p>=1.8&&p<6.6) for(let k=0;k<6;k++){ const a=cyc(p,C,.5)+k/6; disc(b,x0+fw,y0+h/2+Math.sin(k*5+p*10)*5,1,[200,230,255],(1-a%1)*.8,true); }
      bloom(b,.35,2,100);
    });

  /* 11 ── Niveau supérieur ── */
  P('levelup','Niveau supérieur','GAMING',
    "Une onde dorée monte du sol sur toute la largeur avec étincelles et rayons ; « LEVEL UP » éclate au sommet et le niveau bascule de 17 à 18.",
    'Onde montante + rayons + compteur',5,
    [['#ffd700','Or'],['#ffffff','Texte'],['#120e00','Fond']],
    function(b,t){
      const C=5, p=t%C, wy=64-easeOut(clamp(p/1.4,0,1))*70;
      bgv(b,[22,16,2],[8,6,0]);
      rays(b,64,40,16,p*.3,[255,215,0],.12*(p>.8?1:p/.8));
      if(p<1.8){ poly(b,[-OX,wy+8,W+OX,wy+8,W+OX,64,-OX,64],[255,200,40],.25*(1-p/1.8),true); line(b,-OX,wy,W+OX,wy,2,[255,240,160],.9*(1-p/1.8),true); glow(b,64,wy,22,[255,200,60],.5*(1-p/1.8)); }
      for(let k=0;k<90;k++){ const x=rnd(k,1)*SW-DX, spd=.6+rnd(k,2)*.8, y=64-((p*spd*30+rnd(k,3)*40)%90); if(y<wy+4||p>1.4) disc(b,x,y,1.1,[255,225,120],.8*(1-clamp((p-3.6)/1.4,0,1)),true); }
      if(p>=.9){ const q=p-.9, S=16*easeOut(q/.35)+Math.sin(q*30)*.3*Math.exp(-q*5), s='LEVEL UP', w=vtextW(s,S);
        glowText(b,s,64-w/2,6,S,[255,244,190],[255,200,40],{th:S*.2});
        const lv=q>1.2?18:17; const S2=16, s2='LV '+lv, w2=vtextW(s2,S2), fl=q>1.2&&q<1.5?(1-(q-1.2)/.3):0;
        vtext(b,s2,64-w2/2,29,S2,[255,215,0],{th:S2*.22,a:clamp(q*3,0,1)});
        if(q>1.2) vtext(b,s2,64-w2/2,29,S2,[255,255,255],{th:S2*.3,a:fl,add:true});
        vtext(b,'+3 FORCE  +2 AGILITE',64-vtextW('+3 FORCE  +2 AGILITE',8)/2,48,8,[255,226,140],{th:1.3,a:clamp((q-1.4)*3,0,1)}); }
      voile(b,1-clamp((p-C+.4)/.4,0,1));
      bloom(b,.4,2,120);
    });

  /* 12 ── Croqueur (pixel art) ── */
  {
    const C=12;
    const pacRows=o=>{ const r=[]; for(let y=0;y<11;y++){ let s=''; for(let x=0;x<11;x++){ const dx=x-5, dy=y-5, d=Math.hypot(dx,dy); let c=d<=5.3?'Y':'.'; if(c==='Y'&&dx>0&&Math.abs(dy)<=dx*o) c='.'; s+=c; } r.push(s); } return r; };
    const PAC=[pacRows(0),pacRows(.45),pacRows(.9),pacRows(.45)];
    const GH=["....XXXX....","..XXXXXXXX..",".XXXXXXXXXX.",".XXWWXXWWXX.","XXXWWBXWWBXX","XXXXXXXXXXXX","XXXXXXXXXXXX","XXXXXXXXXXXX","XXXXXXXXXXXX","XXXXXXXXXXXX","XX.XXXXXX.XX","X...XXXX...X"];
    const GHF=["....XXXX....","..XXXXXXXX..",".XXXXXXXXXX.",".XXXXXXXXXX.","XXXWWXXWWXXX","XXXXXXXXXXXX","XXWXXWWXXWXX","XXXXXXXXXXXX","XXXXXXXXXXXX","XXXXXXXXXXXX","XX.XXXXXX.XX","X...XXXX...X"];
    const GCOL=[[255,0,0],[255,184,255],[0,255,255],[255,184,82]];
    P('pacman','Croqueur','GAMING',
      "Le croqueur parcourt un long couloir bleu en avalant les pastilles sous le regard de quatre fantômes, gobe la super-pastille puis chasse les fantômes devenus bleus au retour.",
      'Couloir panoramique + poursuite aller-retour',C,
      [['#ffd400','Croqueur'],['#2121de','Murs'],['#ff0000','Fantômes']],
      function(b,t){ DX=0;
        const p=t%C, f25=Math.floor(p*12);
        clear(b,0,0,10);
        const wall=[33,33,222];
        for(const y of [14,48]) { rrect(b,2,y,SW-4,3,1.5,wall,1,false,0); rect(b,2,y+(y<30?3:-1),SW-4,1,[0,0,60],.6); }
        rrect(b,2,17,SW-4,3,0,[0,0,10]); rrect(b,2,45,SW-4,3,0,[0,0,10]);
        for(let x=22;x<SW-20;x+=64) rrect(b,x,53,30,5,2,wall,.9,false,0);
        const go=p<6; const x=go?-24+(p/6)*(SW+44):SW+20-((p-6)/6)*(SW+44);   // pacman
        const dir=go?1:-1;
        // pastilles
        const gone=go?x:p>=4?-999:0;
        for(let k=0;k<Math.floor((SW-20)/10);k++){ const dx=12+k*10; const eaten=go?x+11>dx:true; if(!eaten||(!go&&false)){ const al=clamp(p/.5,0,1); disc(b,dx,32,1.6,[255,184,174],al); } }
        if(go&&x+11<=SW-11||p<.1) disc(b,SW-11,32,3.6*(.8+.2*Math.sin(p*16)),[255,184,174]);
        // fantomes
        const frame=Math.floor(p*6)%4, fr=PAC[frame];
        const sc=(rows,x0,y0,pal)=>sprite(b,rows,x0,y0,pal,1,2);
        const flip=rows=>rows.map(r=>r.split('').reverse().join(''));
        const gp=Math.floor(p*8)%2;
        for(let g=0;g<4;g++){
          let gx, fright;
          if(go){ gx=x-30-g*28; fright=false; } else { gx=x+30+g*28; fright=true; }
          if(gx<-26||gx>SW+2) continue;
          const bl=fright&&(p>11?Math.floor(p*8)%2:0);
          const col=fright?(bl?[255,255,255]:[33,33,255]):GCOL[g];
          const eyes=fright?[255,200,180]:[255,255,255];
          sc(gp?GH:GHF,gx,20+(gp?0:0),{X:col,W:eyes,B:fright?[255,200,180]:[20,20,200]});
        }
        // pacman
        const rows=dir>0?fr:flip(fr);
        sc(rows,x,21,{Y:[255,212,0]});
        if(!go&&p>=6&&p<6.1) flashAll(b,.2,[255,255,150]);
        // score
        text7(b,'1UP',6,4,[255,255,255]); text7(b,String(Math.round((go?x/(SW+44)*40:40+((p-6)/6)*160))*10).padStart(4,'0'),36,4,[255,255,255]);
        text7(b,'HIGH SCORE',SW-6-tw7('HIGH SCORE'),4,[255,255,255]);
        voile(b,fenetre(p,0,C,.2));
      });
  }

  /* 13 ── Envahisseurs (pixel art) ── */
  {
    const C=10, COLS=9;
    const SQ=[["...XX...","..XXXX..",".XXXXXX.","XX.XX.XX","XXXXXXXX","..X..X..",".X.XX.X.","X.X..X.X"],["...XX...","..XXXX..",".XXXXXX.","XX.XX.XX","XXXXXXXX",".X.XX.X.","X......X",".X....X."]];
    const CR=[["..X.....X..","...X...X...","..XXXXXXX..",".XX.XXX.XX.","XXXXXXXXXXX","X.XXXXXXX.X","X.X.....X.X","...XX.XX..."],["..X.....X..","X..X...X..X","X.XXXXXXX.X","XXX.XXX.XXX","XXXXXXXXXXX",".XXXXXXXXX.","..X.....X..",".X.......X."]];
    const CAN=["......X......",".....XXX.....",".XXXXXXXXXXX.","XXXXXXXXXXXXX","XXXXXXXXXXXXX"];
    const kt=k=>.5+((k*7+1)%18)*.5, kOf=j=>((j-1+18)%18*13)%18;
    P('invaders','Envahisseurs','GAMING',
      "Deux rangées de neuf envahisseurs marchent par à-coups sur toute la largeur et descendent d'un cran à chaque bord ; le canon vert glisse dessous, tire et fait exploser un envahisseur à chaque salve, derrière cinq boucliers.",
      'Sprites 2 images échelle 2 + tirs + explosions',C,
      [['#00ff41','Canon'],['#ffffff','Envahisseurs'],['#000008','Fond']],
      function(b,t){
        DX=0;
        const p=t%C, step=Math.floor(p*3.2+1e-4), fr=step%2;
        clear(b,0,0,8);
        for(let k=0;k<70;k++) addPx(b,rnd(k,1)*SW,rnd(k,2)*50,200,200,255,.3+.3*rnd(k,3));
        const c4=step%32, ph=Math.floor(c4/8), pos=c4%8;
        const ox=ph%2===0?pos*4:(8-pos)*4, oy=Math.floor(step/8)*2;
        for(let r=0;r<2;r++) for(let c=0;c<COLS;c++){
          const k=r*COLS+c, T0=kt(k);
          const x=6+ox+c*24+(r?0:1), y=6+oy+r*17;
          if(p<T0) sprite(b,(r===0?SQ:CR)[fr],x+(r===0?4:0),y,{X:r===0?[255,255,255]:[210,255,210]},1,2);
          else if(p<T0+.35){ const q=(p-T0)/.35; for(let m=0;m<8;m++){ const a=m/8*TAU; line(b,x+11+Math.cos(a)*q*4,y+7+Math.sin(a)*q*4,x+11+Math.cos(a)*(q*12+3),y+7+Math.sin(a)*(q*12+3),1.4,[255,255,255],1-q); } }
        }
        for(const sx of [30,78,126,174,222]){ for(let i=0;i<5;i++) for(let j=0;j<12;j++){ if(i===4&&j>3&&j<8) continue; const hit=(rnd(sx+j,i)<.18&&p>3+(sx%5)*.2); if(!hit) rect(b,sx+j*2,43+i*2,2,2,[0,230,60]); } }
        let kills=0;
        for(let k=0;k<2*COLS;k++){ const T0=kt(k); if(p>=T0) kills++; const q=(T0-p)/.28; if(q>=0&&q<1){ const tx=6+ox+((k%COLS)*24)+10; const y=lerp(56,10+Math.floor(k/COLS)*17,1-q); rect(b,tx,y,2,6,[255,255,255]); } }
        const jc=clamp(Math.floor((p-.22)/.5),0,17), kc=kOf(jc);
        const cx=clamp(6+ox+((kc%COLS)*24)+4,72,SW-88);
        sprite(b,CAN,cx,56,{X:[0,255,65]},1,1);
        rect(b,0,62,SW,1,[0,255,65],.8);
        text7(b,'SCORE 0'+String(kills*10).padStart(3,'0'),5,54,[255,255,255]);
        text7(b,'VAGUE 3',SW-5-tw7('VAGUE 3'),54,[255,255,255]);
        voile(b,fenetre(p,0,C,.3));
      });
  }

  /* 14 ── Coupe ── */
  P('trophy','Coupe','GAMING',
    "La coupe dorée tourne doucement sous un projecteur à gauche, étincelles sur toute la dalle ; à droite « CHAMPION » et le podium des trois meilleurs scores.",
    'Trophée + podium + étincelles',6,
    [['#ffd700','Or'],['#fff3b0','Reflet'],['#140f00','Fond']],
    function(b,t){ DX=0;
      const C=6, p=t%C, cx=64;
      bgv(b,[22,16,4],[6,4,0]);
      for(let k=0;k<10;k++){ const a=-Math.PI/2+(k-4.5)*.19+Math.sin(p/C*TAU)*.03; poly(b,[cx,-6,cx+Math.cos(a-.05)*100,-6-Math.sin(a-.05)*0+Math.abs(Math.sin(a-.05))*100,cx+Math.cos(a+.05)*100,Math.abs(Math.sin(a+.05))*100-6],[255,226,120],.05,true); }
      glow(b,cx,30,34,[255,200,60],.35);
      const G=(x,y)=>{ const u=(x-cx)/22, l=.55+.45*Math.cos((u-.35+Math.sin(p/C*TAU)*.15)*2.2)-(y-8)/70; return [clamp(255*l,40,255),clamp(200*l,30,230),clamp(40*l,0,120)]; };
      for(const sg of [-1,1]){ ring(b,cx+sg*21,22,8.6,2,G(cx+sg*21,22)); ring(b,cx+sg*21,22,8.6,.6,[255,240,170],.6); }
      poly(b,[cx-22,6,cx+22,6,cx+20,24,cx+13,38,cx+4,43,cx-4,43,cx-13,38,cx-20,24],G);
      ellipse(b,cx,6.4,22,2.4,[255,244,190]);
      poly(b,[cx-3,43,cx+3,43,cx+4,51,cx-4,51],G);
      poly(b,[cx-14,51,cx+14,51,cx+16,55,cx-16,55],G);
      poly(b,[cx-20,55,cx+20,55,cx+22,59,cx-22,59],(x,y)=>mix([200,150,20],[90,60,6],(y-55)/4));
      star(b,cx,22,8,3.6,5,0,[255,248,210],.9);
      const sw=cyc(p,C,2)*110-20; poly(b,[cx-30+sw*.0,0,0,0,0,0],[0,0,0],0);
      for(let y=6;y<56;y++){ const x=cx-30+sw*.55+(y-6)*.5; line(b,x-3,y,x+3,y,1,[255,255,255],.13*Math.exp(-Math.pow((x-cx)/22,2)*0.8),true); }
      for(let k=0;k<20;k++){ const ph=(cyc(p,C,1.5)+rnd(k,1))%1, a=Math.sin(ph*Math.PI); star(b,cx+(rnd(k,2)-.5)*250,6+rnd(k,3)*50,3.4*a+.01,.8,4,0,[255,250,210],a,true); }
        DX=0;
        side(b,'CHAMPION',140,6,14,[255,226,120]);
        for(let i=0;i<3;i++){ const y=29+i*11, mc=[[255,215,0],[200,205,215],[205,127,50]][i]; disc(b,144,y+3,4,mc); text7(b,String(i+1),142,y,[40,24,0]); text7(b,['DOMO-LAB','NIGHT FURY','PIXEL KING'][i],154,y,[255,236,190]); text7(b,String(9800-i*740),SW-8-tw7('9800'),y,[255,200,100]); }
      bloom(b,.35,2,120);
    });

  /* 15 ── GG ── */
  P('gg','GG','JEU VIDÉO',
    "« GG » géant aux lettres arc-en-ciel, rayons colorés qui tournent et pluie dense de confettis sur toute la largeur.",
    'Lettres arc-en-ciel + rayons + confettis',4,
    [['#ff3c78','Rose'],['#3cc8ff','Cyan'],['#ffe040','Jaune']],
    function(b,t){
      const C=4, p=t%C, ph=p/C;
      bgv(b,[14,8,30],[4,3,12]);
      rays(b,64,32,16,ph*TAU*.25,hsv(ph,.7,.7),.18);
      const S=42, s='GG', w=vtextW(s,S), bob=Math.sin(ph*TAU*2)*2, sc=1+.04*Math.sin(ph*TAU*4);
      vtext(b,s,64-w/2,11+bob,S,(x,y)=>hsv(((x-64)/60+ph)%1,.85,1),{th:S*.24,a:.22,add:true});
      vtext(b,s,64-w/2,11+bob,S,(x,y)=>hsv(((x-64)/60+ph*1+.0)%1,.8,1),{th:S*.2});
      for(let k=0;k<110;k++){ const sx=rnd(k,1)*SW-DX, sp=1+rnd(k,2)*1.6, y=((ph*sp*H*Math.ceil(sp)*1+rnd(k,3)*H)%(H+8))-4, rot=ph*TAU*Math.ceil(sp*2)+k; const cx=sx+Math.sin(ph*TAU*2+k)*5, c=hsv(rnd(k,4),.9,1), dx=Math.cos(rot)*2.4, dy=Math.sin(rot)*1.2; line(b,cx-dx,y-dy,cx+dx,y+dy,2,c,.95); }
      bloom(b,.3,2,120);
    });

  /* 16 ── Victoire ── */
  {
    const T='VICTOIRE', S=Math.min(46,Math.floor(224/(vtextW('VICTOIRE',10)/10))), TW=vtextW(T,S), C=5.2;
    const BGV=newBuf(); fill0(BGV,(x,y)=>{ const d=Math.hypot((x-SW/2)*.5,y-32), e=Math.exp(-d*d/1600); return [46+90*e,22+48*e,3+8*e]; });
    P('victoire','Victoire','JEU VIDÉO',
      "« VICTOIRE » en lettres géantes dorées traverse la dalle devant un soleil de rayons, sous des étincelles qui montent.",
      'Défilement géant + soleil rotatif',C,
      [['#ffc828','Or'],['#ffffff','Éclat'],['#643200','Fond']],
      function(b,t){ DX=0;
        const p=t%C, rot=p/C*TAU/ 6*1;
        b.set(BGV);
        rays(b,SW/2-DX,32,18,rot*6,[255,210,60],.12);
        const xc=(SW-TW)/2, x=p<1.7?lerp(SW+4,xc,easeOut(p/1.7)):p<C-1.7?xc:lerp(xc,-TW-4,easeIn((p-C+1.7)/1.7)), y=(H-S)/2+Math.sin(p/C*TAU*3)*1.5;
        vtext(b,T,x+2,y+3,S,[40,12,0],{th:S*.3,a:.9});
        vtext(b,T,x,y,S,(px,py)=>mix([232,206,120],[210,130,10],clamp((py-y)/S,0,1)),{th:S*.22});
        for(let k=0;k<70;k++){ const ph=(p/C*Math.ceil(1+k%3)+rnd(k,1))%1; disc(b,rnd(k,2)*SW,64-ph*70,1.2,[255,230,120],(1-ph)*.9,true); }
        bloom(b,.35,2,120);
      });
  }

  /* 17 ── Défaite ── */
  {
    const T='DÉFAITE', S=Math.min(42,Math.floor(224/(vtextW('DÉFAITE',10)/10))), TW=vtextW(T,S), C=5.6;
    P('defaite','Défaite','JEU VIDÉO',
      "« DÉFAITE » traverse lentement un écran délavé : le verre se fissure en étoile sur toute la largeur, parasites et vignettage sombre.",
      'Fissures larges + grésillement',C,
      [['#d21e1e','Rouge'],['#505055','Gris'],['#ffffff','Parasites']],
      function(b,t){ DX=0;
        const p=t%C, f25=Math.floor(p*25+1e-4);
        fill(b,(x,y)=>{ const g=26+10*Math.sin(y*.5+f25*.4)*.0; return [g,g,g+4]; });
        const cr=[[24,12,60,30,70,14,100,22],[24,12,10,34,2,60],[60,30,56,50,70,64],[70,14,80,0],[100,22,128,18],[60,30,40,58,30,64],[100,22,116,50,126,64]];
        for(const pts of cr){ const q=pts.map((v,i)=>(i%2?v:v*2)+((rnd(Math.floor(f25/3),i)-.5)*1.2)); polyline(b,[SW/2,32,...q],1.6,[8,8,10],.9); polyline(b,[SW/2,32,...q],.6,[150,150,160],.5); }
        const xc=(SW-TW)/2, x=p<1.9?lerp(SW+4,xc,easeOut(p/1.9)):p<C-1.9?xc:lerp(xc,-TW-4,easeIn((p-C+1.9)/1.9)), y=(H-S)/2;
        const jit=Math.floor(f25/2)%7===0?(rnd(f25,3)-.5)*8:0;
        vtext(b,T,x+jit,y,S,[130,10,10],{th:S*.3,a:.7});
        vtext(b,T,x+jit,y,S,[215,30,30],{th:S*.2});
        vtext(b,T,x+jit-1.5,y,S,[255,40,40],{th:S*.05,a:.5,add:true});
        for(let k=0;k<5;k++){ const y2=rnd(f25,k)*H, h=1+rnd(f25,k+9)*3, ox=(rnd(f25,k+3)-.5)*12; rect(b,0,y2,SW,h,[90,90,100],.25); }
        for(let k=0;k<320;k++){ const g=rnd(f25*7+k,1)*70; addPx(b,rnd(f25,k+40)*SW,rnd(f25,k+80)*H,g,g,g,.5); }
        vig(b,.8);
      });
  }

  /* 18 ── Game Over ── */
  {
    const GS=Math.min(40,Math.floor(200/(vtextW('GAME OVER',10)/10)));
    const C=12;
    P('gameover','Game Over','JEU VIDÉO',
      "Le classique des bornes d'arcade : « GAME OVER » géant rouge qui grésille, puis une pièce tourne, « INSERT COIN » clignote et neuf secondes de continuation s'égrènent.",
      'Texte géant + pièce + compte à rebours',C,
      [['#ff2828','Rouge'],['#ffd200','Pièce'],['#000000','Fond']],
      function(b,t){ DX=0;
        const p=t%C, f25=Math.floor(p*25+1e-4);
        clear(b,0,0,0);
        if(p<5.2){
          const a=fenetre(p,0,5.2,.3), jit=(rnd(f25,1)>.93)?(rnd(f25,2)-.5)*5:0;
          const w=vtextW('GAME OVER',GS), y=28-GS/2;
          glowText(b,'GAME OVER',SW/2-w/2+jit,y,GS,[255,40,40],[255,30,30],{th:GS*.2,a});
          for(let k=0;k<3;k++){ const yy=((p*30+k*21)%SW/2); rect(b,0,yy,SW,1,[255,60,60],.18); }
          centre(b,'SCORE 008450',47,10,[255,200,200],{th:1.5,a:clamp((p-.8)*2,0,1)*a});
          scan(b,.35);
        } else {
          const q=p-5.2, a=fenetre(p,5.2,C,.25);
          const sx=Math.abs(Math.cos(q*5)), cx=SW/2, cy=19;
          disc(b,cx,cy,14,[190,130,0],a); disc(b,cx,cy,Math.max(.5,14*sx),[255,210,0],a); if(sx>.4) vtext(b,'1',cx-3,cy-6,12,[150,90,0],{th:2,a:a*sx});
          glow(b,cx,cy,18,[255,200,0],.3*a);
          if(Math.floor(q*2.5)%2===0) centre(b,'INSERT COIN',37,12,[255,210,0],{th:2.4,a});
          const n=Math.max(0,9-Math.floor(q*1.15)); text7(b,'CONTINUE? '+n,SW/2-tw7('CONTINUE? 9')/2,53,[255,255,255],{a});
          scan(b,.3);
        }
        bloom(b,.3,2,110);
      });
  }

  /* 19 ── Press Start ── */
  P('pressstart','Press Start','JEU VIDÉO',
    "Un cadre de borne d'arcade dont les ampoules courent sur tout le pourtour, étoiles qui défilent ; « PRESS » puis « START » clignotent en rose et cyan.",
    'Cadre chenillard + étoiles + texte',4,
    [['#ffffff','Blanc'],['#ff3cc8','Rose'],['#3cc8ff','Cyan']],
    function(b,t){ DX=0;
      const C=4, p=t%C, ph=p/C;
      bgv(b,[10,6,28],[26,8,44]);
      for(let k=0;k<90;k++){ const x=(rnd(k,1)*SW-ph*SW*(1+k%3)+SW*4)%SW, y=rnd(k,2)*H; addPx(b,x,y,200,200,255,.35+.35*Math.sin(ph*TAU*2+k)); }
      const per=2*(SW+H-8), N=130;
      for(let i=0;i<N;i++){ let d=i/N*per, x,y; if(d<SW-6){x=3+d;y=3;} else if(d<SW-6+H-6){x=SW-3;y=3+d-(SW-6);} else if(d<2*(SW-6)+H-6){x=SW-3-(d-(SW-6)-(H-6));y=H-3;} else{x=3;y=H-3-(d-2*(SW-6)-(H-6));}
        const on=((i/N+ph*2)%1)<.5; disc(b,x,y,2,on?[255,230,120]:[90,70,30],1); if(on) glow(b,x,y,4,[255,200,60],.5); }
      rrect(b,7,7,SW-14,H-14,5,[200,60,200],.5,false,1);
      const a1=Math.floor(p*2.5)%2===0, a2=p>1.2;
      const w1=vtextW('PRESS',14), w2=vtextW('START',18);
      glowText(b,'PRESS',SW/2-w1/2,12,14,a1?[255,255,255]:[255,60,200],[255,60,200],{th:2.4});
      if(a2) glowText(b,'START',SW/2-w2/2,30,18,Math.floor(p*5)%2?[255,255,255]:CYA,CYA,{th:4});
      scan(b,.2); bloom(b,.35,2,100);
    });

  /* 20 ── AFK ── */
  P('afk','AFK','JEU VIDÉO',
    "Une tasse de café fume à gauche sous un croissant de lune, « AFK » respire en gris et trois Z s'envolent ; à droite, « DE RETOUR DANS 5 MIN » et la consigne de ne pas déranger.",
    'Tasse + AFK + panneau de retour',6,
    [['#9aa0b4','Gris'],['#78b4ff','Z'],['#060a18','Fond']],
    function(b,t){ DX=0;
      const C=6, p=t%C, br=.6+.4*Math.sin(p/C*TAU*2);
      bgv(b,[6,10,24],[3,5,12]);
      for(let k=0;k<60;k++) addPx(b,rnd(k,1)*SW-DX,rnd(k,2)*40,200,210,255,.2+.3*Math.abs(Math.sin(p/C*TAU*(1+k%3)+k)));
      disc(b,14,10,6,[220,226,240],.75); disc(b,16.5,8.5,5.2,[6,10,24],.6);
      const S=26;
      vtext(b,'AFK',58,18,S,[150,160,190],{th:S*.36,a:.15*br,add:true});
      vtext(b,'AFK',58,18,S,[150*br+40,160*br+40,190*br+50],{th:S*.2});
      // tasse
      rrect(b,10,32,28,24,5,(x,y)=>mix([250,250,255],[170,176,200],clamp((x-10)/28,0,1)));
      ring(b,40,43,6,2,[220,224,240]); disc(b,22,34,10,[70,40,20],0); ellipse(b,24,33.4,12,2.4,[96,56,30]);
      rect(b,6,56,36,3,[190,196,216]);
      for(let k=0;k<3;k++){ const ph=(cyc(p,C,1.5)+k/3)%1; const xx=22+Math.sin(ph*TAU*1.5+k)*5; polyline(b,[xx,30,xx+Math.sin(ph*TAU)*3,24-ph*8,xx-Math.sin(ph*TAU)*3,18-ph*12],2,[220,226,240],.35*(1-ph)); }
      for(let k=0;k<3;k++){ const ph=(cyc(p,C,2)+k/3)%1, S2=7+k*3+ph*3; vtext(b,'Z',126+ph*5+k*2,52-ph*40-k*2,S2,[120,180,255],{th:1.6,a:Math.sin(ph*Math.PI)*.9}); }
        DX=0;
        side(b,'DE RETOUR',150,5,12,[150,170,210]); side(b,'DANS 5 MIN',150,21,12,[200,215,255]);
        text7(b,'CAFE EN COURS',150,40,[130,150,190]); text7(b,'NE PAS DERANGER',150,49,[130,150,190]);
      bloom(b,.25,2,110);
    });

  /* 21 ── En direct ── */
  P('live','En direct','STREAM',
    "Le point rouge pulse à côté d'un grand « LIVE » avec le compteur de spectateurs, puis l'enseigne « ON AIR » s'allume en halo rouge ; onde audio sur toute la largeur.",
    'LIVE + ON AIR + onde audio panoramique',6,
    [['#ff1e1e','Rouge'],['#ffffff','Texte'],['#140000','Fond']],
    function(b,t){ DX=0;
      const C=6, p=t%C, pul=.7+.3*Math.sin(p/C*TAU*4);
      bgv(b,[20,2,4],[6,0,2]);
      const sw=p<3?1:0, on=p>=3?clamp((p-3)/.15,0,1):0;
      if(p<3.1){
        const a=fenetre(p,0,3.1,.2);
        glow(b,SW/2-84,30,14,[255,30,30],.9*pul*a); disc(b,SW/2-84,30,11*(.9+.1*pul),[255,30,30],a); disc(b,SW/2-86,27.5,3.4,[255,160,160],.7*a);
        vtext(b,'LIVE',SW/2-50,7,26,[255,60,60],{th:10,a:.2*a,add:true}); vtext(b,'LIVE',SW/2-50,7,26,[255,255,255],{th:4.6,a});
        const v=Math.round(1200+p*340); const s=v+' SPECTATEURS'; text7(b,s,SW/2-tw7(s)/2,43,[255,190,190],{a});
      } else {
        const a=fenetre(p,3,C,.2)*(on);
        const fl=rnd(Math.floor(p*25+1e-4),1)>.96?.7:1;
        rrect(b,SW/2-100,8,200,38,9,[30,4,6],a); rrect(b,SW/2-100,8,200,38,9,[255,60,60],a*fl,false,2);
        glow(b,SW/2,27,60,[255,30,30],.5*a*fl);
        const w=vtextW('ON AIR',28); glowText(b,'ON AIR',SW/2-w/2,13,28,[255,230,230],[255,40,40],{th:3.4,a:a*fl});
      }
      for(let i=0;i<82;i++){ const h=2+9*Math.abs(Math.sin(p/C*TAU*(3+i%5)+i))*Math.abs(Math.sin(i*.3+p/C*TAU)); rect(b,6+i*3,63-h,2,h,[255,70,70],.8); }
      bloom(b,.35,2,100);
    });

  /* 22 ── Blocs qui tombent (pixel art) ── */
  {
    const TT={I:[[0,0],[1,0],[2,0],[3,0]],O:[[0,0],[1,0],[0,1],[1,1]],T:[[0,0],[1,0],[2,0],[1,1]],S:[[1,0],[2,0],[0,1],[1,1]],Z:[[0,0],[1,0],[1,1],[2,1]],J:[[0,0],[0,1],[1,1],[2,1]],L:[[2,0],[0,1],[1,1],[2,1]]};
    const KEYS='IOTSZJL', COL=[[0,220,230],[245,220,0],[170,60,255],[0,220,60],[240,40,40],[40,80,255],[255,140,0]];
    const rot=c=>{ const r=c.map(([x,y])=>[-y,x]); const mx=Math.min(...r.map(a=>a[0])), my=Math.min(...r.map(a=>a[1])); return r.map(([x,y])=>[x-mx,y-my]); };
    const BW=10, BH=20;
    const simule=(seed)=>{
      const PIECES=[]; let board=Array.from({length:BH},()=>Array(BW).fill(0)); let tNow=.3;
      for(let i=0;i<14;i++){
        const ty=Math.floor(rnd(i+seed,7)*7); let cells=TT[KEYS[ty]], best=null;
        for(let r=0;r<4;r++){ const w=Math.max(...cells.map(c=>c[0]))+1;
          for(let col=0;col+w<=BW;col++){ let y=-2; const fits=yy=>cells.every(([cx,cy])=>{ const X=col+cx, Y=yy+cy; return Y<BH&&(Y<0||!board[Y][X]); }); while(fits(y+1)) y++;
            const hole=cells.reduce((s,[cx,cy])=>{ const X=col+cx,Y=y+cy+1; return s+((Y<BH&&Y>=0&&!board[Y][X]&&!cells.some(c=>c[0]===cx&&c[1]===cy+1))?1:0); },0);
            const b2=board.map(r2=>r2.slice()); cells.forEach(([cx,cy])=>{ if(y+cy>=0) b2[y+cy][col+cx]=ty+1; });
            const lines=b2.filter(r2=>r2.every(v=>v)).length;
            const sc=hole*6+(BH-(y+Math.max(...cells.map(c=>c[1]))))*1-lines*10+rnd(i*50+r+seed,col)*.5;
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
      return {PIECES,tEnd:tNow};
    };
    const SETS=[simule(0),simule(97)];
    const C=q02(Math.max(SETS[0].tEnd,SETS[1].tEnd)+.8);
    const CS=3, BY=2;
    function puits(b,set,BX,p,fadeEnd,side){
      const PIECES=set.PIECES;
      const cell=(gx,gy,c,a)=>{ const x=BX+gx*CS, y=BY+gy*CS; rect(b,x,y,CS,CS,[c[0]*.55,c[1]*.55,c[2]*.55],a); rect(b,x,y,CS-1,CS-1,c,a); rect(b,x,y,CS-1,1,[255,255,255],.35*a); };
      rect(b,BX-3,BY-1,BW*CS+6,BH*CS+2,[30,34,60]); rect(b,BX,BY,BW*CS,BH*CS,[4,4,10]);
      for(let y=0;y<BH;y++) for(let x=0;x<BW;x++) if((x+y)%2===0) rect(b,BX+x*CS,BY+y*CS,CS,CS,[10,10,22]);
      let cur=PIECES[0], idx=0;
      for(let i=0;i<PIECES.length;i++) if(p>=PIECES[i].t0){ cur=PIECES[i]; idx=i; }
      const started=p>=PIECES[0].t0, q=p-cur.t0;
      if(started){
        const landed=q>=cur.fall, T0=cur.t0+cur.fall+.12;
        const showClear=landed&&cur.full.length&&p>=T0&&p<T0+.4, afterClear=cur.full.length&&p>=T0+.4;
        const base=afterClear?cur.cleared:landed?cur.after:cur.before;
        for(let y=0;y<BH;y++) for(let x=0;x<BW;x++){ const v=base[y][x]; if(!v) continue;
          if(showClear&&cur.full.includes(y)){ const fl=Math.floor((p-T0)*14)%2; cell(x,y,fl?[255,255,255]:COL[v-1],fadeEnd); } else cell(x,y,COL[v-1],fadeEnd); }
        if(!landed){ const gy=Math.round(lerp(-2,cur.y,easeIn(q/cur.fall)*.6+q/cur.fall*.4)); cur.cells.forEach(([cx,cy])=>{ if(gy+cy>=0) cell(cur.col+cx,gy+cy,COL[cur.ty],fadeEnd); }); }
      }
      const lg=PIECES.slice(0,Math.max(0,idx)).reduce((s,x)=>s+x.full.length,0);
      const px0=side<0?BX-52:BX+BW*CS+8;
      text7(b,'SCORE',px0,6,[200,210,255]); text7(b,String(started?(idx*40+lg*100):0).padStart(5,'0'),px0,16,[255,255,255]);
      text7(b,'LIGNES',px0,32,[200,210,255]); text7(b,String(lg).padStart(2,'0'),px0,42,[255,255,255]);
      const nx=PIECES[Math.min(idx+1,PIECES.length-1)], nx0=side<0?BX+BW*CS+4:BX-28;
      text7(b,'NEXT',nx0,6,[200,210,255]); rect(b,nx0,18,24,18,[10,10,28]);
      nx.cells.forEach(([cx,cy])=>{ const x=nx0+2+cx*5, y=22+cy*5; rect(b,x,y,5,5,COL[nx.ty]); rect(b,x,y,4,1,[255,255,255],.35); });
    }
    P('blocs','Blocs qui tombent','JEU VIDÉO',
      "Deux puits de blocs côte à côte, deux parties en duel : les pièces tombent et s'emboîtent, les lignes complètes clignotent puis s'effacent ; score, lignes et pièce suivante de chaque joueur.",
      'Deux parties simulées + panneaux',C,
      [['#00dce6','Cyan'],['#f5dc00','Jaune'],['#aa3cff','Violet']],
      function(b,t){
        DX=0;
        const p=t%C;
        clear(b,6,6,18);
        const fadeEnd=1-clamp((p-(C-.5))/.4,0,1);
        puits(b,SETS[0],64,p,fadeEnd,-1); puits(b,SETS[1],SW-64-BW*CS,p,fadeEnd,1);
        vtext(b,'VS',SW/2-14,40,16,[255,200,90],{th:3});
        text7(b,'JOUEUR 1',12,52,[130,144,180]); text7(b,'JOUEUR 2',SW-12-tw7('JOUEUR 2'),52,[130,144,180]);
        voile(b,fenetre(p,0,C,.1));
      });
  }

  /* 23 ── Snake (pixel art) ── */
  {
    const GW=64, GH=16, X0=2, Y0=2, X1=61, Y1=13;
    const PATH=[]; for(let x=X0;x<=X1;x++) PATH.push([x,Y0]); for(let y=Y0+1;y<=Y1;y++) PATH.push([X1,y]); for(let x=X1-1;x>=X0;x--) PATH.push([x,Y1]); for(let y=Y1-1;y>Y0;y--) PATH.push([X0,y]);
    const N=PATH.length, APPLES=[30,70,112];
    P('snake','Snake','JEU VIDÉO',
      "Le serpent fait le tour d'un vaste terrain quadrillé de 64 cases en gobant trois pommes et grandit à chaque bouchée, sous le compteur de score.",
      'Terrain large + pommes + score',N/20,
      [['#28e650','Serpent'],['#ff2828','Pomme'],['#050a05','Fond']],
      function(b,t){ DX=0;
        const C=N/20, p=t%C, h=Math.floor(p*20+1e-4);
        clear(b,4,10,4);
        for(let y=0;y<GH;y++) for(let x=0;x<GW;x++){ rect(b,x*4,y*4,4,4,(x+y)%2?[7,16,7]:[5,12,5]); }
        rect(b,0,0,SW,2,[40,120,40]); rect(b,0,62,SW,2,[40,120,40]); rect(b,0,0,2,H,[40,120,40]); rect(b,SW-2,0,2,H,[40,120,40]);
        const eaten=APPLES.filter(a=>h>=a).length, len=4+eaten;
        for(const a of APPLES) if(h<a){ const [ax,ay]=PATH[a]; rect(b,ax*4+.5,ay*4+1,3,3,[255,40,40]); rect(b,ax*4+1,ay*4+1,1,1,[255,190,190]); rect(b,ax*4+2,ay*4,1,1,[60,180,60]); }
        for(let k=len-1;k>=0;k--){ const [sx,sy]=PATH[((h-k)%N+N)%N]; const c=k===0?[120,255,140]:mix([40,230,80],[10,120,30],k/len); rect(b,sx*4,sy*4,4,4,c); if(k>0) rect(b,sx*4+1,sy*4+1,2,2,[c[0]*.7,c[1]*.7,c[2]*.7]); }
        const [hx,hy]=PATH[h%N], [nx,ny]=PATH[(h+1)%N];
        rect(b,hx*4+(nx>hx?2:0),hy*4+(ny>hy?2:0)+((ny===hy)?0:0),1,1,[0,0,0]); rect(b,hx*4+(nx>hx?2:0)+(ny===hy?0:2),hy*4+(ny>hy?2:0)+(ny===hy?2:0),1,1,[0,0,0]);
        text7(b,'SCORE '+String(eaten*10).padStart(3,'0'),SW/2-20,28,[120,255,140],{a:.9});
        text7(b,'SNAKE',SW/2-14,40,[70,170,84]);
      });
  }

  /* 24 ── Pong (pixel art) ── */
  P('pong','Pong','JEU VIDÉO',
    "Deux raquettes aux extrémités d'un terrain de pleine largeur, une balle carrée qui file d'un bord à l'autre avec sa traînée, filet pointillé et gros scores.",
    'Terrain large + balle + scores',9.6,
    [['#ffffff','Blanc'],['#8cf0ff','Balle'],['#303040','Filet']],
    function(b,t){ DX=0;
      const C=9.6, p=t%C, tri=u=>{ u=((u%1)+1)%1; return u<.5?u*2:2-u*2; };
      clear(b,0,0,0);
      for(let y=2;y<64;y+=6) rect(b,SW/2-1,y,2,3,[48,48,64]);
      rect(b,0,0,SW,2,[255,255,255]); rect(b,0,62,SW,2,[255,255,255]);
      const bx=6+tri(p/C*2)*(SW-14), by=6+tri(p/C*3+.1)*(H-18);
      for(let k=1;k<8;k++){ const u=p-k*.025, x=6+tri(u/C*2)*(SW-14), y=6+tri(u/C*3+.1)*(H-18); rect(b,x,y,4,4,[140,240,255],.5*(1-k/8)); }
      const lx=6+tri((p-.0)/C*2); const left=tri(p/C*2)<.5;
      const ly=clamp(by-8,2,40)+0, ry=clamp(by-8+Math.sin(p/C*TAU*3)*3,2,40);
      const padL=clamp(6+tri((p-.05)/C*3+.1)*(H-18)-8,3,41), padR=clamp(6+tri((p+.12)/C*3+.1)*(H-18)-8,3,41);
      rect(b,4,padL,4,16,[255,255,255]); rect(b,SW-8,padR,4,16,[255,255,255]);
      rect(b,bx,by,4,4,[255,255,255]);
      const w=vtextW('04',22); vtext(b,'04',SW/4-w/2,8,22,[150,150,180],{th:4}); vtext(b,'02',3*SW/4-w/2,8,22,[150,150,180],{th:4});
      voile(b,1);
    });

  /* 25 ── Casse-briques (pixel art) ── */
  {
    const C=10, STEP=.01, NS=Math.round(C/STEP), COLS=24, ROWS=5, BWD=10, BHT=7, BX0=8, BY0=6;
    const BALLX=new Float32Array(NS+1), BALLY=new Float32Array(NS+1), PADX=new Float32Array(NS+1);
    const HIT=new Float32Array(COLS*ROWS).fill(1e9);
    { let x=SW/2,y=50,vx=90,vy=-62, pad=SW/2; const alive=new Uint8Array(COLS*ROWS).fill(1);
      for(let i=0;i<=NS;i++){
        BALLX[i]=x; BALLY[i]=y; PADX[i]=pad;
        pad+=clamp(x-pad,-2.8,2.8);
        x+=vx*STEP; y+=vy*STEP;
        if(x<3){ x=3; vx=Math.abs(vx); } if(x>SW-5){ x=SW-5; vx=-Math.abs(vx); } if(y<3){ y=3; vy=Math.abs(vy); }
        if(y>=56&&vy>0){ y=56; vy=-Math.abs(vy); vx=clamp(vx+(x-pad)*1.2,-140,140); if(Math.abs(vx)<40) vx=vx<0?-40:40; }
        const c=Math.floor((x-BX0)/BWD), r=Math.floor((y-BY0)/(BHT+1));
        if(c>=0&&c<COLS&&r>=0&&r<ROWS&&alive[r*COLS+c]&&y<BY0+ROWS*(BHT+1)){ alive[r*COLS+c]=0; HIT[r*COLS+c]=i*STEP; const ly=(y-BY0)-r*(BHT+1); vy=-vy; if(vy>0) y=BY0+(r+1)*(BHT+1)+1; else y=BY0+r*(BHT+1)-1; }
      } }
    const RC=[[255,60,60],[255,160,40],[250,230,40],[60,220,90],[60,140,255]];
    P('briques','Casse-briques','JEU VIDÉO',
      "La balle rebondit entre une raquette large et un mur de 24 colonnes de briques colorées sur cinq rangées ; chaque touche fait voler une brique en éclats.",
      'Mur de 120 briques + balle simulée',C,
      [['#ff3c3c','Rouge'],['#ffa028','Orange'],['#ffffff','Balle']],
      function(b,t){ DX=0;
        const p=t%C, i=Math.min(NS,Math.floor(p/STEP+1e-4)), f=clamp(p/STEP-i,0,1);
        clear(b,0,0,20);
        rect(b,0,0,SW,2,[120,120,150]); rect(b,0,0,2,H,[120,120,150]); rect(b,SW-2,0,2,H,[120,120,150]);
        let score=0;
        for(let r=0;r<ROWS;r++) for(let c=0;c<COLS;c++){ const ht=HIT[r*COLS+c]; if(p>=ht){ score++; const q=p-ht; if(q<.4){ const x=BX0+c*BWD, y=BY0+r*(BHT+1); for(let k=0;k<4;k++){ const dx=(k%2?1:-1)*q*30, dy=q*q*80-q*10; rect(b,x+2+k*2+dx,y+dy,3,2,RC[r],1-q/.4); } } continue; }
          const x=BX0+c*BWD, y=BY0+r*(BHT+1); rect(b,x,y,BWD-1,BHT,RC[r]); rect(b,x,y,BWD-1,1,[255,255,255],.4); rect(b,x,y+BHT-1,BWD-1,1,[0,0,0],.3); }
        const bx=lerp(BALLX[i],BALLX[Math.min(NS,i+1)],f), by=lerp(BALLY[i],BALLY[Math.min(NS,i+1)],f), pd=lerp(PADX[i],PADX[Math.min(NS,i+1)],f);
        for(let k=1;k<6;k++){ const j=Math.max(0,i-k*2); rect(b,BALLX[j]-2,BALLY[j]-2,4,4,[255,255,255],.25*(1-k/6)); }
        rect(b,bx-2.5,by-2.5,5,5,[255,255,255]);
        rect(b,pd-16,58,32,4,[200,200,230]); rect(b,pd-16,58,32,1,[255,255,255]); rect(b,pd-16,61,32,1,[110,110,150]);
        text7(b,String(score*10).padStart(3,'0'),104,62,[160,170,220],{a:.0});
        voile(b,fenetre(p,0,C,.2));
      });
  }

  /* 26 ── Creeper (pixel art) ── */
  {
    const C=6, F=["........",".XX..XX.",".XX..XX.","...XX...","..XXXX..","..XXXX..","..X..X..","........"];
    const SHARDS=Array.from({length:36},(_,i)=>({a:rnd(i,1)*TAU,v:30+rnd(i,2)*70,s:3+Math.floor(rnd(i,3)*3)*2,g:rnd(i,4)}));
    const TRIO=[{x:44,S:4,off:1.4,y:36},{x:212,S:5,off:3.1,y:34},{x:128,S:7,off:0,y:32}];
    P('creeper','Creeper','JEU VIDÉO',
      "Trois creepers de blocs verts à des profondeurs différentes sifflent chacun leur tour en gonflant et en clignotant, explosent avec cubes en feu et fumée, puis réapparaissent.",
      'Trois têtes pixel art + explosions décalées',C,
      [['#50c850','Vert'],['#0a0a0a','Visage'],['#ffb43c','Explosion']],
      function(b,t){
        DX=0;
        const p=t%C;
        for(let y=0;y<H;y+=4) for(let x=0;x<SW;x+=4){ const v=rnd(x,y); rect(b,x,y,4,4,[20+v*12,34+v*20,16+v*8]); }
        for(const cr of TRIO){
          const pc=(p+cr.off)%C, fuse=pc>=2&&pc<3.6, boom=pc>=3.6, q=boom?pc-3.6:0;
          const sw=fuse?1+((pc-2)/1.6)*.28:1, appear=pc>=5?easeOut((pc-5)/.9):pc<2?1:0, show=!boom||pc>=5;
          const cx=cr.x, cy=cr.y;
          if(show){
            const sc=cr.S*(pc>=5?appear:sw), hs=sc*4;
            const blink=fuse&&Math.floor(pc*(6+(pc-2)*10))%2===0;
            for(let r=0;r<8;r++) for(let c=0;c<8;c++){ const dark=F[r][c]==='X'; const n=rnd(c,r)*40; let col=dark?[8,10,8]:[60+n*.6,170+n*.5,60+n*.3]; if(blink) col=[col[0]+70,col[1]+45,col[2]+45]; rect(b,cx-hs+c*sc,cy-hs+r*sc,sc+.5,sc+.5,col); }
            rect(b,cx-hs,cy+hs+4,hs*2,3,[0,0,0],.3);
          }
          if(boom&&q<.12&&cr.S===7) flashAll(b,.25*(1-q/.12),[200,215,255]);
          if(boom&&q<1.4){ const a=1-q/1.4, k=cr.S/7;
            disc(b,cx,cy,q*70*k,[255,160,40],.5*a,true); disc(b,cx,cy,q*40*k,[255,240,160],.6*a,true);
            for(const s of SHARDS){ const x=cx+Math.cos(s.a)*s.v*q*1.4*k, y=cy+Math.sin(s.a)*s.v*q*k+q*q*30*s.g; rect(b,x,y,s.s*k+1,s.s*k+1,mix([40,200,40],[255,150,30],q/1.4),a); }
            for(let k2=0;k2<12;k2++){ const x=cx+(rnd(k2,5)-.5)*80*q*k, y=cy+(rnd(k2,6)-.5)*50*q*k-q*14; disc(b,x,y,(4+q*6)*k,[70,70,70],.35*a); } }
        }
        bloom(b,.2,2,140);
      });
  }

  /* 27 ── Cœurs de vie (pixel art) ── */
  {
    const C=8;
    const HR=[".XXX...XXX.","XHHXX.XXXXX","XHXXXXXXXXX","XXXXXXXXXXX","XXXXXXXXXXX",".XXXXXXXXX.","..XXXXXXX..","...XXXXX...","....XXX....",".....X....."];
    const PO=["...CCC...","...CCC...","...GGG...","..GGGGG..",".GGLLLGG.","GGLLLLLGG","GGLWLLLGG","GGLLLLLGG","GGLLLLLGG",".GGLLLGG.","..GGGGG.."];
    const XS=[0,1,2,3,4].map(i=>Math.round(SW/2+(i-2)*46-17));
    P('vies','Cœurs de vie','JEU VIDÉO',
      "Cinq grands cœurs pixelisés espacés sur la dalle : quatre coups les vident un par un, le dernier bat seul et la dalle rougit ; une potion arrive et les remplit en cascade.",
      'Cœurs échelle 3 + coups + potion',C,
      [['#ff2846','Rouge'],['#50ff8c','Soin'],['#302030','Vide']],
      function(b,t){ DX=0;
        const p=t%C, f25=Math.floor(p*25+1e-4);
        const hitT=[.9,1.6,2.3,3.0], healT=5.0, last=p>=3.6&&p<5;
        clear(b,10,6,16);
        for(let k=0;k<50;k++) addPx(b,rnd(k,1)*SW,rnd(k,2)*H,255,255,255,.15);
        let sh=0; for(const h of hitT) if(p>=h&&p<h+.25) sh=(rnd(f25,3)-.5)*4*(1-(p-h)/.25);
        for(let i=0;i<5;i++){
          const out=i>=1?hitT[4-i]:null;            // le 5e cœur part en premier, le 1er reste
          const dead=out!=null&&p>=out&&p<healT+(i)*.25, heal=p>=healT+i*.25;
          const full=heal||!dead;
          const beat=(i===0&&last)?1+.1*Math.max(0,Math.sin(p*7)):1;
          const y=17+(i===0&&last?-Math.abs(Math.sin(p*7))*2:0);
          const pal=full?{X:[235,30,60],H:[255,160,176]}:{X:[44,28,48],H:[60,40,64]};
          sprite(b,HR,XS[i]+(sh||0),y,pal,1,3);
          if(out!=null&&p>=out&&p<out+.3){ const a=1-(p-out)/.3; glow(b,XS[i]+16,34,16,[255,40,60],.8*a); for(let m=0;m<6;m++){ const an=m/6*TAU; disc(b,XS[i]+16+Math.cos(an)*(p-out)*60,34+Math.sin(an)*(p-out)*60,2,[255,60,80],a); } }
          if(heal&&p<healT+i*.25+.5){ const a=1-(p-healT-i*.25)/.5; glow(b,XS[i]+16,34,14,[80,255,140],.9*a); for(let m=0;m<4;m++) star(b,XS[i]+5+m*5,26-(1-a)*10,2,.8,4,0,[220,255,230],a,true); }
        }
        if(last) { vig(b,-1.4*(.5+.5*Math.sin(p*7))); }
        if(p>=healT-.6&&p<healT+1.4){ const q=(p-(healT-.6))/2, px0=lerp(140,-20,0); const x=lerp(SW-30,SW/2,easeOut(clamp((p-(healT-.6))/.6,0,1))), yy=lerp(60,6,easeOut(clamp((p-(healT-.6))/.6,0,1)))+(p>healT-.1?-easeIn((p-healT+.1)/1.2)*30:0);
          if(p<healT+1.2) sprite(b,PO,x-13,yy,{C:[180,120,60],G:[170,200,230],L:[80,255,140],W:[230,255,240]},1-clamp((p-healT-.8)/.4,0,1),3); }
        text7(b,'HP',4,2,[255,255,255],{a:.0});
        voile(b,fenetre(p,0,C,.2));
      });
  }

  /* 28 ── K.O. ── */
  {
    const KS=Math.min(38,Math.floor(230/(vtextW('K.O.',10)/10)));
    P('ko','K.O.','JEU VIDÉO',
      "« K.O. » géant s'écrase au centre : secousse, éclair, lignes d'impact qui s'étirent sur toute la largeur et étincelles ; les lettres passent du jaune au rouge.",
      'Texte géant + impact panoramique',4,
      [['#ffdc28','Jaune'],['#ff2814','Rouge'],['#ffffff','Éclair']],
      function(b,t){
        const C=4, p=t%C, q=clamp((p-.5)/.18,0,1), hit=p>=.68, hq=hit?p-.68:0;
        const shk=hit&&hq<.6?Math.exp(-hq*6):0, ox=(rnd(Math.floor(p*40),1)-.5)*8*shk, oy=(rnd(Math.floor(p*40),2)-.5)*8*shk;
        bgv(b,[24,4,6],[6,2,4]);
        if(hit) for(let k=0;k<30;k++){ const a=k/30*TAU, r0=20+hq*10, r1=60+hq*50; line(b,64+Math.cos(a)*r0*2.6,32+Math.sin(a)*r0*.7,64+Math.cos(a)*r1*2.6,32+Math.sin(a)*r1*.7,1.2,[255,200,80],Math.max(0,1-hq*1.4)*.8,true); }
        const S=KS*(p<.68?(4-3*easeIn(q)):1+.06*Math.exp(-hq*8)), w=vtextW('K.O.',S);
        const heat=clamp((p-.9)/2,0,1), col=mix([232,190,30],[225,40,20],heat);
        if(p>=.5){ const a=clamp((p-.5)/.1,0,1);
          vtext(b,'K.O.',64-w/2+ox+2,32-S/2+oy+2,S,[40,4,4],{th:S*.3,a});
          vtext(b,'K.O.',64-w/2+ox,32-S/2+oy,S,col,{th:S*.28,a});
          }
        if(p<.6){ centre(b,'ROUND 1',24,16,[255,255,255],{th:1.8,a:1-p/.6*.0}); }
        flashAll(b,hit&&hq<.1?.12*(1-hq/.1):0,[160,170,220]);
        if(hit) for(let k=0;k<50;k++){ const a=rnd(k,5)*TAU, v=40+rnd(k,6)*90; disc(b,64+Math.cos(a)*v*hq*2.6,32+Math.sin(a)*v*hq+hq*hq*30,1.4,[255,230,120],Math.max(0,1-hq*1.1),true); }
        voile(b,1-clamp((p-3.7)/.3,0,1));
        bloom(b,.35,2,120);
      });
  }

  /* 29 ── 1UP ── */
  P('oneup','1UP','JEU VIDÉO',
    "Le champignon vert à pois blancs bondit à gauche et « 1UP » monte avec ses étincelles ; à droite, le compteur de vies passe de 3 à 4 avec ses petits champignons.",
    'Champignon + 1UP + compteur de vies',3,
    [['#3cf050','Vert'],['#ffffff','Pois'],['#001000','Fond']],
    function(b,t){ DX=0;
      const C=3, p=t%C;
      bgv(b,[0,18,4],[0,4,0]);
      const jq=clamp(p/.5,0,1), jy=40-Math.sin(jq*Math.PI)*20+(p>.5?0:0)+Math.abs(Math.sin(clamp((p-.5)/1,0,1)*Math.PI*2))*(p>.5&&p<1.5?-6:0);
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
      for(let k=0;k<40;k++){ const ph=(cyc(p,C,1.5)+rnd(k,1))%1, sx=-DX+rnd(k,2)*SW, sy=56-ph*50; star(b,sx,sy,2.4*Math.sin(ph*Math.PI)+.01,.8,4,0,[190,255,200],.9*a,true); }
        DX=0;
        side(b,'VIES',146,6,12,[130,255,140]); side(b,'X 0'+(p>.6?4:3),146,24,20,[230,255,230]);
        for(let i=0;i<4;i++){ const on=i<(p>.6?4:3); const x=150+i*24; ellipse(b,x,54,8,5.4,on?[60,230,80]:[30,50,30]); rect(b,x-5,55,10,4,on?[240,225,190]:[50,50,40]); disc(b,x-3,52,1.6,[255,255,255],on?1:.3); disc(b,x+3,52,1.6,[255,255,255],on?1:.3); }
      bloom(b,.3,2,110);
    });

  /* 30 ── Coffre légendaire ── */
  P('butin','Coffre légendaire','JEU VIDÉO',
    "Le coffre s'ouvre sur un faisceau orange légendaire qui jaillit vers le ciel, et les pièces d'or tombent en pluie sur toute la largeur en tournant sur elles-mêmes.",
    'Coffre + faisceau + pluie de pièces large',5,
    [['#a05a14','Bois'],['#e6b428','Or'],['#ff8c14','Légendaire']],
    function(b,t){
      const C=5, p=t%C;
      bgv(b,[22,12,6],[6,3,2]);
      const op=easeOut(clamp((p-.8)/.5,0,1))*(1-easeIn(clamp((p-4.3)/.6,0,1)));
      const k=1.5, cx=64, cy=36;
      if(op>0){
        poly(b,[cx-26*k,cy-6*k,cx-8*k,-4,cx+8*k,-4,cx+26*k,cy-6*k],[255,140,20],.35*op,true);
        poly(b,[cx-14*k,cy-6*k,cx-3*k,-4,cx+3*k,-4,cx+14*k,cy-6*k],[255,220,120],.5*op,true);
        for(let j=0;j<12;j++){ const a=-Math.PI/2+(j-5.5)*.22+Math.sin(p/C*TAU)*.03; poly(b,[cx,cy-8,cx+Math.cos(a-.03)*100,cy-8+Math.sin(a-.03)*100,cx+Math.cos(a+.03)*100,cy-8+Math.sin(a+.03)*100],[255,170,40],.12*op,true); }
        glow(b,cx,cy-8,30,[255,150,30],.9*op);
      }
      rrect(b,cx-24*k,cy,48*k,16*k,2*k,(x,y)=>mix([170,100,36],[90,48,14],clamp((y-cy)/(16*k),0,1)));
      for(const x of [cx-18*k,cx+14*k]) rect(b,x,cy,4*k,16*k,[230,180,40]);
      rect(b,cx-24*k,cy,48*k,2*k,[230,180,40]); rect(b,cx-24*k,cy+14*k,48*k,2*k,[200,150,30]);
      for(const j of [-20,20]) rect(b,cx+j*k-1,cy+5*k,2*k,2*k,[255,240,160]);
      const lift=op>0?op:0, lh=lift*18*k;
      if(lift>0){ poly(b,[cx-22*k,cy-1,cx-17*k,cy-1-lh,cx+17*k,cy-1-lh,cx+22*k,cy-1],(x,y)=>mix([70,36,12],[150,86,30],clamp((cy-y)/Math.max(1,lh),0,1)));
        line(b,cx-17*k,cy-1-lh,cx+17*k,cy-1-lh,2.4,[230,180,40]); line(b,cx-22*k,cy-1,cx-17*k,cy-1-lh,2,[230,180,40]); line(b,cx+22*k,cy-1,cx+17*k,cy-1-lh,2,[230,180,40]); }
      else { poly(b,[cx-24*k,cy,cx-22*k,cy-10*k,cx+22*k,cy-10*k,cx+24*k,cy],(x,y)=>mix([190,112,40],[120,64,20],clamp((y-cy+10*k)/(10*k),0,1)));
        for(const x of [cx-18*k,cx+14*k]) poly(b,[x,cy,x+.5,cy-10*k,x+4*k,cy-10*k,x+4*k,cy],[230,180,40]);
        rect(b,cx-8*k,cy-1,16*k,6*k,[230,180,40]); disc(b,cx,cy+3*k,2.4,[60,30,10]); }
      if(op>0) { glow(b,cx,cy,20,[255,220,120],.7*op); }
      // pieces
      for(let k=0;k<80;k++){ const ph=((p/C*Math.ceil(1+k%2))+rnd(k,1))%1; const t0=.2+rnd(k,2)*.5; const x=-DX+rnd(k,3)*SW, y=-6+ph*66; const sx=Math.abs(Math.cos(ph*14+k)); if(p>.3&&p<4.6) { ellipse(b,x,y,Math.max(.6,3*sx),3,[240,190,40]); ellipse(b,x,y,Math.max(.3,1.6*sx),1.6,[255,240,150]); } }
      bloom(b,.35,2,120);
    });

  /* 31 ── Combat de boss ── */
  P('boss','Combat de boss','JEU VIDÉO',
    "Bandes de danger jaunes et noires sur toute la largeur, « WARNING » géant clignotant sous deux sirènes, puis « BOSS » en énorme dans un écran qui tremble.",
    'Bandes de danger + alerte + texte géant',5,
    [['#ffd200','Danger'],['#ff1e1e','Alerte'],['#140000','Fond']],
    function(b,t){ DX=0;
      const C=5, p=t%C, f25=Math.floor(p*25+1e-4), warn=p<2.6;
      const shk=!warn?Math.exp(-(p-2.6)*3)*5+1:0, ox=(rnd(f25,1)-.5)*shk, oy=(rnd(f25,2)-.5)*shk;
      const bl=Math.floor(p*4)%2===0;
      fill(b,(x,y)=>warn?[bl?60:24,2,4]:[40+14*Math.sin(p*20),2,4]);
      const off=cyc(p,C,1)*16*4;
      const band=(y0,dir)=>{ for(let y=y0;y<y0+10;y++) for(let x=0;x<SW;x++){ const u=((x+(dir>0?1:-1)*off+y*1.0)%16+16)%16; const c=u<8?[255,210,0]:[18,18,18]; const i=(y*SW+x)*3; b[i]=c[0]; b[i+1]=c[1]; b[i+2]=c[2]; } };
      band(0,1); band(54,-1);
      if(warn){
        const s='WARNING', S=30, w=vtextW(s,S), a=bl?1:.5;
        glowText(b,s,SW/2-w/2,17,S,[255,40,40],[255,30,30],{th:S*.2,a});
        poly(b,[64,13,70,25,58,25],[255,210,0],.0);
        const sx=cyc(p,C,1.2)*(SW+60)-40; poly(b,[sx,12,sx+30,12,sx+10,52,sx-20,52],[255,40,40],.08,true);
        glow(b,10,32,16,[255,30,30],bl?.8:.2); glow(b,SW-10,32,16,[255,30,30],bl?.8:.2);
      } else {
        const q=p-2.6, S=28*easeOut(q/.2)+1, s='BOSS', w=vtextW(s,S);
        vtext(b,s,SW/2-w/2+ox+3,32-S/2+oy+3,S,[40,0,0],{th:S*.26});
        vtext(b,s,SW/2-w/2+ox,32-S/2+oy,S,(x,y)=>mix([255,230,80],[255,40,20],clamp((y-(32-S/2))/S,0,1)),{th:S*.28});
        vtext(b,s,SW/2-w/2+ox,32-S/2+oy,S,[255,255,255],{th:S*.06,a:.5});
        flashAll(b,q<.12?.24*(1-q/.12):0,[200,215,255]);
      }
      voile(b,fenetre(p,0,C,.15));
      bloom(b,.3,2,120);
    });

  /* 32 ── Ping ── */
  {
    const val=i=>{ i=((i%64)+64)%64; const base=22+rnd(i,1)*18; return base+(rnd(i,5)>.88?60+rnd(i,6)*70:0)+(i>=12&&i<=15?30:0); };
    const col=v=>v<60?[40,230,90]:v<100?[255,200,0]:[255,50,40];
    P('ping','Ping','JEU VIDÉO',
      "La latence en direct : valeur et signal en grand à gauche, historique de 70 barres qui défile sur toute la largeur, vert, jaune ou rouge selon le lag.",
      'Valeur + histogramme panoramique',8,
      [['#28e65a','Bon'],['#ffc800','Moyen'],['#ff3228','Lag']],
      function(b,t){ DX=0;
        const C=8, p=t%C, s0=Math.floor(p*8+1e-4);
        bgv(b,[8,10,20],[4,5,12]);
        const v=Math.round(val(s0)), c=col(v), s=String(v), S=22, w=vtextW(s,S);
        vtext(b,s,6,16,S,c,{th:S*.3,a:.15,add:true}); vtext(b,s,6,16,S,[c[0],c[1],c[2]],{th:S*.18});
        text7(b,'MS',8+w,31,[150,160,190]);
        text7(b,'PING',6,4,[130,144,180]);
        for(let k=0;k<4;k++){ const on=v<60?k<4:v<100?k<3:k<1; rect(b,6+k*5,52-k*3,3,6+k*3,on?c:[40,46,66]); }
        rect(b,64,6,1,52,[40,46,70]);
        const bx=70, N=Math.floor((SW-80)/2.5);
        for(let g=0;g<4;g++) line(b,66,12+g*14,SW-4,12+g*14,.5,[30,36,58],.8);
        for(let i=0;i<N;i++){ const idx=s0-(N-1)+i, vv=val(idx), h=clamp(vv/160*44,2,46), cc=col(vv); rect(b,bx+i*2.5+(1-(p*4%1))*0,62-h,2,h,cc,.85); rect(b,bx+i*2.5,62-h,2,1,[255,255,255],.35); }
        bloom(b,.2,2,140);
      });
  }

  /* 33 ── Clavier RVB ── */
  {
    const ROWS=[[26,0],[24,2],[24,3],[22,4]], KEYS=[];
    ROWS.forEach(([n,off],r)=>{ for(let c=0;c<n;c++) KEYS.push([6+off*3+c*9.3,6+r*10.5,8,8]); });
    KEYS.push([6+9.3*6,6+4*10.5,110,8]);
    const EV=Array.from({length:13},(_,i)=>({t:.2+i*.28+rnd(i,1)*.15,k:Math.floor(rnd(i,2)*KEYS.length)}));
    P('clavier','Clavier RVB','JEU VIDÉO',
      "Un clavier gamer pleine largeur vu de dessus : vague arc-en-ciel sur ses 90 touches et douze ondes blanches qui se propagent à chaque frappe.",
      'Clavier large + vague + ondes',4,
      [['#ff3c3c','Rouge'],['#3cff78','Vert'],['#3c78ff','Bleu']],
      function(b,t){ DX=0;
        const C=4, p=t%C, ph=p/C;
        clear(b,4,4,8);
        rrect(b,2,2,SW-4,H-4,4,[12,14,24]);
        for(const [kx,ky,kw,kh] of KEYS){
          const cxk=kx+kw/2, cyk=ky+kh/2;
          let l=0; for(const e of EV){ const age=((p-e.t)%C+C)%C; if(age<1){ const [ex,ey,ew,eh]=KEYS[e.k]; const d=Math.hypot(cxk-ex-ew/2,cyk-ey-eh/2), r=age*150; l+=Math.max(0,1-Math.abs(d-r)/9)*(1-age); } }
          l=clamp(l,0,1.4);
          const c=hsv(((kx/SW)*1.5+ph)%1,.95,.55+.4*Math.sin(kx*.05+ph*TAU)*0+.35);
          rrect(b,kx,ky,kw,kh,1.8,[c[0]*.45+255*l*.7,c[1]*.45+255*l*.7,c[2]*.45+255*l*.7]);
          rrect(b,kx+1,ky+1,kw-2,kh-2,1.4,[c[0]*.2,c[1]*.2,c[2]*.2],.85);
          glow(b,cxk,cyk,5,c,.12+.4*l);
        }
        for(let x=0;x<SW;x++){ const c=hsv((x/SW+ph)%1,1,1); addPx(b,x,H-3,c[0],c[1],c[2],.6); addPx(b,x,2,c[0],c[1],c[2],.6); }
        bloom(b,.35,2,60);
      });
  }

  /* 34 ── ACE ── */
  P('ace','ACE','JEU VIDÉO',
    "Cinq crânes espacés sur la dalle s'allument un à un en rouge incandescent, puis « ACE » éclate en or avec ses rayons : l'équipe adverse est tombée.",
    'Crânes + rayons + titre doré',6,
    [['#ff2828','Rouge'],['#ffc828','Or'],['#140a00','Fond']],
    function(b,t){ DX=0;
      const C=6, p=t%C;
      bgv(b,[16,6,6],[4,2,2]);
      const ace=p>=3.6, q=ace?p-3.6:0;
      for(let i=0;i<5;i++){
        const on=clamp((p-.4-i*.6)/.2,0,1), cx=SW/2+(i-2)*46, cy=ace?51:36, s=1;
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
        const S=26*easeOut(q/.3)+.01, w=vtextW('ACE',S);
        rays(b,SW/2-DX,18,28,q*.4,[255,200,40],.12*Math.min(1,q*3));
        glowText(b,'ACE',SW/2-w/2,4,S,[255,236,150],[255,190,40],{th:S*.22});
        vtext(b,'ACE',SW/2-w/2,4,S,[255,255,255],{th:S*.05,a:.6});
        flashAll(b,Math.max(0,.24-q*.8),[255,230,160]);
        for(let k=0;k<30;k++){ const a=rnd(k,3)*TAU, v=30+rnd(k,4)*80; disc(b,SW/2+Math.cos(a)*v*q*2.8,22+Math.sin(a)*v*q*.7+q*q*20,1.2,[255,210,80],Math.max(0,1-q*.6),true); }
      }
      voile(b,1-clamp((p-5.6)/.4,0,1));
      bloom(b,.35,2,110);
    });
  })(128);
})();

/* ═════ MANGA & ANIME — 12 animations ═════
   Realise par domo-lab31 - Kenny3231
   Yeux d'anime detailles, sharingan, kamehameha, rasengan, lignes de vitesse,
   chakra a neuf queues, pavillon pirate, ailes, scouter, sakura. */
(()=>{
  /* Port 256x64 : la scene 128x64 est composee au centre (DX), les fonds et
     les lueurs occupent toute la largeur SW ; W vaut 128 a l'interieur. */
  const SW=W, OX=(SW-128)/2; let DX=0;
  const P0=P, line0=line, polyline0=polyline, poly0=poly, disc0=disc, ring0=ring, arc0=arc, glow0=glow, star0=star, ellipse0=ellipse, rect0=rect, rrect0=rrect, vtext0=vtext, text30=text3, text70=text7, sprite0=sprite, setPx0=setPx, addPx0=addPx, fill0=fill;
  ((W)=>{
  const sh=c=>typeof c==='function'?(x,y)=>c(x-DX,y):c;
  const shp=p=>p.map((v,i)=>i%2?v:v+DX);
  const sho=o=>o&&(o.x0!=null||o.x1!=null)?Object.assign({},o,{x0:o.x0==null?o.x0:o.x0+DX,x1:o.x1==null?o.x1:o.x1+DX}):o;
  const line=(b,x0,y0,x1,y1,...r)=>line0(b,x0+DX,y0,x1+DX,y1,...r);
  const polyline=(b,p,...r)=>polyline0(b,shp(p),...r);
  const poly=(b,p,c,...r)=>poly0(b,shp(p),sh(c),...r);
  const disc=(b,x,y,r,c,...q)=>disc0(b,x+DX,y,r,sh(c),...q);
  const ring=(b,x,...r)=>ring0(b,x+DX,...r);
  const arc=(b,x,...r)=>arc0(b,x+DX,...r);
  const glow=(b,x,...r)=>glow0(b,x+DX,...r);
  const star=(b,x,...r)=>star0(b,x+DX,...r);
  const ellipse=(b,x,y,rx,ry,c,...r)=>ellipse0(b,x+DX,y,rx,ry,sh(c),...r);
  const rect=(b,x,y,w,h,c,...r)=>rect0(b,x+DX,y,w,h,sh(c),...r);
  const rrect=(b,x,y,w,h,r,c,...q)=>rrect0(b,x+DX,y,w,h,r,sh(c),...q);
  const vtext=(b,s,x,y,z,c,o)=>vtext0(b,s,x+DX,y,z,sh(c),sho(o));
  const text3=(b,s,x,y,c,o)=>text30(b,s,x+DX,y,sh(c),sho(o));
  const text7=(b,s,x,y,c,o)=>text70(b,s,x+DX,y,sh(c),sho(o));
  const sprite=(b,rows,x,y,...r)=>sprite0(b,rows,x+DX,y,...r);
  const setPx=(b,x,...r)=>setPx0(b,x+DX,...r);
  const addPx=(b,x,...r)=>addPx0(b,x+DX,...r);
  const fill=(b,fn)=>fill0(b,(x,y)=>fn(x-DX,y));
  const P=(id,n,tag,desc,fx,C,cols,render,extra)=>P0(id,n,tag,desc,fx,C,cols,function(b,t,...r){ DX=OX; return render.call(this,b,t,...r); },extra);

  const flashAll=(b,k,col)=>{ if(k>.01) for(let i=0;i<b.length;i+=3){ b[i]+=col[0]*k; b[i+1]+=col[1]*k; b[i+2]+=col[2]*k; } };
  const cov=(dx,dy,rx,ry)=>clamp((1-Math.hypot(dx/rx,dy/ry))*Math.min(rx,ry)+.5,0,1);
  const mixTo=(c,d,k)=>[c[0]+(d[0]-c[0])*k,c[1]+(d[1]-c[1])*k,c[2]+(d[2]-c[2])*k];

  /* Oeil en amande : col(dx,dy) donne la couleur, blink 0..1 ferme la paupiere. */
  function oeil(b,cx,cy,rx,ry,blink,col){
    const X0=Math.max(-OX,Math.floor(cx-rx-1)), X1=Math.min(W-1+OX,Math.ceil(cx+rx+1)), Y0=Math.max(0,Math.floor(cy-ry-3)), Y1=Math.min(H-1,Math.ceil(cy+ry+3));
    for(let y=Y0;y<=Y1;y++) for(let x=X0;x<=X1;x++){
      const u=(x-cx)/rx; if(u<-1||u>1) continue;
      const base=Math.pow(1-u*u,.85), dy=y-cy, hh=(dy<0?ry:ry*.82)*base*(1-blink);
      const k=clamp(hh-Math.abs(dy)+.5,0,1); if(k<=0) continue;
      const c=col(x-cx,dy); setPx(b,x,y,c[0],c[1],c[2],k);
    }
  }
  function oeilW(b,cx,cy,rx,ry,blink,col,xa,xb){
    const X0=Math.max(xa,Math.floor(cx-rx-1)), X1=Math.min(xb,Math.ceil(cx+rx+1)), Y0=Math.max(0,Math.floor(cy-ry-3)), Y1=Math.min(H-1,Math.ceil(cy+ry+3));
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
      "Deux grands yeux d'anime très écartés : sclère ombrée, iris dégradé qui change de teinte, double éclat, cils épais, regard qui balaye et clignement, sur un fond à trame de points.",
      'Yeux procéduraux + iris changeant',C,
      [['#eef2ff','Sclère'],['#3c8cff','Iris'],['#ffffff','Éclat']],
      function(b,t){
        const p=t%C, ph=p/C;
        fill(b,(x,y)=>{ const g=y/H; const base=mix([128,84,108],[84,98,132],g); const dx=(x%4)-1.5, dy=(y%4)-1.5; const r=1.6*(1-g)*(1-Math.abs(x-64)/80); const d=dx*dx+dy*dy<r*r?.12:0; return [base[0]*(1-d),base[1]*(1-d*.8),base[2]]; });
        const blink=fenetre(p,3.0,3.5,.1)+fenetre(p,3.7,4.0,.08);
        const bl=clamp(blink,0,1);
        const lx=Math.sin(ph*TAU)*5, ly=Math.sin(ph*TAU*2)*1.6;
        const hue=ph;
        for(const sg of [-1,1]){
          const cx=64+sg*58, cy=34, rx=32, ry=26;
          const ix=lx*.9+sg*0, iy=ly+1, R=18;
          oeil(b,cx,cy,rx,ry,bl,(dx,dy)=>{
            const d=Math.hypot(dx-ix,dy-iy);
            if(d<R+.6){
              const k=clamp(R+.6-d,0,1);
              let c;
              if(d<7) c=[10,8,22];
              else { const tt=(d-7)/(R-7); const hh=hue+tt*.08; c=hsv(hh,.8,.55+.45*(1-tt)*(1+(dy-iy)/R*.3)); if(tt>.8) c=mixTo(c,[10,8,28],(tt-.8)*3); }
              const hl=Math.hypot(dx-ix+5.2,dy-iy+5.4), h2=Math.hypot(dx-ix-5,dy-iy-5.4);
              const kk=clamp(4.3-hl,0,1), k2=clamp(2-h2,0,1)*.8;
              c=mixTo(c,[225,225,235],Math.max(kk,k2));
              const sc=[196,200,216]; return mixTo(sc,c,k);
            }
            const sh=clamp(1+dy/ry*.12-.05,.82,1)*(dy<-ry*.5?.9:1);
            return [196*sh,200*sh,214*sh];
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
    const C=6, CX=64, CY=32, SC={};
    const tomoe=(b,cx,cy,r,a,s)=>{ const hx=cx+Math.cos(a)*r, hy=cy+Math.sin(a)*r;
      for(let k=0;k<14;k++){ const aa=a-k*.085; disc(b,cx+Math.cos(aa)*r*(1-k*.004),cy+Math.sin(aa)*r*(1-k*.004),s*(1-k*.065)+.4,[8,0,4]); }
      disc(b,hx,hy,s,[8,0,4]); };
    /* calques statiques (fond, sclere, cils) construits une fois : l'oeil entier ne se redessine plus a chaque image */
    function cache(){
      if(SC.bg) return SC;
      SC.bg=newBuf(); fill0(SC.bg,(x,y)=>{ const d=Math.hypot((x-128)*.3,y-32); return [10+20*Math.exp(-d*d/900),2,4+6*Math.exp(-d*d/900)]; });
      SC.eye=newBuf(); oeil(SC.eye,CX,CY,112,30,0,(dx,dy)=>{ const v=clamp(1-Math.abs(dy)/29*.4,.5,1); return [240*v,228*v,232*v]; });
      SC.em=newBuf(); oeil(SC.em,CX,CY,112,30,0,()=>[255,255,255]);
      SC.lash=newBuf(); lash(SC.lash,CX,CY,112,30,0,3.6,1); lash(SC.lash,CX,CY,112,30,0,0,-1);
      return SC;
    }
    P('sharingan','Sharingan','ANIME',
      "Un immense œil allongé sur toute la dalle : l'iris écarlate se contracte par à-coups et trois tomoe tournent autour de la pupille sous une aura sombre.",
      'Œil panoramique + tomoe rotatifs',C,
      [['#e00020','Rouge'],['#000000','Tomoe'],['#ff6a7a','Reflet']],
      function(b,t){
        const p=t%C, ph=p/C, c=cache();
        const pulse=Math.pow(Math.abs(Math.sin(ph*TAU*2)),6);
        const R=26-3*pulse, pr=4+4*pulse, rot=ph*TAU*2;
        b.set(c.bg);
        glow(b,CX,CY,50,[255,0,30],.35+.2*pulse);
        for(let i=0;i<b.length;i+=3){ const k=c.em[i]/255; if(k<=0) continue; b[i]=b[i]*(1-k)+c.eye[i]; b[i+1]=b[i+1]*(1-k)+c.eye[i+1]; b[i+2]=b[i+2]*(1-k)+c.eye[i+2]; }
        oeilW(b,CX,CY,112,30,0,(dx,dy)=>{
          const d=Math.hypot(dx,dy);
          if(d<R+.6){ const k=clamp(R+.6-d,0,1); let col;
            if(d<pr) col=[6,0,2]; else { const tt=(d-pr)/(R-pr); col=mix([255,70,70],[170,0,20],clamp(tt*1.1,0,1)); if(tt>.9) col=mixTo(col,[60,0,8],(tt-.9)*8); }
            if(Math.abs(d-16)<.9) col=[10,0,4];
            const sh=Math.hypot(dx+9,dy+9); col=mixTo(col,[255,190,190],clamp(2.8-sh,0,1)*.7);
            return mixTo([235,225,230],col,k); }
          const v=clamp(1-Math.abs(dy)/29*.4,.5,1); return [240*v,228*v,232*v];
        },CX-R-2,CX+R+2);
        for(let i=0;i<b.length;i+=3){ const k=c.lash[i+2]/26; if(k<=0) continue; b[i]=b[i]*(1-k)+18*k; b[i+1]=b[i+1]*(1-k)+12*k; b[i+2]=b[i+2]*(1-k)+26*k; }
        ring(b,CX,CY,R,.8,[40,0,6],.9);
        for(let i=0;i<3;i++) tomoe(b,CX,CY,16,rot+i*TAU/3,5);
        disc(b,CX,CY,pr,[4,0,2]);
        disc(b,CX-8,CY-9,2.4,[255,255,255],.85); disc(b,CX+9,CY+7,1.2,[255,255,255],.6);
        bloom(b,.3,2,110);
      });
  }

  /* 4 ── Lignes de vitesse ── */
  {
    const C=5, NL=130;
    const L=Array.from({length:NL},(_,i)=>({a:rnd(i,1)*TAU,off:rnd(i,2),len:12+rnd(i,3)*34,w:.5+rnd(i,4)*1.6,sp:1+Math.floor(rnd(i,5)*3)}));
    const BURST=(()=>{ const r=[]; for(let i=0;i<28;i++){ const a=i/28*TAU, R=i%2?15:30+((i*7)%5)*3; r.push(Math.cos(a)*R*2.8,Math.sin(a)*R*.95); } return r; })();
    P('speedlines','Lignes de vitesse','MANGA',
      "Des lignes d'action convergent vers le centre sur toute la largeur, un impact jaune en étoile dentelée éclate avec son « DON! », puis les lignes repartent.",
      'Lignes radiales larges + impact',C,
      [['#ffffff','Lignes'],['#ffe14d','Impact'],['#101014','Fond']],
      function(b,t){
        const p=t%C, imp=p>=2.5&&p<3.5, q=imp?(p-2.5):0;
        const k=imp?0:1;
        fill(b,(x,y)=>{ const d=Math.hypot((x-64)*.7,y-32)/60; return imp?[130*(1-d*.4),88*(1-d*.5),24]:[10+10*d,10+10*d,24+14*d]; });
        if(!imp||q<.18) for(const l of L){
          const ph=((cyc(p,C,C/l.sp)*1+l.off)%1), R0=110*(1-ph)+10, c=Math.cos(l.a), s=Math.sin(l.a)*.62;
          const r1=R0, r2=R0+l.len*(imp?.5:1);
          const a=imp?1-q/.18:1;
          line(b,64+c*r1*2.2,32+s*r1,64+c*r2*2.2,32+s*r2,l.w,[200,210,230],.7*a,false);
        }
        if(imp){
          const sc=easeOut(q/.15)*(1-easeIn(clamp((q-.7)/.3,0,1)));
          poly(b,tf(BURST,64,32,sc*1.1),[200,170,90]); poly(b,tf(BURST,64,32,sc*.85),[200,130,30]);
          const S=36*sc, w=vtextW('DON!',S); if(S>1){ vtext(b,'DON!',64-w/2+2,32-S/2+2,S,[30,10,10],{th:S*.3,slant:.18}); vtext(b,'DON!',64-w/2,32-S/2,S,[255,40,40],{th:S*.26,slant:.18}); vtext(b,'DON!',64-w/2,32-S/2,S,[255,220,200],{th:S*.07,slant:.18,a:.7}); }
          flashAll(b,Math.max(0,.22-q*1.1),[255,200,80]);
        } else { disc(b,64,32,10,[10,10,24],1); }
        bloom(b,.2,2,180);
      });
    function tf(pts,cx,cy,s){ const r=new Array(pts.length); for(let i=0;i<pts.length;i+=2){ r[i]=cx+pts[i]*s; r[i+1]=cy+pts[i+1]*s; } return r; }
  }

  /* 6 ── Chibi rebondissant ── */
  {
    const C=6;
    const SK=[255,217,160], HR=[42,26,16], PK=[255,107,157];
    P('chibi','Chibi rebondissant','KAWAII',
      "Une petite tête chibi traverse toute la dalle en huit bonds écrasés au sol, changeant d'expression à chaque saut, étoiles dans son sillage.",
      'Personnage + 8 bonds + expressions',C,
      [['#ffd9a0','Peau'],['#2a1a10','Cheveux'],['#ff6b9d','Rose']],
      function(b,t){ DX=0;
        const p=t%C, ph=p/C, hop=Math.floor(ph*8+1e-6), hp=(ph*8)%1;
        vgrad(b,[128,82,106],[88,96,132]);
        for(let k=0;k<30;k++) disc(b,rnd(k,1)*SW,rnd(k,2)*40,2+rnd(k,3)*4,[255,255,255],.1);
        rect(b,0,58,SW,6,[84,118,84]); rect(b,0,58,SW,1.4,[70,104,70]);
        const K=1.2, x=-26+ph*(SW+52), h=Math.sin(hp*Math.PI), y=29-h*6;
        const near=hp<.1||hp>.9?1-Math.min(hp,1-hp)/.1:0;
        const sx=1+.16*near-.04*h, sy=1-.18*near+.06*h;
        ellipse(b,x,60,18*(1-h*.4),3*(1-h*.4),[60,110,60],.4);
        const R=16*K;
        const X=(v)=>x+v*K*sx, Y=(v)=>y+v*K*sy;
        for(let k=1;k<6;k++) star(b,x-k*14-18,y+10+Math.sin(k+p*3)*5,3,1,4,0,[255,255,255],.7*(1-k/6)*(h>.2?1:.4),true);
        const by=y+R*sy*.88;
        poly(b,[x-7*K,by,x+7*K,by,x+9*K,by+9*K*sy,x-9*K,by+9*K*sy],[255,107,157]);
        rect(b,x-9*K,by+8*K*sy,18*K,1.6,[255,200,220]);
        for(const sg of [-1,1]){ ellipse(b,x+sg*4*K,by+11*K*sy+1,3.4*K,2,[120,60,70]); line(b,x+sg*7*K,by+2,x+sg*(11+2*h)*K,by+4-h*4,2.4,SK); }
        ellipse(b,x,y,R*sx*1.04,R*sy*1.04,HR);
        ellipse(b,x,y+1.5*sy,R*sx,R*sy*.96,SK);
        poly(b,[X(-16),Y(-2),X(-12),Y(-14),X(0),Y(-17),X(12),Y(-14),X(16),Y(-2),X(11),Y(-6),X(6),Y(-10),X(-2),Y(-5),X(-8),Y(-9)],HR);
        disc(b,X(13),Y(-12),4.4*K,PK); disc(b,X(8),Y(-14),3.6*K,PK); disc(b,X(11),Y(-12.4),1.6*K,[255,200,220]);
        for(const sg of [-1,1]) ellipse(b,X(sg*9),Y(5),3.4*K*sx,2*K*sy,[255,130,150],.55);
        const ex=hop%4;
        for(const sg of [-1,1]){
          const cx=X(sg*6.5), cy=Y(0.5), e=K;
          if(ex===0){ polyline(b,[cx-3.2*e,cy+1.4*e,cx,cy-2*e,cx+3.2*e,cy+1.4*e],1.8*e,HR); }
          else if(ex===1){ ellipse(b,cx,cy,3.4*e,4.2*e,HR); disc(b,cx-1*e,cy-1.4*e,1.3*e,[255,255,255]); disc(b,cx+1*e,cy+1.4*e,.8*e,[255,255,255]); }
          else if(ex===2){ star(b,cx,cy,4.6*e,1.6*e,4,0,[255,220,70]); star(b,cx,cy,2.4*e,.8*e,4,0,[255,255,255]); }
          else { if(sg<0) polyline(b,[cx-3.2*e,cy,cx+3.2*e,cy],1.8*e,HR); else { ellipse(b,cx,cy,3*e,3.6*e,HR); disc(b,cx-.8*e,cy-1.2*e,1.2*e,[255,255,255]); } }
        }
        if(ex===1) ellipse(b,X(0),Y(9),2*K,2.6*K,[170,60,70]);
        else if(ex===3){ polyline(b,[X(-3),Y(8),X(0),Y(10),X(3),Y(8)],1.4*K,[170,60,70]); }
        else { poly(b,[X(-3.4),Y(8),X(3.4),Y(8),X(0),Y(12)],[170,60,70]); }
        if(ex===1) { line(b,X(15),Y(-8),X(15),Y(-3),1.4,[110,190,255],.9); disc(b,X(15),Y(-1),1.4,[110,190,255],.9); }
        bloom(b,.15,2,220);
      });
  }

  /* 7 ── Rasengan ── */
  {
    const C=6;
    P('rasengan','Rasengan','ANIME',
      "La sphère bleue spiralée grossit dans la paume au centre, avec des traînées de vent qui s'étirent sur toute la largeur.",
      'Sphère spiralée + vent panoramique',C,
      [['#7fdcff','Énergie'],['#0066ff','Spirale'],['#001428','Fond']],
      function(b,t){
        const p=t%C, ph=p/C, R=11+13*(p<4?easeInOut(p/4):1)-(p>=5?13*easeIn((p-5)):0), rot=ph*TAU*3;
        const cx=74, cy=30;
        vgrad(b,[2,10,28],[0,4,12]);
        for(let k=0;k<56;k++){ const a=(k/56*TAU+rot*.3), q=(cyc(p,C,1.2)+rnd(k,1))%1, r=(1-q)*60+R; line(b,cx+Math.cos(a)*r*3.4,cy+Math.sin(a)*r*.8,cx+Math.cos(a+.25)*(r+7)*3.4,cy+Math.sin(a+.25)*(r+7)*.8,1,[150,220,255],q*.7,true); }
        { const rx=148, rg=.5+.5*Math.sin(rot*2);
          poly(b,[rx-14,64,rx-12,36,rx-6,30,rx+6,30,rx+12,36,rx+14,64],[14,18,34]);
          ellipse(b,rx,20,8.5,9.5,[14,18,34]); poly(b,[rx-9,14,rx-4,6,rx,13,rx+5,5,rx+9,14],[8,10,22]);
          disc(b,rx-3.2,20,1.1,[255,40,50],1,true); disc(b,rx+3.2,20,1.1,[255,40,50],1,true);
          line(b,rx-10,38,rx-30,40,5,[14,18,34]);
          for(let k=0;k<4;k++){ const a=rnd(Math.floor(p*25+1e-4),k)*TAU; polyline(b,[rx-32,40,rx-32+Math.cos(a)*7,40+Math.sin(a)*6,rx-32+Math.cos(a)*14,40+Math.sin(a)*12],1,[200,230,255],.5+.4*rg,true); }
          glow(b,rx-32,40,8,[120,190,255],.6); }
        glow(b,cx,cy,R*1.7,[40,140,255],.7);
        line(b,cx+30,70,cx+4,cy+R-3,11,[222,160,112]); line(b,cx+30,70,cx+4,cy+R-3,8,[236,180,130]);
        rrect(b,cx-15,cy+R-6,30,12,5,[230,170,120]);
        for(let f=0;f<4;f++) rrect(b,cx-14+f*7.4,cy+R-9-(f===1||f===2?2:0),6,9,3,[240,186,136]);
        disc(b,cx,cy,R,(x,y)=>{ const dx=x-cx, dy=y-cy, r=Math.hypot(dx,dy)/R, a=Math.atan2(dy,dx); const s=.5+.5*Math.sin(a*3+r*7-rot); const c=mix([0,80,255],[210,245,255],Math.pow(s,1.4)*(1-r*.3)); return [c[0]+40*(1-r)*(1-r),c[1]+40*(1-r)*(1-r),c[2]]; });
        arc(b,cx,cy,R+2,1,rot,rot+2.2,[190,240,255],.9,true); arc(b,cx,cy,R+2,1,rot+Math.PI,rot+Math.PI+2.2,[190,240,255],.9,true);
        arc(b,cx,cy,R*.55,.8,-rot*1.5,-rot*1.5+2.8,[255,255,255],.8,true);
        ring(b,cx,cy,R,.7,[210,245,255],.7,true);
        disc(b,cx,cy,R*.18,[255,255,255],1,true);
        for(let k=0;k<12;k++){ const a=rnd(k,3)*TAU, q=(cyc(p,C,1.5)+rnd(k,4))%1, r=R+q*34; if(R>12) rect(b,cx+Math.cos(a)*r*3.4,58-q*10,2,2,[90,80,70],1-q); }
        bloom(b,.45,2,100);
      });
  }

  /* 9 ── Pavillon pirate ── */
  {
    const C=6; let TEX=null;
    const BGJ=newBuf(); vgrad(BGJ,[255,160,90],[40,50,120]); rect0(BGJ,0,52,SW,12,[32,60,128]);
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
      "Deux pavillons noirs au crâne coiffé d'un chapeau de paille flottent au vent côte à côte devant un ciel de coucher de soleil et une mer qui s'étend sur toute la dalle.",
      'Deux drapeaux ondulants + ciel',C,
      [['#ffffff','Crâne'],['#ffcc00','Chapeau'],['#000000','Toile']],
      function(b,t){ DX=0;
        const p=t%C, ph=p/C;
        if(!TEX){ TEX=new Float32Array(100*57*3); for(let v=0;v<57;v++) for(let u=0;u<100;u++){ const c=drap(u,v), i=(v*100+u)*3; TEX[i]=c[0]; TEX[i+1]=c[1]; TEX[i+2]=c[2]; } }
        b.set(BGJ);
        disc(b,SW/2,40,12,[255,230,160],.9); glow(b,SW/2,40,26,[255,170,80],.5);
        for(let k=0;k<26;k++){ const x=(k*10); line(b,x,54+k%4*3,x+10,54+k%4*3,.8,[150,180,240],.6); }
        const flag=(X,pp)=>{ const ph2=(ph+pp)%1;
          for(let y=4;y<60;y++) for(let x=X;x<X+100;x+=2){
            const u=x-X, ampl=1+u/100*5;
            const wv=Math.sin(u*.13-ph2*TAU*2)*ampl*1.1, v=Math.floor(y-4-wv);
            if(v<0||v>56) continue;
            const sh=.82+.28*Math.cos(u*.13-ph2*TAU*2)*(u/100), i=(v*100+u)*3;
            setPx(b,x,y,TEX[i]*sh,TEX[i+1]*sh,TEX[i+2]*sh); setPx(b,x+1,y,TEX[i]*sh,TEX[i+1]*sh,TEX[i+2]*sh);
          }
          rect(b,X-5,0,4,64,[70,46,24]); rect(b,X-5,0,1.2,64,[120,84,46]); disc(b,X-3,2,3.4,[240,200,90]);
        };
        flag(14,0); flag(SW-14-100,.37);
        bloom(b,.2,2,200);
      });
  }

  /* 11 ── Scouter ── */
  {
    const C=8;
    P('scouter','Scouter','ANIME',
      "Le viseur vert du scouter scanne la cible : réticule à gauche, niveau de combat qui s'emballe en grand ; la jauge dépasse l'échelle (« OVER 9000 »), puis la lentille se fissure et « ERROR » prend la place.",
      'HUD + compteur + fissure + erreur',C,
      [['#00ff88','Vert'],['#ff3b30','Alerte'],['#001a10','Fond']],
      function(b,t){ DX=0;
        const p=t%C, f25=Math.floor(p*25+1e-4), boom=p>=5.6, q=boom?p-5.6:0;
        const val=p<5.6?Math.round(Math.pow(clamp((p-.8)/4.4,0,1),2.2)*9001+(p>.8?(rnd(f25,3)*60):0)):9001;
        const over=val>=9000;
        fill(b,(x,y)=>{ const d=Math.hypot((x-64)*.7,y-32)/64; const g=(y%3===0)?.7:1; return boom?[40+40*(1-d),4,4]:[0,(26+18*(1-d))*g,(14+10*(1-d))*g]; });
        const col=boom||over?[255,60,50]:[0,255,136];
        // reticule
        const rot=p/C*TAU*2;
        ring(b,46,32,20,.8,col,.7); arc(b,46,32,24,1.4,rot,rot+1.5,col,.9,true); arc(b,46,32,24,1.4,rot+Math.PI,rot+Math.PI+1.5,col,.9,true);
        for(let k=0;k<4;k++){ const a=k*Math.PI/2; line(b,46+Math.cos(a)*8,32+Math.sin(a)*8,46+Math.cos(a)*18,32+Math.sin(a)*18,1,col,.8,true); }
        disc(b,46,32,2,col,.9+.1*Math.sin(p*20),true);
        const sy=cyc(p,C,1.6)*H; line(b,0,sy,W,sy,1,col,.25,true);
        vtext(b,'NIVEAU DE COMBAT',170-vtextW('NIVEAU DE COMBAT',7)/2,5,7,col,{th:1.2});
        const s=String(val), S=24, w=vtextW(s,S), nx=170-w/2+(boom?(rnd(f25,5)-.5)*4:0);
        if(!boom||Math.floor(q*14)%2===0){ vtext(b,s,nx,19,S,col,{th:S*.2}); vtext(b,s,nx,19,S,col,{th:S*.5,a:.18,add:true}); }
        // echelle
        for(let k=0;k<=10;k++) line(b,96,56-k*3.8,k%5===0?104:100,56-k*3.8,.8,col,.7,true);
        const bar=clamp(val/9000,0,1.4), top=56-bar*38;
        rect(b,106,Math.max(2,top),4,56-Math.max(2,top),col,.85);
        if(over&&!boom) vtext(b,'OVER 9000',170-vtextW('OVER 9000',10)/2,46,10,[255,70,60],{th:1.3,a:Math.floor(p*8)%2?1:.5});
        if(boom){
          flashAll(b,Math.max(0,.3-q*.8),[255,220,200]);
          const cr=[[64,32,40,6,34,0],[64,32,96,10,104,0],[64,32,88,50,100,64],[64,32,38,54,30,64],[64,32,64,2],[64,32,62,60]];
          for(const pts0 of cr){ const pts=pts0.map((v,i)=>i%2?20+v*26/64:v*2+42); polyline(b,pts,1.6,[255,255,255],.9,true); polyline(b,pts,.6,[255,60,50],.9,false); }
          const sc=1+Math.exp(-q*6)*.3, w2=vtextW('ERROR',9*sc); vtext(b,'ERROR',170-w2/2,50,9*sc,[255,230,220],{th:2,a:Math.floor(q*8)%2?1:.6});
        }
        voile(b,fenetre(p,0,C,.2));
        bloom(b,.3,2,100);
      });
  }

  /* 12 ── Pétales ── */
  {
    const C=8, N=140;
    const PET=Array.from({length:N},(_,i)=>({x:rnd(i,1)*SW,k:1+Math.floor(rnd(i,2)*2.99),o:rnd(i,3),s:3+rnd(i,4)*3,m:1+Math.floor(rnd(i,5)*2),ph:rnd(i,6)*TAU,sw:6+rnd(i,7)*14}));
    P('sakura','Pétales','ANIME',
      "Une branche fleurie court sur toute la dalle et des pétales de cerisier tombent en tourbillonnant devant une lune pâle, du rose pâle au pêche.",
      'Branche panoramique + pétales',C,
      [['#ffc0d8','Rose'],['#ff87b2','Fleur'],['#1a0a14','Branche']],
      function(b,t){ DX=0;
        const p=t%C, ph=p/C;
        vgrad(b,[96,58,84],[120,82,84]);
        disc(b,SW*.8,40,16,[225,215,205],.8); disc(b,SW*.8,40,20,[225,200,205],.25);
        for(let k=0;k<12;k++) ellipse(b,20+k*24,62,18,6,[150,90,110],.5);
        // branche
        const sw=Math.sin(ph*TAU)*1.5;
        polyline(b,[-4,6+sw*.3,24,10+sw*.5,50,6+sw,90,12+sw*1.2,140,8+sw*1.4,200,14+sw*1.6,SW*.86,10+sw*1.8],3.4,[74,44,50]);
        polyline(b,[30,10,38,22+sw*.5,44,28+sw*.6],2,[74,44,50]); polyline(b,[56,7,66,2],1.8,[74,44,50]); polyline(b,[120,10,130,24+sw,138,30+sw],2,[74,44,50]); polyline(b,[180,12,190,22+sw,200,26+sw],2,[74,44,50]);
        for(const [fx,fy] of [[14,9],[24,12],[38,20],[44,28],[50,6],[62,4],[70,11],[80,14],[30,8],[56,12],[100,12],[112,8],[126,14],[138,30],[150,9],[164,12],[178,14],[190,22],[200,26],[212,12],[226,8]]){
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
  })(128);

  /* ═══ Refontes en 256x64 natif (sans shim) : Kamehameha, Montée de puissance, Chakra, Ailes ═══ */
  const flashW=(b,k,col)=>{ if(k>.01) for(let i=0;i<b.length;i+=3){ b[i]+=col[0]*k; b[i+1]+=col[1]*k; b[i+2]+=col[2]*k; } };
  const outlined=(b,pts,fill,edge,w)=>{ poly(b,pts,edge); polyline(b,pts.concat(pts.slice(0,2)),w,edge); poly(b,pts,fill); };

  /* ── Kamehameha ── */
  {
    const C=6, SYL=[['KA',.3],['ME',.8],['HA',1.3],['ME',1.8],['HA!!',2.3]];
    const SK=[255,205,150], OR=[238,118,22], ORD=[170,70,12], BL=[44,76,180], HAIR=[14,12,24], EDGE=[40,16,6];
    const BX=57, BY=38;
    P('kamehameha','Kamehameha','ANIME',
      "Le guerrier à gauche concentre l'énergie bleue au rythme de « KA-ME-HA-ME-HA », puis le rayon traverse toute la dalle jusqu'au bord avec son onde de choc et ses débris.",
      'Charge + rayon pleine largeur',C,
      [['#7fdcff','Énergie'],['#0080ff','Rayon'],['#ffffff','Cœur']],
      function(b,t){
        const p=t%C, f25=Math.floor(p*25+1e-4);
        vgrad(b,[6,10,34],[2,4,14]);
        for(let k=0;k<90;k++) addPx(b,rnd(k,7)*W,4+rnd(k,8)*38,200,210,255,.25+.2*rnd(k,9));
        const dmg=smooth(3.0,3.5,p)*(1-smooth(4.6,5.6,p)), mh=1-.75*dmg;
        poly(b,[176,57,196,57-33*mh,208,57-24*mh,220,57-38*mh,236,57-18*mh,252,57],[52,44,74]);
        poly(b,[196,57-33*mh,208,57-24*mh,206,57,190,57],[74,64,100],.8);
        rect(b,0,57,W,7,[18,14,26]);
        for(let k=0;k<60;k++) rect(b,rnd(k,1)*W,58+rnd(k,2)*5,6+rnd(k,3)*10,2,[34,28,46],.8);
        const fire=p>=2.6&&p<4.6, ch=p<2.6?easeIn(p/2.6):1;
        const br=p<2.6?3+10*ch:p<4.6?13+2.5*Math.sin(p*30):Math.max(0,13*(1-(p-4.6)/.5));
        glow(b,26,34,34,[70,100,200],.4);
        // guerrier de profil (vers la droite), pose de charge
        line(b,22,43,15,52,7,ORD); line(b,15,52,11,57,6.4,ORD);                       // jambe arriere
        line(b,31,43,42,51,7.4,OR); line(b,42,51,45,57,6.6,OR);                       // jambe avant
        rect(b,8,55,8,3.4,BL); rect(b,41,55,8,3.4,BL);                               // bottes
        outlined(b,[19,25,34,24,36,42,21,43],OR,EDGE,1.6);                            // torse
        poly(b,[20,25,33,24.5,32,30,21,31],BL);                                       // maillot bleu
        rect(b,20.5,38,15,4,BL);                                                      // ceinture
        line(b,25,29,36,34,5.2,BL); line(b,36,34,BX-6,BY-.5,4.4,BL);                  // bras arriere
        line(b,29,28,41,36,5.6,BL); line(b,41,36,BX-5,BY+1,4.8,BL);                   // bras avant
        disc(b,BX-4,BY,3.4,SK); disc(b,BX-4,BY+3.2,3.2,SK);                           // mains jointes
        ellipse(b,26,19,6.4,7.4,SK);                                                  // visage
        const hair=[18,18,16,11,20,12,19.5,5.5,24,9.5,27,5.5,30,10.5,34,8,32.5,15,34,19,30,14,24,13,21,17];
        poly(b,hair,HAIR); polyline(b,hair,.8,[130,150,215],.7);
        line(b,26.8,17.6,30.6,18.6,1.2,[10,10,18]); disc(b,29.8,19.2,1.1,[250,250,255]); // oeil
        line(b,25.6,15.4,31.6,17,1.2,[10,10,18]);                                      // sourcil
        // charge
        if(br>.2){
          glow(b,BX+3,BY+1.5,br*1.5+4,[90,190,255],.8*(fire?1.2:ch));
          disc(b,BX+3,BY+1.5,br,[110,190,240],1,true); disc(b,BX+3,BY+1.5,br*.6,[200,230,250],1,true);
          if(!fire&&p<2.6) for(let k=0;k<22;k++){ const q=(cyc(p,C,.5)+k/22)%1, a=k*2.4+k, r=(1-q)*46; disc(b,BX+3+Math.cos(a)*r*1.4,BY+1.5+Math.sin(a)*r*.7,1,[170,230,255],q*.9,true); }
        }
        if(fire){
          const q=p-2.6, ln=clamp(q/.35,0,1)*(W-BX), f=fenetre(p,2.6,4.6,.3), fl=.9+.1*rnd(f25,3);
          const x0=BX+3, x1=x0+ln, ycen=BY+1.5;
          for(let x=Math.floor(x0);x<x1&&x<W;x++){
            const e=clamp((x-x0)/10,0,1), wv=1+.1*Math.sin(x*.32-p*40)+.06*Math.sin(x*.9+p*31);
            for(const [hh,col,a] of [[17,[30,90,220],.4],[11.5,[60,140,230],.42],[6,[110,180,235],.4],[2.4,[190,225,250],.4]]){
              const h=hh*e*wv; rect(b,x,ycen-h,1,2*h,col,a*f*fl,true);
            }
          }
          for(let k=0;k<44;k++){ const y=ycen+(rnd(f25,k)-.5)*26, L=W-x0-24, x=x0+14+((rnd(f25,k+20)*L+q*90)%L); if(x<x1) line(b,x,y,x+10,y,1,[255,255,255],.6*f,true); }
          if(ln>=W-BX-4) ring(b,222,ycen,(q-.35)*38,2,[200,240,255],.5*f,true);
          for(let k=0;k<30;k++){ const x=x0+36+rnd(k,5)*(W-x0-60), hh=(rnd(k,6)*10+q*30)%24; rect(b,x,57-hh*.4,3,2,[60,50,80],.8); }
          flashW(b,q<.2?.1*(1-q/.2):0,[90,150,220]);
        }
        let xx=70; for(let i=0;i<SYL.length;i++){ const [sy,tt]=SYL[i], S=i===4?16:12, w=vtextW(sy,S); if(p>=tt&&p<4.4){ const a=clamp((p-tt)*6,0,1)*(1-clamp((p-4.1)*3,0,1)); vtext(b,sy,xx,i===4?5:6,S,[255,236,120],{th:S*.2,a}); } xx+=w+12; }
        if(fire){ const q2=p-3.0; if(q2>0&&q2<1.6) for(let k=0;k<16;k++){ const an=rnd(k,11)*TAU, v=20+rnd(k,12)*60; rect(b,222+Math.cos(an)*v*q2*.8,36+Math.sin(an)*v*q2*.5+q2*q2*30*rnd(k,13),3,3,[90,76,110],1-q2/1.6); } if(q2>0&&q2<1.2) glow(b,222,36,26*q2+6,[255,200,120],1.1*(1-q2/1.2)); }
        voile(b,fenetre(p,0,C,.15));
        bloom(b,.2,2,150);
      });
  }

  /* ── Montée de puissance ── */
  {
    const C=6, CX=128;
    const FL=Array.from({length:70},(_,i)=>({x:(i-34.5)*3.4+(rnd(i,1)-.5)*4,w:2.5+rnd(i,2)*3,h:18+rnd(i,3)*26,ph:rnd(i,4),sp:1+Math.floor(rnd(i,5)*2)}));
    const BOLT=(sd,x0,y0,x1,y1)=>{ const r=[x0,y0]; for(let i=1;i<7;i++) r.push(lerp(x0,x1,i/7)+(rnd(sd,i)-.5)*9, lerp(y0,y1,i/7)+(rnd(sd,i+9)-.5)*5); r.push(x1,y1); return r; };
    P('powerup','Montée de puissance','ANIME',
      "Une aura dorée en flammes jaillit tout le long du sol, la terre se fend sur toute la largeur et le guerrier se transforme dans un flash de lumière chaude.",
      'Aura large + fissures + transformation',C,
      [['#ffcc00','Aura'],['#fff6c0','Éclat'],['#3a1d00','Fond']],
      function(b,t){
        const p=t%C, f25=Math.floor(p*25+1e-4);
        const P1=p<4.4?easeIn(p/4.4):p<4.8?1:1-easeInOut((p-4.8)/1.2);
        const shk=P1*P1*2.4, ox=(rnd(f25,1)-.5)*shk, oy=(rnd(f25,2)-.5)*shk*.6;
        fill(b,(x,y)=>{ const g=y/H, d=Math.abs(x-CX)/CX; return [12+34*P1*(1-g)*(1-d*.5),8+22*P1*(1-g)*(1-d*.5),24+4*g]; });
        rect(b,0,58,W,6,[26,16,10]);
        // fissures qui s'ouvrent depuis le guerrier
        for(let k=0;k<8;k++){ const sg=k%2?1:-1, L=P1*(40+rnd(k,3)*84), y0=59+(k>>1)*1.2; const pts=[CX+ox,y0+oy]; for(let i=1;i<=6;i++) pts.push(CX+ox+sg*L*i/6,y0+oy+(rnd(k,i)-.5)*3); polyline(b,pts,1.3,[255,190,60],P1*.85,true); }
        // piliers d'énergie sur les flancs : la scène occupe toute la largeur
        for(let k=0;k<6;k++){ const sg=k%2?1:-1, x=CX+sg*(52+(k>>1)*30)+ox*.5, hh=(14+rnd(k,21)*16)*P1*(.8+.2*Math.sin(p/C*TAU*2+k));
          for(const [w,al] of [[5,.07],[2.4,.14]]) rect(b,x-w/2,58-hh,w,hh,[255,170,50],al*P1*2,true); glow(b,x,58,9,[255,170,50],.25*P1); }
        // aura : enveloppe + flammes
        ellipse(b,CX+ox,36+oy,26+20*P1,32+8*P1,[255,150,30],.06+.14*P1,true);
        for(const f of FL){ const ph=(cyc(p,C,C/f.sp)+f.ph)%1, hh=f.h*(.25+.9*P1)*(1-ph*.35); const reach=24+P1*100; if(Math.abs(f.x)>reach) continue;
          const x=CX+f.x+ox+Math.sin(ph*TAU*2+f.ph*9)*3, yb=60+oy, edge=1-Math.abs(f.x)/reach;
          poly(b,[x-f.w,yb,x+Math.sin(ph*TAU)*3,yb-hh*edge*P1-5,x+f.w,yb],[255,140+60*(1-ph),30+20*P1],(.1+.16*P1)*(.4+.6*edge),true); }
        glow(b,CX+ox,34+oy,34+22*P1,[255,170,40],.2+.22*P1);
        // silhouette, de face : contour sombre franc + lisere d'or
        const gold=mix([60,48,92],[255,206,80],P1*.9), cx=CX+ox, EG=[28,12,4];
        const S=(pts)=>pts.map((v,i)=>i%2?v+oy:v+cx);
        const body=[-15,29,-7,27,7,27,15,29,17,34,9,36,8,45,-8,45,-9,36,-17,34];
        outlined(b,S(body),[226,112,24],EG,1.8);
        outlined(b,S([-8,43,-1,43,-5,58,-15,58]),[200,92,18],EG,1.6); outlined(b,S([1,43,8,43,15,58,5,58]),[200,92,18],EG,1.6);
        rect(b,cx-8.5,41,17,3.6,[44,70,170]);
        for(const sg of [-1,1]){ outlined(b,S([sg*15,29,sg*19,30,sg*23,40,sg*20,48,sg*15,46,sg*17,38]),[44,70,170],EG,1.6); disc(b,cx+sg*18,48.5+oy,3.2,[255,205,150]); }
        rect(b,cx-16,56.5+oy,11,2.4,[44,70,170]); rect(b,cx+5,56.5+oy,11,2.4,[44,70,170]);
        ellipse(b,cx,19+oy,7,8.2,[255,205,150]);
        const hu=P1*1.2;
        const hair=[-7,17,-9,10,-5,12,-5,5.5-hu*.2,-1,10,1,4.5-hu,4,10,6,6-hu*.2,6,12,9,10,7,17,3,13,-3,13];
        poly(b,S(hair),gold); polyline(b,S(hair).concat(S(hair).slice(0,2)),.9,[255,236,150],.4+.5*P1,true);
        const eyec=mix([20,20,30],[170,255,255],clamp(P1*1.6-.4,0,1));
        line(b,cx-5,19+oy,cx-1.5,19.6+oy,1.4,eyec); line(b,cx+1.5,19.6+oy,cx+5,19+oy,1.4,eyec);
        line(b,cx-6,16.4+oy,cx-1,17.8+oy,1.2,[20,14,10]); line(b,cx+1,17.8+oy,cx+6,16.4+oy,1.2,[20,14,10]);
        ring(b,cx,36+oy,30+4*P1,1.3,[255,215,100],.35*P1+.1*Math.sin(f25),true);
        // eclairs
        if(P1>.45) for(let k=0;k<5;k++){ if(rnd(f25>>1,k)<.55){ const sg=k%2?1:-1, a=(.4+rnd(k,4)*.9);
          polyline(b,BOLT(f25*7+k,cx+sg*22,26+k*6+oy,cx+sg*(40+rnd(k,6)*60),14+rnd(k,5)*36),1,[255,240,160],.8*P1,true); } }
        // roches qui flottent
        for(let k=0;k<14;k++){ const sg=k%2?1:-1, u=(cyc(p,C,C/(1+k%2))+k/14)%1, x=CX+sg*(26+rnd(k,1)*74), y=58-u*P1*40-3;
          if(P1>.3) poly(b,[x-2.2,y+1.5,x-1,y-1.8,x+2,y-1.2,x+2.6,y+1.4],[70,52,60],clamp(1-u,0,1)); }
        flashW(b,p>=4.4&&p<4.8?.14*Math.sin((p-4.4)/.4*Math.PI):0,[255,160,50]);
        bloom(b,.2,2,160);
      });
  }

  /* ── Chakra : le renard à neuf queues ── */
  {
    const C=6, BX=150, BY=50, HX=22, HY=6, NT=9; let BG=null;
    const UP=[0,33,3,29,11,27,21,25,27,19,33,14,47,10,59,14,67,23,72,33,71,43,66,52,56,52,50,46,43,43,30,40,16,37,6,36,1,36];
    const EAR1=[30,19,35,-1,47,13], EAR2=[47,12,58,2,64,24];
    const EARI1=[33,16,36,5,43,13], EARI2=[51,13,58,7,60,20];
    const LO=[2,37,16,38.5,30,41,44,43.5,49,50,38,52,24,50,10,45,3,41];
    const MOUTH_U=[1,36,16,37,30,40,43,43];
    const HING=[44,42.5];
    const EYE=[22,30,31,25,43,21,40,29.5,32,33];
    const rot=(x,y,a)=>{ const dx=x-HING[0], dy=y-HING[1], c=Math.cos(a), s=Math.sin(a); return [HING[0]+dx*c-dy*s, HING[1]+dx*s+dy*c]; };
    const rotp=(pts,a)=>{ const r=[]; for(let i=0;i<pts.length;i+=2){ const q=rot(pts[i],pts[i+1],a); r.push(q[0],q[1]); } return r; };
    // une queue : points le long d'un chemin ondulant (x,y,rayon), de la base a la pointe
    function queue(i,p){
      const f=i/(NT-1), a0=lerp(-148,-8,f)*Math.PI/180;
      const L=Math.min(104,40/(.6*Math.abs(Math.sin(a0))+.001)), n=Math.round(L/2.8), ds=L/n;
      const curl=(f-.5)*1.1, ph=p/C*TAU;
      const pts=[]; let x=BX, y=BY;
      for(let k=0;k<=n;k++){
        const s=k/n, h=a0+curl*s*s+.2*Math.sin(ph+i*.8-s*3.4)*s;
        const w=9*Math.sin(Math.PI*Math.pow(s,.8)*.97+.1);
        pts.push(x,y,Math.max(.4,w),s);
        x+=Math.cos(h)*ds; y+=Math.sin(h)*ds*.62;
      }
      return pts;
    }
    const tcol=s=>s<.62?mix([150,28,8],[240,92,16],s/.62):mix([240,92,16],[255,205,100],(s-.62)/.38);
    /* tampon rond opaque, sans racine hors du liseré : bien plus rapide que disc() pour les queues */
    const blob=(b,cx,cy,r,c)=>{ const ri=Math.max(0,r-.5), ri2=ri*ri, ro=r+.5, ro2=ro*ro;
      const X0=Math.max(0,Math.floor(cx-ro)), X1=Math.min(W-1,Math.ceil(cx+ro)), Y0=Math.max(0,Math.floor(cy-ro)), Y1=Math.min(H-1,Math.ceil(cy+ro));
      for(let y=Y0;y<=Y1;y++){ const dy=y-cy; for(let x=X0;x<=X1;x++){ const dx=x-cx, d2=dx*dx+dy*dy; if(d2>ro2) continue;
        const k=d2<=ri2?1:r+.5-Math.sqrt(d2), i=(y*W+x)*3; if(k>=1){ b[i]=c[0]; b[i+1]=c[1]; b[i+2]=c[2]; } else if(k>0){ b[i]+=(c[0]-b[i])*k; b[i+1]+=(c[1]-b[i+1])*k; b[i+2]+=(c[2]-b[i+2])*k; } } } };
    P('bijuu','Chakra','ANIME',
      "Un renard démon à neuf queues rugit, crocs et yeux rouges fendus, au milieu d'une aura de chakra orange ; les neuf queues ondulent en éventail sur toute la largeur.",
      'Renard à neuf queues + aura de chakra',C,
      [['#ff8a1c','Chakra'],['#ff2a1a','Yeux'],['#ffe0a0','Crocs']],
      function(b,t){
        const p=t%C, ph=p/C*TAU, by=1.1*Math.sin(ph*2);
        if(!BG){ BG=newBuf(); fill(BG,(x,y)=>{ const d=Math.hypot((x-120)*.6,y-30)/90; return [34*(1-d*.6),5*(1-d*.5),5]; }); glow(BG,170,34,80,[255,100,15],.5); glow(BG,60,34,38,[255,90,10],.45); }
        b.set(BG); glow(b,96,30,40,[255,100,15],.1+.08*Math.sin(ph*3));
        // queues : contour sombre puis chair, de l'arriere vers l'avant
        const T=[]; for(let i=0;i<NT;i++) T.push(queue(i,p));
        for(const q of T){
          for(let k=0;k<q.length;k+=4) blob(b,q[k],q[k+1],q[k+2]+1.3,[96,14,6]);
          for(let k=0;k<q.length;k+=4) blob(b,q[k],q[k+1],q[k+2],tcol(q[k+3]));
          for(let k=8;k<q.length;k+=12) blob(b,q[k],q[k+1],q[k+2]*.3,mix(tcol(q[k+3]),[255,225,140],.5));
          const e=q.length-4; glow(b,q[e],q[e+1],3.4,[255,220,120],.45);
        }
        // corps et nuque
        const BODY=[HX+50,HY+16,HX+80,HY+16,BX-8,BY-12,BX+6,BY-2,BX+4,64,HX+32,64,HX+60,HY+46];
        outlined(b,BODY,(x,y)=>mix([185,56,10],[104,22,8],clamp((y-20)/44,0,1)),[80,12,6],1.8);
        // tete
        const Q=pts=>{ const r=[]; for(let i=0;i<pts.length;i+=2) r.push(HX+pts[i],HY+by+pts[i+1]); return r; };
        outlined(b,Q(EAR2),[200,62,10],[100,16,6],1.4); poly(b,Q(EARI2),[90,10,8]);
        const pr=.14+.3*smooth(1.6,2.2,p)*(1-smooth(3.2,3.8,p))+.05*Math.sin(ph*2);
        // bouche : interieur, machoire basse, puis crane
        const lo=rotp(LO,-pr), lt=rotp([2,37,16,38.5,30,41,44,43.5],-pr);
        poly(b,Q(MOUTH_U.concat([lt[6],lt[7],lt[4],lt[5],lt[2],lt[3],lt[0],lt[1]])),[120,8,10]);
        glow(b,HX+24,HY+by+42,7,[255,80,20],.4);
        outlined(b,Q(lo),(x,y)=>mix([250,170,70],[225,100,18],clamp((y-HY-38)/16,0,1)),[110,18,6],1.4);
        const fang=(pts)=>poly(b,Q(pts),[255,246,226]);
        fang(rotp([5,38.4,8.6,38.6,7,32],-pr)); fang(rotp([19,40,22.5,40.4,21,34],-pr));
        outlined(b,Q(UP),(x,y)=>{ const u=(x-HX)/72, v=(y-HY-by)/52; return mix([255,150,36],[218,64,10],clamp(v*.9+u*.6-.1,0,1)); },[110,18,6],1.8);
        outlined(b,Q(EAR1),[236,96,14],[100,16,6],1.4); poly(b,Q(EARI1),[110,12,8]);
        fang([4.2,36,8.2,36.4,6.4,44]); fang([14.6,37.2,18,37.6,16.2,44.4]);
        disc(b,HX+2.4,HY+by+32.4,2.4,[40,6,6]);
        for(const [x0,y0,x1,y1] of [[48,35,64,37],[48,39.5,64,43],[51,31,65,31.5]]) line(b,HX+x0,HY+by+y0,HX+x1,HY+by+y1,1.2,[110,18,6],.9);
        outlined(b,Q([67,38,81,46,68,49]),[225,84,12],[100,16,6],1.2); outlined(b,Q([62,47,74,57,60,54]),[205,70,10],[100,16,6],1.2);
        // oeil fendu rouge
        const gl=.75+.25*Math.sin(ph*3);
        poly(b,Q(EYE),[255,48,30]); polyline(b,Q(EYE).concat(Q(EYE).slice(0,2)),.9,[70,6,4]);
        line(b,HX+34,HY+by+25.4,HX+35,HY+by+30,1.5,[12,0,0]); disc(b,HX+32,HY+by+27,.8,[255,230,200]);
        glow(b,HX+33,HY+by+27,6,[255,40,20],.9*gl);
        polyline(b,Q([20,28,30,22.4,45,16.4]),2.2,[90,12,6]);
        // flammes de chakra
        for(let k=0;k<60;k++){ const u=(cyc(p,C,C/(1+k%3))+rnd(k,1))%1, x=10+rnd(k,2)*236, y=62-u*60*(.5+rnd(k,3)*.5), r=2.2*(1-u)+.6;
          disc(b,x+Math.sin(u*9+k)*3,y,r,[255,150+80*u,40],.5*(1-u*.7),true); }
        bloom(b,.35,2,120);
      });
  }

  /* ── Ailes de la liberté ── */
  {
    const C=6, CX=128, BY=61;
    const WH=[[232,238,250],[150,168,214]], BU=[[60,120,230],[18,44,130]];
    const feather=(b,bx,by,ang,len,wid,c0,c1)=>{
      const ca=Math.cos(ang), sa=Math.sin(ang), nx=-sa, ny=ca;
      const P=(s,w)=>[bx+ca*len*s+nx*wid*w, by+sa*len*s+ny*wid*w];
      const a=P(0,0), b1=P(.3,1), b2=P(.7,.8), tip=P(1,0), c2=P(.7,-.5), c1_=P(.3,-.7);
      const pts=[a[0],a[1],b1[0],b1[1],b2[0],b2[1],tip[0],tip[1],c2[0],c2[1],c1_[0],c1_[1]];
      poly(b,pts,(x,y)=>mix(c0,c1,clamp(((x-bx)*ca+(y-by)*sa)/len,0,1)));
      polyline(b,pts.concat(pts.slice(0,2)),.9,[mix(c0,[255,255,255],.35)[0],mix(c0,[255,255,255],.35)[1],mix(c0,[255,255,255],.35)[2]],.5);
      line(b,a[0]+ca*3,a[1]+sa*3,tip[0]-ca*3,tip[1]-sa*3,.8,c1,.5);
    };
    P('titanwings','Ailes de la liberté','ANIME',
      "L'emblème des deux ailes, l'une blanche, l'autre bleue, se déploie en battant doucement au-dessus des remparts, dans un ciel de crépuscule où dérivent des plumes.",
      'Emblème à deux ailes + plumes + remparts',C,
      [['#3c78e6','Aile bleue'],['#e8eefa','Aile blanche'],['#ffd27a','Crépuscule']],
      function(b,t){
        const p=t%C, ph=p/C*TAU;
        vgrad(b,[16,26,70],[96,62,84]);
        glow(b,CX,44,70,[255,170,90],.35);
        for(let k=0;k<50;k++) addPx(b,rnd(k,3)*W,rnd(k,4)*26,220,225,255,.25+.35*Math.abs(Math.sin(ph*2+k)));
        // nuages lointains qui defilent (boucle exacte)
        for(let k=0;k<7;k++){ const x=((k*43+p/C*W*1)%(W+60))-30, y=14+(k%3)*9; ellipse(b,x,y,26,3.4,[140,110,140],.35); ellipse(b,x+9,y-2,14,3,[170,130,150],.3); }
        // remparts : mur de briques sur tout le bas
        rect(b,0,BY+2,W,8,[28,30,48]);
        for(let x=0;x<W;x+=8) rect(b,x,BY-1,5,3,[40,44,66]);
        for(let y=BY+4;y<H;y+=3) for(let x=((y/3)%2)*4;x<W;x+=8) rect(b,x,y,.8,2,[16,18,32],.8);
        // emblème : écu central, ailes croisées derrière
        const spread=.9+.1*Math.sin(ph), bob=1*Math.sin(ph);
        glow(b,CX,28,40,[170,200,255],.3+.1*Math.sin(ph));
        const N=5;
        const wing=(sg,cols,bx)=>{
          for(let i=N-1;i>=0;i--){
            const th=sg>0?(-(4+i*13*spread))*Math.PI/180:(Math.PI+(4+i*13*spread)*Math.PI/180);
            const len=lerp(82,34,i/(N-1));
            feather(b,bx,41+bob,th,len,8.5,mix(cols[0],cols[1],i*.12),mix(cols[1],[8,12,40],i*.08));
          }
        };
        wing(1,BU,CX-6);            // aile bleue : racine côté gauche, croise l'écu vers la droite
        wing(-1,WH,CX+6);           // aile blanche : racine côté droit, croise l'écu vers la gauche
        const sy=bob*.5, Q=(a)=>a.map((v,i)=>i%2?v+sy:v+CX);
        const SH=[-13,10,13,10,13,28,7,40,0,45,-7,40,-13,28];
        poly(b,Q(SH),[14,20,52]);
        poly(b,Q([-13,10,0,10,0,45,-7,40,-13,28]),(x,y)=>mix([70,130,240],[22,52,150],clamp((y-10)/35,0,1)));
        poly(b,Q([0,10,13,10,13,28,7,40,0,45]),(x,y)=>mix([240,244,252],[170,184,224],clamp((y-10)/35,0,1)));
        polyline(b,Q(SH.concat(SH.slice(0,2))),1.3,[240,200,100]);
        line(b,CX,12+sy,CX,43+sy,1,[240,200,100],.8);
        disc(b,CX,25+sy,5,[22,30,70]); ring(b,CX,25+sy,5,1.1,[240,200,100]); disc(b,CX,25+sy,2,[255,214,120]);
        vtext(b,'LIBERTE',CX-vtextW('LIBERTE',8)/2,49,8,[235,222,180],{th:1.2});
        // plumes qui derivent sur toute la largeur
        for(let k=0;k<16;k++){ const u=(cyc(p,C,C)+k/16)%1, x=((k*37+u*W*.5)%(W+20))-10, y=((rnd(k,5)*40+u*64)%58)+2;
          const a=ph+k, c=Math.cos(a), s=Math.sin(a);
          poly(b,[x-c*3,y-s*1,x+s*1,y+c*1.4,x+c*3,y+s*1,x-s*.6,y-c*1],[220,228,245],.7); }
        bloom(b,.3,2,150);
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

/* ── Gabarit notification : icone | filet | titre sur UNE ligne en grand + sous-titre ── */
function notif(id,name,tag,desc,fx,C,cols,o,icon){
  const full=o.l1+' '+o.l2, oneS=fit(full,144,30), twoS=Math.min(fit(o.l1,144,13),fit(o.l2,144,13));
  const two=twoS>oneS*1.15;
  let s1=two?fit(o.l1,144,13):oneS, s2=two?fit(o.l2,144,13):0, s3=o.sub?Math.max(7,fit(o.sub,144,two?7:9)):0;
  let g1=two?6:0, g2=s3?8:0;
  const k=Math.min(1,(H-18)/(s1+(two?s2+g1:0)+(s3?s3+g2:0)));   // marge >= 9 px haut et bas, accents compris
  if(k<1){ s1*=k; s2*=k; g1*=k; g2*=k; if(s3) s3=Math.max(7,s3*k); }
  const th=two?s1+s2+g1:s1, tot=th+(s3?s3+g2:0), y1=(H-tot)/2+1, y2=y1+s1+g1, y3=y1+th+g2;
  const w1=vtextW(o.l1+' ',s1), tw=Math.max(two?Math.max(vtextW(o.l1,s1),vtextW(o.l2,s2)):w1+vtextW(o.l2,s1), s3?vtextW(o.sub,s3):0);
  const L=Math.max(6,(W-(90+tw))/2), cx=L+40, X=L+90, dim=scale(o.acc,0.72);
  P(id,name,tag,desc,fx,C,cols,function(b,t){
    const p=t%C;
    vgrad(b,o.bg[0],o.bg[1]);
    glow(b,W/2,33,110,o.acc,0.05);
    glow(b,cx,33,30+2*osc(t,C,2),o.acc,0.16);
    for(let i=0;i<26;i++){ const u=(p/C*(1+i%2)+rnd(i,1))%1; disc(b,rnd(i,2)*W+Math.sin(u*TAU*2+i)*4,H-u*(H+6),0.9+rnd(i,3)*1.2,o.acc,0.28*Math.sin(u*Math.PI),true); }
    icon(b,p,C,t,cx,33);
    line(b,L+80,9,L+80,55,1,o.acc,0.3);
    const e1=easeOut((p-0.2)/0.6), e2=easeOut((p-0.35)/0.6), e3=easeOut((p-0.5)/0.6), x1=X+(1-e1)*260, x2=X+(1-e2)*260, x3=X+(1-e3)*260;
    vtext(b,o.l1,x1,y1,s1,o.acc,{th:s1*0.36,a:0.16,add:true,x0:X-2});
    vtext(b,o.l1,x1,y1,s1,[255,255,255],{x0:X-2});
    if(two) vtext(b,o.l2,x2,y2,s2,mix(o.acc,[255,255,255],0.35),{x0:X-2});
    else vtext(b,o.l2,x2+w1,y1,s1,mix(o.acc,[255,255,255],0.2),{x0:X-2});
    if(s3) vtext(b,o.sub,x3,y3,s3,dim,{th:1.3,x0:X-2});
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
    const q=cyc(p,C,1.6), amp=0.3*(1-q*0.7)*smooth(0,0.04,q), sw=amp*Math.sin(q*TAU*3);
    const px=cx, py=cy-22;
    rrect(b,cx-7,py-6,14,5,2,[120,120,135]);
    poly(b,rotPts(BELL,sw,px,py),(x,y)=>mix([165,95,8],[255,228,120],clamp(0.6-(x-px)/38,0,1)));
    const a=rot(-6,6,sw,px,py), c=rot(-9,24,sw,px,py);
    line(b,a[0],a[1],c[0],c[1],1.6,[255,250,210],0.55);
    const r0=rot(0,35.5,sw,px,py);
    ellipse(b,r0[0],r0[1],19,2.6,[135,78,8]);
    const cl=rot(Math.sin(q*TAU*3-1)*2.2*amp*3,38.5,sw,px,py);
    line(b,r0[0],r0[1],cl[0],cl[1],1.4,[200,130,20]);
    disc(b,cl[0],cl[1],3.4,[200,130,20]);
    if(amp>0.06) for(let k=0;k<2;k++){
      const u=(q*3+k*0.5)%1, r=26+u*7, al=(1-u)*Math.min(1,amp*3)*0.8;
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
    const x0=cx-15, y0=cy-21, ww=30, hh=40;
    rrect(b,x0-4,y0-4,ww+8,hh+4,2,[84,50,22]);
    rect(b,x0,y0,ww,hh,(px,py)=>mix(mix([14,10,10],[255,205,100],o),mix([30,20,14],[255,240,170],o),(py-y0)/hh));
    if(o>0.02) poly(b,[x0+3,y0+hh, x0+ww-3,y0+hh, x0+ww+14,y0+hh+6, x0-14,y0+hh+6],[255,200,90],0.45*o,true);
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
    const x=cx-22, y=cy-4+hop, w=44, h=30;
    rect(b,x,y,w,h,[105,112,150]);
    const flapOpen=m>0.5, apex=lerp(y+18,y-17,m);
    const flap=()=>poly(b,[x,y, x+w,y, cx,apex],mix([200,205,235],[165,172,210],m));
    if(flapOpen) flap();
    if(r>0){
      const ly=y+3-r*14, lh=Math.min(28,y+h-3-ly);   // la lettre reste toujours dans l'enveloppe
      rect(b,cx-17,ly,34,lh,[246,246,238]);
      for(let i=0;i<4;i++) if(5+i*5+1.6<=lh) rect(b,cx-12,ly+5+i*5,24-(i===3?10:0),1.6,[160,166,190]);
    }
    poly(b,[x,y+3, cx,y+17, x+w,y+3, x+w,y+h, x,y+h],(px,py)=>mix([228,230,248],[190,195,225],(py-y)/h));
    line(b,x,y+3,cx,y+17,1,[150,156,190],0.7); line(b,x+w,y+3,cx,y+17,1,[150,156,190],0.7);
    if(!flapOpen) flap();
    const bs=1+0.16*Math.sin(p/C*TAU*4), bx=x+w+4, by=y-1;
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
    const q=cyc(p,C,3.8), gy=cy+20;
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
    const bx=cx, by=cy-1;
    if(o>0.25) for(let k=0;k<3;k++){
      const pts=[]; const ph=(cyc(p,C,1.3)+k/3)%1;
      for(let i=0;i<=10;i++){ const u=i/10; pts.push(bx-8+k*8+Math.sin(u*7+ph*TAU)*3.5*u, by-10-u*16); }
      polyline(b,pts,2.4,[150,200,80],0.5*o*(1-ph*0.4),true);
    }
    poly(b,[bx-15,by,bx+15,by,bx+12,by+26,bx-12,by+26],(px,py)=>mix([40,168,70],[22,110,44],clamp((px-bx+15)/30,0,1)));
    for(const rx of [-7,0,7]) line(b,bx+rx*1.15,by+4,bx+rx*0.95,by+23,1.8,[18,95,38],0.7);
    rect(b,bx-14,by+3,28,2,[28,135,52]); rect(b,bx-12,by+21,24,2,[28,135,52]);
    const pv=[bx-9,by+16, bx-1,by+16, bx-5,by+9]; polyline(b,[...pv,pv[0],pv[1]],1.3,[225,245,225],0.75);
    const ang=-o*0.6, lx=bx-17, ly=by-2;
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
    const q=cyc(p,C,4.5), cy0=cy, gy=cy+21; cy=cy+2;
    const w1=smooth(0.12,0.2,q), w2=smooth(0.3,0.38,q), dr=smooth(0.5,0.6,q);
    for(let i=0;i<4;i++){ const u=(cyc(p,C,3)+i*0.25)%1; disc(b,cx+13+u*8+Math.sin(u*6+i)*2,cy-22-u*9,2.4+u*3,[130,130,150],0.4*(1-u)); }
    rect(b,cx+10,cy-19,6,12,[110,60,50]);
    poly(b,[cx-20,cy-2,cx-20,gy,cx+20,gy,cx+20,cy-2],(px,py)=>mix([230,205,165],[196,166,128],(py-cy)/30));
    poly(b,[cx-27,cy-1, cx,cy-25, cx+27,cy-1],(px,py)=>mix([240,110,60],[190,60,28],(py-cy+25)/24));
    line(b,cx-27,cy-1,cx,cy-25,1.2,[255,150,100],0.5);
    const win=(wx,k)=>{
      rect(b,wx-5.5,cy+3,11,10,mix([40,44,66],[255,214,100],k));
      rect(b,wx-0.5,cy+3,1,10,[110,80,40],0.8); rect(b,wx-5.5,cy+8,11,1,[110,80,40],0.8);
      glow(b,wx,cy+8,11,[255,190,70],0.4*k);
    };
    win(cx-11,w1); win(cx+11,w2);
    rrect(b,cx-4.5,cy+11,9,gy-cy-10,3,mix([90,52,26],[255,208,110],dr));
    rect(b,cx-30,gy,60,3,[34,60,40]);
    glow(b,cx,gy-3,8,[255,200,90],0.4*dr);
    if(dr>0) poly(b,[cx-4,gy,cx+4,gy,cx+9,gy+3,cx-9,gy+3],[255,200,90],0.4*dr,true);
  });

/* ── Croissant de lune, etoiles, Zzz ── */
const CRES=(()=>{ const R1=17, R2=14, dx=8, dy=-5, D=Math.hypot(dx,dy), th=Math.atan2(dy,dx);
  const al=Math.acos((R1*R1+D*D-R2*R2)/(2*R1*D)), be=Math.acos((R2*R2+D*D-R1*R1)/(2*R2*D)), o=[];
  for(let i=0;i<=24;i++){ const a=th+al+(TAU-2*al)*i/24; o.push(R1*Math.cos(a),R1*Math.sin(a)); }
  for(let i=0;i<=16;i++){ const a=th+Math.PI+be-2*be*i/16; o.push(dx+R2*Math.cos(a),dy+R2*Math.sin(a)); }
  return o; })();
notif('bonnenuit','Bonne nuit','MAISON',
  "Un croissant de lune lumineux sur un ciel étoilé, les étoiles scintillent et des « Z » montent doucement : « Bonne nuit ».",
  'Lune + étoiles + Zzz',6.6,
  [['#ffe68c','Lune'],['#b4c8ff','Étoiles'],['#ffffff','Titre']],
  {l1:'BONNE',l2:'NUIT',sub:'DORS BIEN',acc:[255,225,130],bg:[[6,8,28],[22,14,46]]},
  (b,p,C,t,cx,cy)=>{
    const mx=cx-8, my=cy+2;
    glow(b,mx-4,my+3,24,[255,225,130],0.3);
    const pc=[]; for(let i=0;i<CRES.length;i+=2) pc.push(mx+CRES[i],my+CRES[i+1]);
    poly(b,pc,(px,py)=>mix([255,246,184],[236,190,90],clamp((px-mx+17)/34+(py-my+17)/60,0,1)));
    [[-35,-14,3,2],[-30,20,2.4,3],[-6,-22,2,4],[34,24,2.6,1],[16,27,1.8,5],[-14,26,1.6,3]].forEach(([dx,dy,r,n],i)=>{
      const x=cx+dx, y=cy+dy, k=0.35+0.65*Math.abs(osc(t,C,n));
      star(b,x,y,r*1.9*k+0.8,r*0.5,4,0,[210,225,255],k,true);
      disc(b,x,y,r*0.45,[255,255,255],k);
    });
    for(let i=0;i<3;i++){
      const u=(cyc(p,C,2.2)+i/3)%1, s=6+i*1.5+u*2;
      vtext(b,"Z",cx+12+i*4+u*6,cy-2-u*20,s,[200,215,255],{a:Math.min(1,u*4)*(1-u)*0.95,th:1.3});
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
    const X=cx+sh, Y=cy+1;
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
    const q=cyc(p,C,4), cl=smooth(0.12,0.26,q), lift=(1-cl)*7;
    const shake=q>0.26&&q<0.34?Math.sin(q*400)*1.2:0;
    const bx=cx-17+shake, by=cy+1;
    const lx=bx+17, ty=by-lift;
    polyline(b,[bx+6,by,bx+6,ty-8],4,[170,176,190]);
    polyline(b,[bx+28,by,bx+28,ty-8],4,[170,176,190]);
    arc(b,lx,ty-8,11,2,Math.PI,TAU,[190,196,208]);
    arc(b,lx,ty-8,11,0.7,Math.PI+0.3,TAU-1.2,[250,250,255],0.7);
    rrect(b,bx,by,34,24,4,(px,py)=>mix([255,222,100],[190,130,24],clamp((py-by)/24+(px-bx)/90,0,1)));
    rrect(b,bx,by,34,24,4,[255,240,170],0.5,false,1);
    disc(b,lx,by+10,3.4,[50,34,10]); poly(b,[lx-1.6,by+11,lx+1.6,by+11,lx+2.6,by+19,lx-2.6,by+19],[50,34,10]);
    const on=q>0.3&&Math.floor(q*14)%2===0;
    const lx2=cx+24, ly2=cy-18;
    disc(b,lx2,ly2,3.4,on?[255,70,60]:[70,16,16]);
    if(on){ glow(b,lx2,ly2,10,[255,40,40],0.9); }
    if(q>0.3) for(let k=0;k<2;k++){ const u=(cyc(p,C,1.0)+k*0.5)%1; ring(b,lx2,ly2,3+u*10,0.8,[255,60,60],(1-u)*0.7,true); }
  });

/* ── Fenetre ouverte, rideau, vent ── */
notif('fenetre','Fenêtre ouverte','MAISON',
  "Un battant s'ouvre en perspective sur le ciel, le rideau rouge flotte au vent et des nuages passent derrière la vitre : « Fenêtre ouverte ».",
  'Battant + rideau + vent',8.4,
  [['#e6e6eb','Cadre'],['#78beff','Ciel'],['#ff5a5a','Rideau']],
  {l1:'FENÊTRE',l2:'OUVERTE',sub:'COURANT D\'AIR',acc:[120,190,255],bg:[[9,12,24],[18,24,40]]},
  (b,p,C,t,cx,cy)=>{
    const x0=cx-22, y0=cy-24, w=44, h=48, ph=p/C*TAU*2;
    rrect(b,x0,y0,w,h,2,[196,204,220]);
    const ix=x0+3, iy=y0+3, iw=w-6, ih=h-6;
    rect(b,ix,iy,iw,ih,(px,py)=>mix([60,140,240],[170,220,255],(py-iy)/ih));
    const cxl=cx+7*Math.sin(p/C*TAU), cxl2=cx-6-5*Math.sin(p/C*TAU*2+1);
    ellipse(b,cxl,iy+12,9,3.6,[255,255,255],0.95); ellipse(b,cxl-3,iy+10,5,3.4,[255,255,255],0.95);
    ellipse(b,cxl2,iy+26,7,2.6,[245,248,255],0.85);
    const half=iw/2;
    rect(b,cx-1,iy,2,ih,[196,204,220]);
    rect(b,ix,iy+ih*0.5,half-1,2,[196,204,220],0.9);
    const ao=0.95+0.1*Math.sin(ph), sw=half*Math.cos(ao), dy=half*Math.sin(ao)*0.3;
    const hx=ix+iw;
    poly(b,[hx,iy, hx-sw,iy+dy*0.4, hx-sw,iy+ih-dy*0.4, hx,iy+ih],[212,238,255],0.3);
    polyline(b,[hx,iy, hx-sw,iy+dy*0.4, hx-sw,iy+ih-dy*0.4, hx,iy+ih],2,[214,220,232]);
    line(b,hx-sw*0.5,iy+dy*0.2,hx-sw*0.5,iy+ih-dy*0.2,1,[214,220,232],0.8);
    const cp=[]; const top=[];
    for(let i=0;i<=24;i++){ const v=i/24; cp.push(ix+1+9+Math.sin(v*4+ph)*3.5*v+5*v*smooth(0,1,v)+0, iy+v*(ih-2)); }
    const pts=[ix,iy,ix+9,iy]; for(let i=0;i<=24;i++) pts.push(cp[i*2],cp[i*2+1]); pts.push(ix,iy+ih);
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
    const ty=cy;
    ellipse(b,cx,ty+22,25,4.5,[60,52,50]); ellipse(b,cx,ty+21,24,4,(px)=>mix([255,255,255],[190,190,200],clamp((px-cx+24)/48,0,1)));
    arc(b,cx+17,ty+8,6,2.2,-1.7,1.7,[236,236,244]);
    const body=(px,py)=>mix([255,255,255],[176,178,192],clamp((px-cx+16)/32,0,1));
    rect(b,cx-16,ty-2,32,10,body); ellipse(b,cx,ty+8,16,12,body);
    ellipse(b,cx,ty-2,16,4.2,[240,240,246]);
    ellipse(b,cx,ty-2,14,3.2,(px,py)=>mix([60,30,14],[120,70,36],clamp((px-cx+14)/28,0,1)));
    ellipse(b,cx-4,ty-2.6,5,1,[170,110,70],0.6);
    for(let k=0;k<3;k++){
      const ph=(cyc(p,C,2.2)+k/3)%1, pts=[];
      for(let i=0;i<=12;i++){ const u=i/12; pts.push(cx-7+k*7+Math.sin(u*6+ph*TAU+k*2)*(2+u*3), ty-6-u*20); }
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
    const gy=cy+20;
    const CF=[[255,110,180],[80,200,255],[255,215,60],[130,230,120],[190,120,255]];
    for(let i=0;i<14;i++){
      const lap=2+(i%2), u=((p/C)*lap+rnd(i,1))%1, x=cx-40+(rnd(i,2)<0.5?rnd(i,6)*10:70+rnd(i,6)*10)+Math.sin(u*TAU*2+i)*3, y=-4+u*68;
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
      glow(b,x,gy-42,9,[255,170,40],0.3);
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
    for(let k=0;k<2;k++){ const u=(cyc(p,C,1.3)+k*0.5)%1; ring(b,cx,cy,20+u*8,1.2,[60,225,110],(1-u)*0.6,true); }
    disc(b,cx,cy,19,(px,py)=>mix([80,235,130],[28,160,70],clamp((py-cy+19)/38,0,1)));
    const ox=cx+3, oy=cy-4, a0=Math.PI*0.5+sh, a1=Math.PI*1.12+sh, r=12.5;
    arc(b,ox,oy,r,3.4,a0,a1,[255,255,255]);
    for(const a of [a0,a1]) disc(b,ox+Math.cos(a)*r,oy+Math.sin(a)*r,5,[255,255,255]);
    for(let k=0;k<3;k++){
      const u=(cyc(p,C,0.9)+k/3)%1, rr=r+4+k*3.5;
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
    const py0=cy-22, fy=cy+18, px0=cx+5;
    const pw=tri(p/C), wid=11+11*pw;
    ellipse(b,cx,fy+1,wid,3.6,[40,110,230],0.9); ellipse(b,cx-2,fy,wid*0.6,2,[120,190,255],0.6);
    rect(b,cx-30,py0,60,9,(px,py)=>mix([200,204,214],[100,106,122],(py-py0)/9));
    rrect(b,cx-4,py0-3,18,15,2,(px,py)=>mix([170,174,186],[90,96,110],(py-py0)/15));
    disc(b,cx+1,py0+3,1.3,[60,64,76]); disc(b,cx+9,py0+3,1.3,[60,64,76]);
    for(let k=0;k<2;k++){
      const q=(cyc(p,C,1.6)+k*0.5)%1, fall=q<0.62?q/0.62:1, hp=fall*fall;
      const y=py0+12+hp*(fy-py0-14);
      if(q<0.62){
        const sz=2.8+0.6*Math.min(1,fall*5)-0.5*fall;
        poly(b,[px0,y-sz*3.2, px0+sz*0.95,y-sz*0.8, px0-sz*0.95,y-sz*0.8],[110,190,255]);
        disc(b,px0,y,sz,(px,py)=>mix([170,225,255],[40,120,240],clamp((py-y+sz)/(2*sz),0,1)));
      } else {
        const u=(q-0.62)/0.38;
        { const rr=2+u*16, pp=[]; for(let j=0;j<=20;j++){ const an=j/20*TAU; pp.push(px0+Math.cos(an)*rr,fy+1+Math.sin(an)*rr*0.22); }
          polyline(b,pp,0.8,[140,205,255],(1-u)*0.8,true); }
        for(let s=0;s<4;s++){ const dx=(s-1.5)*3.2*u*1.6, dy=-Math.sin(Math.min(1,u*1.3)*Math.PI)*(5+s%2*3); disc(b,px0+dx,fy+dy,1.1,[170,225,255],1-u); }
      }
    }
  });

/* ═══ METEO : de vrais panoramas ═══════════════════════════════════════ */
/* couche statique precalculee (alpha) : dessinee une seule fois au chargement */
function bake(fn){
  const A=newBuf(), B=newBuf(); clear(B,255,255,255); fn(A); fn(B);
  const idx=[], col=[], al=[];
  for(let i=0;i<W*H;i++){ const j=i*3, a=1-(B[j+1]-A[j+1])/255;
    if(a>0.004){ idx.push(j); al.push(a); col.push(A[j]/a,A[j+1]/a,A[j+2]/a); } }
  return {idx:Int32Array.from(idx), al:Float32Array.from(al), col:Float32Array.from(col)};
}
function over(b,L){ const {idx,al,col}=L;
  for(let k=0;k<idx.length;k++){ const j=idx[k], a=al[k], c=k*3;
    b[j]+=(col[c]-b[j])*a; b[j+1]+=(col[c+1]-b[j+1])*a; b[j+2]+=(col[c+2]-b[j+2])*a; } }
const NB=[[-1.7,.3,.85],[-.7,-.3,1.05],[.5,-.6,1.25],[1.7,-.15,1.0],[2.6,.3,.7]];
function nuage(b,x,y,s,li,da){
  const y0=y-1.9*s, h=3*s, col=(px,py)=>mix(li,da,clamp((py-y0)/h,0,1));
  for(const d of NB) disc(b,x+d[0]*s,y+d[1]*s,d[2]*s,col);
  rrect(b,x-2.4*s,y+0.1*s,5.6*s,1.1*s,0.55*s,col);
}
/* bande de nuages precalculee, repliee sur la largeur de la dalle : n nuages dont (y,taille) viennent de f(i) */
function nuages(n,f,li,da){
  return bake(bb=>{ for(let i=0;i<n;i++){ const [y,s]=f(i); for(const dx of [-W,0,W]) nuage(bb,(i+0.5)/n*W+dx,y,s,li,da); } });
}
/* pose la bande decalee de sh px (reel) avec repliement ; teinte optionnelle vers tc (k=tk) */
function blit(b,L,sh,tc,tk){
  const {idx,al,col}=L, s=((sh%W)+W)%W, s0=Math.floor(s), f=s-s0, n=idx.length;
  for(let k=0;k<n;k++){
    const i=(idx[k]/3)|0, y=(i/W)|0, r=y*W, xa=(i-r+s0)%W, c=k*3;
    let R=col[c], G=col[c+1], B=col[c+2];
    if(tk){ R+=(tc[0]-R)*tk; G+=(tc[1]-G)*tk; B+=(tc[2]-B)*tk; }
    const ja=(r+xa)*3, jb=(r+(xa+1)%W)*3, a=al[k], wa=a*(1-f), wb=a*f;
    b[ja]+=(R-b[ja])*wa; b[ja+1]+=(G-b[ja+1])*wa; b[ja+2]+=(B-b[ja+2])*wa;
    if(wb>0.004){ b[jb]+=(R-b[jb])*wb; b[jb+1]+=(G-b[jb+1])*wb; b[jb+2]+=(B-b[jb+2])*wb; }
  }
}
/* etiquette : pastille sombre, marge de 6 px au bord bas et a gauche */
const etiq=(b,txt)=>{ const S=9, w=vtextW(txt,S), x=8, y=H-8-16;
  rrect(b,x,y,w+16,16,5,[4,8,16],0.66);
  vtext(b,txt,x+8,y+4.5,S,[240,246,255],{th:1.3}); };
const STAR=[]; for(let i=0;i<200;i++) STAR.push([rnd(i,1)*W, rnd(i,2), rnd(i,3)]);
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
const HILL=(y0,a1,f1,a2,f2,ph)=>{ const q=[0,H]; for(let x=0;x<=W;x+=4) q.push(x,y0+a1*Math.sin(x*f1+ph)+a2*Math.sin(x*f2+ph*2)); q.push(W,H); return q; };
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
/* eclair precalcule : tronc + branches (geometrie fixe, deterministe) */
function mkBolt(seed,x0,y0,y1,jit,nbr){
  const N=16, main=[x0,y0]; let x=x0;
  for(let i=1;i<=N;i++){ x+=(rnd(seed,i)-0.5)*jit; main.push(x,y0+(y1-y0)*i/N); }
  const br=[];
  for(let k=0;k<nbr;k++){
    const st=3+Math.floor(rnd(seed,30+k)*(N-7)), dir=rnd(seed,40+k)<0.5?-1:1, pts=[main[st*2],main[st*2+1]];
    let bx=pts[0], by=pts[1]; const L=3+Math.floor(rnd(seed,50+k)*3);
    for(let i=0;i<L;i++){ bx+=dir*(3+rnd(seed,60+k*9+i)*jit*0.6); by+=(y1-y0)/N*(0.9+rnd(seed,70+k*9+i)*0.5); pts.push(bx,by); }
    br.push(pts);
  }
  return {main,br};
}
function eclair(b,B,a,col,sc){
  sc=sc||1;
  polyline(b,B.main,7*sc,col,a*0.28,true); polyline(b,B.main,3.2*sc,col,a*0.7,true); polyline(b,B.main,Math.max(1,1.5*sc),[255,255,255],a);
  for(const br of B.br){ polyline(b,br,2.6*sc,col,a*0.35,true); polyline(b,br,Math.max(0.8,1.1*sc),[255,255,255],a*0.85); }
}
const flash=(p,C,ev)=>{ let m=0; for(const e of ev){ const d=p-e*C; if(d<0||d>1.4) continue;
  m=Math.max(m, d<0.1?1:d<0.16?0.25:d<0.26?0.85:Math.exp(-(d-0.26)*7)*0.6); } return m; };
const boltOn=(p,C,e)=>{ const d=p-e*C; return d>=0&&d<0.26; };
const flashAdd=(b,f,k)=>{ if(f<0.01) return; const r=60*f*k, g=70*f*k, bl=110*f*k; for(let i=0;i<b.length;i+=3){ b[i]+=r; b[i+1]+=g; b[i+2]+=bl; } };

/* ── Averse : la ville, la nuit, sous un deluge ── */
const AV_CL=nuages(10,i=>[4+(i%3)*3,17+(i%2)*4],[70,82,106],[24,30,46]);
const AV_CITY=bake(bb=>{
  for(let i=0;i<30;i++){ const x=i*9-3, h=14+rnd(i,4)*24; rect(bb,x,50-h,9,h+2,[22,28,46]);
    for(let w=0;w<6;w++) if(rnd(i,w+3)<0.3) rect(bb,x+1.5+(w%3)*2.4,50-h+3+Math.floor(w/3)*5+rnd(i,w)*6,1.4,1.8,[170,150,100],0.5); }
  for(let i=0;i<17;i++){ const x=i*16+(i%2)*3-4, w=14, h=18+rnd(i,14)*22, y0=52-h;
    rect(bb,x,y0,w,h+2,[10,12,22]); rect(bb,x,y0,w,1,[34,40,62]);
    for(let r=0;r<Math.floor(h/6);r++) for(let c=0;c<3;c++) if(rnd(i*7+r,c+20)<0.42){
      const wy=y0+4+r*6, wx=x+2.5+c*4; rect(bb,wx,wy,2.4,3,rnd(i,r*3+c)<0.7?[255,205,110]:[150,200,255],0.9); } }
  rect(bb,0,50,W,14,(x,y)=>mix([24,30,44],[8,10,18],(y-50)/14));
  rect(bb,0,50,W,1,[60,72,98],0.7);
  for(let i=0;i<17;i++){ const x=i*16+(i%2)*3-4, h=18+rnd(i,14)*22;   // reflets de fenetres sur la chaussee mouillee
    for(let c=0;c<3;c++) if(rnd(i,c+40)<0.7) rect(bb,x+2.5+c*4,52,2.4,3+rnd(i,c+50)*(h*0.2),[255,205,110],0.18); }
});
P('rainstorm','Averse','MÉTÉO',
  "Un déluge nocturne sur la ville : nuages bas qui défilent, immeubles aux fenêtres allumées, chaussée luisante où les reflets tremblent, trois plans de pluie dense et couronnes d'éclaboussures. « Averse ».",
  'Pluie dense + ville la nuit + reflets de chaussée',7,
  [['#8fc6ff','Gouttes'],['#ffcd6e','Fenêtres'],['#0a1420','Nuit urbaine']],
  function(b,t){
    const C=7, p=t%C;
    vgrad(b,[8,12,26],[40,52,76]);
    glow(b,W*0.3,48,70,[150,105,70],0.12); glow(b,W*0.78,48,60,[150,105,70],0.1);
    blit(b,AV_CL,p/C*W*1);
    over(b,AV_CITY);
    for(const lx of [W*0.17,W*0.5,W*0.83]){ const fl=0.85+0.15*osc(t,C,3+((lx/W*10)|0)%3);
      rect(b,lx-0.5,40,1.2,16,[30,34,46]); disc(b,lx,39,1.8,[255,230,170]); glow(b,lx,40,18,[255,200,110],0.5*fl);
      poly(b,[lx-1,41,lx+1,41,lx+9,60,lx-9,60],[255,215,140],0.07*fl,true); }
    for(let i=0;i<14;i++) rect(b,(i*37+13)%W,53+(i*5)%9,16+(i%3)*8,0.9,[140,170,215],0.28+0.2*osc(t,C,1+i%3));
    pluie(b,p,C,50,10,{l0:14,l1:18,yg:51,yd:4,len:7,w:0.9,sl:0.2,col:[130,160,200],a:0.25});
    pluie(b,p,C,64,20,{l0:20,l1:26,yg:52,yd:9,len:11,w:1.1,sl:0.22,col:[170,205,250],a:0.55,splash:true});
    pluie(b,p,C,26,30,{l0:26,l1:32,yg:56,yd:7,len:16,w:1.5,sl:0.24,col:[220,238,255],a:0.75,splash:true});
    etiq(b,'AVERSE');
    bloom(b,0.2,2,150);
  });

/* ── Orage violent : tempete, vent couche la pluie, eclairs ramifies ── */
const ST_EV=[0.14,0.42,0.74], ST_FX=[0.2,0.52,0.82];
const ST_B=ST_EV.map((e,i)=>mkBolt(i+1,W*ST_FX[i]-10+rnd(i,3)*20,6,56,17,4));
const ST_C1=nuages(9,i=>[14+(i%3)*5,20-(i%3)*2],[96,98,126],[24,26,44]);
const ST_C2=nuages(8,i=>[3+(i%2)*3,15],[60,62,86],[18,20,32]);
const ST_LAND=bake(bb=>{
  poly(bb,HILL(54,2,0.05,2,0.13,0.7),[8,10,16]); rect(bb,0,58,W,6,[6,8,12]);
  for(let i=0;i<9;i++){ const x=14+i*30+rnd(i,2)*12, h=14+rnd(i,3)*10;
    polyline(bb,[x,58,x+3,58-h*0.6,x+9,58-h],2.2,[6,8,12]);
    for(const [dx,dy,r] of [[9,-h,6],[12,-h+3,5],[5,-h+2,5]]) disc(bb,x+dx,58+dy,r,[7,10,14]); }
});
P('storm','Orage','MÉTÉO',
  "La tempête en pleine force : un ciel vert-de-gris que le vent déchire, une pluie couchée presque à l'horizontale, des arbres pliés et trois éclairs ramifiés qui claquent à tour de rôle en inondant le paysage d'un flash bleuté.",
  'Tempête + pluie couchée + éclairs ramifiés',8,
  [['#ffffff','Éclair'],['#8fc6ff','Pluie'],['#141a28','Ciel']],
  function(b,t){
    const C=8, p=t%C, f=flash(p,C,ST_EV);
    vgrad(b,[8,14,22],[28,40,54]);
    blit(b,ST_C2,p/C*W*3,[110,130,210],f*0.3);
    blit(b,ST_C1,p/C*W*2,[130,150,235],f*0.4);
    for(let i=0;i<ST_EV.length;i++){ const d=p-ST_EV[i]*C; if(d>=0&&d<1.2) glow(b,W*ST_FX[i],22,52,[110,130,255],Math.exp(-d*5)*0.8); }
    over(b,ST_LAND);
    pluie(b,p,C,86,40,{l0:18,l1:24,yg:54,yd:9,len:12,w:1.0,sl:0.55,col:[150,185,235],a:0.5});
    for(let i=0;i<ST_EV.length;i++) if(boltOn(p,C,ST_EV[i])) eclair(b,ST_B[i],1,[150,170,255]);
    flashAdd(b,f,0.045);
    etiq(b,'ORAGE VIOLENT');
    bloom(b,0.3,2,130);
  });

/* ── Aurore boreale : rideaux de bruit periodique ── */
const MONT=bake(bb=>{
  const q=[]; for(let x=0;x<=W;x+=4) q.push(x, 54-8*Math.sin(x*0.03)-6*Math.sin(x*0.09+1)-4*rnd(x,8)); q.push(W,H,0,H);
  poly(bb,q,[4,8,14]);
  for(let i=0;i<Math.floor(W/6);i++) pin(bb,i*6+(i%3)*2,60+(i%2)*1.5,9+rnd(i,1)*11,[3,9,12]);
});
P('aurora','Aurore boréale','MÉTÉO',
  "Trois rideaux de lumière verts et violets ondulent sur toute la largeur du ciel polaire, rayures verticales vivantes, au-dessus d'une chaîne de montagnes et d'une forêt de sapins.",
  'Rideaux de bruit + étoiles + montagnes',10,
  [['#00ffa0','Rideau vert'],['#a050ff','Rideau violet'],['#020818','Nuit polaire']],
  function(b,t){
    const C=10, p=t%C, a=p/C, NG=W/4;
    vgrad(b,[2,5,20],[8,20,34]);
    etoiles(b,p,C,150,40,1);
    for(let l=0;l<3;l++){
      const gain=[0.7,0.45,0.3][l], BS=new Float32Array(NG+1), HS=new Float32Array(NG+1);
      for(let g=0;g<=NG;g++){ const nx=g*0.12+l*9;
        BS[g]=40+l*3+18*(noise3(nx,l*3.3,a*3,3,l)-0.5); HS[g]=18+26*noise3(nx*1.3,7.7+l,a*3,3,l+3); }
      for(let x=0;x<W;x+=2){
        const g=x>>2, f=x/4-g, base=lerp(BS[g],BS[g+1],f), hgt=lerp(HS[g],HS[g+1],f);
        const ray=Math.pow(noise3(x*0.3+l*5,4.2+l,a*6,6,9+l),1.6)*2.4;
        for(let y=Math.max(0,Math.floor(base-hgt));y<=base+3;y++){
          const u=Math.max(0,(y-(base-hgt))/hgt), e=u*u*Math.sqrt(u)*(1-smooth(base,base+4,y))*ray*gain;
          if(!(e>0.01)) continue;
          const c=mix([150,60,255],[50,255,150],Math.pow(u,1.4));
          addPx(b,x,y,c[0],c[1],c[2],e); addPx(b,x+1,y,c[0],c[1],c[2],e);
        }
      }
    }
    over(b,MONT);
    etiq(b,'AURORE BORÉALE');
    bloom(b,0.35,3,60);
  });

/* ── Meteores ── */
P('meteor','Météores','AMBIANCE',
  "Une nuit d'étoiles filantes sur toute la largeur : seize météores traversent le ciel en diagonale avec leur longue traîne incandescente et leur tête lumineuse, devant deux nébuleuses.",
  'Traînées effilées + lueurs',7,
  [['#ffd0a0','Tête'],['#ff6020','Traîne'],['#000410','Nuit']],
  function(b,t){
    const C=7, p=t%C;
    vgrad(b,[1,3,14],[16,10,38]);
    glow(b,W*0.2,50,50,[60,30,110],0.5); glow(b,W*0.7,20,46,[20,50,110],0.45);
    etoiles(b,p,C,190,60,1);
    for(let i=0;i<16;i++){
      const lap=1+(i%2), v=p/C*lap+i/16*1.0+rnd(i,2)*0.2, u=v-Math.floor(v), vis=0.3;
      if(u>vis) continue;
      const q=u/vis, k=Math.floor(v)%lap, xs=40+rnd(i*5+k,3)*(W+40), ys=-10+rnd(i*5+k,4)*30;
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
const SOL_CL=nuages(8,i=>[16+(i%4)*8+(i%2)*4,6+(i%3)*2.5],[255,255,255],[208,222,242]);
const SOLH=bake(bb=>{
  poly(bb,HILL(52,5,0.03,2.5,0.08,1),(x,y)=>mix([70,190,70],[26,120,50],clamp((y-48)/16,0,1)));
  poly(bb,HILL(58,3,0.04,1.5,0.1,3),[24,100,44],0.7);
  for(let i=0;i<7;i++){ const x=20+i*(W-40)/6+rnd(i,2)*14; pin(bb,x,56,10+rnd(i,3)*6,[22,96,46]); }
});
P('soleil','Météo soleil','MÉTÉO',
  "Un grand soleil rayonnant au-dessus d'un panorama de collines vertes : douze rayons qui respirent en tournant, halo, reflets d'objectif sur toute la largeur et nuages qui défilent. « Ensoleillé ».",
  'Rayons tournants + halo + collines',8,
  [['#ffd228','Soleil'],['#ff9628','Rayons'],['#3c8cff','Ciel']],
  function(b,t){
    const C=8, p=t%C, sx=W*0.68, sy=22;
    vgrad(b,[34,112,230],[150,208,255]);
    glow(b,sx,sy,44,[255,230,150],0.8);
    const a0=p/C*(TAU/12);
    for(let k=0;k<12;k++){
      const a=a0+k*TAU/12, len=30+(k%2?9:0)+3*Math.sin(p/C*TAU*2+k);
      poly(b,[sx+Math.cos(a-0.08)*18,sy+Math.sin(a-0.08)*18, sx+Math.cos(a)*len,sy+Math.sin(a)*len, sx+Math.cos(a+0.08)*18,sy+Math.sin(a+0.08)*18],[255,222,100],0.5,true);
    }
    disc(b,sx,sy,16,(x,y)=>mix([255,254,225],[255,196,50],clamp(Math.hypot(x-sx,y-sy)/16,0,1)));
    for(const [d,r,al] of [[0.2,3,0.25],[0.4,6,0.18],[0.6,2.4,0.3],[0.8,8,0.12],[1.0,4,0.2]])
      disc(b,sx+(W*0.15-sx)*d,sy+(60-sy)*d,r,[255,235,170],al,true);
    blit(b,SOL_CL,p/C*W*1);
    over(b,SOLH);
    voile(b,0.68);
    etiq(b,'ENSOLEILLÉ');
    bloom(b,0.3,3,170);
  });

/* ── Nuageux ── */
const NU_1=nuages(10,i=>[12+(i*7)%14,6],[196,202,216],[150,158,176]);
const NU_2=nuages(8,i=>[24+(i*9)%16,10],[226,231,240],[150,158,178]);
const NU_3=nuages(5,i=>[38+(i*11)%12,15],[246,249,252],[160,168,190]);
const LND=bake(bb=>{ poly(bb,HILL(50,3,0.035,3,0.1,0),[110,120,138]); });
P('nuageux','Météo nuageux','MÉTÉO',
  "Un ciel entièrement couvert : trois épaisseurs de nuages en dégradé défilent à des vitesses différentes sur toute la largeur, du gris perle au gris plomb, au-dessus de collines voilées.",
  'Nuages 3 plans en parallaxe',8,
  [['#d2d7e1','Nuage clair'],['#8c919b','Nuage sombre'],['#58627a','Ciel']],
  function(b,t){
    const C=8, p=t%C;
    vgrad(b,[58,70,94],[150,160,180]);
    blit(b,NU_1,p/C*W*1);
    over(b,LND);
    blit(b,NU_2,p/C*W*2+37);
    blit(b,NU_3,p/C*W*3+91);
    voile(b,0.68);
    etiq(b,'NUAGEUX');
  });

/* ── Pluie douce : une averse tranquille de jour, parapluies et passants ── */
const PL_CL=nuages(12,i=>[5+(i%2)*5,16+(i%3)*2],[176,186,200],[110,122,142]);
const PL_BG=bake(bb=>{
  poly(bb,HILL(46,3,0.035,2,0.09,0.4),[104,128,120]);
  for(let i=0;i<9;i++){ const x=10+i*28+rnd(i,3)*8, w=14+rnd(i,4)*6, y0=44-rnd(i,5)*3;   // petites maisons au loin
    rect(bb,x,y0,w,10,[150,142,136]); poly(bb,[x-2,y0,x+w/2,y0-7,x+w+2,y0],[112,84,80]); rect(bb,x+3,y0+3,2.4,3,[236,214,140],0.8); }
  rect(bb,0,52,W,12,(x,y)=>mix([86,98,116],[52,62,78],(y-52)/12));
  rect(bb,0,52,W,1,[140,156,176],0.6);
});
P('pluie','Météo pluie','MÉTÉO',
  "Une pluie fine et tranquille tombe de jour sur la rue : ciel gris perle, maisonnettes et collines voilées, flaques où naissent des ronds, et trois passants sous leurs grands parapluies de couleur. « Pluie prévue ».",
  'Pluie fine de jour + flaques + passants sous parapluie',8,
  [['#8c919b','Nuage'],['#50a0ff','Gouttes'],['#dc2832','Parapluie']],
  function(b,t){
    const C=8, p=t%C;
    vgrad(b,[116,130,148],[176,188,200]);
    blit(b,PL_CL,p/C*W*1);
    over(b,PL_BG);
    for(let i=0;i<7;i++){ const fx=18+i*(W-30)/6, fy=56+(i%3)*2, fw=14+(i%3)*5;
      ellipse(b,fx,fy,fw,2.4,[110,134,166],0.8);
      for(let k=0;k<2;k++){ const u=(cyc(p,C,2)+k*0.5+i*0.13)%1, rr=1+u*(fw*0.5), pts=[];
        for(let j=0;j<=12;j++){ const an=j/12*TAU; pts.push(fx+Math.cos(an)*rr,fy+Math.sin(an)*rr*0.22); }
        polyline(b,pts,0.8,[210,228,255],(1-u)*0.7,true); }
    }
    [[W*0.2,[240,70,80],[190,20,34]],[W*0.52,[250,200,60],[210,140,20]],[W*0.82,[90,170,255],[40,100,200]]].forEach(([bx,c0,c1],j)=>{
      const ux=bx+2*Math.sin(p/C*TAU+j*2), uy=34, dome=[];
      for(let i=0;i<=14;i++){ const an=Math.PI+i/14*Math.PI; dome.push(ux+Math.cos(an)*24,uy+Math.sin(an)*15); }
      // passant : jambes, corps, tete
      line(b,ux-2,50,ux-3,60,2,[40,44,56]); line(b,ux+2,50,ux+3,60,2,[40,44,56]);
      poly(b,[ux-5,41,ux+5,41,ux+6,52,ux-6,52],[56,62,78]); disc(b,ux,38,2.8,[224,190,160]);
      line(b,ux,uy-14,ux,uy+4,1.2,[60,60,72]);
      poly(b,dome,(x)=>mix(c0,c1,clamp((x-ux+24)/48,0,1)));
      for(let i=-3;i<=3;i++) line(b,ux,uy-15,ux+i*8,uy,0.8,[60,30,40],0.5);
      for(let i=-2;i<=2;i++) disc(b,ux+i*10+(i>0?-0.0:0),uy+0.4,2.6,(x)=>mix(c0,c1,clamp((x-ux+24)/48,0,1)));
    });
    pluie(b,p,C,100,50,{l0:9,l1:12,yg:48,yd:12,len:8,w:0.8,sl:0.08,col:[196,214,238],a:0.42});
    etiq(b,'PLUIE PRÉVUE');
    bloom(b,0.1,2,190);
  });

/* ── Neige : collines et forets precalculees ── */
const NE_CL=nuages(14,i=>[4+(i%2)*3,12],[170,178,196],[96,104,128]);
const NEI1=bake(bb=>{ poly(bb,HILL(44,5,0.03,3,0.08,0.3),[150,164,196]);
  for(let i=0;i<22;i++) pin(bb,6+i*(W-12)/21+(i%3)*3,52+(i%2)*3,12+rnd(i,2)*8,[34,56,70]); });
const NEI2=bake(bb=>{ poly(bb,HILL(56,3,0.04,2,0.1,1.2),(x,y)=>mix([248,250,255],[190,205,235],clamp((y-52)/12,0,1)));
  for(let i=0;i<18;i++) pin(bb,10+i*(W-20)/17+(i%2)*4,59+(i%2)*2,18+rnd(i,3)*10,[16,48,40]); });
P('neige','Météo neige','MÉTÉO',
  "Les flocons tombent en trois plans sur un panorama de sapins enneigés, quelques grands cristaux à six branches tournent lentement sous un ciel de crépuscule. « Neige ».",
  'Flocons 3 plans + cristaux + forêt',9,
  [['#b4b9c3','Nuage'],['#ffffff','Flocons'],['#1c2440','Crépuscule']],
  function(b,t){
    const C=9, p=t%C;
    vgrad(b,[26,34,62],[96,112,150]);
    blit(b,NE_CL,p/C*W);
    over(b,NEI1); over(b,NEI2);
    const layers=[[60,0.85,2,3,0.6],[40,1.4,3,4,0.85],[22,2.1,4,5,1]];
    layers.forEach(([n,r,l0,l1,a],ly)=>{
      for(let i=0;i<n;i++){
        const lap=l0+(i%2)*(l1-l0), v=p/C*lap+rnd(i,ly*9+1), u=v-Math.floor(v);
        disc(b,rnd(i,ly*9+2)*W+Math.sin(u*TAU*2+i)*(2+ly*1.5),-4+u*(H+8),r,[255,255,255],a);
      }
    });
    for(let i=0;i<7;i++){
      const u=(p/C*2+i/7)%1, x=16+i*(W-32)/6+Math.sin(u*TAU)*4, y=-6+u*(H+12), an=p/C*TAU*(1+i%3), R=4.6;
      for(let k=0;k<3;k++){ const a=an+k*Math.PI/3; line(b,x-Math.cos(a)*R,y-Math.sin(a)*R,x+Math.cos(a)*R,y+Math.sin(a)*R,1.0,[240,248,255],0.95); }
      disc(b,x,y,1.2,[255,255,255]);
    }
    etiq(b,'NEIGE');
    bloom(b,0.18,2,170);
  });

/* ── Orage en approche : une supercellule avance sur la plaine, foudre au loin ── */
const OR_EV=[0.22,0.56,0.84], OR_FX=[0.18,0.42,0.7];
const OR_B=OR_EV.map((e,i)=>mkBolt(i+11,W*OR_FX[i]-6+rnd(i,3)*12,30,53,6,2));
const OR_CL=nuages(9,i=>[10+(i%2)*5,9+(i%3)*2],[96,100,110],[30,34,42]);
const OR_BASE=bake(bb=>{
  // enclume : grande masse sombre, dessous irregulier en mamelons
  rect(bb,0,0,W,20,(x,y)=>mix([22,26,32],[50,54,62],clamp(y/20,0,1)));
  for(let i=0;i<50;i++){ const x=i*5.3, y=20+Math.sin(i*1.9)*2+rnd(i,2)*4, r=4+rnd(i,3)*3.5;
    disc(bb,x,y,r,(px,py)=>mix([60,64,74],[28,32,38],clamp((py-y+r)/(2*r),0,1))); }
});
const OR_LAND=bake(bb=>{
  rect(bb,0,53,W,11,(x,y)=>mix([56,70,36],[18,24,14],(y-53)/11));
  poly(bb,HILL(53,1.4,0.04,1,0.12,0.5),[40,52,28]);
  rect(bb,W*0.72,46,11,8,[34,22,18]); poly(bb,[W*0.72-1,46,W*0.72+5.5,40,W*0.72+12,46],[30,18,16]);   // grange
  rect(bb,W*0.72+3,49,2,2.4,[255,200,100],0.8);
  pin(bb,W*0.8,54,14,[10,18,12]); pin(bb,W*0.84,54,10,[10,18,12]);
  rect(bb,W*0.18-1,32,2,22,[18,18,22]); poly(bb,[W*0.18-3,54,W*0.18+3,54,W*0.18+1,32,W*0.18-1,32],[18,18,22]);
});
P('orage','Météo orage','MÉTÉO',
  "Une supercellule avance sur la plaine : enclume noire aux mamelons pendants, lueur verdâtre à l'horizon, rideau de pluie qui se déplace sous le nuage, éolienne qui s'emballe et foudre lointaine qui fait vibrer les nuages. « Orage en approche ».",
  'Supercellule + rideau de pluie + foudre lointaine',6,
  [['#50505a','Enclume'],['#d8ffa0','Lueur'],['#ffffff','Foudre']],
  function(b,t){
    const C=6, p=t%C, a=p/C*TAU, f=flash(p,C,OR_EV);
    vgrad(b,[34,44,44],[150,162,96]);
    glow(b,W*0.5,50,120,[220,230,120],0.3);
    blit(b,OR_CL,p/C*W*1,[190,200,255],f*0.5);
    over(b,OR_BASE);
    for(let i=0;i<OR_EV.length;i++){ const d=p-OR_EV[i]*C; if(d>=0&&d<1.1) glow(b,W*OR_FX[i],24,46,[190,200,255],Math.exp(-d*6)*0.7); }
    // rideau de pluie sous le nuage, a droite : stries qui ondulent
    for(let i=0;i<46;i++){ const x=128+i*2.6, al=0.1+0.14*(0.5+0.5*Math.sin(a*(1+i%3)+i*1.7))*Math.min(1,i/8);
      line(b,x+6,26,x-3,55,2.4,[150,162,176],al); }
    over(b,OR_LAND);
    // eolienne
    const wx=W*0.18, wy=32;
    for(let k=0;k<4;k++){ const an=a*2+k*TAU/4; line(b,wx,wy,wx+Math.cos(an)*9,wy+Math.sin(an)*9,1.2,[26,26,32]); }
    disc(b,wx,wy,1.5,[36,36,44]);
    pluie(b,p,C,34,60,{l0:11,l1:15,yg:56,yd:6,len:8,w:0.8,sl:0.1,col:[140,160,190],a:0.3});
    for(let i=0;i<OR_EV.length;i++) if(boltOn(p,C,OR_EV[i])) eclair(b,OR_B[i],1,[210,220,255],0.55);
    flashAdd(b,f,0.04);
    etiq(b,'ORAGE EN APPROCHE');
    bloom(b,0.25,2,170);
  });

/* ── Brouillard : brume cylindrique, derive en boucle exacte ── */
function brume(b,p,C,wr,fy,sz,col,amp,y0,y1,s){
  const GXB=W/4, GYB=16, row=[], a=p/C, R=1.05*W/128;
  for(let gy=0;gy<=GYB;gy++){ const r=new Float32Array(GXB+1);
    for(let gx=0;gx<=GXB;gx++){ const an=(gx/GXB+wr*a)*TAU;
      r[gx]=0.65*noise3(R*Math.cos(an),R*Math.sin(an),gy*fy+sz,0,s)+0.35*noise3(R*2*Math.cos(an),R*2*Math.sin(an),gy*fy*2+sz,0,s+5); }
    row.push(r); }
  for(let y=y0;y<=y1;y++){
    const gy=y/4, g0=Math.floor(gy), g1=Math.min(GYB,g0+1), fyv=gy-g0;
    for(let x=0;x<W;x++){
      const gx=x/4, i0=Math.floor(gx), i1=Math.min(GXB,i0+1), fxv=gx-i0;
      const v=lerp(lerp(row[g0][i0],row[g0][i1],fxv),lerp(row[g1][i0],row[g1][i1],fxv),fyv);
      const al=clamp((v-0.36)*2.4,0,1)*amp;
      if(al>0.01) setPx(b,x,y,col[0],col[1],col[2],al);
    }
  }
}
const FOR1=bake(bb=>{ rect(bb,0,50,W,14,[104,116,130]); for(let i=0;i<28;i++) pin(bb,i*10+(i%3)*2,50,16+rnd(i,1)*8,[104,116,130]); });
const FOR2=bake(bb=>{ rect(bb,0,56,W,8,[66,78,92]); for(let i=0;i<19;i++) pin(bb,i*14+3+(i%2)*5,56,26+rnd(i,2)*10,[66,78,92]); });
const FOR3=bake(bb=>{ rect(bb,0,62,W,2,[36,44,56]); for(let i=0;i<11;i++) pin(bb,i*24+10+(i%2)*6,66,42+rnd(i,3)*14,[36,44,56]); });
P('brouillard','Météo brouillard','MÉTÉO',
  "Des nappes de brume épaisses glissent à des vitesses et dans des sens différents devant une forêt de sapins dont les rangs s'effacent avec la distance : trois plans de brouillard sur toute la largeur. « Brouillard ».",
  'Brume en bruit + sapins en profondeur',8,
  [['#aaafb9','Brume'],['#6e737d','Forêt'],['#3c4658','Ciel']],
  function(b,t){
    const C=8, p=t%C;
    vgrad(b,[96,106,122],[150,158,168]);
    over(b,FOR1);
    brume(b,p,C,1,0.35,0.5,[176,184,194],0.8,0,63,1);
    over(b,FOR2);
    brume(b,p,C,-1,0.4,3.1,[168,176,188],0.7,10,63,2);
    over(b,FOR3);
    brume(b,p,C,2,0.5,7.3,[190,196,204],0.5,30,63,3);
    etiq(b,'BROUILLARD');
  });

/* ── Vent : drapeaux, arbres, herbes, feuilles ── */
P('vent','Météo vent fort','MÉTÉO',
  "Une bourrasque couche l'herbe, plie les arbres, emporte les feuilles et déploie deux drapeaux tricolores qui claquent sur une plaine entière. Traînées de vent et nuages filants. « Vent fort ».",
  'Drapeaux + arbres + feuilles + traînées',8,
  [['#b4dcff','Vent'],['#ffffff','Drapeau'],['#2a78d0','Ciel']],
  function(b,t){
    const C=8, p=t%C, a=p/C*TAU;
    vgrad(b,[50,130,224],[176,218,250]);
    for(let i=0;i<10;i++){ const x=((p/C*(4+i%2)+i/10)%1)*(W+120)-60.37, y=8+(i%5)*9;
      ellipse(b,x,y,22+i*1.5,2.2+(i%2),[255,255,255],0.5); ellipse(b,x+10,y-1.5,12,1.6,[255,255,255],0.6); }
    rect(b,0,58,W,6,[40,120,54]);
    const flag=(px,py,ph)=>{
      rect(b,px-1,py-3,2.4,52,[210,210,220]); disc(b,px,py-4,2.2,[255,215,80]);
      const N=30, fw=34, fh=20;
      for(let i=0;i<N;i++){
        const u0=i/N, u1=(i+1)/N, amp=1+u0*5, w0=u0*9-a*3+ph, w1=u1*9-a*3+ph;
        const y0=py+3+amp*Math.sin(w0), y1=py+3+(1+u1*5)*Math.sin(w1);
        const sh=0.78+0.28*Math.cos(w0), col=u0<1/3?[30,70,200]:u0<2/3?[246,246,250]:[225,35,45];
        poly(b,[px+1+u0*fw,y0,px+1+u1*fw+0.4,y1,px+1+u1*fw+0.4,y1+fh,px+1+u0*fw,y0+fh],[col[0]*sh,col[1]*sh,col[2]*sh]);
      }
    };
    flag(140,8,0); flag(216,10,1.3);
    const tree=(tx,k)=>{
      const bend=(Math.sin(a*2+k)*3+8)*k;
      polyline(b,[tx,63,tx+bend*0.2,50,tx+bend*0.6,38,tx+bend,28],4,[74,52,34]);
      const fx=tx+bend, fy=22+Math.sin(a*2+1+k)*1.5;
      for(const [dx,dy,r] of [[-9,3,9],[7,2,10],[0,-6,11],[-2,6,8]]) disc(b,fx+dx+bend*0.15,fy+dy,r,(x,y)=>mix([96,184,84],[34,110,50],clamp((y-fy+14)/28,0,1)));
    };
    tree(108,1); tree(188,0.75);
    for(let x=2;x<W;x+=3){ const h=5+rnd(x,1)*4, bd=3.5+2.5*Math.sin(a*3+x*0.15); line(b,x,63,x+bd,63-h,1.3,[70,170,70],0.95); }
    for(let i=0;i<12;i++){ const lap=3+(i%3), v=(p/C*lap+i/12)%1, x=v*(W+90)-60, y=14+(i%6)*8+rnd(i,3)*3, pts=[];
      for(let k=0;k<=8;k++) pts.push(x+k*7,y+Math.sin(k*0.9+a*2+i)*1.6);
      polyline(b,pts,1.2,[255,255,255],0.55*Math.sin(v*Math.PI),true); }
    for(let i=0;i<30;i++){ const lap=3+(i%4), v=(p/C*lap+rnd(i,5))%1, x=v*(W+40)-20, y=20+rnd(i,6)*38+Math.sin(v*TAU*2+i)*6, an=v*TAU*3+i;
      const c=i%3?[120,196,70]:[230,150,40];
      line(b,x-Math.cos(an)*2.4,y-Math.sin(an)*1.6,x+Math.cos(an)*2.4,y+Math.sin(an)*1.6,2.2,c); }
    voile(b,0.76);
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
const BLUE={head:[190,240,255],mid:[0,190,255],dark:[0,34,74]};
const RED={head:[255,170,160],mid:[255,30,30],dark:[64,0,0]};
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
    mot(b,'MATRIX',32,p,C,GREEN,0.62,0.96);
    bloom(b,0.3,2,90);
  });

P('matrixblue','Matrix bleu','MATRIX',
  "La pluie de code en cyan glacial, composée de plus grands glyphes 5×7 : colonnes plus larges, traînées froides, mot MATRIX en fin de cycle.",
  'Glyphes 5×7 bleus + mot final',9,
  [['#a8ecff','Tête'],['#00b4ff','Code'],['#001a2e','Traîne']],
  function(b,t){
    const C=9, p=t%C; clear(b,0,2,6);
    const m=fenetre(p,C*0.62,C*0.96,C*0.06);
    rain(b,p,C,{kind:'7',s:1,px:6,py:8,l0:3,l1:6,t0:12,t1:26,pal:BLUE,amp:1.25-0.9*m,K:10});
    mot(b,'MATRIX',32,p,C,BLUE,0.62,0.96);
    bloom(b,0.3,2,90);
  });

P('matrixred','Matrix rouge','MATRIX',
  "La pluie de code virée au rouge sang, en gros glyphes doublés, plus lente et plus menaçante ; le mot MATRIX s'imprime en fin de cycle.",
  'Gros glyphes rouges, rythme lourd',9,
  [['#ffc8c8','Tête'],['#ff1010','Code'],['#2e0000','Traîne']],
  function(b,t){
    const C=9, p=t%C; clear(b,6,0,0);
    const m=fenetre(p,C*0.62,C*0.96,C*0.06);
    rain(b,p,C,{kind:'3',s:2,px:7,py:11,l0:3,l1:5,t0:8,t1:18,pal:RED,amp:1.2-0.85*m,K:8});
    mot(b,'MATRIX',32,p,C,RED,0.62,0.96);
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
    mot(b,'MATRIX',32,p,C,GOLD,0.62,0.96);
    bloom(b,0.35,2,90);
  });

/* ── Wake up Neo : machine a ecrire plein ecran ── */
const scan=(b,k)=>{ for(let y=1;y<H;y+=2) for(let i=y*W*3;i<(y+1)*W*3;i++) b[i]*=k; };
P('wakeup','Wake up Neo','MATRIX',
  "Sur un écran cathodique panoramique, « WAKE UP, NEO... » s'écrit lettre après lettre sur une seule ligne en vert phosphore, curseur bloc clignotant, la pluie de code veille en fond ; puis le message s'efface.",
  'Machine à écrire + pluie de fond + lignes CRT',10,
  [['#00ff41','Phosphore'],['#c8ffd0','Curseur'],['#000000','Fond']],
  function(b,t){
    const C=10, p=t%C; clear(b,0,2,0);
    rain(b,p,C,{kind:'3',s:1,px:4,py:6,l0:3,l1:6,t0:6,t1:14,pal:GREEN,amp:0.28});
    const all='WAKE UP, NEO...';
    let n;
    if(p<5.6) n=Math.min(all.length,Math.floor(p/0.4)); else if(p<7.2) n=all.length;
    else n=Math.max(0,all.length-Math.floor((p-7.2)/0.16));
    const S=18, x0=(W-vtextW(all,S))/2, y0=(H-S)/2, str=all.slice(0,n);
    rect(b,8,y0-8,W-16,S+16,[0,0,0],0.55);
    if(str){ vtext(b,str,x0,y0,S,[0,255,65],{th:S*0.4,a:0.2,add:true}); vtext(b,str,x0,y0,S,[120,255,150]); }
    if(Math.floor(p*3)%2===0&&p<9.4) rect(b,x0+vtextW(str,S)+3,y0,9,S,[200,255,208]);
    scan(b,0.8); bloom(b,0.3,2,90);
  });

/* ── Pilule rouge ou bleue ── */
function pilule(b,cx,cy,col,hi,ang,k,sel){
  const L=17, dx=Math.cos(ang)*L, dy=Math.sin(ang)*L, nx=-Math.sin(ang), ny=Math.cos(ang);
  if(sel>0.05) glow(b,cx,cy,40,col,0.7*sel);
  const f=0.35+0.65*sel;
  line(b,cx-dx,cy-dy,cx+dx,cy+dy,29*k,[col[0]*0.45*f,col[1]*0.45*f,col[2]*0.45*f]);
  line(b,cx-dx,cy-dy,cx+dx,cy+dy,24*k,[col[0]*f,col[1]*f,col[2]*f]);
  line(b,cx-dx*0.85+nx*-6,cy-dy*0.85+ny*-6,cx+dx*0.55+nx*-6,cy+dy*0.55+ny*-6,4*k,[255,255,255],0.55*f);
  line(b,cx-dx*0.6+nx*6,cy-dy*0.6+ny*6,cx+dx*0.6+nx*6,cy+dy*0.6+ny*6,1.8*k,hi,0.35*f);
}
P('pills','Pilule rouge ou bleue','CHOICE',
  "Deux grosses pilules brillantes aux deux extrémités de la dalle, la rouge et la bleue, pulsent tour à tour ; celle qui s'éclaire inonde son côté de lumière pendant que l'autre s'éteint. À toi de choisir.",
  'Capsules brillantes + lueur alternée',6,
  [['#ff2b2b','Rouge'],['#2b8bff','Bleue'],['#101018','Fond']],
  function(b,t){
    const C=6, p=t%C, sr=0.5+0.5*Math.cos(p/C*TAU), sb=1-sr, pl=1+0.05*Math.sin(p/C*TAU*6);
    const xr=W*0.24, xb=W*0.76;
    vgrad(b,[8,8,16],[14,10,22]);
    glow(b,xr,32,80,[255,43,43],0.4*sr); glow(b,xb,32,80,[43,139,255],0.4*sb);
    for(let x=0;x<W;x+=4) rect(b,x,0,1,H,[255,255,255],0.015);
    pilule(b,xr,24,[255,43,43],[255,160,160],-0.5,pl*(0.92+0.08*sr),sr);
    pilule(b,xb,24,[43,139,255],[160,210,255],0.5,pl*(0.92+0.08*sb),sb);
    const w1=vtextW('ROUGE',8), w2=vtextW('BLEUE',8);
    vtext(b,'ROUGE',xr-w1/2,49,8,[255,110,110],{a:0.55+0.45*sr,th:1.3});
    vtext(b,'BLEUE',xb-w2/2,49,8,[110,180,255],{a:0.55+0.45*sb,th:1.3});
    const wo=vtextW('OU',20); vtext(b,'OU',W/2-wo/2,17,20,[230,230,240],{a:0.85,th:2.6});
    bloom(b,0.3,3,100);
  });

/* ── Glitch numerique ── */
const SCR=new Float32Array(W*H*3);   // tampon de travail, entierement reecrit a chaque image
P('glitch','Glitch numérique','CORRUPT',
  "SYSTEM FAILURE sur toute la largeur : le signal se corrompt par à-coups, des bandes horizontales se décalent brutalement et les canaux rouge et cyan se dissocient autour du texte, sur une trame de points verts.",
  'Bandes décalées + séparation RVB',6,
  [['#ff0040','Canal R'],['#00fff0','Canal C'],['#00ff41','Base']],
  function(b,t){
    const C=6, p=t%C; clear(b,0,3,2);
    for(let y=0;y<H;y+=3) for(let x=((y/3)%2)*2;x<W;x+=4) setPx(b,x,y,0,70+(rnd(x,y)*40),18);
    const T='SYSTEM FAILURE', S=Math.min(30,236/vtextW(T,1)), w1=vtextW(T,S);
    vtext(b,T,(W-w1)/2,(H-S)/2-3,S,[235,235,235]);
    text7(b,'ERR 0XDEAD',6,6,[255,0,64]); text7(b,'ERR 0X0BAD',W-6-tw7('ERR 0X0BAD'),6,[255,0,64]);
    text7(b,'CORE DUMPED - SEGMENT 0X7F3A',(W-tw7('CORE DUMPED - SEGMENT 0X7F3A'))/2,52,[0,200,60]);
    const slot=Math.floor(p/0.75), ph=p-slot*0.75, act=rnd(slot,7)<0.7&&ph<0.3, fr=Math.floor(p*14);
    SCR.set(b);
    const split=act?3+Math.floor(rnd(fr,9)*4):1;
    for(let y=0;y<H;y++){
      let off=0;
      if(act) for(let k=0;k<4;k++){ const y0=Math.floor(rnd(fr,k)*H), hh=2+Math.floor(rnd(fr,k+10)*9);
        if(y>=y0&&y<y0+hh) off=Math.floor((rnd(fr,k+20)-0.5)*80); }
      for(let x=0;x<W;x++){
        const sx=((x+off)%W+W)%W, i=(y*W+x)*3;
        b[i]  =SCR[(y*W+((sx+split)%W))*3];
        b[i+1]=SCR[(y*W+sx)*3+1];
        b[i+2]=SCR[(y*W+((sx-split+W)%W))*3+2];
      }
    }
    if(act) for(let k=0;k<2;k++) rect(b,0,Math.floor(rnd(fr,40+k)*H),W,1,[0,255,240],0.35,true);
    bloom(b,0.25,2,140);
  });

/* ── Binaire : vagues de 0 et de 1 ── */
P('binary','Binaire','MATRIX',
  "Une grille de 0 et de 1 en gros chiffres sur toute la largeur : une vague diagonale balaie la dalle, les bits sous la crête se rafraîchissent et s'illuminent du vert phosphore au blanc.",
  'Grille de bits + vague diagonale',8,
  [['#00ff41','Bit allumé'],['#004d14','Bit éteint'],['#000000','Fond']],
  function(b,t){
    const C=8, p=t%C; clear(b,0,2,0);
    const cols=Math.floor(W/6), rows=8, a=p/C;
    for(let r=0;r<rows;r++) for(let c=0;c<cols;c++){
      const ph=((c/cols*2.0+r/rows*0.7)-a*2)%1, d=((ph%1)+1)%1;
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
  "« ACCES OK » en très grosses capitales est d'abord un brouillard de caractères qui se stabilisent un à un en vert ; deux flux hexadécimaux défilent en sens contraire, une barre de progression se remplit et un éclat balaie le mot résolu.",
  'Brouillage progressif + flux hex + progression',9,
  [['#00ff41','Résolu'],['#c8ffd0','Brouillé'],['#000000','Fond']],
  function(b,t){
    const C=9, p=t%C; clear(b,0,2,0);
    for(let r=0;r<2;r++){
      let s=''; for(let i=0;i<40;i++) s+=HEX[Math.floor(rnd(r*70+i,3)*16)]+(i%2?' ':'');
      const tW=tw7(s), x=r%2?scrollLoop(tW,0,W-1,p,18+r*6):W-scrollLoop(tW,0,W-1,p,18+r*6)-tW;
      text7(b,s,x,1+r*8,[0,100,34],{x0:0,x1:W-1});
    }
    const M='ACCÈS OK', S=22, pitch=25, x0=(W-pitch*M.length+4)/2, G='ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%?+', y0=19;
    rect(b,0,y0-3,W,S+7,[0,0,0],0.5);
    for(let i=0;i<M.length;i++){
      const ts=1+i*0.35, ok=p>ts, ch=M[i];
      if(ch===' ') continue;
      const x=x0+i*pitch;
      if(ok){
        const fl=Math.max(0,1-(p-ts)/0.5);
        vtext(b,ch,x,y0,S,[0,255,65],{th:S*0.4,a:0.2+fl*0.4,add:true}); vtext(b,ch,x,y0,S,mix([0,255,65],[220,255,230],fl));
      } else {
        const g=G[Math.floor(rnd(i,Math.floor(p*22))*G.length)];
        vtext(b,g,x,y0,S,[150,255,175],{a:0.75});
      }
    }
    const pct=clamp((p-0.8)/(1+M.length*0.35),0,1);
    if(p>6.8&&p<8.2){ const sx=lerp(-20,W+20,(p-6.8)/1.4); rect(b,sx,y0-4,16,S+8,[190,255,210],0.22,true); }
    const bx=W/2-90;
    rect(b,bx,45,180,4,[0,40,14]); rect(b,bx,45,180*pct,4,[0,255,65]);
    text7(b,'DECRYPT '+String(Math.round(pct*100)).padStart(3,' ')+'%',bx,53,[0,200,60]);
    scan(b,0.85); bloom(b,0.3,2,100);
  });

/* ── Terminal ── */
P('terminal','Terminal','MATRIX',
  "Une fenêtre de terminal panoramique en vert phosphore : LOGIN, mot de passe masqué puis « ROOT ACCESS OK » en grand, tapé caractère par caractère, curseur bloc clignotant et trame CRT.",
  'Machine à écrire multi-lignes + CRT',9,
  [['#00ff41','Texte'],['#ffffff','Curseur'],['#000000','Fond']],
  function(b,t){
    const C=9, p=t%C; clear(b,0,3,0);
    rect(b,0,0,W,16,[0,50,16]); for(let i=0;i<3;i++) disc(b,9+i*8,8,2.4,[0,200,60],0.7);
    vtext(b,'TTY1 - NEBUCHADNEZZAR',38,5,7,[0,190,60],{th:1}); vtext(b,'ID 0X7F3A',W-8-vtextW('ID 0X7F3A',7),5,7,[0,150,50],{th:1});
    const ty=(s,st,rate)=>s.slice(0,clamp(Math.floor((p-st)/rate),0,s.length));
    const l1=ty('LOGIN: NEO',0.4,0.13), l2=ty('PASSWORD: ........',2.2,0.11), l3=ty('ROOT ACCESS OK',4.6,0.14);
    const Y=[22,35,48], SZ=9;
    const chev=y=>polyline(b,[6,y,12,y+SZ/2,6,y+SZ],2,[0,255,65]);
    if(p>0.3) chev(Y[0]); if(p>2.1) chev(Y[1]); if(p>4.5) chev(Y[2]);
    vtext(b,l1,18,Y[0],SZ,[0,255,65],{th:1.7}); vtext(b,l2,18,Y[1],SZ,[0,255,65],{th:1.7});
    vtext(b,l3,18,Y[2],SZ,[0,255,65],{th:4,a:0.2,add:true}); vtext(b,l3,18,Y[2],SZ,[150,255,175],{th:1.9});
    // panneau systeme a droite
    rect(b,170,22,1,34,[0,120,40],0.5); vtext(b,'SYS',178,22,7,[0,150,50],{th:1});
    for(let k=0;k<10;k++){ const h=3+17*Math.abs(Math.sin(p/C*TAU*(1+k%3)+k*0.9))*(p>0.4?1:0); rect(b,178+k*7,56-h,5,h,[0,170,56],0.7); rect(b,178+k*7,56-h,5,1.2,[170,255,190],0.9); }
    const cur=p<2.2?{x:18+vtextW(l1,SZ)+3,y:Y[0]}:p<4.6?{x:18+vtextW(l2,SZ)+3,y:Y[1]}:{x:18+vtextW(l3,SZ)+3,y:Y[2]};
    if(Math.floor(p*3)%2===0) rect(b,cur.x,cur.y,6,SZ,[210,255,220]);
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

const HILL=(y0,a1,f1,a2,f2,ph)=>{ const q=[0,H]; for(let x=0;x<=W;x+=4) q.push(x,y0+a1*Math.sin(x*f1+ph)+a2*Math.sin(x*f2+ph*2)); q.push(W,H); return q; };
const HILL1=HILL(42,4,0.035,2.5,0.09,0), HILL2=HILL(54,2.5,0.04,1.6,0.11,1.7);
/* collines et forets : couches precalculees (alpha), dessinees une fois au chargement */
function bake(fn){
  const A=newBuf(), B=newBuf(); clear(B,255,255,255); fn(A); fn(B);
  const idx=[], col=[], al=[];
  for(let i=0;i<W*H;i++){ const j=i*3, a=1-(B[j+1]-A[j+1])/255;
    if(a>0.004){ idx.push(j); al.push(a); col.push(A[j]/a,A[j+1]/a,A[j+2]/a); } }
  return {idx:Int32Array.from(idx), al:Float32Array.from(al), col:Float32Array.from(col)};
}
function over(b,L){ const {idx,al,col}=L;
  for(let k=0;k<idx.length;k++){ const j=idx[k], a=al[k], c=k*3;
    b[j]+=(col[c]-b[j])*a; b[j+1]+=(col[c+1]-b[j+1])*a; b[j+2]+=(col[c+2]-b[j+2])*a; } }
const SN1=bake(bb=>{
  poly(bb,HILL1,(x,y)=>mix([200,214,242],[140,160,205],clamp((y-38)/20,0,1)));
  for(let i=0;i<20;i++) pin(bb,10+i*(W-20)/19+(i%3)*3,48+(i%2)*2,15+rnd(i,2)*9,[18,48,48],true);
  poly(bb,HILL2,(x,y)=>mix([248,250,255],[190,206,240],clamp((y-50)/14,0,1)));
});
const SN2=bake(bb=>{
  for(let i=0;i<14;i++) if(Math.abs(6+i*(W-12)/13-W*0.14)>22&&Math.abs(6+i*(W-12)/13-W*0.55)>22) pin(bb,6+i*(W-12)/13+(i%2)*4,58+(i%2)*2,20+rnd(i,3)*10,(x,y)=>mix([22,60,50],[10,34,30],clamp((y-40)/26,0,1)));
});
P('snow','Neige','SAISON',
  "Nuit d'hiver panoramique sous la lune : trois plans de flocons dérivent sur des collines blanchies, une forêt de sapins enneigés s'étend sur toute la largeur et deux bonshommes de neige coiffés de leur chapeau montent la garde.",
  'Flocons 3 plans + forêt + bonshommes',9,
  [['#ffffff','Flocons'],['#c8dcff','Neige'],['#050a18','Nuit']],
  function(b,t){
    const C=9, p=t%C;
    vgrad(b,[4,8,26],[34,50,92]);
    etoiles(b,p,C,70,32,1);
    const mx=W*0.82;
    glow(b,mx,13,20,[190,215,255],0.55); disc(b,mx,13,7.5,[255,250,226]); disc(b,mx-2,11,1.6,[222,222,208],0.7); disc(b,mx+3,15,1.2,[222,222,208],0.7);
    over(b,SN1);
    for(const [sx,k] of [[W*0.14,1],[W*0.55,0.75]]){
      const r1=10.5*k, r2=7.6*k, r3=5.6*k, y1=64-r1+1, y2=y1-r1-r2*0.55, y3=y2-r2-r3*0.55;
      disc(b,sx,y1,r1,(x,y)=>mix([255,255,255],[176,196,235],clamp((x-sx+r1)/(2.3*r1)+(y-y1+r1)/(4*r1),0,1)));
      disc(b,sx,y2,r2,(x,y)=>mix([255,255,255],[180,200,236],clamp((x-sx+r2)/(2.6*r2),0,1)));
      disc(b,sx,y3,r3,(x,y)=>mix([255,255,255],[184,204,238],clamp((x-sx+r3)/(3*r3),0,1)));
      rect(b,sx-5*k,y3-8.5*k,10*k,3.2*k,[24,24,34]); rect(b,sx-3.5*k,y3-14*k,7*k,6*k,[24,24,34]); rect(b,sx-3.5*k,y3-9*k,7*k,1.4*k,[200,40,50]);
      disc(b,sx-2*k,y3-1.4*k,0.9*k,[20,20,30]); disc(b,sx+2.2*k,y3-1.4*k,0.9*k,[20,20,30]);
      poly(b,[sx+0.5*k,y3,sx+8*k,y3+1.4*k,sx+0.5*k,y3+2.4*k],[255,140,30]);
      polyline(b,[sx-6*k,y2-5*k,sx,y2-2.4*k,sx+6*k,y2-5*k],2.4*k,[210,40,56]);
      for(const dy of [-2,2]) disc(b,sx,y2+dy*k*2,1*k,[30,30,44]);
      line(b,sx-r2,y2,sx-r2-8*k,y2-5*k,1.2,[70,46,30]); line(b,sx+r2,y2,sx+r2+8*k,y2-4*k,1.2,[70,46,30]);
    }
    over(b,SN2);
    const lay=[[60,0.85,2,3,0.6],[40,1.4,3,4,0.85],[22,2.1,4,5,1]];
    lay.forEach(([n,r,l0,l1,a],ly)=>{
      for(let i=0;i<n;i++){
        const lap=l0+(i%2)*(l1-l0), v=p/C*lap+rnd(i,ly*9+1), u=v-Math.floor(v);
        disc(b,rnd(i,ly*9+2)*W+Math.sin(u*TAU*2+i)*(2+ly*1.5),-4+u*(H+8),r,[255,255,255],a);
      }
    });
    bloom(b,0.18,2,170);
  });

/* ── Sapin ── */
const TIERS=[[17,32,28],[25,44,41],[34,55,53]];
P('xmastree','Sapin','SAISON',
  "Le sapin se pare de guirlandes dorées et de dizaines de lumières colorées qui clignotent en chenillard, l'étoile du sommet rayonne et les cadeaux attendent au pied.",
  'Guirlandes chenillard + étoile + cadeaux',6,
  [['#1b7a2e','Sapin'],['#ffd700','Étoile'],['#ff2b2b','Boules']],
  function(b,t){
    const C=6, p=t%C, cx=W/2, a=p/C*TAU;
    vgrad(b,[6,8,24],[20,26,52]);
    etoiles(b,p,C,30,40,0.7);
    for(let i=0;i<60;i++){ const u=(p/C*(2+i%2)+rnd(i,1))%1; disc(b,rnd(i,2)*W+Math.sin(u*TAU*2+i)*3,-3+u*(H+6),1.1,[255,255,255],0.8); }
    for(const sx of [W*0.08,W*0.17,W*0.8,W*0.91]) pin(b,sx,58,22+rnd(sx,1)*10,[22,86,62],true);
    poly(b,[0,H,0,60,W*0.3,58,W,60,W,H],[210,222,246]);
    { const pts=[]; for(let i=0;i<=40;i++) pts.push(i*W/40,3+7*Math.sin(i/40*Math.PI*6)*0.0+6*Math.abs(Math.sin(i/40*Math.PI*5))); polyline(b,pts,1.2,[40,60,50],0.8);
      for(let i=0;i<=40;i+=1){ const x=pts[i*2], y=pts[i*2+1]+2, c=[[255,50,50],[255,210,60],[70,150,255],[255,90,200],[90,240,130]][i%5], k=0.35+0.65*Math.pow(0.5+0.5*Math.sin(a*2-i*0.7),2); disc(b,x,y,1.6,c,0.35+0.65*k); glow(b,x,y,4,c,0.5*k); } }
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
    glow(b,cx,12,9,[255,220,90],0.8*tw);
    star(b,cx,12,6.5,2.7,5,Math.sin(a)*0.08,[255,222,70]);
    for(let r=0;r<4;r++){ const an=r*Math.PI/2+Math.PI/4; line(b,cx,12,cx+Math.cos(an)*7*tw,12+Math.sin(an)*7*tw,0.9,[255,240,170],0.55,true); }
    // cadeaux
    const gift=(x,y,w,h,c,r)=>{ rect(b,x,y,w,h,c); rect(b,x+w/2-1,y,2,h,r); rect(b,x,y+h*0.3,w,2,r); line(b,x+w/2,y,x+w/2-3,y-3,1.4,r); line(b,x+w/2,y,x+w/2+3,y-3,1.4,r); };
    gift(cx-96,49,16,11,[60,120,235],[255,230,120]); gift(cx-76,52,10,8,[230,60,80],[255,255,255]);
    gift(cx-56,47,17,13,[150,70,220],[255,240,200]); gift(cx-42,51,12,9,[90,220,130],[255,255,255]);
    gift(cx+42,50,12,10,[250,200,40],[220,40,60]); gift(cx+58,47,17,13,[255,120,60],[255,240,180]);
    gift(cx+80,52,12,8,[60,120,235],[255,255,255]); gift(cx+96,49,15,11,[230,60,80],[255,230,120]);
    bloom(b,0.3,2,130);
  });

/* ── Feu d'artifice ── */
const FW=[[255,43,107],[67,216,255],[255,212,0],[255,255,255],[120,255,150]];
const CITY=[]; for(let i=0;i<34;i++) CITY.push([i*8-2,6+Math.floor(rnd(i,4)*14)]);
P('fireworks','Feu d\'artifice','FETE',
  "Les fusées montent en traînant leur étincelle puis éclatent en gerbes de 44 particules qui retombent, avec flash, scintillement final et ville en silhouette au premier plan.",
  'Fusées + gerbes balistiques + ville',7,
  [['#ff2b6b','Rose'],['#43d8ff','Cyan'],['#ffd400','Or']],
  function(b,t){
    const C=7, p=t%C;
    vgrad(b,[2,3,14],[24,14,40]);
    for(let i=0;i<10;i++){
      const age=(((p-i*0.7)%C)+C)%C, col=FW[i%5], ox=24+rnd(i,3)*(W-48), oy=12+rnd(i,4)*18;
      if(age<1.0){
        const q=easeOut(age), y=lerp(58,oy,q), x=ox+Math.sin(q*3)*2;
        line(b,x,y,x,y+10*(1-q*0.5),1.2,[255,200,120],0.7,true); disc(b,x,y,1.3,[255,240,200],1,true);
      } else {
        const e=age-1.0; if(e>3.8) continue;
        if(e<0.3) glow(b,ox,oy,22,col,0.45*(1-e/0.3));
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
  "Trois citrouilles sculptées grimacent sous la pleine lune, leurs bougies intérieures vacillent à contretemps et éclairent leurs visages d'une lueur orange ; des chauves-souris traversent tout le ciel violet.",
  'Citrouilles sculptées + flammes + chauves-souris',6,
  [['#ff7518','Citrouille'],['#ffd400','Flamme'],['#140800','Nuit']],
  function(b,t){
    const C=6, p=t%C, a=p/C*TAU;
    vgrad(b,[14,6,32],[40,16,40]);
    const mx=W*0.5-70;
    glow(b,mx,18,30,[255,200,120],0.35); disc(b,mx,18,14,[255,236,180]); disc(b,mx-4,15,2.4,[236,206,150],0.6); disc(b,mx+4,22,1.8,[236,206,150],0.6);
    for(let i=0;i<6;i++){ const v=(p/C*(1+i%3)+i/6)%1, x=v*(W+40)-20, y=12+(i%3)*10+Math.sin(v*TAU*3+i)*6; chauve(b,x,y,1.1+(i%3)*0.25,Math.sin(a*(8+i*2)+i)); }
    const pk=(ox,k,ph)=>{
      const X=x=>ox+(x-64)*k, Y=y=>64-(64-y)*k;
      const fl=0.8+0.2*Math.sin(a*13+ph)+0.12*(rnd(Math.floor(p*12),ph|0)-0.5)*2;
      glow(b,X(64),Y(38),38*k,[255,120,20],0.45*fl);
      const el=(x,rx,x0,x1,c0,c1,ry)=>ellipse(b,X(x),Y(38),rx*k,ry*k,(px)=>mix(c0,c1,clamp((px-X(x0))/(34*k),0,1)));
      el(40,15,25,55,[230,100,20],[170,60,10],20); el(88,15,73,103,[170,60,10],[210,90,18],20);
      el(52,17,35,69,[235,108,22],[190,74,12],22); el(76,17,59,93,[190,74,12],[226,98,20],22);
      ellipse(b,X(64),Y(38),16*k,23*k,(x)=>mix([255,134,32],[230,100,20],clamp(Math.abs(x-ox)/(16*k),0,1)));
      for(const x of [47,56,72,81]) line(b,X(x),Y(19+Math.abs(x-64)*0.12),X(x+(x<64?-1:1)*1.5),Y(58-Math.abs(x-64)*0.12),1,[150,56,8],0.5);
      polyline(b,[X(64),Y(18),X(62),Y(12),X(66),Y(8)],3.4*k,[70,110,30]); disc(b,X(66),Y(8),2*k,[90,140,40]);
      const hole=[255,200+30*fl,60], P2=pts=>{ const o=[]; for(let i=0;i<pts.length;i+=2) o.push(X(pts[i]),Y(pts[i+1])); return o; };
      poly(b,P2([46,30,57,26,52,38]),hole); poly(b,P2([82,30,71,26,76,38]),hole); poly(b,P2([64,38,59,46,69,46]),hole);
      poly(b,P2([44,48,50,56,55,50,60,57,64,51,68,57,73,50,78,56,84,48,78,52,73,47,68,52,64,46,60,52,55,47,50,52]),hole);
      glow(b,X(52),Y(31),8*k,[255,200,60],0.5*fl); glow(b,X(76),Y(31),8*k,[255,200,60],0.5*fl); glow(b,X(64),Y(50),12*k,[255,180,40],0.4*fl);
    };
    pk(W*0.16,0.62,1); pk(W*0.84,0.62,3); pk(W/2,1,0);
    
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
    for(const cxh of [W*0.2,W*0.5,W*0.8]) glow(b,cxh,32,cxh===W*0.5?44:30,[255,40,100],(cxh===W*0.5?0.55:0.4)+0.25*bt);
    for(let i=0;i<30;i++){
      const lap=2+(i%3), u=(p/C*lap+rnd(i,1))%1, sz=3+rnd(i,2)*7, x=sz+6+rnd(i,3)*(W-2*sz-12)+Math.sin(u*TAU*2+i)*4, y=H+sz-u*(H+2*sz);
      heart(b,x,y,sz,(px,py)=>mix([255,140,176],[240,40,100],clamp((py-y+sz)/(2*sz),0,1)),Math.sin(u*Math.PI)*0.85);
    }
    const S=23*s;
    const CXH=W/2;
    heart(b,CXH,33,S,(px,py)=>mix([255,120,160],[210,10,70],clamp((py-33+S)/(1.9*S)+(px-CXH)/(4*S),0,1)));
    line(b,CXH-12,22,CXH-7,18,2.4,[255,230,238],0.7); disc(b,CXH-14,25,1.3,[255,230,238],0.6);
    for(const [hx,ph] of [[W*0.2,0.5],[W*0.8,0.8]]){ const s2=(13+1.8*bump(q,0.08+ph*0.1,0.06)*3)*1, S2=s2;
      heart(b,hx,33,S2,(px,py)=>mix([255,150,180],[220,20,80],clamp((py-33+S2)/(1.9*S2),0,1)));
      line(b,hx-7,26,hx-4,23,1.6,[255,230,238],0.7); }
    bloom(b,0.35,2,130);
  });

/* ── Feuilles d'automne ── */
const LEAF=[0,-1, 0.55,-0.5, 0.8,0.2, 0.35,0.8, 0,1, -0.35,0.8, -0.8,0.2, -0.55,-0.5];
const LC=[[224,112,32],[200,60,20],[222,170,32],[150,76,22],[236,134,40]];
const AUT_BG=bake(bb=>{
  for(let k=0;k<4;k++){ const o=k*W/4+(k%2)*30; polyline(bb,[o-4,5,o+22,13,o+46,11,o+70,21],4,[34,20,12]); polyline(bb,[o+22,13,o+30,25,o+28,33],2,[34,20,12]); }
  for(let i=0;i<22;i++) rect(bb,rnd(i,5)*W,56,10+rnd(i,6)*16,8,[110,64,26],0.5);
  poly(bb,HILL(55,2,0.05,1.2,0.13,0.5),[58,34,16]);
  for(let i=0;i<130;i++){ const x=rnd(i,7)*W, y=56+rnd(i,8)*7; ellipse(bb,x,y,2.6,1.2,LC[i%5],0.9); }
});
P('autumn','Feuilles d\'automne','SAISON',
  "Les feuilles ocre, rousses et dorées se détachent des branches et tombent en tournoyant sur un lit de feuilles mortes, sous un ciel de fin de journée.",
  'Feuilles tournoyantes + branches + tapis',9,
  [['#e07020','Orange'],['#c8a020','Or'],['#180c04','Brun']],
  function(b,t){
    const C=9, p=t%C;
    vgrad(b,[58,26,22],[200,120,52]);
    glow(b,W*0.78,44,50,[255,190,90],0.5); glow(b,W*0.2,50,36,[255,170,80],0.3);
    over(b,AUT_BG);
    for(let i=0;i<54;i++){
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
    for(let i=0;i<6;i++){ const c=CF[i%6]; glow(b,20+i*(W-40)/5,0,24,c,0.18+0.08*Math.sin(a*2+i)); }
    { const S=30, w=vtextW('FÊTE !',S), x=(W-w)/2, y=17;
      vtext(b,'FÊTE !',x,y,S,[255,43,107],{th:S*0.4,a:0.25,add:true});
      vtext(b,'FÊTE !',x,y,S,(px)=>mix([255,212,60],[255,90,150],clamp((px-x)/w,0,1)),{th:S*0.1}); }
    for(let i=0;i<6;i++){
      const x0=14+i*(W-28)/5, pts=[]; const ph=a*(1+i%2)+i;
      for(let k=0;k<=14;k++){ const y=k*4.6; pts.push(x0+Math.sin(y*0.16+ph)*(6+k*0.2), y); }
      polyline(b,pts,1.6,CF[i%6],0.4);
    }
    for(let i=0;i<110;i++){
      const lap=2+(i%3), u=(p/C*lap+rnd(i,1))%1, x=rnd(i,2)*W+Math.sin(u*TAU*2+i)*5, y=-4+u*(H+8);
      const an=u*TAU*(2+i%3)+i, f=Math.abs(Math.cos(an))*2.6+0.4;
      line(b,x-f*Math.cos(an*0.5),y-1.3,x+f*Math.cos(an*0.5),y+1.3,1.8,CF[i%6],0.95);
    }
    for(const side of [0,1]){
      const ox=side?W-16:16, oy=H-6;
      poly(b,[ox-6,oy,ox+6,oy,ox+(side?-2:2),oy-14],[224,64,86]);
      for(let k=0;k<50;k++){
        const u=(p/C*2+rnd(k,5+side)*0.1+side*0.5)%1, e=u*3.0, dir=side?-1:1;
        const ang=0.3+rnd(k,8)*0.75, sp=60+rnd(k,7)*70;
        const x=ox+dir*Math.sin(ang)*sp*e*0.8, y=oy-14-Math.cos(ang)*sp*e+34*e*e;
        if(u<0.75) disc(b,x,y,1.4,CF[k%6],1-u/0.75);
      }
    }
    bloom(b,0.2,2,150);
  });

/* ── Lever de soleil ── */
const SUNM=bake(bb=>poly(bb,HILL(46,4,0.03,3,0.08,2.2),(x,y)=>mix([40,26,60],[14,10,30],clamp((y-42)/22,0,1))));
const SUNF=bake(bb=>poly(bb,HILL(56,2,0.05,1.3,0.12,0.4),[8,6,20]));
P('sunrise','Lever de soleil','METEO',
  "Le disque monte lentement de l'horizon : le ciel passe du bleu nuit au violet puis à l'orange et à l'or, les étoiles s'effacent, le soleil se reflète en paillettes sur la mer et des oiseaux traversent.",
  'Dégradé d\'aube + reflets + oiseaux',10,
  [['#ff8c00','Orange'],['#ff3b6b','Rose'],['#0a0a28','Bleu nuit']],
  function(b,t){
    const C=10, p=t%C;
    const h=smooth(0.1,6.2,p)*(1-smooth(8.6,9.9,p)), hy=lerp(52,19,h);
    const nt=[[16,18,60],[48,30,92]], dw=[[70,60,140],[255,128,48]], dy=[[70,160,240],[255,206,150]];
    const g=h<0.5?h*2:1;
    const top=h<0.5?mix(nt[0],dw[0],g):mix(dw[0],dy[0],(h-0.5)*2), bot=h<0.5?mix(nt[1],dw[1],g):mix(dw[1],dy[1],(h-0.5)*2);
    vgrad(b,top,bot);
    etoiles(b,p,C,70,36,1-smooth(0,0.5,h));
    const sc=h<0.5?mix([255,90,40],[255,200,90],h*2):mix([255,200,90],[255,222,140],(h-0.5)*2);
    glow(b,W/2,hy,50,sc,0.5-0.32*h); glow(b,W/2,hy,16,[255,255,230],0.35-0.15*h);
    disc(b,W/2,hy,11,(x,y)=>mix([255,252,224],sc,clamp(Math.hypot(x-W/2,y-hy)/11,0,1)));
    over(b,SUNM);
    rect(b,0,52,W,12,(x,y)=>mix(mix(top,bot,0.8),[10,24,60],clamp((y-52)/12,0,1)*0.8));
    for(let i=0;i<22;i++){ const y=53+i*0.5, wv=Math.sin(p/C*TAU*(2+i%3)+i*2), ww=(2+i*0.5)*(0.6+0.4*Math.abs(wv));
      line(b,W/2-ww*2+wv*2,y,W/2+ww*2+wv*2,y,0.9,sc,0.6*h*(1-i/26),true); }
    over(b,SUNF);
    if(h>0.55) for(let i=0;i<7;i++){ const v=(p/C+i*0.07)%1, x=v*(W+30)-10, y=18+i*7+Math.sin(v*TAU*3+i)*3, fl=Math.sin(p/C*TAU*14+i);
      polyline(b,[x-4,y+1.5*fl,x,y,x+4,y+1.5*fl],1.2,[30,20,40],h); }
    voile(b,0.8);
    bloom(b,0.3,3,150);
  });

/* ═══ UTILITAIRES ═══════════════════════════════════════════════════ */

/* ── Compte a rebours ── */
P('countdown','Compte à rebours','UTILE',
  "Cinq à un en très gros chiffres au centre, chacun cerné d'un anneau gradué qui se vide à la seconde (rouge pour les deux derniers) ; de chaque côté, cinq voyants s'éteignent un à un. Puis GO! en vert avec ondes de départ.",
  'Chiffres géants + anneau + voyants latéraux + GO',7,
  [['#ffffff','Chiffres'],['#00e676','GO'],['#ff3b30','Anneau']],
  function(b,t){
    const C=7, p=t%C, cx=W/2; clear(b,4,5,10);
    const lamps=p<5?5-Math.floor(p):0, go=p>=5;
    for(const side of [-1,1]) for(let i=0;i<5;i++){
      const x=cx+side*(56+i*14.5), on=go?(Math.floor((p-5)*6)%2===0):i<lamps-0, col=go?[0,230,118]:lamps<=2?[255,59,48]:[255,200,60];
      rrect(b,x-6,16,12,32,4,[16,18,28]); rrect(b,x-6,16,12,32,4,[60,66,86],0.9,false,1);
      disc(b,x,32,4.4,on?col:[40,16,16]); if(on){ glow(b,x,32,11,col,0.6); disc(b,x-1.4,30.6,1.6,[255,255,255],0.6); }
    }
    if(p<5){
      const n=5-Math.floor(p), q=p%1, col=n<=2?[255,59,48]:[255,255,255], e=easeOut(q*4);
      glow(b,cx,32,34,col,0.18);
      for(let i=0;i<60;i++){ const an=-Math.PI/2+i/60*TAU, on=i/60>=q;
        line(b,cx+Math.cos(an)*27,32+Math.sin(an)*27,cx+Math.cos(an)*30.5,32+Math.sin(an)*30.5,i%5?1:1.8,on?col:[60,64,80],on?0.95:0.5); }
      arc(b,cx,32,24,1,-Math.PI/2,-Math.PI/2+(1-q)*TAU,col,0.5,true);
      const S=36*(0.82+0.18*e), w=vtextW(String(n),S);
      vtext(b,String(n),cx-w/2,32-S/2,S,col,{th:S*0.3,a:0.2,add:true});
      vtext(b,String(n),cx-w/2,32-S/2,S,col,{th:S*0.2});
    } else {
      const q=p-5, f=0.6+0.4*Math.abs(Math.cos(q*TAU*1.4)), S=34, w=vtextW('GO!',S);
      for(let k=0;k<3;k++){ const u=((q*0.9+k/3)%1); ring(b,cx,32,u*130,1.6,[0,230,118],(1-u)*0.7,true); }
      vtext(b,'GO!',cx-w/2,32-S/2,S,[0,230,118],{th:S*0.4,a:0.25,add:true});
      vtext(b,'GO!',cx-w/2,32-S/2,S,[160,255,200],{a:f,th:S*0.22});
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
    glow(b,W/2,28,90,[67,216,255],0.1);
    vtext(b,hh,x0,y,S,[255,255,255],{th:S*0.17});
    vtext(b,mm,x0+wd+gap,y,S,[255,255,255],{th:S*0.17});
    const mid=x0+wd+gap/2;
    { const ca=0.3+0.7*(0.5+0.5*Math.cos(p*TAU)); disc(b,mid,y+S*0.3,2.6,[67,216,255],ca); disc(b,mid,y+S*0.72,2.6,[67,216,255],ca); glow(b,mid,y+S*0.5,10,[67,216,255],0.4*ca); }
    vtext(b,'SAMEDI',10,14,9,[110,140,190],{th:1.4}); vtext(b,'07 NOV',10,30,9,[110,140,190],{th:1.4});
    { const w=vtextW('HEURE',9); vtext(b,'HEURE',W-10-w,14,9,[110,140,190],{th:1.4}); const w2=vtextW('LOCALE',9); vtext(b,'LOCALE',W-10-w2,30,9,[110,140,190],{th:1.4}); }
    const sec=(p/C*60)%60;
    text7(b,'SEC',10,50,[110,140,190]);
    for(let i=0;i<60;i++) rect(b,38+i*(W-48)/60,51,(W-48)/60-1,5,i<=sec?[67,216,255]:[28,40,60],i<=sec?0.95:0.8);
    bloom(b,0.25,2,130);
  });

/* ── Thermometre ── */
P('thermo','Température','UTILE',
  "Un grand thermomètre dont le mercure monte et redescend le long d'une échelle graduée ; le chiffre suit, une jauge colorée et un mot (FROID, DOUX, CHAUD) l'accompagnent, et le décor passe du bleu glacé au rouge brûlant.",
  'Mercure + échelle + couleur dynamique',8,
  [['#ff3b30','Chaud'],['#43d8ff','Froid'],['#0a0e14','Fond']],
  function(b,t){
    const C=8, p=t%C, v=lerp(-5,35,easeInOut(tri(p/C))), k=clamp((v+5)/40,0,1);
    const hot=mix([255,59,48],[255,150,60],k), col=mix([67,216,255],hot,smooth(0.15,0.8,k));
    vgrad(b,mix([6,14,30],[34,8,6],k),mix([10,24,48],[60,16,10],k));
    glow(b,W*0.46,32,90,col,0.12);
    const tx=26;
    rrect(b,tx-6,5,12,46,6,[18,24,34]); rrect(b,tx-6,5,12,46,6,[90,110,140],0.9,false,1.2);
    disc(b,tx,52,10,[18,24,34]); ring(b,tx,52,9.5,0.8,[90,110,140],0.9);
    const top=lerp(46,10,k);
    rect(b,tx-3,top,6,52-top,(x,y)=>mix(mix(col,[255,255,255],0.2),col,clamp((x-tx+3)/6,0,1)));
    disc(b,tx,52,7.2,col); glow(b,tx,52,12,col,0.5);
    for(let i=0;i<=8;i+=2){ const y=46-i*4.5; line(b,tx+8,y,tx+14,y,1,[150,170,200],0.8); text7(b,String(-5+i*5),tx+17,y-3.5,[130,150,180]); }
    for(let i=1;i<=8;i+=2){ const y=46-i*4.5; line(b,tx+8,y,tx+11,y,1,[150,170,200],0.6); }
    const s=String(Math.round(v)), S=24, w=vtextW(s+'°C',S), xx=W*0.46-w/2;
    vtext(b,s+'°C',xx,8,S,col,{th:S*0.4,a:0.2,add:true}); vtext(b,s+'°C',xx,8,S,col,{th:S*0.19});
    const lb=v<8?'FROID':v<22?'DOUX':'CHAUD', lw=vtextW(lb,9);
    vtext(b,lb,W*0.46-lw/2,42,9,mix(col,[255,255,255],0.4),{th:1.4});
    { const bx0=W*0.66, bw=W*0.28;
      for(let i=0;i<bw;i++) rect(b,bx0+i,18,1.4,12,mix([67,216,255],[255,59,48],i/bw),0.85);
      rrect(b,bx0-1,17,bw+2,14,3,[150,170,200],0.7,false,1);
      const mxp=bx0+bw*k; poly(b,[mxp,34,mxp-5,42,mxp+5,42],[255,255,255]); line(b,mxp,16,mxp,32,1.6,[255,255,255]);
      for(let i=0;i<=4;i++){ const xx2=bx0+bw*i/4, tt=String(-5+i*10); line(b,xx2,32,xx2,36,1,[150,170,200]); text7(b,tt,xx2-tw7(tt)/2,47,[130,150,180]); } }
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
    const cx=W/2, cy=46, a0=-Math.PI*0.75, a1=-Math.PI*0.25;
    glow(b,cx,34,60,[67,216,255],0.12*pls);
    disc(b,cx,cy,4,[255,255,255],p>0.2?1:0.2);
    if(p>0.2) glow(b,cx,cy,8,[67,216,255],0.6);
    [[14,1],[26,2],[38,3]].forEach(([r,k])=>{
      const on=n>=k||n>=4, col=on?[67,216,255]:[24,36,56];
      arc(b,cx,cy,r,3,a0,a1,col,on?pls:0.9);
      if(on) arc(b,cx,cy,r,6,a0,a1,[67,216,255],0.22*pls,true);
    });
    const bars=Math.min(4,n), w1=vtextW('SIGNAL EXCELLENT',6);
    vtext(b,'SIGNAL',16,26,12,[120,150,190],{th:1.8}); vtext(b,bars>=4?'EXCELLENT':'RECHERCHE',16,44,9,[67,216,255],{th:1.4,a:0.8});
    for(let i=0;i<4;i++) rect(b,W-70+i*13,56-(i+1)*9,9,(i+1)*9,i<bars?[67,216,255]:[28,40,60]);
    if(bars>=4) vtext(b,'-52 DBM',W-80,10,9,[120,150,190],{th:1.4});
    bloom(b,0.3,2,110);
  });

/* ── Batterie ── */
P('battery','Batterie','UTILE',
  "Une grande batterie panoramique se charge segment par segment, du rouge au jaune puis au vert, éclair blanc au centre, pourcentage en grand, éclat final quand elle est pleine.",
  'Segments + dégradé + éclair + pourcentage',7,
  [['#00e676','Plein'],['#ffd400','Moyen'],['#0d1119','Fond']],
  function(b,t){
    const C=7, p=t%C, cx=W/2; vgrad(b,[6,10,18],[14,18,28]);
    const lv=clamp((p-0.3)/5.4,0,1), pc=Math.round(lv*100);
    const col=lv<0.5?mix([255,59,48],[255,212,0],lv*2):mix([255,212,0],[0,230,118],(lv-0.5)*2);
    const full=p>5.7, fl=full?0.5+0.5*Math.sin((p-5.7)*TAU*1.5):0;
    glow(b,cx,24,100,col,0.12+0.12*fl);
    const BW=190, x0=cx-BW/2, NS=20, sw=(BW-8)/NS, by=7;
    rrect(b,x0,by,BW,32,6,[20,26,38]); rrect(b,x0,by,BW,32,6,[170,184,208],0.95,false,2);
    rrect(b,x0+BW+1,by+8,8,16,3,[170,184,208]);
    for(let i=0;i<NS;i++){
      const x=x0+4+i*sw, c=mix([255,59,48],[0,230,118],i/(NS-1));
      const k=lv>=(i+1)/NS?1:lv>i/NS?(lv*NS-i):0;
      rect(b,x,by+4,sw-1.2,24,[30,38,54]);
      if(k>0) rect(b,x,by+4,sw-1.2,24,mix(c,[255,255,255],full?fl*0.5:0),k);   // cellule entiere, opacite partielle
    }
    const bolt=[cx-2,by+6,cx-12,by+18,cx-4,by+18,cx-8,by+30,cx+8,by+14,cx-1,by+14,cx+4,by+6];
    poly(b,bolt,[255,255,255],0.85);
    const s=pc+'%', S=14, w=vtextW(s,S);
    vtext(b,s,cx-w/2,43,S,col,{th:S*0.4,a:0.25,add:true}); vtext(b,s,cx-w/2,43,S,col,{th:S*0.2});
    vtext(b,'CHARGE',14,46,8,[130,150,180],{th:1.3}); const tx3=full?'PLEINE':'EN COURS', w3=vtextW(tx3,8); vtext(b,tx3,W-14-w3,46,8,[130,150,180],{th:1.3});
    bloom(b,0.3,2,130);
    voile(b,fenetre(p,0,C,0.3));
  });

/* ── Alerte ── */
P('alert','Alerte','UTILE',
  "Trois triangles d'avertissement jaunes clignotent à grands éclats en alternance (le central d'abord, puis les latéraux), point d'exclamation noir au centre, sur des bandes de chantier qui défilent en haut et en bas.",
  'Triangles alternés + bandes défilantes',4,
  [['#ffd400','Jaune'],['#000000','Noir'],['#1a1400','Fond']],
  function(b,t){
    const C=4, p=t%C, off=(p/C)*16*4; clear(b,18,14,0);
    const stripe=(y0,y1,dir)=>{ for(let y=y0;y<y1;y++) for(let x=0;x<W;x++){ const u=(((x+dir*y+off*dir)%16)+16)%16; const c=u<8?[255,212,0]:[22,18,4]; setPx(b,x,y,c[0],c[1],c[2]); } };
    stripe(0,8,1); stripe(56,64,1);
    const ph=Math.floor(p/C*8)%2===0;
    const tri=(cx,sc,on)=>{
      const k=on?1:0.28;
      glow(b,cx,34,34*sc,[255,212,0],0.45*k);
      poly(b,[cx,11,cx+31*sc,54,cx-31*sc,54],[255*k,212*k,0]);
      poly(b,[cx,19+(1-sc)*10,cx+23*sc,50,cx-23*sc,50],[10*k,8*k,0]);
      const S=22*sc; vtext(b,'!',cx-vtextW('!',S)/2,26+(1-sc)*12,S,[255*k,212*k,0],{th:4.4*sc});
    };
    tri(W/2,1,ph); tri(W*0.2,0.8,!ph); tri(W*0.8,0.8,!ph);
    bloom(b,0.3,2,150);
  });

/* ── Valide : icone a gauche, titre a droite ── */
P('checkok','Validé','UTILE',
  "L'anneau se trace, la coche verte se dessine d'un seul trait avec un éclat, une onde de confirmation et des étincelles partent du centre, puis « VALIDÉ » s'inscrit à côté.",
  'Anneau + coche tracée + onde + titre VALIDÉ',5,
  [['#00e676','Vert'],['#ffffff','Coche'],['#04140c','Fond']],
  function(b,t){
    const C=5, p=t%C, CX=70, CY=32; vgrad(b,[2,14,8],[4,22,12]);
    const r=easeOut(p/1.1), ck=easeInOut((p-0.9)/0.7), pop=1+0.08*Math.sin(clamp((p-1.6)/0.5,0,1)*Math.PI);
    glow(b,W/2,32,120,[0,230,118],0.07*smooth(0.8,1.6,p));
    glow(b,CX,CY,38,[0,230,118],0.24*smooth(0.8,1.6,p));
    arc(b,CX,CY,24*pop,2.6,-Math.PI/2,-Math.PI/2+r*TAU,[0,230,118]);
    if(p>1) disc(b,CX,CY,22*pop,[0,230,118],0.2*smooth(1,1.6,p));
    const pts=[CX-16,CY+2,CX-5,CY+13,CX+18,CY-11];
    const L1=Math.hypot(11,11), L2=Math.hypot(23,24), L=L1+L2, d=ck*L, seg=[pts[0],pts[1]];
    if(d<=L1) seg.push(pts[0]+11*d/L1,pts[1]+11*d/L1); else seg.push(pts[2],pts[3],pts[2]+23*(d-L1)/L2,pts[3]-24*(d-L1)/L2);
    if(ck>0){ polyline(b,seg,8,[0,230,118],0.4,true); polyline(b,seg,5,[255,255,255]); }
    if(p>1.7&&p<3.6){ const u=(p-1.7)/1.9; for(let k=0;k<2;k++) ring(b,CX,CY,26+u*(30+k*10),1.8,[0,230,118],(1-u)*0.8,true);
      for(let i=0;i<24;i++){ const an=i/24*TAU+0.3, rr=28+u*30*(0.7+rnd(i,1)*0.6); disc(b,CX+Math.cos(an)*rr,CY+Math.sin(an)*rr,1.4,[200,255,225],(1-u),true); } }
    const e=easeOut((p-1.2)/0.6), x0=116+(1-e)*30, S=Math.min(26,124/vtextW('VALIDÉ',1));
    if(e>0){ vtext(b,'VALIDÉ',x0,11,S,[0,230,118],{th:S*0.4,a:0.2*e,add:true}); vtext(b,'VALIDÉ',x0,11,S,[255,255,255],{a:e});
      vtext(b,'OPÉRATION RÉUSSIE',x0,46,8,[120,230,170],{a:e*0.9,th:1.2}); }
    voile(b,fenetre(p,0,C,0.3)); bloom(b,0.3,2,120);
  });

/* ── Erreur : icone a gauche, titre a droite ── */
P('errorx','Erreur','UTILE',
  "La croix rouge s'abat en deux coups secs, l'anneau d'alerte vibre et un léger flash rouge secoue la dalle ; « ERREUR » s'inscrit à côté de l'icône.",
  'Croix en deux traits + secousse + titre ERREUR',5,
  [['#ff3b30','Rouge'],['#ffffff','Croix'],['#140404','Fond']],
  function(b,t){
    const C=5, p=t%C, a1=easeOut((p-0.3)/0.25), a2=easeOut((p-0.6)/0.25);
    const hit=Math.exp(-Math.max(0,p-0.85)*5)*(p>0.85?1:0), sh=hit*Math.sin(p*90)*2.2;
    vgrad(b,[14,2,2],[28,6,6]);
    glow(b,W/2,32,130,[255,40,30],0.08+0.1*hit);
    const cx=70+sh, cy=32;
    glow(b,cx,cy,40,[255,40,30],0.2+0.3*hit);
    ring(b,cx,cy,24,2.4,[255,59,48]);
    arc(b,cx,cy,28+hit*3,1.2,0,TAU,[255,59,48],0.35,true);
    const R=11;
    if(a1>0) line(b,cx-R,cy-R,cx-R+2*R*a1,cy-R+2*R*a1,7,[255,59,48]);
    if(a2>0) line(b,cx+R,cy-R,cx+R-2*R*a2,cy-R+2*R*a2,7,[255,59,48]);
    if(a1>0) line(b,cx-R,cy-R,cx-R+2*R*a1,cy-R+2*R*a1,2.6,[255,255,255],0.9);
    if(a2>0) line(b,cx+R,cy-R,cx+R-2*R*a2,cy-R+2*R*a2,2.6,[255,255,255],0.9);
    const e=smooth(0.8,1.3,p), S=Math.min(26,124/vtextW('ERREUR',1)), x0=116;
    if(e>0){ vtext(b,'ERREUR',x0,11,S,[255,59,48],{th:S*0.4,a:0.22*e,add:true}); vtext(b,'ERREUR',x0,11,S,[255,235,230],{a:e});
      vtext(b,"ÉCHEC DE L'OPÉRATION",x0,46,8,[255,130,120],{a:e*0.9,th:1.2}); }
    if(p>0.85&&p<1.1) rect(b,0,0,W,H,[255,40,30],0.1*(1-(p-0.85)/0.25),true);
    voile(b,fenetre(p,0,C,0.3)); bloom(b,0.3,2,120);
  });

/* ── Electrocardiogramme ── */
const bumpE=(u,c,w,a)=>a*Math.exp(-Math.pow((u-c)/w,2));
const ecg=u=>{ u=((u%1)+1)%1; return bumpE(u,0.14,0.035,0.16)+bumpE(u,0.27,0.012,-0.12)+bumpE(u,0.305,0.011,1)+bumpE(u,0.34,0.014,-0.24)+bumpE(u,0.56,0.05,0.28); };
P('heartbeat','Électrocardiogramme','UTILE',
  "Le tracé cardiaque défile sur un papier millimétré vert : onde P, complexe QRS et onde T, un point lumineux en tête ; en bas, un cœur bat avec les pulsations (72 BPM) et le rythme est annoncé.",
  'Tracé PQRST + grille + cœur + bandeau BPM',4,
  [['#00e676','Tracé'],['#ffffff','Pointe'],['#04140c','Grille']],
  function(b,t){
    const C=4, p=t%C; clear(b,2,12,6);
    for(let x=0;x<W;x+=4) rect(b,x,0,1,H,[0,90,40],x%16?0.15:0.32);
    for(let y=0;y<H;y+=4) rect(b,0,y,W,1,[0,90,40],y%16?0.15:0.32);
    const hx=W-26, base=30, amp=24, ph=p/C*4;
    let py=null;
    for(let x=0;x<=hx;x++){
      const y=base-amp*ecg((x-hx)/32+ph+1), al=Math.exp(-(hx-x)/130);
      if(py!==null){ line(b,x-1,py,x,y,6,[0,230,118],0.2*al,true); line(b,x-1,py,x,y,2.4,[170,255,205],0.25+0.75*al); }
      py=y;
    }
    glow(b,hx,py,8,[200,255,225],0.9); disc(b,hx,py,2.6,[255,255,255]);
    const q=cyc(p,C,1), beat=Math.exp(-q*7);
    rect(b,0,52,W,12,[2,18,10],0.85); rect(b,0,52,W,1,[0,160,70],0.6);
    heart(b,16,58,5+beat*1.6,[255,50,90],0.95); glow(b,16,58,10,[255,40,80],0.4*beat);
    vtext(b,'72',28,54,8,[0,230,118],{th:1.3}); text7(b,'BPM',48,55,[0,190,90]);
    const rs='RYTHME SINUSAL'; text7(b,rs,W-10-tw7(rs),55,[0,170,80]);
    bloom(b,0.3,2,110);
  });

/* ── Vu-metre ── */
const VK=[]; for(let i=0;i<40;i++) VK.push([1+i%5, rnd(i,1)*TAU, 2+(i*3)%7, rnd(i,2)*TAU]);
const vlvl=(i,p,C)=>clamp(0.04+0.42*(0.5+0.5*Math.sin(p/C*TAU*VK[i][0]+VK[i][1]))+0.55*Math.pow(0.5+0.5*Math.sin(p/C*TAU*VK[i][2]+VK[i][3]),2)*(1-Math.abs(i-17)*0.012),0,1);
P('vumeter','Vu-mètre','AUDIO',
  "Trente-quatre barres à segments lumineux montent et retombent au rythme d'un spectre simulé, du vert au jaune puis au rouge, chacune avec son témoin de crête qui redescend lentement.",
  'Barres à LED + témoins de crête',6,
  [['#00e676','Vert'],['#ffd400','Jaune'],['#ff3b30','Rouge']],
  function(b,t){
    const C=6, p=t%C; clear(b,4,5,9);
    for(let i=0;i<34;i++){
      const x=24+i*(W-32)/34, lv=vlvl(i,p,C), n=Math.round(lv*17);
      let pk=0; for(let j=0;j<9;j++) pk=Math.max(pk,vlvl(i,p-j*0.09,C)-j*0.05);
      const pn=Math.round(clamp(pk,0,1)*17);
      for(let s=0;s<17;s++){
        const y=57-s*3.3, c=s<10?[0,230,118]:s<14?[255,212,0]:[255,59,48];
        if(s<n) { rect(b,x,y,5.8,2.4,c); } else rect(b,x,y,5.8,2.4,c,0.1);
        if(s===pn-1&&pn>n) rect(b,x,y,5.8,2.4,[255,255,255]);
      }
      if(n>13) glow(b,x+3,57-n*3.3,6,[255,59,48],0.35);
    }
    for(let i=0;i<5;i++) text7(b,['0','-6','-12','-20','-40'][i],2,52-i*11,[90,104,130]);
    bloom(b,0.3,2,130);
  });

/* ── Egaliseur circulaire ── */
P('circleeq','Égaliseur circulaire','AUDIO',
  "Trois égaliseurs circulaires côte à côte, de 64 barres chacun : leurs rayons suivent un spectre simulé, vert au repos, jaune puis rouge à la pointe, avec points de crête et cœur qui pulse sur les basses.",
  'Trois roues de barres radiales + cœurs pulsants',6,
  [['#00e676','Vert'],['#ffd400','Jaune'],['#ff3b30','Rouge']],
  function(b,t){
    const C=6, p=t%C, a=p/C*TAU; vgrad(b,[4,5,12],[10,8,20]);
    const wheels=[[W*0.17,0,0.92],[W*0.5,7,1],[W*0.83,14,0.92]];
    for(const [cx,off,sz] of wheels){
      const bass=0.5+0.5*Math.sin(a*4+off), NB=48, R0=(8+bass*2)*sz;
      glow(b,cx,32,26*sz,[255,90,60],0.1+0.2*bass);
      for(let i=0;i<NB;i++){
        const an=i/NB*TAU-Math.PI/2, k=i<NB/2?i:NB-i, fk=VK[(k+off)%40];
        const lv=clamp(0.05+0.4*(0.5+0.5*Math.sin(a*fk[0]+fk[1]))+0.5*Math.pow(0.5+0.5*Math.sin(a*fk[2]+fk[3]),3)*(1-k*0.008),0,1);
        const L=lv*17*sz, c=lv<0.55?mix([0,230,118],[255,212,0],lv/0.55):mix([255,212,0],[255,59,48],(lv-0.55)/0.45);
        line(b,cx+Math.cos(an)*R0,32+Math.sin(an)*R0,cx+Math.cos(an)*(R0+L),32+Math.sin(an)*(R0+L),2.2,c);
        disc(b,cx+Math.cos(an)*(R0+L+2.2),32+Math.sin(an)*(R0+L+2.2),0.8,[255,255,255],0.8);
      }
      disc(b,cx,32,R0-1.5,[30,30,44]); ring(b,cx,32,R0-1.5,0.9,[230,230,240],0.9);
      disc(b,cx,32,(3+bass*1.4)*sz,[255,90,60]);
    }
    bloom(b,0.3,2,130);
  });

/* ── Dominos : vrais blocs en volume, faces et tranches, points ── */
const DOM=22, DPITCH=(W-40)/(DOM-1), DW=8, DH=42, DD=3.2;
const PIPS={1:[[.5,.5]],2:[[.28,.25],[.72,.75]],3:[[.28,.25],[.5,.5],[.72,.75]],4:[[.28,.25],[.72,.25],[.28,.75],[.72,.75]],
  5:[[.28,.25],[.72,.25],[.5,.5],[.28,.75],[.72,.75]],6:[[.28,.2],[.72,.2],[.28,.5],[.72,.5],[.28,.8],[.72,.8]]};
P('dominoes','Dominos','RETRO',
  "Une rangée de vingt-deux dominos jaunes et orange, avec leurs points, leur tranche et leur ombre : le premier bascule et entraîne les autres en cascade, puis ils se relèvent un à un dans le même ordre.",
  'Cascade en chaîne + relevé, dominos en volume',10,
  [['#ffd400','Jaune'],['#ff6b00','Orange'],['#0a0806','Fond']],
  function(b,t){
    const C=10, p=t%C, FL=58; vgrad(b,[8,6,10],[24,18,16]);
    glow(b,W/2,30,120,[255,170,40],0.07);
    rect(b,0,FL,W,6,[36,28,24]); rect(b,0,FL,W,1.2,[100,78,54]);
    for(let i=0;i<DOM;i++){
      const dn=easeIn(clamp((p-0.4-i*0.2)/0.5,0,1)), up=easeOut(clamp((p-5.4-i*0.16)/0.6,0,1));
      const th=0.27*dn*(1-up);
      const c=mix([255,212,0],[255,107,0],i/(DOM-1)), x=10+i*DPITCH, px=x+DW, py=FL;
      const R=(u,v)=>rot(u-DW,v-DH,th,px,py);
      ellipse(b,x+DW/2+4+th*20,FL+1.5,DW*0.9+th*DH*0.4,1.5,[0,0,0],0.4);
      poly(b,[...R(0,0),...R(DW,0),...R(DW+DD,-DD),...R(DD,-DD)],mix(c,[255,255,255],0.35));      // dessus
      poly(b,[...R(DW,0),...R(DW+DD,-DD),...R(DW+DD,DH-DD),...R(DW,DH)],scale(c,0.55));            // tranche
      poly(b,[...R(0,0),...R(DW,0),...R(DW,DH),...R(0,DH)],(x2,y2)=>mix(mix(c,[255,255,255],0.18),scale(c,0.82),clamp((y2-py+DH)/DH,0,1)));
      polyline(b,[...R(0.8,DH/2),...R(DW-0.8,DH/2)],1,[60,28,6],0.9);
      for(const [h0,val] of [[0,1+(i*3)%6],[1,1+(i*5+2)%6]]) for(const [fu,fv] of PIPS[val]){
        const qq=R(DW*fu,h0?DH/2+DH/2*fv:DH/2*fv);
        disc(b,qq[0],qq[1],1.15,[34,14,4]); }
      const hi=R(0.9,2), hj=R(0.9,DH-2); line(b,hi[0],hi[1],hj[0],hj[1],0.8,[255,255,255],0.3);
    }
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
for(let y=0;y<H;y++) for(let x=0;x<W;x++){ const i=y*W+x, dx=x-(W-1)/2, dy=y-31.5;
  DIST[i]=Math.hypot(dx,dy); RAD[i]=Math.hypot(dx,dy); ANG[i]=Math.atan2(dy,dx); }
const HUE=[]; for(let i=0;i<256;i++) HUE.push(hsv(i/256,1,1));
const px3=(b,i,c,k)=>{ b[i]=c[0]*k; b[i+1]=c[1]*k; b[i+2]=c[2]*k; };

/* ═══ FLAMMES : bruit de valeur sur cylindre (boucle exacte), calcule a mi-resolution ═══ */
const FIRE=mkLut([[0,[0,0,0]],[0.12,[60,4,0]],[0.3,[200,30,0]],[0.5,[255,100,0]],[0.72,[255,190,30]],[0.9,[255,240,160]],[1,[255,244,190]]]);
const BLUEF=mkLut([[0,[0,0,4]],[0.15,[0,10,80]],[0.4,[0,70,255]],[0.65,[0,170,255]],[0.88,[150,215,255]],[1,[190,235,255]]]);
const GRNF=mkLut([[0,[0,2,0]],[0.15,[0,40,0]],[0.4,[0,150,30]],[0.65,[0,230,80]],[0.88,[170,240,190]],[1,[200,255,210]]]);
const GX=W/2, GY=32, GW=GX+1, GRID=new Float32Array(GW*(GY+1));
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
      const c=L[h<=0?0:h>=1?255:(h*255)|0], k=1, i=(y*W+x)*3;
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
    flamme(b,p,C,{pal:FIRE,fx:0.12,R:0.4,p1:42,k1:3,p2:25,k2:5,s:1,b0:-0.74,b1:1.5,amp:2.0,emb:70,ec:[255,170,50]});
    bloom(b,0.3,2,150);
  });
P('fireblue','Flammes bleues','AMBIANCE',
  "Les flammes d'un brûleur à gaz : jets fins alignés sur la rampe, bleu profond qui vire au cyan puis au blanc glacé à la base, plus courtes et plus nerveuses.",
  'Flammes bleues + jets de brûleur',8,
  [['#0040ff','Bleu profond'],['#00b0ff','Cyan'],['#d0f0ff','Blanc glacé']],
  function(b,t){
    const C=8, p=t%C;
    flamme(b,p,C,{pal:BLUEF,fx:0.14,R:0.35,p1:30,k1:5,p2:19,k2:8,s:20,b0:-0.8,b1:1.3,amp:1.7,jet:0.4,jp:8,emb:30,ec:[120,200,255],reach:40});
    bloom(b,0.3,2,140);
  });
P('firegreen','Flammes vertes','AMBIANCE',
  "Le feu du sorcier : hautes langues spectrales vertes, lentes et ondulantes, qui montent presque jusqu'en haut en laissant des esprits luminescents.",
  'Flammes vertes spectrales + esprits',8,
  [['#004000','Vert sombre'],['#00d040','Vert vif'],['#d0ffd0','Blanc spectral']],
  function(b,t){
    const C=8, p=t%C;
    flamme(b,p,C,{pal:GRNF,fx:0.09,R:0.3,p1:50,k1:2,p2:30,k2:3,s:40,b0:-0.82,b1:1.42,amp:2.0,emb:48,ec:[120,255,160]});
    bloom(b,0.3,2,140);
  });

/* ═══ PLASMA ═══════════════════════════════════════════════════════ */
const PLA=mkLut([[0,[255,0,110]],[0.14,[90,0,150]],[0.3,[10,10,60]],[0.45,[0,120,255]],[0.58,[0,230,255]],[0.72,[255,210,0]],[0.86,[255,70,0]],[1,[255,0,110]]]);
const PLC=mkLut([[0,[0,10,70]],[0.3,[0,64,255]],[0.55,[160,80,255]],[0.8,[0,213,255]],[1,[0,10,70]]]);
const SX=new Float32Array(W), SY=new Float32Array(H), SXY=new Float32Array(W+H), SYX=new Float32Array(W+H);
function plasma(b,p,C,o){
  const a=p/C*TAU;
  for(let x=0;x<W;x++) SX[x]=Math.sin(x*o.fx+a*o.k[0]);
  for(let y=0;y<H;y++) SY[y]=Math.sin(y*o.fy+a*o.k[1]);
  for(let i=0;i<W+H;i++){ SXY[i]=Math.sin(i*o.fd+a*o.k[2]); SYX[i]=Math.sin(i*o.fd*0.8-a*o.k[2]+1.3); }
  const sh=p/C*o.shift;
  for(let y=0;y<H;y++) for(let x=0;x<W;x++){
    const i=y*W+x;
    const v=(SX[x]+SY[y]+SXY[x+y]+SYX[x-y+H]+Math.sin(DIST[i]*o.fr-a*o.k[3])+Math.sin(RAD[i]*o.fr*0.5*Math.cos(ANG[i]*2)+a*o.k[0]))*0.083+0.5;
    let u=(o.gain?0.5+(v-0.5)*o.gain:v)+sh; u-=Math.floor(u);
    if(o.fold) u=tri(u);
    const c=o.pal[(u*255)|0], j=i*3;
    b[j]=c[0]; b[j+1]=c[1]; b[j+2]=c[2];
  }
}
P('plasma','Plasma','AMBIANCE',
  "Six sinusoïdes (horizontale, verticale, deux diagonales, radiale et rosace) interfèrent sur toute la largeur et la palette magenta, cyan et jaune glisse sans fin : un plasma dense et fin, sans zone molle.",
  'Interférences + palette tournante',8,
  [['#ff00aa','Magenta'],['#00d5ff','Cyan'],['#ffe600','Jaune']],
  function(b,t){
    const C=8, p=t%C;
    plasma(b,p,C,{pal:PLA,fx:0.15,fy:0.3,fd:0.11,fr:0.24,k:[2,3,1,2],shift:1,gain:1.7});
    for(let i=0;i<b.length;i+=3){ const l=.3*b[i]+.6*b[i+1]+.1*b[i+2], k=smooth(50,130,l); b[i]*=k; b[i+1]*=k; b[i+2]*=k; }   // vrais noirs entre les bandes
    bloom(b,0.15,3,170);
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
  "Un défilement à trois profondeurs sur toute la largeur : poussière lointaine presque immobile, étoiles moyennes, et les plus proches qui filent en traînées lumineuses, devant deux nébuleuses et une planète baguée.",
  'Parallaxe 3 plans + traînées + nébuleuses',9,
  [['#ffffff','Étoiles'],['#8fa8d0','Poussière'],['#000008','Espace']],
  function(b,t){
    const C=9, p=t%C, a=p/C*TAU, px=W-52;
    vgrad(b,[0,0,10],[6,4,22]);
    glow(b,W*0.22,20,46,[70,30,120],0.45); glow(b,W*0.62,46,40,[20,60,120],0.4); glow(b,W*0.9,14,30,[90,30,70],0.3);
    const ring=(t0,t1)=>{ const q=[]; for(let k=0;k<=12;k++){ const t=t0+(t1-t0)*k/12, ex=34*Math.cos(t), ey=8*Math.sin(t); q.push(px+ex*Math.cos(-0.35)-ey*Math.sin(-0.35), 44+ex*Math.sin(-0.35)+ey*Math.cos(-0.35)); } polyline(b,q,1.8,[160,168,214],0.6); };
    ring(Math.PI,TAU);
    disc(b,px,44,18,(x,y)=>mix([130,140,200],[14,14,36],clamp((x-px+12)/34+(y-32)/46,0,1)));
    ring(0,Math.PI);
    const lay=[[190,1,1.0,0.5],[100,3,1.7,0.8],[24,8,2.8,1]];
    lay.forEach(([n,lap,r,al],ly)=>{
      for(let i=0;i<n;i++){
        const u=(rnd(i,ly*7+1)-p/C*lap+1000)%1, x=u*(W+30)-15, y=rnd(i,ly*7+2)*H;
        const tw=0.6+0.4*Math.sin(a*(1+i%3)+i), col=ly===2?(i%2?[200,220,255]:[255,230,190]):[220,230,255];
        if(ly===2){ line(b,x,y,x+12+i%5*2,y,r*0.55,col,al*0.4,true); disc(b,x,y,r*0.55,col,al*0.8,true); }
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
    const phi=3*u+9*(u-Math.sin(u*TAU)/TAU), cx=W/2, cy=32;
    clear(b,0,0,6);
    glow(b,cx,cy,10+24*spd,[90,140,255],0.1+0.4*spd*spd);
    for(let i=0;i<300;i++){
      const z=(phi*(0.5+rnd(i,3)*0.5)+rnd(i,1))%1, an=rnd(i,2)*TAU;
      const len=0.012+0.1*spd, r1=Math.pow(z,2.2)*W*0.62, r0=Math.pow(Math.max(0,z-len),2.2)*W*0.62;
      const al=Math.min(1,z*3), col=mix([255,255,255],[130,170,255],spd);
      line(b,cx+Math.cos(an)*r0,cy+Math.sin(an)*r0,cx+Math.cos(an)*r1,cy+Math.sin(an)*r1,0.8+z*1.2,col,al,true);
    }
    if(spd>0.85) glow(b,cx,cy,10,[190,215,255],(spd-0.85)*1.4);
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
        const d=Math.hypot(x-W/2,(y-130))*0.011+wy+Math.sin(x*0.035-a*2)*0.02;
        let h=d-p/C; h-=Math.floor(h);
        const sh=1+0.35*Math.exp(-Math.pow((x+y*0.6-sw)/9,2)), c=HUE[(h*256)|0], i=(y*W+x)*3;
        b[i]=c[0]*sh*0.85; b[i+1]=c[1]*sh*0.85; b[i+2]=c[2]*sh*0.85;
      }
    }
    bloom(b,0.25,3,170);
  });

P('breathe','Respiration','AMBIANCE',
  "Un orbe de lumière inspire et expire au rythme d'une respiration lente : il gonfle en bleu, s'éclaircit au sommet, se contracte puis s'éteint, avec ses anneaux guides et ses mots INSPIREZ / EXPIREZ.",
  'Orbe pulsant + anneaux guides + texte',8,
  [['#6a8cff','Orbe'],['#ffffff','Cœur'],['#02040c','Fond']],
  function(b,t){
    const C=8, p=t%C, a=p/C*TAU, br=0.5-0.5*Math.cos(a), e=br*br*(3-2*br);
    vgrad(b,[2,4,14],[8,10,30]);
    const r=10+12*e, col=mix([60,100,255],[150,180,255],e);
    glow(b,W/2,32,26+22*e,[70,100,255],0.25+0.35*e);
    for(let k=0;k<3;k++) ring(b,W/2,32,r+7+k*7+e*3,0.6,col,(0.3-k*0.08)*(0.4+0.6*e),true);
    disc(b,W/2,32,r,(x,y)=>{ const d=Math.hypot(x-W/2,y-32)/r; return mix(col,[205,220,255],Math.pow(clamp(1-d,0,1),2.2)*(0.2+0.45*e)); },0.85);
    glow(b,W/2,32,r*0.7,[170,190,255],0.14*e);
    const txt=p<C/2?'INSPIREZ':'EXPIREZ', w=vtextW(txt,8), al=Math.sin((p%(C/2))/(C/2)*Math.PI);
    rrect(b,W/2-w/2-8,50,w+16,13,5,[2,4,14],0.7*al);
    vtext(b,txt,W/2-w/2,53,8,[170,192,255],{a:al,th:1.2});
    for(let i=0;i<44;i++){ const u=(p/C*(1+i%2)+rnd(i,1))%1, an=rnd(i,2)*TAU, rr=r+4+u*(28+rnd(i,3)*60); disc(b,W/2+Math.cos(an)*rr*1.6,32+Math.sin(an)*rr*0.8,0.9,[170,190,255],(1-u)*0.6,true); }
    for(const sd of [-1,1]){ const e2=e, r2=5+7*e2; glow(b,W/2+sd*88,32,r2*2.2,[80,110,255],0.25+0.2*e2); disc(b,W/2+sd*88,32,r2,[120,150,255],0.8); ring(b,W/2+sd*88,32,r2+6+4*e2,0.5,[130,160,255],0.35,true); }
    bloom(b,0.1,3,190);
  });

P('sinewave','Onde','AMBIANCE',
  "Huit sinusoïdes néon, cyan et violettes, ondulent d'un bord à l'autre avec leur halo ; leur amplitude respire et leurs phases se croisent en nœuds lumineux.",
  'Sinusoïdes néon superposées',6,
  [['#43d8ff','Cyan'],['#b026ff','Violet'],['#03060e','Fond']],
  function(b,t){
    const C=6, p=t%C, a=p/C*TAU;
    vgrad(b,[2,4,12],[6,8,22]);
    for(let x=0;x<W;x+=8) rect(b,x,0,1,H,[40,60,110],0.12);
    for(let y=0;y<H;y+=8) rect(b,0,y,W,1,[40,60,110],0.12);
    for(let w=0;w<8;w++){
      const col=mix([67,216,255],[176,38,255],w/7), A=9+5*Math.sin(a+w*1.1), k=TAU/(52+w*14)*(w%2?1:-1), ph=a*(w%2?1:-1)*(1+(w>2?1:0));
      let py=null;
      for(let x=0;x<=W;x+=2){
        const y=32+A*Math.sin(x*k*0.8+ph+w)+4*Math.sin(x*TAU/128*(1+w%2)-a*(w%3+1));
        if(py!==null){ line(b,x-2,py,x,y,5,col,0.08,true); line(b,x-2,py,x,y,1.6,col,0.5,true); }
        py=y;
      }
    }
    bloom(b,0.4,2,90);
  });

const RS=[[W/2,32,1.0,2],[W*0.18,16,0.8,3],[W*0.82,48,0.8,3],[W*0.34,54,0.6,2],[W*0.66,10,0.6,2]];
const RD=RS.map(([sx,sy])=>{ const d=new Float32Array(N); for(let y=0;y<H;y++) for(let x=0;x<W;x++) d[y*W+x]=Math.hypot(x-sx,y-sy); return d; });
const RPAL=mkLut([[0,[0,10,40]],[0.45,[0,70,160]],[0.75,[67,216,255]],[0.95,[170,235,255]],[1,[200,245,255]]]);
const RG=RS.map(([sx,sy,am])=>{ const d=new Float32Array(GW*(GY+1)), e=new Float32Array(GW*(GY+1));
  for(let j=0;j<=GY;j++) for(let i=0;i<=GX;i++){ const dd=Math.hypot(i*2-sx,j*2-sy); d[j*GW+i]=dd; e[j*GW+i]=am*Math.exp(-dd*0.02); } return [d,e]; });
P('ripple','Ondes concentriques','AMBIANCE',
  "Cinq sources réparties sur la largeur font naître des ondes qui s'étendent, s'atténuent et interfèrent sur l'eau sombre : creux bleu nuit, crêtes cyan et éclats blancs là où elles se croisent.",
  'Interférences d\'ondes + relief',7,
  [['#43d8ff','Crête'],['#ffffff','Éclat'],['#02060f','Creux']],
  function(b,t){
    const C=7, p=t%C, a=p/C*TAU;
    for(let g=0;g<GW*(GY+1);g++){
      let v=0;
      for(let s=0;s<5;s++) v+=RG[s][1][g]*Math.sin(RG[s][0][g]*0.3-a*RS[s][3]);
      GRID[g]=clamp(v*0.4+0.5,0,1);
    }
    for(let y=0;y<H;y++){
      const gy=y/2, j0=gy|0, fy=gy-j0, r0=j0*GW, r1=Math.min(GY,j0+1)*GW;
      for(let x=0;x<W;x++){
        const gx=x/2, i0=gx|0, fx=gx-i0, i1=Math.min(GX,i0+1);
        const v=(GRID[r0+i0]*(1-fx)+GRID[r0+i1]*fx)*(1-fy)+(GRID[r1+i0]*(1-fx)+GRID[r1+i1]*fx)*fy;
        const c=RPAL[(v*v*255)|0], j=(y*W+x)*3; b[j]=c[0]; b[j+1]=c[1]; b[j+2]=c[2];
      }
    }
    bloom(b,0.3,2,150);
  });

/* ═══ LAMPE A LAVE : metaballs ═══════════════════════════════════════ */
const LAV=mkLut([[0,[18,0,20]],[0.3,[110,0,40]],[0.5,[230,30,10]],[0.75,[255,130,0]],[1,[255,226,110]]]);
const BL=[]; for(let i=0;i<16;i++) BL.push({x:8+i*(W-16)/15+rnd(i,1)*8, r:7+rnd(i,2)*7, k:1+(i%3), ph:rnd(i,3)*TAU, k2:1+(i%2), ph2:rnd(i,4)*TAU});
P('lavalamp','Lampe à lave','AMBIANCE',
  "Seize bulles de cire se détachent du fond sur toute la largeur, montent en se déformant, fusionnent et retombent : métaballes aux bords incandescents, du bordeaux profond au jaune pâle.",
  'Métaballes pleine largeur + dégradé de chaleur',10,
  [['#ff4000','Cire chaude'],['#ffb000','Cœur'],['#1a0400','Fond']],
  function(b,t){
    const C=10, p=t%C, a=p/C*TAU, bx=[], by=[], br=[];
    for(const q of BL){ bx.push(q.x+8*Math.sin(a*q.k2+q.ph2)); by.push(34-30*Math.cos(a*q.k+q.ph)*(0.8+0.2*Math.sin(a+q.ph))); br.push(q.r*q.r); }
    for(let i=0;i<5;i++){ bx.push(W*(0.1+i*0.2)); by.push(78+4*Math.sin(a+i)); br.push(19*19); }
    const n=bx.length;
    for(let j=0;j<=GY;j++) for(let i=0;i<=GX;i++){
      const x=i*2, y=j*2; let f=0;
      for(let k=0;k<n;k++){ const dx=x-bx[k], dy=y-by[k]; f+=br[k]/(dx*dx+dy*dy+1); }
      GRID[j*GW+i]=f;
    }
    for(let y=0;y<H;y++){
      const gy=y/2, j0=gy|0, fy=gy-j0, r0=j0*GW, r1=Math.min(GY,j0+1)*GW;
      for(let x=0;x<W;x++){
        const gx=x/2, i0=gx|0, fx=gx-i0, i1=Math.min(GX,i0+1);
        const f=(GRID[r0+i0]*(1-fx)+GRID[r0+i1]*fx)*(1-fy)+(GRID[r1+i0]*(1-fx)+GRID[r1+i1]*fx)*fy;
        const v=f<1?f*0.32:0.32+(Math.min(f,3.2)-1)*0.31, c=LAV[(v*255)|0], i=(y*W+x)*3;
        b[i]=c[0]; b[i+1]=c[1]; b[i+2]=c[2];
      }
    }
    bloom(b,0.3,3,120);
  });

/* ── KITT ── */
P('kitt','Scanner K2000','RETRO',
  "La calandre de la voiture fantastique sur toute la largeur : le faisceau rouge va et vient entre ses 20 grands modules en laissant une longue traîne, son halo éclaire le capot noir et chromé et se reflète en dessous.",
  'Faisceau ping-pong + traînée + halo + reflet',3,
  [['#ff0000','Rouge'],['#ff8080','Cœur'],['#0a0000','Fond']],
  function(b,t){
    const C=3, p=t%C, a=p/C*TAU, NM=20, pit=(W-28)/NM, head=(NM-1)/2*(1+Math.sin(a)), dir=Math.cos(a);
    vgrad(b,[10,10,12],[2,2,4]);
    glow(b,14+(head+0.5)*pit,32,90,[255,0,0],0.3);
    rrect(b,6,10,W-12,42,7,[14,14,18]); rrect(b,6,10,W-12,42,7,[130,134,146],0.9,false,1.4);
    rect(b,12,11,W-24,1,[255,255,255],0.18);
    for(let i=0;i<NM;i++){
      const d=i-head, back=dir>=0?d<0:d>0;
      const k=Math.exp(-Math.abs(d)*(back?0.3:1.2));
      const x=14+i*pit, w=pit-2.4;
      rect(b,x,15,w,32,[34,4,4]);
      if(k>0.02){ rect(b,x,15,w,32,[255,20,10],clamp(k,0,1)); rect(b,x+1.2,22,w-2.4,18,[255,170,150],clamp(k*1.1-0.3,0,1)); glow(b,x+w/2,31,14,[255,30,10],0.45*k); }
      rect(b,x,53,w,8,[255,10,10],Math.exp(-Math.abs(d)*0.45)*0.4,true);
    }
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
const TR=new Float32Array(N), TA=new Float32Array(N);
for(let y=0;y<H;y++) for(let x=0;x<W;x++){ const dx=(x-(W-1)/2)*0.3, dy=y-31.5; TR[y*W+x]=Math.hypot(dx,dy); TA[y*W+x]=Math.atan2(dy,dx); }
P('tunnel','Tunnel','AMBIANCE',
  "Des anneaux lumineux en ellipses géantes foncent vers toi sur toute la largeur dans un tunnel en perspective, striés de rayons, d'un cyan de plus en plus lumineux en approchant, avec un point de fuite qui scintille au fond.",
  'Anneaux en perspective + rayons',5,
  [['#43d8ff','Anneaux'],['#ffffff','Éclats'],['#000006','Fond']],
  function(b,t){
    const C=5, p=t%C, a=p/C*TAU;
    for(let i=0;i<N;i++){
      const r=TR[i]+1.5, depth=26/r;
      const ring=Math.pow(0.5+0.5*Math.sin(depth*TAU*0.9-a*3),4), spoke=0.5+0.5*Math.sin(TA[i]*12+depth*2);
      const fog=Math.min(1,r*0.045), k=(ring*0.75+0.12*spoke*fog)*fog*0.8*clamp(1.2-r*0.017,0.4,1);
      const j=i*3;
      b[j]=40*k+60*k*k; b[j+1]=200*k+30*k*k; b[j+2]=255*k;
    }
    glow(b,W/2,32,12,[160,230,255],0.5+0.3*Math.sin(a*6));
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
    glow(b,W/2,32,90,[60,70,140],0.15);
    const k=TAU/42, R=19, cy=32;
    const A=x=>({y:cy+R*Math.sin(x*k-a),z:Math.cos(x*k-a)}), B=x=>({y:cy-R*Math.sin(x*k-a),z:-Math.cos(x*k-a)});
    const bead=(x,s,col)=>{ const r=2.6+1.6*(s.z*0.5+0.5), f=0.4+0.6*(s.z*0.5+0.5); glow(b,x,s.y,r*1.5,col,0.22*f); disc(b,x,s.y,r,scale(col,f)); disc(b,x-r*0.3,s.y-r*0.3,r*0.4,[255,255,255],0.3*f); };
    for(let pass=0;pass<2;pass++){
      for(let x=2;x<W;x+=4){
        const sa=A(x), sb=B(x), zA=sa.z, front=pass===0?(zA<0):(zA>=0);
        if(front) bead(x,sa,[67,216,255]); else bead(x,sb,[255,43,107]);
      }
      if(pass===0) for(let x=4;x<W;x+=8){ const sa=A(x), sb=B(x); line(b,x,sa.y,x,sb.y,1.3,[200,210,255],0.5); }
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
    for(let i=0;i<10;i++){ const x=14+i*28+8*Math.sin(a+i), w=6+3*Math.sin(a*2+i);
      poly(b,[x-w*0.5,0,x+w*0.5,0,x+w*2.4+10,H,x-w*1.2+10,H],[120,210,255],0.07+0.03*Math.sin(a*2+i*2),true); }
    for(let i=0;i<46;i++){
      const lap=1+(i%3), u=(p/C*lap+rnd(i,1))%1, r=2+rnd(i,2)*9, x=rnd(i,3)*W+Math.sin(u*TAU*3+i)*(3+r*0.3), y=H+r-u*(H+2*r);
      disc(b,x,y,r,[120,210,255],0.12);
      ring(b,x,y,r-0.5,0.9,[170,230,255],0.75);
      arc(b,x,y,r*0.62,Math.max(0.5,r*0.1),3.5,4.5,[255,255,255],0.8);
      if(r>5) disc(b,x+r*0.35,y+r*0.4,r*0.12,[255,255,255],0.5);
    }
    { const sd=[0,H,0,59]; for(let x=20;x<W;x+=24) sd.push(x,57+2*Math.sin(x*0.3)+1.5*Math.sin(x*0.11)); sd.push(W,57,W,H); poly(b,sd,[16,36,40],0.9); }
    bloom(b,0.2,2,160);
  });

/* ── Grille pulsee ── */
P('pulsegrid','Grille pulsée','AMBIANCE',
  "Une fine grille de points reliés par des filets : une onde circulaire partie du centre et une vague horizontale y passent comme un frisson et ne laissent briller que leur crête, bleu sombre au repos, blanc cyan à la pointe.",
  'Grille de points + filets + vagues fines',6,
  [['#43d8ff','Points'],['#ffffff','Crête'],['#02040a','Fond']],
  function(b,t){
    const C=6, p=t%C, a=p/C*TAU;
    vgrad(b,[2,4,10],[4,8,18]);
    for(let gy=0;gy<11;gy++) rect(b,0,3+gy*6,W,1,[30,70,110],0.1);
    for(let gx=0;gx<W/6;gx++) rect(b,3+gx*6,0,1,H,[30,70,110],0.1);
    for(let gy=0;gy<11;gy++) for(let gx=0;gx<W/6;gx++){
      const x=3+gx*6, y=3+gy*6;
      const v=0.5+0.5*Math.sin(x*0.05-a), w2=0.5+0.5*Math.sin(Math.hypot((x-W/2)*0.7,(y-32)*1.4)*0.16-a);
      const e=clamp(Math.max(Math.pow(v,10)*0.8,Math.pow(w2,8)),0,1);
      const col=mix([26,100,150],[210,250,255],e), r=0.6+1.6*e;
      disc(b,x,y,r,col,0.4+0.6*e);
      if(e>0.4) glow(b,x,y,5,[67,216,255],0.35*e);
    }
    bloom(b,0.3,2,120);
  });

/* ── Mire ── */
const BARS=[[200,200,200],[200,200,16],[16,200,200],[16,200,16],[200,16,200],[200,16,16],[16,16,200]];
P('testbars','Mire','RETRO',
  "La mire de barres classique des anciens téléviseurs : sept barres de couleur, bandes inversées et dégradé de contrôle, avec le balayage blanc qui traverse l'image et la trame de lignes.",
  'Barres SMPTE + balayage + trame',5,
  [['#ffffff','Blanc'],['#ffd400','Jaune'],['#0066ff','Bleu']],
  function(b,t){
    const C=5, p=t%C, bw=W/7;
    for(let i=0;i<7;i++){ rect(b,i*bw,0,bw+0.5,42,BARS[i]); }
    const rev=[[16,16,200],[16,16,16],[200,16,200],[16,16,16],[16,200,200],[16,16,16],[200,200,200]];
    for(let i=0;i<7;i++) rect(b,i*bw,42,bw+0.5,6,rev[i]);
    rect(b,0,48,W*5/7,16,[20,20,60]); for(let x=0;x<W*5/7;x++) rect(b,x,48,1,16,[x*0.78,x*0.78,x*0.78]);
    rect(b,W*5/7,48,W/7,16,[200,200,200]); rect(b,W*6/7,48,W/7,16,[16,16,16]);
    rect(b,0,48,W*5/7,16,[255,255,255],0.0);
    const sx=p/C*(W+8)-4; rect(b,sx,0,3,H,[255,255,255],0.4,true);
    for(let y=0;y<H;y+=2) for(let i=y*W*3;i<(y*W+W)*3;i++) b[i]*=0.82;
    rrect(b,4,4,84,14,4,[0,0,0],0.78); text7(b,'MIRE DE TEST',10,7.5,[255,255,255]);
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
        const d=xs-x, k=d>=0?Math.exp(-d/60):0, base=0.14;
        if(k>0.02||base) setPx(b,x,y,0,(base+k*0.55)*255*0.55,(base+k*0.55)*50);
      }
    }
    // sujet : trace d'oscilloscope revelee par le balayage, et titre
    { let py0=null;
      for(let x=0;x<=W;x+=3){ const k=xs-x>=0?Math.exp(-(xs-x)/70):0, y=32+13*Math.sin(x*0.045)*Math.sin(x*0.011+1);
        if(py0!==null&&k>0.02){ line(b,x-3,py0,x,y,5,[0,255,65],0.1*k,true); line(b,x-3,py0,x,y,1.8,[150,255,180],0.15+0.8*k); } py0=y; }
      const T='BALAYAGE', S=14, w=vtextW(T,S), tx=(W-w)/2;
      vtext(b,T,tx,48,S,(x)=>{ const k=xs-x>=0?Math.exp(-(xs-x)/70):0; return [30+120*k,140+115*k,50+130*k]; },{th:1.6}); }
    for(let gy=4;gy<H;gy+=8) for(let gx=4;gx<W;gx+=8){ const d=xs-gx, k=d>=0?Math.exp(-d/28):0; disc(b,gx,gy,0.9+k,[0,255,65],0.2+0.7*k,true); }
    for(let i=0;i<14;i++){ const x=8+rnd(i,1)*(W-20), y=6+rnd(i,2)*(H-16), d=xs-x, k=d>=0?Math.exp(-d/22):0;
      if(k>0.03) rect(b,x,y,4+rnd(i,3)*8,3,[0,255,65],k*0.9,true); }
    rect(b,xs-1,0,3,H,[170,255,190],0.95); rect(b,xs-6,0,7,H,[0,255,65],0.25,true);
    glow(b,xs,32,12,[0,255,65],0.3);
    bloom(b,0.35,2,110);
  });

/* ── Nuage de bruit : courbes de niveau sur champ fbm ── */
const NPAL=mkLut([[0,[6,6,24]],[0.35,[50,34,140]],[0.6,[100,76,210]],[0.85,[20,150,205]],[1,[130,200,235]]]);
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
      NG[j*GW+i]=0.7*noise3(x*0.032+w*1.2,y*0.05,z,4,1)+0.3*noise3(x*0.08+3,y*0.11+w,z*2,8,2);
    }
    for(let y=0;y<H;y++){
      const gy=y/2, j0=gy|0, fy=gy-j0, r0=j0*GW, r1=Math.min(GY,j0+1)*GW;
      for(let x=0;x<W;x++){
        const gx=x/2, i0=gx|0, fx=gx-i0, i1=Math.min(GX,i0+1);
        const v=(NG[r0+i0]*(1-fx)+NG[r0+i1]*fx)*(1-fy)+(NG[r1+i0]*(1-fx)+NG[r1+i1]*fx)*fy;
        const u=clamp((v-0.2)*1.5,0,1), c=NPAL[(u*255)|0], iso=Math.abs((v*9)%1-0.5), line=smooth(0.4,0.5,iso)*0.28;
        const i=(y*W+x)*3;
        b[i]=c[0]+line*40; b[i+1]=c[1]+line*55; b[i+2]=c[2]+line*70;
      }
    }
    bloom(b,0.25,2,170);
  });

})();

/* ═════ POKÉMON — 13 animations ═════
   Realise par domo-lab31 - Kenny3231
   Fan-art original stylise : Pikachu, Bulbizarre, Salamèche, Carapuce, Évoli,
   Ronflex, Ectoplasma, Mew, Rondoudou, Psykokwak, Magicarpe, Dracaufeu et la
   Poké Ball. Dessin vectoriel : volumes, contours, ombres, regards. */
(()=>{
  const OUT=[22,14,30];
  const CA={};
  const cache=(k,fn)=>{ if(!CA[k]){ const a=newBuf(); fn(a); CA[k]=a; } return CA[k]; };

  /* ═══ BOITE A OUTILS ═══════════════════════════════════════════════ */
  // couleur en volume : lumiere en haut a gauche, 3 tons [clair, base, sombre]
  const volc=(cx,cy,rx,ry,pal)=>{ const l=pal[0],m=pal[1],d=pal[2];
    return (x,y)=>{ const u=(x-cx)/rx, v=(y-cy)/ry, s=clamp(.5-(u*.55+v*.75)*.5,0,1);
      return s>.5?mix(m,l,(s-.5)*2):mix(d,m,s*2); }; };
  // ellipse contouree et ombree
  const E=(b,cx,cy,rx,ry,pal,a=1)=>{ ellipse(b,cx,cy,rx+1,ry+1,OUT,a); ellipse(b,cx,cy,rx,ry,volc(cx,cy,rx,ry,pal),a); };
  // capsule contouree (membres, queues) : base, ombre dessous, reflet dessus
  const CP=(b,x0,y0,x1,y1,w,pal,a=1)=>{
    line(b,x0,y0,x1,y1,w+2,OUT,a); line(b,x0,y0,x1,y1,w,pal[1],a);
    const dx=y1-y0, dy=x0-x1, l=Math.hypot(dx,dy)||1, nx=dx/l, ny=dy/l;      // normale
    const s=(nx*-.7+ny*-.7)>=0?1:-1;                                            // cote eclaire
    line(b,x0-nx*s*w*.3,y0-ny*s*w*.3,x1-nx*s*w*.3,y1-ny*s*w*.3,w*.34,pal[2],a*.8);
    line(b,x0+nx*s*w*.22,y0+ny*s*w*.22,x1+nx*s*w*.22,y1+ny*s*w*.22,w*.3,pal[0],a*.85); };
  // polygone contoure
  const PG=(b,pts,col,a=1,w=1.3)=>{ poly(b,pts,col,a); polyline(b,pts.concat(pts[0],pts[1]),w,OUT,a); };
  const tf=(pts,ox,oy,sx,sy,rot=0)=>{ const c=Math.cos(rot),s=Math.sin(rot),r=new Array(pts.length);
    for(let i=0;i<pts.length;i+=2){ const x=pts[i]*sx,y=pts[i+1]*sy; r[i]=ox+x*c-y*s; r[i+1]=oy+x*s+y*c; } return r; };
  // miroir d'un demi-contour (x>=0) en contour complet
  const mir=h=>{ const r=[]; for(const q of h) r.push(q[0],q[1]); for(let i=h.length-1;i>=0;i--) r.push(-h[i][0],h[i][1]); return r; };
  const dot=(b,x,y,r,col,a=1,add=false)=>disc(b,x,y,r,col,a,add);
  // reflet doux
  const hl=(b,x,y,rx,ry,a=.4)=>ellipse(b,x,y,rx,ry,[255,255,255],a,true);
  // yeux : ouverture 1-blink, regard (lx,ly), sclere optionnelle
  const eye=(b,x,y,r,blink,lx,ly,iris,scl)=>{
    const o=clamp(1-blink,0,1);
    if(o<.18){ line(b,x-r,y+r*.2,x+r,y+r*.2,Math.max(1,r*.45),OUT); return; }
    if(scl){ ellipse(b,x,y,r+.8,(r+.8)*o,OUT); ellipse(b,x,y,r,r*o,scl); }
    else ellipse(b,x,y,r+.3,(r+.3)*o,OUT);
    const ir=scl?r*.66:r, ix=x+lx*(scl?r*.28:r*.18), iy=y+ly*(scl?r*.28:r*.18);
    ellipse(b,ix,iy,ir,ir*o,iris||OUT);
    if(scl) ellipse(b,ix,iy,ir*.5,ir*.5*o,OUT);
    if(o>.5){ dot(b,ix-ir*.3,iy-ir*.35*o,Math.max(.8,r*.3),[255,255,255]);
      if(r>3) dot(b,ix+ir*.35,iy+ir*.3*o,Math.max(.5,r*.14),[255,255,255],.8); }
  };
  // clignement : valeur 0..1 autour des instants donnes (boucle : instants dans [0,C))
  const blinkAt=(p,list)=>{ let v=0; for(const t of list) v=Math.max(v,1-Math.abs(p-t)/.1); return clamp(v*1.4,0,1); };
  // respiration : oscille n fois par cycle
  const br=(p,C,n,ph=0)=>Math.sin((p/C*n+ph)*TAU);
  // rebond : 0 -> 1 -> 0 sur q in [0,1], montee rapide puis freinage, chute acceleree
  const hop=q=>{ q=clamp(q,0,1); return q<.5?easeOut(q*2):1-easeIn(q*2-1); };
  // phase d'une particule de rang i parmi n, k passages par cycle (boucle exacte)
  const ph=(p,C,k,i,n)=>((p/C*k+i/n)%1+1)%1;
  // ombre au sol
  const shadow=(b,x,y,rx,ry,a=.4)=>ellipse(b,x,y,rx,ry,[0,0,0],a);
  // titre : ombre portee + lueur + lettres, marge garantie par l'appelant
  const title=(b,s,x,y,z,col,glowc)=>{
    vtext(b,s,x+1,y+1,z,[0,0,0],{th:z*.2,a:.55});
    if(glowc) vtext(b,s,x,y,z,glowc,{th:z*.42,a:.16,add:true});
    vtext(b,s,x,y,z,col,{th:z*.2});
  };
  const titleW=(s,z)=>vtextW(s,z,{th:z*.2});
  // etoile a 4 branches qui scintille
  const twinkle=(b,x,y,r,col,a)=>{ if(a<=.02) return; line(b,x-r,y,x+r,y,1,col,a,true); line(b,x,y-r,x,y+r,1,col,a,true); glow(b,x,y,r*.6,col,a*.5); };
  // zigzag electrique deterministe d'un point a l'autre
  const zig=(x0,y0,x1,y1,n,amp,sd)=>{ const pts=[x0,y0]; const dx=x1-x0, dy=y1-y0, l=Math.hypot(dx,dy)||1, nx=-dy/l, ny=dx/l;
    for(let i=1;i<n;i++){ const k=i/n, j=(rnd(sd,i)-.5)*2*amp*Math.sin(k*Math.PI)+0; pts.push(x0+dx*k+nx*j, y0+dy*k+ny*j); }
    pts.push(x1,y1); return pts; };
  const bolt=(b,pts,w,col,a)=>{ polyline(b,pts,w*3.2,col,a*.28,true); polyline(b,pts,w*1.6,col,a*.5,true); polyline(b,pts,w,[255,250,210],a,true); };
  // fond en degrade vertical mis en cache
  const DIM={pball:.62,cara:.6,jigg:.6,karp:.65,dracau:.5,mew:.7};
  const skyBg=(key,c0,c1,extra)=>cache(key,a=>{ vgrad(a,c0,c1); if(extra) extra(a); const k=DIM[key]; if(k) for(let i=0;i<a.length;i++) a[i]*=k; });

  /* ═══ PIKACHU ═══════════════════════════════════════════════════════ */
  {
    const C=8;
    const Y=[255,214,40], YL=[255,243,140], YD=[214,150,24], BR=[120,70,24], RED=[236,52,40];
    const PY=[YL,Y,YD];
    const EAR=[[2.5,-38],[5,-47],[9.5,-55],[15,-57],[16.5,-52],[14,-44],[11,-37]];     // oreille droite (local)
    const EARTIP=[[10.4,-53.6],[12.5,-56.5],[15.6,-57.4],[16.8,-52.2],[15.2,-48.6]];
    const TAIL=[8,-5, 18,-10, 14,-19, 26,-24, 21,-34, 33,-44];
    const BURST=(()=>{ const r=[]; for(let i=0;i<16;i++){ const a=i/16*TAU, k=i%2?.74:1; r.push(Math.cos(a)*k, Math.sin(a)*k); } return r; })();
    const bgP=skyBg('pika',[26,22,60],[74,46,104],a=>{
      // collines et sapins au loin
      for(let x=0;x<256;x++){ const h=40+7*Math.sin(x*.045)+4*Math.sin(x*.13+1); for(let y=Math.floor(h);y<64;y++){ const i=(y*256+x)*3; a[i]=18;a[i+1]=16;a[i+2]=42; } }
      for(let k=0;k<22;k++){ const x=k*12+rnd(k,3)*8, hh=12+rnd(k,4)*8, y0=48-Math.sin(x*.045)*2;
        poly(a,[x,y0-hh,x-5,y0+2,x+5,y0+2],[14,14,36]); }
      for(let i=0;i<40;i++) setPx(a,rnd(i,1)*256,rnd(i,2)*28,230,230,255,.2+rnd(i,3)*.5);
      for(let c=0;c<7;c++){ const cx=c*42+rnd(c,5)*14, cy=4+rnd(c,6)*6;
        ellipse(a,cx,cy,34,9,[48,36,86],.9); ellipse(a,cx+14,cy+4,26,7,[40,30,74],.9); }
      // sol herbeux
      for(let y=52;y<64;y++) for(let x=0;x<256;x++){ const i=(y*256+x)*3, k=(y-52)/12; a[i]=22+12*k; a[i+1]=52+26*k; a[i+2]=50+8*k; }
      for(let x=0;x<256;x+=3){ const h=2+rnd(x,9)*3; line(a,x,53,x+(rnd(x,8)-.5)*2,53-h,1,[40,92,66],.9); }
    });
    P('pikachu','Pikachu','ÉCLAIR',
      "Pikachu bondit sous l'orage, ses joues crépitent et un éclair zigzague d'un bord à l'autre de la dalle avant le cri « PIKA ! ».",
      'Saut avec écrasement, éclair pleine largeur, étincelles aux joues, pluie',C,
      [['#ffd628','Jaune Pikachu'],['#ec3428','Joues rouges'],['#7a4618','Marron'],['#3a2e6a','Nuit d\'orage']],
      function(b,t){
        const p=t%C;
        b.set(bgP);
        // pluie en boucle exacte
        for(let i=0;i<46;i++){ const f=ph(p,C,3+(i%3),i,46), x=rnd(i,1)*270-8-f*10, y=f*76-8;
          line(b,x,y,x-2,y+6,1,[150,170,230],.28,true); }
        // temps du saut
        const cr=fenetre(p,1.8,2.7,.42), ld=fenetre(p,3.8,4.5,.3);
        const q=(p-2.7)/1.1, h=q>=0&&q<=1?hop(q):0;
        const sq=cr*.9+ld*.8, sy=(1-.1*sq+.07*h)*.93, sx=(1+.07*sq-.03*h)*.93;
        const X=150, Yg=58-h*2;
        // eclair pleine largeur, derriere le personnage
        const bt=p>=3.3&&p<4.3, fl=bt?(rnd(Math.floor(p*14),7)>.25?1:.35)*fenetre(p,3.3,4.3,.15):0;
        if(fl>0){ const pts=zig(-6,26,262,32,26,9,5+Math.floor(p*9)%3*0);
          bolt(b,pts,2.4,[255,226,90],fl);
          const pb=zig(pts[34],pts[35],pts[34]+20,60,7,6,11); bolt(b,pb,1.4,[255,226,90],fl*.8);
          const pc=zig(pts[28],pts[29],pts[28]-30,2,7,6,13); bolt(b,pc,1.4,[255,226,90],fl*.8);
          for(let i=0;i<b.length;i+=3){ b[i]+=22*fl; b[i+1]+=16*fl; b[i+2]+=34*fl; } }
        // ombre
        shadow(b,X,59,(19-h*3)*sx/.93,3.2,.45-h*.15);
        const L=(x,y)=>[X+x*sx, Yg+y*sy], R=(sx+sy)/2;
        // queue
        { const tp=tf(TAIL,X,Yg,sx,sy); const ts=Math.sin((p/C)*TAU*2)*.8;
          for(let i=0;i<tp.length;i+=2) tp[i]+= i>1?ts*(i/4):0;
          polyline(b,tp,8.4*R,OUT); polyline(b,tp,6*R,[255,214,40]);
          polyline(b,tp.slice(0,4),6*R,BR); polyline(b,[tp[4],tp[5],tp[6],tp[7]],2.4*R,[255,243,140],.7);
          polyline(b,[tp[0],tp[1],tp[2],tp[3]],2*R,[90,50,16],.7); }
        // pieds
        for(const sg of [-1,1]){ const f=L(sg*6.5,-1.6); E(b,f[0],f[1],5*sx,2.8*sy,[[248,200,60],[226,160,34],[160,100,20]]); }
        // oreilles (derriere la tete)
        const earA=Math.sin(p/C*TAU*2)*.04+(p>2.6&&p<3.9?-.12:0);
        for(const sg of [-1,1]){
          const pt=EAR.flatMap(q=>[q[0]*sg,q[1]]), tip=EARTIP.flatMap(q=>[q[0]*sg,q[1]]);
          const bx=sg*5, by=-38;
          const T2=a=>{ const o=[]; for(let i=0;i<a.length;i+=2){ const x=a[i]-bx, y=a[i+1]-by, c=Math.cos(earA*sg), s=Math.sin(earA*sg);
            o.push(X+(bx+x*c-y*s)*sx, Yg+(by+x*s+y*c)*sy); } return o; };
          PG(b,T2(pt),(px,py)=>mix(Y,YL,clamp((X+sg*8*sx-px)*sg*-.07+.3,0,1)*.6));
          poly(b,T2(tip),[28,22,30]); polyline(b,T2(pt).concat(T2(pt).slice(0,2)),1.3,OUT);
        }
        // corps
        const bc=L(0,-11); E(b,bc[0],bc[1],10.5*sx,11*sy,PY);
        const bly=L(0,-9); ellipse(b,bly[0],bly[1],6*sx,7*sy,[255,236,140],.55);
        // bras
        for(const sg of [-1,1]){ const s0=L(sg*8.6,-16), s1=L(sg*13+sg*(h>0?2:0),-10-(h>0?5:0)); CP(b,s0[0],s0[1],s1[0],s1[1],3.6*R,PY); }
        // tete
        const hc=L(0,-30), hr=16*sx, hv=12.2*sy; E(b,hc[0],hc[1],hr,hv,PY);
        hl(b,hc[0]-5*sx,hc[1]-7*sy,6*sx,2.4*sy,.38);
        // joues
        for(const sg of [-1,1]){ const c=L(sg*11.2,-26); E(b,c[0],c[1],3.8*sx,3.6*sy,[[255,120,100],RED,[170,28,34]]); hl(b,c[0]-1,c[1]-1.2,1.2,.8,.4); }
        // yeux
        const bl=blinkAt(p,[.9,3.6,6.1,7.4]);
        for(const sg of [-1,1]){ const e=L(sg*7.2,-31.5); eye(b,e[0],e[1],2.9*R,bl,sg*.2,.1); }
        // museau et bouche
        const n=L(0,-28.4); ellipse(b,n[0],n[1],1.2,.8,[60,30,20]);
        const op=h>0.05||(p>3.8&&p<4.6)?1:0;
        const m0=L(-3.6,-26.2), m1=L(0,-25.2), m2=L(3.6,-26.2);
        if(op){ const mo=L(0,-24.4); ellipse(b,mo[0],mo[1],3.6*sx,2.8*sy,[120,24,36]); ellipse(b,mo[0],mo[1]+1.2,2*sx,1.2,[230,90,100]); }
        else polyline(b,[m0[0],m0[1],L(-1.8,-24.6)[0],L(-1.8,-24.6)[1],m1[0],m1[1],L(1.8,-24.6)[0],L(1.8,-24.6)[1],m2[0],m2[1]],1,OUT);
        // etincelles aux joues
        const sp=p>3.0&&p<4.6?fenetre(p,3.0,4.6,.3):0;
        if(sp>0) for(const sg of [-1,1]) for(let k=0;k<3;k++){ const c=L(sg*11.2,-26), sd=Math.floor(p*12)*3+k;
          const an=(rnd(sd,1)-.5)*2.4+(sg>0?0:Math.PI), r=7+rnd(sd,2)*8;
          const z=zig(c[0],c[1],c[0]+Math.cos(an)*r,c[1]+Math.sin(an)*r*.8,4,2.4,sd);
          polyline(b,z,1.1,[255,240,130],sp,true); }
        // PIKA ! en bulle d'etoile
        const tq=fenetre(p,3.6,6.4,.5);
        if(tq>0){ const s=easeOut(tq)*(1+.06*Math.sin(p*TAU*2)), cx=216, cy=30, T='PIKA !';
          const pts=BURST.map((v,i)=>i%2?cy+v*22*s:cx+v*37*s);
          poly(b,pts,[255,214,40],.96*tq); polyline(b,pts.concat(pts[0],pts[1]),1.3,[22,14,30],tq);
          const z=11, w=titleW(T,z); vtext(b,T,cx-w/2,cy-z/2,z,[60,34,14],{th:z*.22,a:tq}); }
        // nom
        title(b,"PIKACHU",10,44,13,[255,226,70],[255,200,40]);
        bloom(b,.25,2,175);
      });
  }

  /* ═══ POKÉ BALL ═════════════════════════════════════════════════════ */
  {
    const C=10;
    const ball=(b,cx,cy,r,rot,btn)=>{
      const c=Math.cos(-rot), s=Math.sin(-rot);
      disc(b,cx,cy,r+1,OUT);
      disc(b,cx,cy,r,(x,y)=>{
        const dx=x-cx, dy=y-cy, v=dx*s+dy*c, d=Math.hypot(dx,dy);
        const sh=clamp(.5-(dx*.5+dy*.7)/(r*1.7),0,1);
        const top=v<0, A=top?[255,120,100]:[255,255,255], B=top?[226,38,40]:[236,236,244], D=top?[124,14,34]:[142,142,172];
        let col=sh>.5?mix(B,A,(sh-.5)*2):mix(D,B,sh*2);
        col=mix(col,OUT,clamp(r*.12+.5-Math.abs(v),0,1));
        col=mix(col,OUT,clamp(r*.32+.5-d,0,1));
        return mix(col,btn,clamp(r*.2+.5-d,0,1)); });
      hl(b,cx-r*.45,cy-r*.52,r*.3,r*.14,.5); };
    const bgB=skyBg('pball',[66,140,226],[168,214,244],a=>{
      for(let c=0;c<8;c++){ const cx=c*36+rnd(c,1)*12, cy=8+rnd(c,2)*14;
        ellipse(a,cx,cy,22,5,[236,246,255],.8); ellipse(a,cx+10,cy-3,14,5,[246,252,255],.8); ellipse(a,cx-12,cy+2,12,4,[220,236,252],.8); }
      for(let x=0;x<256;x++){ const h=42+6*Math.sin(x*.035)+3*Math.sin(x*.11+2); for(let y=Math.floor(h);y<64;y++){ const i=(y*256+x)*3; a[i]=70;a[i+1]=140;a[i+2]=120; } }
      for(let k=0;k<26;k++){ const x=k*10+rnd(k,3)*6; disc(a,x,44+rnd(k,4)*3,5+rnd(k,5)*3,[40,110,80]); }
      for(let y=50;y<64;y++) for(let x=0;x<256;x++){ const i=(y*256+x)*3, k=(y-50)/14; a[i]=72-26*k; a[i+1]=168-60*k; a[i+2]=72-20*k; }
      for(let x=0;x<256;x+=3) line(a,x,51,x+(rnd(x,8)-.5)*2,49-rnd(x,9)*2,1,[100,190,90],.9);
    });
    P('pokeball','Capture Poké Ball','CAPTURE',
      "La Poké Ball est lancée en arc, s'ouvre dans un éclair rouge, tombe et tremble trois fois avant le « clic » et une pluie d'étoiles : CAPTURÉ !",
      'Lancer en arc, flash rouge, trois secousses, clic, étoiles',C,
      [['#e22628','Rouge Poké Ball'],['#ececf4','Blanc'],['#ffd23c','Étoiles'],['#4290e2','Ciel']],
      function(b,t){
        const p=t%C, R=19, GY=58-R;
        b.set(bgB);
        let x=118, y=GY, rot=0, sc=1, btn=[250,250,255];
        if(p<1.8){ const e=p/1.8; x=lerp(-26,118,e); y=lerp(56,24,e)-10*Math.sin(Math.PI*e); rot=p*TAU*1.6; }
        else if(p<2.7){ y=24; }
        else if(p<3.5){ const q=(p-2.7)/.8; y=lerp(24,GY,easeIn(q)); }
        else if(p<3.9){ const q=(p-3.5)/.4; y=GY-8*Math.sin(Math.PI*q)*(1-q*.4); }
        else y=GY;
        for(let k=0;k<3;k++){ const w0=4.2+k*1.3, q=(p-w0)/1.1; if(q>0&&q<1){ rot=.5*Math.sin(q*TAU)*(1-.15*k)*Math.sin(Math.PI*q)*1.4; x=118+rot*8; } }
        const clic=p>7.0; if(p>=7.0&&p<7.5){ btn=[255,60,60]; } else if(p>=7.5&&p<8.2) btn=(Math.floor(p*6)%2)?[255,60,60]:[250,250,255];
        if(p>9.3){ sc=1-(p-9.3)/.7; }
        // flash rouge a l'ouverture
        const fo=fenetre(p,1.8,2.9,.3);
        if(fo>0){ const rx=118, ry=24;
          for(let i=0;i<14;i++){ const an=i/14*TAU+p*.8, l=(24+10*(i%3))*easeOut(fo); line(b,rx+Math.cos(an)*14,ry+Math.sin(an)*14,rx+Math.cos(an)*(14+l),ry+Math.sin(an)*(14+l),2,[255,70,60],.55*fo,true); }
          glow(b,rx,ry,30,[255,40,30],.9*fo);
          // energie aspiree dans la balle
          if(p>2.0&&p<2.8) for(let i=0;i<10;i++){ const f=ph(p,C,10,i,10), sx=lerp(190,118,f), sy=lerp(12,24,f)+Math.sin(f*8+i)*5; dot(b,sx,sy,2.2*(1-f*.4),[255,110,90],.85,true); glow(b,sx,sy,4,[255,60,40],.5); } }
        if(sc>0){
          shadow(b,x,59,R*.9*sc*(1-.25*clamp((GY-y)/40,0,1)),3.4,.4);
          if(clic&&p<9.3) glow(b,x,y,24,[255,220,80],.25*fenetre(p,7.0,9.3,.5));
          ball(b,x,y,R*sc,rot,btn); }
        // clic + etoiles
        if(p>=7.0&&p<9.6){ const e=(p-7.0)/2.6;
          ring(b,118,GY,R+4+easeOut(e)*30,1.2,[255,230,120],.7*(1-e),true);
          for(let i=0;i<9;i++){ const an=-Math.PI+(i+.5)/9*Math.PI*.95-.02, d=24+easeOut(clamp(e*1.6,0,1))*(14+(i%3)*6), a2=Math.sin(Math.PI*clamp(e*1.2,0,1))*(.6+.4*Math.sin(p*TAU*2+i));
            twinkle(b,118+Math.cos(an)*d,GY+Math.sin(an)*d,2.5+(i%3),[255,230,110],a2); }
          const tq=fenetre(p,7.1,9.5,.4); const T='CAPTURÉ !', z=9, w=titleW(T,z);
          if(tq>0){ const yy=46+(1-easeOut(tq))*6; vtext(b,T,8+1,yy+1,z,[0,0,0],{th:z*.2,a:.5*tq}); vtext(b,T,8,yy,z,[255,224,80],{th:z*.2,a:tq,x1:8+w+2}); } }
        const T2='POKÉ BALL', z2=11; title(b,T2,247-titleW(T2,z2),44,z2,[255,255,255],[255,90,80]);
        bloom(b,.2,2,190);
      });
  }

  /* ═══ BULBIZARRE ════════════════════════════════════════════════════ */
  {
    const C=10;
    const TE=[[140,226,196],[84,184,160],[40,110,112]], GR=[[170,236,110],[84,190,66],[30,110,50]], HD=[[150,232,206],[96,194,170],[48,124,122]];
    const DKT=[44,120,116];
    const bgBulb=skyBg('bulb',[16,40,38],[22,70,50],a=>{
      for(let k=0;k<9;k++){ const x=k*30+rnd(k,1)*14, w=7+rnd(k,2)*6; rect(a,x,0,w,52,[10,30,26],.95); rect(a,x+w-2,0,2,52,[18,48,38],.8); }
      for(let k=0;k<7;k++){ const x=k*42+rnd(k,3)*20; poly(a,[x,-2,x+40,-2,x+26,22,x+10,22],[40,100,60],.16); }
      for(let k=0;k<30;k++){ const x=rnd(k,4)*256, y=6+rnd(k,5)*30; ellipse(a,x,y,9+rnd(k,6)*10,4+rnd(k,7)*4,[26,86,48],.5); }
      for(let y=50;y<64;y++) for(let x=0;x<256;x++){ const i=(y*256+x)*3, k=(y-50)/14; a[i]=30-8*k; a[i+1]=84-20*k; a[i+2]=50-10*k; }
      for(let x=0;x<256;x+=2) line(a,x,51,x+(rnd(x,8)-.5)*3,48-rnd(x,9)*4,1,[60,140,70],.9);
      for(let k=0;k<5;k++){ const x=190+k*14+rnd(k,2)*6; rect(a,x,48,2,5,[236,226,200]); ellipse(a,x+1,48,5,3,[220,70,70]); dot(a,x-1,47,1,[255,255,255],.8); }
    });
    const vine=(b,x,y,a0,len,wave,pp,w)=>{ const pts=[x,y]; let a=a0, cx=x, cy=y;
      for(let i=1;i<=9;i++){ const t=i/9; a=a0+wave*Math.sin(pp-t*3.2)*t; cx+=Math.cos(a)*len/9; cy=Math.max(4,cy+Math.sin(a)*len/9); pts.push(cx,cy); }
      polyline(b,pts,w+2,OUT); polyline(b,pts,w,GR[1]); polyline(b,pts.slice(0,pts.length-2),w*.4,GR[0],.8);
      const ex=pts[pts.length-2], ey=pts[pts.length-1]; return [ex,ey,a]; };
    const leaf=(b,x,y,rot,s,a)=>{ const pts=tf([-6,0,-2,-3,3,-3,8,0,3,3,-2,3],x,y,s,s,rot); PG(b,pts,[130,222,90],a); line(b,x-5*s*Math.cos(rot),y-5*s*Math.sin(rot),x+6*s*Math.cos(rot),y+6*s*Math.sin(rot),.9,[40,120,50],a*.8); };
    P('bulbizarre','Bulbizarre','GRAINE',
      "Bulbizarre respire calmement, son bulbe se gonflant à chaque souffle, puis fouette l'air de ses lianes et lance des feuilles tranchantes à travers la forêt.",
      'Respiration du bulbe, lianes fouet, feuilles tranchantes, lucioles',C,
      [['#54b8a0','Corps bleu-vert'],['#54be42','Bulbe vert'],['#e22832','Yeux rouges'],['#162826','Forêt']],
      function(b,t){
        const p=t%C;
        b.set(bgBulb);
        for(let i=0;i<14;i++){ const f=ph(p,C,1,i,14), x=rnd(i,1)*256+Math.sin(f*TAU*2+i)*8, y=8+rnd(i,2)*40+Math.sin(f*TAU+i*2)*5;
          glow(b,x,y,3,[200,255,120],.35+.3*Math.sin(f*TAU*3+i)); }
        const bv=br(p,C,5), sx=1-.014*bv, sy=1+.026*bv, X=158, Yg=58;
        const L=(x,y)=>[X+x*sx, Yg+y*sy], R=(sx+sy)/2;
        // vagues de fouet
        const lash=easeInOut(fenetre(p,2.4,5.2,1.2));
        const wind=lash*1.1*Math.sin(clamp((p-3.0)/1.2,0,1)*Math.PI);
        shadow(b,X+2,59,30,3.6,.45);
        // lianes derriere
        const vb=L(-12,-39), vb2=L(6,-42);
        const v1=vine(b,vb[0],vb[1],Math.PI+.75-wind*1.1,32,.6+lash*.9,p/C*TAU*2,3);
        const v2=vine(b,vb2[0],vb2[1],-.85+wind*1.0,34,.6+lash*.9,p/C*TAU*2+1.3,3);
        leaf(b,v1[0],v1[1],v1[2]+Math.PI,.9,1); leaf(b,v2[0],v2[1],v2[2],.9,1);
        // pattes lointaines
        for(const lx of [-8,18]){ const c=L(lx,-6); E(b,c[0],c[1],5.8*sx,7*sy,[[96,196,170],[56,140,128],[34,92,96]]); }
        // corps
        const bc=L(-2,-24); E(b,bc[0],bc[1],24*sx,13*sy,TE);
        for(const q of [[-14,-26,4.6,3.2],[4,-17,4,2.8],[-4,-31,3.4,2.4],[-20,-19,3,2.2],[9,-28,3,2.2]]){ const c=L(q[0],q[1]); ellipse(b,c[0],c[1],q[2]*sx,q[3]*sy,DKT,.85); }
        // pattes proches
        for(const lx of [-17,10]){ const c=L(lx,-6); E(b,c[0],c[1],6.2*sx,7.4*sy,TE); for(let k=-1;k<=1;k++) dot(b,c[0]+k*2.4,c[1]+6.6*sy,.9,[250,250,240]); }
        // bulbe
        const bb=L(-5,-38), bs=1+.045*bv, bw=14*bs*sx, bh=12.4*bs*sy;
        const tip=L(-5,-53-1.4*bv);
        poly(b,[tip[0],tip[1],bb[0]+bw*.55,bb[1]-bh*.7,bb[0]-bw*.55,bb[1]-bh*.7],(x,y)=>mix(GR[1],GR[0],clamp((bb[0]-x)*.03+.4,0,1)));
        E(b,bb[0],bb[1],bw,bh,GR);
        poly(b,[tip[0],tip[1],bb[0]+bw*.6,bb[1]-bh*.65,bb[0]-bw*.6,bb[1]-bh*.65],(x,y)=>mix(GR[1],GR[0],clamp((bb[0]-x)*.03+.45,0,1)));
        polyline(b,[tip[0],tip[1],bb[0]+bw*.5,bb[1]-bh*.8],1.2,OUT); polyline(b,[tip[0],tip[1],bb[0]-bw*.5,bb[1]-bh*.8],1.2,OUT);
        polyline(b,[tip[0],tip[1]+3,bb[0]+2,bb[1]-bh*.2,bb[0]+1,bb[1]+bh*.8],1,GR[2],.8);
        polyline(b,[tip[0],tip[1]+3,bb[0]-bw*.55,bb[1]-bh*.1,bb[0]-bw*.5,bb[1]+bh*.6],1,GR[2],.8);
        hl(b,bb[0]-bw*.4,bb[1]-bh*.2,bw*.22,bh*.38,.35);
        // tete
        const hc=L(24,-26);
        for(const q of [[[14,-34],[15,-44],[21,-36]],[[26,-36],[31,-43],[33,-33]]]){ PG(b,q.flatMap(v=>L(v[0],v[1])),[84,184,160]); }
        E(b,hc[0],hc[1],14*sx,11.6*sy,HD);
        const sn=L(35,-22); E(b,sn[0],sn[1],6*sx,5.2*sy,HD);
        const bl=blinkAt(p,[1.4,4.7,8.2]);
        const e1=L(17,-29), e2=L(28,-29), look=Math.sin(p/C*TAU)*.5;
        eye(b,e1[0],e1[1],3.1*R,bl,look,0,[226,40,50],[255,232,226]); eye(b,e2[0],e2[1],3.6*R,bl,look,0,[226,40,50],[255,232,226]);
        const m0=L(30,-19), m1=L(39,-20);
        polyline(b,[m0[0],m0[1],L(34,-17.4)[0],L(34,-17.4)[1],m1[0],m1[1]],1.1,OUT);
        poly(b,[...L(36,-18),...L(37.6,-18.4),...L(36.8,-15.8)],[255,255,248]);
        // feuilles tranchantes
        const lf=fenetre(p,5.6,9.4,.4);
        if(lf>0) for(let i=0;i<4;i++){ const f=ph(p,C,1.5,i,4), px=lerp(X+4,X+150,f), py=Yg-52+Math.sin(f*Math.PI)*-4+(i-1.5)*6*f+Math.sin(f*10+i)*1.2;
          line(b,px-14,py,px,py,1.6,[150,240,110],.35*lf,true); glow(b,px,py,6,[140,255,100],.3*lf); leaf(b,px,py,f*14+i,1.1,lf); }
        title(b,'BULBIZARRE',8,45,11,[160,244,110],[90,230,100]);
        bloom(b,.18,2,190);
      });
  }

  /* ═══ SALAMÈCHE ═════════════════════════════════════════════════════ */
  {
    const C=8;
    const OR=[[255,190,110],[240,126,48],[168,64,28]], CR=[[255,240,190],[246,206,130],[200,150,80]];
    const bgS=skyBg('sala',[24,14,30],[58,26,28],a=>{
      for(let k=0;k<14;k++){ const x=k*20+rnd(k,1)*10, h=6+rnd(k,2)*16; poly(a,[x-7,-1,x+7,-1,x+rnd(k,3)*4,h],[12,8,18]); }
      for(let x=0;x<256;x++){ const h=44+5*Math.sin(x*.05)+3*Math.sin(x*.17+1); for(let y=Math.floor(h);y<64;y++){ const i=(y*256+x)*3, k=(y-h)/20; a[i]=30+10*k; a[i+1]=18+4*k; a[i+2]=24; } }
      for(let k=0;k<12;k++){ const x=rnd(k,5)*256; ellipse(a,x,56+rnd(k,6)*5,9+rnd(k,7)*8,4,[44,26,30],.9); ellipse(a,x-2,55+rnd(k,6)*5,6,2,[70,40,40],.7); }
      for(let k=0;k<6;k++){ const x=196+k*9; ellipse(a,x,58,10,3,[255,110,30],.25+rnd(k,1)*.2); }
      for(let i=0;i<30;i++) setPx(a,rnd(i,1)*256,rnd(i,2)*30,255,220,200,.15+rnd(i,3)*.35);
    });
    const tear=[0,-1,.45,-.45,.9,.05,.75,.55,0,.95,-.75,.55,-.9,.05,-.45,-.45];
    const flame=(b,x,y,s,p)=>{
      const ft=(n,ph0)=>Math.sin((p/C*n+ph0)*TAU);
      const h=15*s*(1+.12*ft(24,0)+.08*ft(40,.3)), w=6.4*s*(1+.1*ft(32,.5)), sw=3*s*ft(16,.2)+1.5*s*ft(40,.7);
      glow(b,x,y-h*.4,16*s,[255,110,20],.55);
      const L=(k)=>{ const r=tear.slice(); for(let i=0;i<r.length;i+=2){ r[i]=x+r[i]*w*k+(r[i+1]<0?sw*(-r[i+1])*k:0); r[i+1]=y+(r[i+1]<0?r[i+1]*h*k:r[i+1]*w*k)-w*.2; } return r; };
      poly(b,L(1),[236,70,20]); poly(b,L(.76),[255,150,30]); poly(b,L(.5),[255,220,100]); poly(b,L(.26),[255,252,210]); };
    P('salameche','Salamèche','FLAMME',
      "Salamèche, assis dans sa grotte, garde la flamme de sa queue bien vivante : elle danse, jette des flammèches et des braises dans la nuit.",
      'Flamme vivante, flammèches, braises montantes, lueur sur le corps',C,
      [['#f07e30','Orange'],['#f6ce82','Ventre crème'],['#ffdc64','Flamme'],['#3a1a1c','Grotte']],
      function(b,t){
        const p=t%C, bv=br(p,C,6), sx=1-.012*bv, sy=1+.024*bv, X=134, Yg=58;
        b.set(bgS);
        const L=(x,y)=>[X+x*sx, Yg+y*sy], R=(sx+sy)/2;
        const fp=L(41,-26), sway=Math.sin(p/C*TAU*2)*.6;
        glow(b,fp[0],fp[1]-4,46,[255,100,20],.2);
        shadow(b,X+6,59,22,3.2,.5);
        // queue
        const tl=[L(8,-9),L(22,-4),L(35,-10),L(38,-20)].flatMap(v=>[v[0],v[1]]);
        polyline(b,tl,8.6*R,OUT); polyline(b,tl,6.4*R,OR[1]); polyline(b,tl,2.2*R,OR[0],.8);
        for(let k=0;k<3;k++) line(b,tl[0],tl[1],tl[0],tl[1],1,OR[2]);
        // jambes
        for(const sg of [-1,1]){ const f=L(sg*7.4,-4); E(b,f[0],f[1],6*sx,4.4*sy,OR); for(let k=-1;k<=1;k++) dot(b,f[0]+k*2.4,f[1]+3.6*sy,.9,[250,250,240]); }
        // corps
        const bc=L(0,-18); E(b,bc[0],bc[1],11.6*sx,13*sy,OR);
        const bl=L(0,-16); ellipse(b,bl[0],bl[1],7.4*sx,10.2*sy,CR[1]); ellipse(b,bl[0]-1.6,bl[1]-2,3.4*sx,5*sy,CR[0],.6);
        for(let k=0;k<4;k++){ const yy=L(0,-23+k*4.8); line(b,yy[0]-5*sx,yy[1],yy[0]+5*sx,yy[1],.9,CR[2],.55); }
        // bras
        for(const sg of [-1,1]){ const s0=L(sg*10,-23), s1=L(sg*15.4,-14); CP(b,s0[0],s0[1],s1[0],s1[1],4*R,OR); dot(b,s1[0],s1[1]+.4,1,[250,250,240]); }
        // tete
        const hc=L(0,-34); E(b,hc[0],hc[1],14.4*sx,12.2*sy,OR);
        hl(b,hc[0]-6*sx,hc[1]-7*sy,5*sx,2*sy,.35);
        const mz=L(0,-29.5); ellipse(b,mz[0],mz[1],8*sx,5*sy,OR[0],.4);
        const blk=blinkAt(p,[1.1,3.9,6.3]);
        for(const sg of [-1,1]){ const e=L(sg*6.8,-36); eye(b,e[0],e[1],3.8*R,blk,sg*.15,.1,[28,56,128]); }
        dot(b,mz[0]-2.2,mz[1]-.8,.8,OR[2]); dot(b,mz[0]+2.2,mz[1]-.8,.8,OR[2]);
        polyline(b,[...L(-5,-28.6),...L(-2,-26.6),...L(2,-26.6),...L(5,-28.6)],1.1,OUT);
        // flamme
        flame(b,fp[0]+sway,fp[1],1.15*R,p);
        // flammeches et braises
        for(let i=0;i<22;i++){ const f=ph(p,C,2+(i%3),i,22), x=fp[0]+sway+Math.sin(f*TAU*2+i*1.7)*(4+f*8)+(rnd(i,1)-.3)*8*f, y=fp[1]-6-f*(34+rnd(i,2)*16), a=Math.sin(Math.PI*f)*.9, r=1.6*(1-f*.6);
          dot(b,x,y,r,mix([255,210,90],[255,70,20],f),a,true); }
        for(let i=0;i<10;i++){ const f=ph(p,C,1,i,10), x=170+rnd(i,3)*86+Math.sin(f*TAU+i)*5, y=60-f*58; dot(b,x,y,1,[255,120,40],Math.sin(Math.PI*f)*.55,true); }
        glow(b,fp[0],fp[1]-4,28,[255,120,30],.18+.05*Math.sin(p/C*TAU*12));
        title(b,'SALAMÈCHE',8,45,11,[255,176,70],[255,110,30]);
        bloom(b,.28,2,170);
      });
  }

  /* ═══ CARAPUCE ══════════════════════════════════════════════════════ */
  {
    const C=10;
    const BL=[[160,222,250],[88,176,226],[44,106,176]], SH=[[222,158,84],[168,98,44],[104,56,30]], PL=[[255,244,180],[246,218,130],[200,160,80]];
    const bgC=skyBg('cara',[72,136,214],[170,218,246],a=>{
      disc(a,214,14,9,[255,244,190],.9); glow(a,214,14,16,[255,240,180],.5);
      for(let c=0;c<6;c++){ const cx=c*48+rnd(c,1)*20, cy=8+rnd(c,2)*14; ellipse(a,cx,cy,22,4.6,[240,248,255],.85); ellipse(a,cx+9,cy-3,13,4.4,[250,254,255],.85); }
      for(let x=0;x<256;x++){ const h=34+4*Math.sin(x*.04)+2*Math.sin(x*.15); for(let y=Math.floor(h);y<46;y++){ const i=(y*256+x)*3; a[i]=70;a[i+1]=150;a[i+2]=140; } }
      for(let y=44;y<54;y++) for(let x=0;x<256;x++){ const i=(y*256+x)*3, k=(y-44)/10; a[i]=40+30*k; a[i+1]=120+20*k; a[i+2]=200-20*k; }
      for(let y=53;y<64;y++) for(let x=0;x<256;x++){ const i=(y*256+x)*3, k=(y-53)/11; a[i]=226-50*k; a[i+1]=198-50*k; a[i+2]=140-40*k; }
      for(let k=0;k<30;k++) dot(a,rnd(k,1)*256,54+rnd(k,2)*9,1,[190,160,110],.5);
    });
    P('carapuce','Carapuce','HYDRO',
      "Carapuce tire un jet d'eau en arc au-dessus du lac, puis se réfugie dans sa carapace et tourne sur lui-même avant de ressortir.",
      'Pistolet à eau, rétraction, toupie de carapace, scintillement du lac',C,
      [['#58b0e2','Peau bleue'],['#a8622c','Carapace'],['#f6da82','Ventre crème'],['#48a0dc','Lac']],
      function(b,t){
        const p=t%C, X=150, Yg=58;
        b.set(bgC);
        for(let i=0;i<12;i++){ const f=ph(p,C,1,i,12), x=rnd(i,1)*256, y=45+rnd(i,2)*7; line(b,x,y,x+6+rnd(i,3)*6,y,1,[220,244,255],.35*Math.sin(Math.PI*f),true); }
        const bv=br(p,C,5);
        const rt=p<5.2?0:p<5.9?easeInOut((p-5.2)/.7):p<8.3?1:p<9.0?1-easeInOut((p-8.3)/.7):0;
        const hide=smooth(.3,.8,rt), spinning=p>=5.9&&p<8.3;
        const sx=1-.012*bv-.1*rt, sy=1+.024*bv-.42*rt;
        const L=(x,y)=>[X+x*sx, Yg+y*sy], R=(sx+sy)/2;
        const shoot=fenetre(p,1.4,4.4,.5);
        shadow(b,X,59,(21-3*rt)+rt*0,3.4,.45);
        if(hide<.98){ const A=1-hide;
          // queue enroulee
          const tc=L(14,-9); polyline(b,[...L(8,-8),...L(15,-6),...L(22,-12),...L(19,-19),...L(14,-17)],6.6*R,OUT,A); polyline(b,[...L(8,-8),...L(15,-6),...L(22,-12),...L(19,-19),...L(14,-17)],4.6*R,BL[1],A);
          // carapace visible derriere les epaules
          const sc=L(0,-20); E(b,sc[0],sc[1],17*sx,14*sy,SH,A);
          // jambes
          for(const sg of [-1,1]){ const f=L(sg*8,-4); E(b,f[0],f[1],6.2*sx,4.6*sy,BL,A); for(let k=-1;k<=1;k++) dot(b,f[0]+k*2.4,f[1]+3.8*sy,.9,[250,250,240],A); }
          const bc=L(0,-18); E(b,bc[0],bc[1],12*sx,13*sy,BL,A);
          const pl=L(0,-17); E(b,pl[0],pl[1],8.8*sx,10.6*sy,PL,A);
          for(let k=0;k<3;k++){ const yy=L(0,-22+k*5); line(b,yy[0]-8*sx,yy[1],yy[0]+8*sx,yy[1],.9,PL[2],.6*A); }
          line(b,pl[0],pl[1]-10*sy,pl[0],pl[1]+10*sy,.9,PL[2],.5*A);
          for(const sg of [-1,1]){ const s0=L(sg*11,-22), s1=L(sg*15.4+(shoot>0?sg*1:0),-14); CP(b,s0[0],s0[1],s1[0],s1[1],4.2*R,BL,A); }
          const hx=shoot*3, hc=L(hx,-36);
          E(b,hc[0],hc[1],13.4*sx,11.8*sy,BL,A); hl(b,hc[0]-5*sx,hc[1]-6*sy,5*sx,2*sy,.38*A);
          const blk=blinkAt(p,[1.0,4.9,9.4]);
          for(const sg of [-1,1]){ const e=L(sg*6.2+hx*1.4,-37.5); eye(b,e[0],e[1],3.5*R,blk,shoot*.9+sg*.1,.1,[110,56,28]); }
          if(shoot>0){ const mo=L(hx+7,-30); ellipse(b,mo[0],mo[1],4.2*sx,3.4*sy,[130,24,40],A); ellipse(b,mo[0],mo[1]+1.2,2.4,1.4,[236,96,110],A); }
          else polyline(b,[...L(-5,-31),...L(-2,-29.2),...L(2,-29.2),...L(5,-31)],1.1,OUT,A);
          const nz=L(hx,-33.6); dot(b,nz[0]-1.6,nz[1],.7,BL[2],A); dot(b,nz[0]+1.6,nz[1],.7,BL[2],A);
        }
        if(hide>.02){
          // toupie : motif de plaques qui tourne
          const cy=Yg-16-(spinning?Math.abs(Math.sin(p/C*TAU*6))*2.4:0), rx=19, ry=16, spin=spinning?(p-5.9)*9:0, cx=X;
          ellipse(b,cx,cy,rx+1,ry+1,OUT,hide);
          ellipse(b,cx,cy,rx,ry,(x,y)=>{
            const u=clamp((x-cx)/rx,-1,1), v=clamp((y-cy)/ry,-1,1);
            const lon=Math.asin(clamp(u/Math.sqrt(Math.max(.0001,1-v*v)),-1,1))+spin;
            let c=volc(cx,cy,rx,ry,SH)(x,y);
            const k=Math.max(clamp(1-Math.abs(Math.sin(lon*3))*5,0,1), clamp(1-Math.abs(Math.abs(v)-.52)*9,0,1))*.8;
            c=mix(c,[92,48,26],k);
            const rim=smooth(.72,1,Math.hypot(u,v)); return mix(c,PL[1],rim*.85); },hide);
          hl(b,cx-6,cy-9,6,2,.35*hide);
          if(spinning) for(let i=0;i<16;i++){ const f=ph(p,C,6,i,16), sg=i%2?1:-1, x=cx+sg*(rx+f*22), y=cy+2+f*f*26-f*6;
            dot(b,x,y,1.8*(1-f*.5),[190,232,255],.8*(1-f),true); } }
        // pistolet a eau
        if(shoot>0&&hide<.5){ const hx=shoot*3, s0=[X+7+hx, Yg-31], L2=170, pts=[];
          let ul=1; for(let k=0;k<=40;k++){ const u=k/40, y=s0[1]+L2*(-.1*u+.36*u*u)*.55; if(y>=56){ ul=u; break; } }
          const um=ul*easeOut(clamp(shoot*1.4,0,1)), n=18;
          for(let k=0;k<=n;k++){ const u=um*k/n; pts.push(s0[0]+u*L2, s0[1]+L2*(-.1*u+.36*u*u)*.55); }
          polyline(b,pts,8,[20,80,200],.4*shoot); polyline(b,pts,5.6,[40,140,240],shoot); polyline(b,pts,1.8,[230,248,255],.9*shoot);
          for(let i=0;i<26;i++){ const f=ph(p,C,9,i,26)*um, x=s0[0]+f*L2+Math.sin(i*5)*1.4, y=s0[1]+L2*(-.1*f+.36*f*f)*.55+Math.cos(i*3)*1.6; dot(b,x,y,1,[255,255,255],.85*shoot); }
          const ex=pts[pts.length-2], ey=Math.min(pts[pts.length-1],57);
          if(um>ul*.85) for(let i=0;i<10;i++){ const f=ph(p,C,3,i,10), a=i/10*Math.PI; dot(b,ex+Math.cos(a+Math.PI)*f*10,ey-Math.sin(a)*f*9,1.3*(1-f),[210,240,255],.8*(1-f)*shoot,true); } }
        title(b,'CARAPUCE',8,45,11,[255,255,255],[20,60,140]);
        bloom(b,.15,2,210);
      });
  }

  /* ═══ ÉVOLI ═════════════════════════════════════════════════════════ */
  {
    const C=12, XC=104;
    const BRN=[[226,166,96],[190,126,66],[120,74,38]], CRM=[[255,246,214],[244,222,170],[200,170,120]];
    const TYPES=[
      {c:[70,150,255]},{c:[255,224,40]},{c:[255,110,34]},{c:[190,90,240]},{c:[70,60,110],ring:[255,214,50]},{c:[90,200,70]},{c:[120,226,250]},{c:[255,140,200]}];
    const bgE=skyBg('evoli',[14,16,44],[36,26,70],a=>{
      for(let i=0;i<50;i++) setPx(a,rnd(i,1)*256,12+rnd(i,2)*40,220,220,255,.15+rnd(i,3)*.4);
      for(let y=52;y<64;y++) for(let x=0;x<256;x++){ const i=(y*256+x)*3, k=(y-52)/12; a[i]=30+22*k; a[i+1]=26+18*k; a[i+2]=62+20*k; }
      line(a,0,52,256,52,1,[120,100,190],.6);
      for(let k=0;k<8;k++) rect(a,16+k*32-8,52,.8,12,[20,16,46],.7);
    });
    // silhouette d'evolution : corps commun (de profil, regarde a gauche) + attribut
    // silhouette d'evolution (de profil, regarde a gauche) : corps fin commun + attributs propres a chaque type
    const SEC=[[170,215,255],[255,250,200],[255,236,190],[255,130,160],[255,214,50],[170,240,110],[225,250,255],[255,200,230]];
    const evo=(b,X,Y,s,col,k,t,p)=>{
      const lt=mix(col,[255,255,255],.45), pal=[lt,col,scale(col,.5)], sec=SEC[t], rim=mix(col,[255,255,255],.55);
      const Pt=(x,y)=>[X+x*s,Y+y*s], sw=Math.sin(p/C*TAU*8)*1.4;
      glow(b,X,Y-24*s,26*s,col,.5*k);
      const FP=(pts,c2)=>{ const q=tf(pts,X,Y,s,s); poly(b,q,c2,k); polyline(b,q.concat(q[0],q[1]),1,rim,.85*k); };
      const BL=(cx,cy,rx,ry)=>{ const c=Pt(cx,cy); ellipse(b,c[0],c[1],(rx+.9)*s,(ry+.9)*s,rim,.9*k); ellipse(b,c[0],c[1],rx*s,ry*s,volc(c[0],c[1],rx*s,ry*s,pal),k); };
      const LG=(x0,y0,x1,y1)=>{ const a=Pt(x0,y0), c=Pt(x1,y1); line(b,a[0],a[1],c[0],c[1],4.6*s,rim,.9*k); line(b,a[0],a[1],c[0],c[1],3.4*s,col,k); };
      const RG=(x,y,r)=>{ const c=Pt(x,y); ring(b,c[0],c[1],r*s,.9,sec,k,true); };
      switch(t){
        case 0: FP([16,-19,26,-23,33,-33,38,-27,36,-21,41,-15,33,-11,22,-12],sec); break;
        case 1: FP([16,-20,27,-24,24,-29,39,-41,30,-31,33,-26,18,-16],col); break;
        case 2: FP([14,-19,24,-26,34,-31+sw*.5,41,-24,39,-14,30,-8,18,-10],col); FP([34,-31+sw*.5,41,-24,39,-14,33,-17,35,-24],sec); break;
        case 3: FP([16,-20,28,-23,31,-41,27,-27,37,-33,36,-18,22,-14],col); break;
        case 4: FP([16,-20,28,-25,37,-19,31,-10,20,-12],col); RG(30,-18,2.4); break;
        case 5: FP([16,-20,27,-30,39,-28,31,-19,22,-13],sec); break;
        case 6: FP([16,-20,26,-26,32,-36,35,-27,29,-16],sec); break;
        default: FP([16,-20,28,-24,37,-17,31,-8,20,-12],col); polyline(b,[...Pt(18,-14),...Pt(30,-6+sw),...Pt(40,-12)],2.4*s,sec,k); break; }
      for(const l of [[-9,-14,-10,-1],[-3,-14,-4,-1],[12,-14,12,-1],[18,-14,18,-1]]) LG(...l);
      for(const q of [[4,-18,15,7.4],[-8,-27,6.5,9.5],[-15,-35,8,6.5],[-22,-32,4,3]]) BL(...q);
      switch(t){
        case 0: FP([-14,-40,-13,-52,-9,-45,-6,-53,-4,-43,-8,-39],sec); FP([-21,-37,-31,-42,-27,-35,-32,-31,-23,-32],sec); FP([-6,-27,-5,-19,0,-23,3,-16,8,-22,9,-28],sec); break;
        case 1: FP([-8,-31,-14,-22,-10,-22,-11,-14,-6,-19,-4,-11,0,-18,4,-12,5,-22,10,-21,6,-28],sec); FP([-17,-39,-18,-52,-11,-41],col); FP([-12,-40,-9,-51,-6,-38],col); FP([2,-25,4,-31,7,-25],sec); FP([9,-25,12,-31,14,-24],sec); break;
        case 2: FP([-8,-30,-12,-24,-9,-18,-12,-12,-5,-15,-2,-9,3,-15,8,-12,6,-19,10,-24,6,-30],sec); FP([-17,-39,-19,-50,-11,-41],col); FP([-12,-40,-8,-50,-6,-38],col); break;
        case 3: FP([-16,-40,-22,-57,-12,-42],col); FP([-11,-41,-8,-57,-6,-40],col); { const c=Pt(-15,-40); disc(b,c[0],c[1],2*s,[255,70,90],k); disc(b,c[0]-.5,c[1]-.5,.7,[255,255,255],k*.8); } break;
        case 4: FP([-16,-40,-21,-55,-11,-42],col); FP([-12,-41,-8,-55,-5,-40],col); RG(-16,-45,2); RG(-8,-45,2); RG(-15,-38,2); RG(-6,-20,2.8); RG(12,-20,2.8); RG(-10,-6,2.4); RG(13,-6,2.4); { const c=Pt(-19,-35); disc(b,c[0],c[1],1.2*s,[255,60,60],k); } break;
        case 5: FP([-14,-40,-21,-50,-13,-57,-9,-47,-12,-41],sec); FP([-11,-41,-5,-53,-2,-40],sec); break;
        case 6: FP([-17,-40,-20,-53,-13,-45],sec); FP([-11,-41,-8,-54,-5,-42],sec); FP([0,-25,3,-32,6,-25],sec); FP([8,-24,11,-30,13,-23],sec); break;
        default: FP([-17,-39,-20,-49,-12,-41],col); FP([-11,-40,-8,-49,-6,-39],col);
          polyline(b,[...Pt(-15,-33),...Pt(-26,-26+sw),...Pt(-34,-14),...Pt(-30,-4)],2.8*s,sec,k); polyline(b,[...Pt(-14,-30),...Pt(-24,-18+sw),...Pt(-27,-6)],2.8*s,sec,k);
          FP([-17,-41,-24,-47,-24,-37],[255,240,250]); FP([-17,-41,-11,-47,-11,-37],[255,240,250]); { const c=Pt(-17,-41); disc(b,c[0],c[1],2*s,[150,210,255],k); } break; }
    };
    P('evoli','Évoli','ÉVOLUTIONS',
      "Évoli veille au centre de la dalle pendant que ses huit évolutions apparaissent tour à tour en silhouettes colorées, chacune éclairant sa pierre sur la frise.",
      'Huit silhouettes colorées, pierres qui s\'allument, halo changeant, oreilles qui frémissent',C,
      [['#be7e42','Fourrure'],['#f4deaa','Collerette crème'],['#4696ff','Aquali'],['#ffe028','Voltali'],['#ff6e22','Pyroli'],['#be5af0','Mentali']],
      function(b,t){
        const p=t%C, bv=br(p,C,6), sx=1-.012*bv, sy=1+.024*bv, X=XC, Yg=58, idx=Math.floor(p/1.5)%8, lp=(p%1.5)/1.5, ac=TYPES[idx].c;
        b.set(bgE);
        // frise de pierres
        for(let k=0;k<8;k++){ const x=16+k*32, on=k===idx?fenetre(lp,0,1,.2):0, c=TYPES[k].c;
          glow(b,x,58,10,c,.5*on);
          poly(b,[x,52,x+5,57,x,63,x-5,57],mix(scale(c,.35),c,.2+.8*on)); polyline(b,[x,52,x+5,57,x,63,x-5,57,x,52],1,mix([20,16,40],c,.5+.5*on)); }
        // evolution du moment
        const ek=fenetre(lp,0,1,.22), es=.95+.08*easeOut(clamp(lp*3,0,1));
        evo(b,198,57,es*1.05,ac,ek,idx,p);
        for(let i=0;i<10;i++){ const f=ph(p,C,8,i,10), a=i/10*TAU; dot(b,198+Math.cos(a+p)*(16+f*16),30+Math.sin(a+p)*(18+f*8),1.2,ac,.7*Math.sin(Math.PI*f)*ek,true); }
        const L=(x,y)=>[X+x*sx, Yg+y*sy], R=(sx+sy)/2;
        glow(b,X,Yg-24,30,ac,.18+.1*ek);
        shadow(b,X,59,20,3.2,.45);
        // queue en panache rattache au corps
        { const sw2=Math.sin(p/C*TAU*4)*1.6, pl=tf([5,-5,14,-3,24,-9,30,-19,31+sw2,-31,27+sw2,-40,23,-30,19,-21,12,-14,5,-14],X,Yg,sx,sy); PG(b,pl,BRN[1]); poly(b,tf([31+sw2,-31,27+sw2,-40,23,-30,26,-26,30,-27],X,Yg,sx,sy),CRM[1]); }
        if(0){ const tl=[...L(8,-10),...L(22,-8),...L(28,-18),...L(24,-26)]; polyline(b,tl,10*R,OUT); polyline(b,tl,8*R,BRN[1]); ellipse(b,L(24,-26)[0],L(24,-26)[1],6*sx,6*sy,CRM[1]); polyline(b,[...L(8,-10),...L(22,-8)],2.6*R,BRN[0],.8); }
        for(const sg of [-1,1]){ const f=L(sg*7,-3); E(b,f[0],f[1],5.6*sx,3.6*sy,BRN); }
        // oreilles
        const tw=Math.sin(p/C*TAU*8)*.1*(Math.abs(idx-(p/1.5))<.3?1:0);
        for(const sg of [-1,1]){ const q=tf([sg*3,-38,sg*7,-53,sg*17,-43,sg*16,-35],X,Yg,sx,sy,0); q[0]=q[0]; PG(b,q,BRN[1]);
          poly(b,tf([sg*5,-40,sg*8,-50,sg*14,-42,sg*13,-38],X,Yg,sx,sy),[250,196,160],.9); }
        const bc=L(0,-14); E(b,bc[0],bc[1],10.4*sx,11.4*sy,BRN);
        const cl=tf([-15,-26,-14,-16,-9,-20,-7,-8,-3,-16,0,-6,3,-16,7,-8,9,-20,14,-16,15,-26,10,-29,-10,-29],X,Yg,sx,sy); PG(b,cl,CRM[1]);
        for(const sg of [-1,1]){ const s0=L(sg*8,-14), s1=L(sg*10,-6); CP(b,s0[0],s0[1],s1[0],s1[1],3.6*R,BRN); }
        const hc=L(0,-33); E(b,hc[0],hc[1],14*sx,11.8*sy,BRN); hl(b,hc[0]-5*sx,hc[1]-7*sy,6*sx,2.2*sy,.35);
        for(const sg of [-1,1]) PG(b,tf([sg*12,-33,sg*18,-30,sg*13,-26],X,Yg,sx,sy),CRM[1]);
        const mz=L(0,-27.4); ellipse(b,mz[0],mz[1],4.8*sx,3.4*sy,CRM[1],.95);
        const blk=blinkAt(p,[1.0,4.3,8.4,10.7]);
        for(const sg of [-1,1]){ const e=L(sg*6.6,-34.5); eye(b,e[0],e[1],3.1*R,blk,sg*.1-.3,.2,[56,30,20]); }
        const nz=L(0,-29.4); ellipse(b,nz[0],nz[1],1.1,.8,[50,28,24]);
        polyline(b,[...L(-3,-26.6),...L(0,-25.4),...L(3,-26.6)],1,OUT);
        title(b,'ÉVOLI',8,12,12,[230,170,100],ac);
        bloom(b,.2,2,180);
      });
  }

  /* ═══ RONFLEX ═══════════════════════════════════════════════════════ */
  {
    const C=10;
    const DK=[[110,150,166],[64,100,116],[34,56,74]], CR=[[255,246,214],[238,218,170],[190,164,120]];
    const bgR=skyBg('ronf',[10,14,44],[30,34,80],a=>{
      for(let i=0;i<80;i++){ const x=rnd(i,1)*256, y=rnd(i,2)*40; setPx(a,x,y,230,230,255,.2+rnd(i,3)*.5); }
      disc(a,44,16,8,[250,244,200]); disc(a,48,13,7,[18,22,56]);
      glow(a,44,16,14,[250,244,200],.18);
      for(let x=0;x<256;x++){ const h=46+5*Math.sin(x*.04+1)+3*Math.sin(x*.13); for(let y=Math.floor(h);y<64;y++){ const i=(y*256+x)*3; a[i]=14;a[i+1]=26;a[i+2]=52; } }
      for(let k=0;k<12;k++){ const x=k*22+rnd(k,3)*10, h=10+rnd(k,4)*10; poly(a,[x,38,x-6,52,x+6,52],[8,20,40]); ellipse(a,x,44-h*.3,7,h*.4,[10,24,44]); }
      for(let y=54;y<64;y++) for(let x=0;x<256;x++){ const i=(y*256+x)*3, k=(y-54)/10; a[i]=20-6*k; a[i+1]=42-12*k; a[i+2]=64-14*k; }
    });
    P('ronflex','Ronflex','DODO',
      "Ronflex dort sur le dos sous les étoiles, son gros ventre montant et descendant au rythme du souffle, tandis que des Zzz s'envolent dans la nuit.",
      'Ventre qui respire, Zzz flottants, ciel étoilé, lucioles',C,
      [['#406474','Corps bleu nuit'],['#eedaaa','Ventre crème'],['#ffe680','Étoiles'],['#0e1230','Nuit']],
      function(b,t){
        const p=t%C, X=150, bv=br(p,C,4), up=bv*.5+.5;
        b.set(bgR);
        for(let i=0;i<14;i++){ const k=.5+.5*Math.sin(p/C*TAU*(1+i%3)+i*2); twinkle(b,rnd(i,5)*256,3+rnd(i,6)*34,1+(i%3)*.8,[255,240,200],k*.8); }
        for(let i=0;i<8;i++){ const f=ph(p,C,1,i,8), x=190+rnd(i,1)*60+Math.sin(f*TAU*2+i)*10, y=56-f*30; glow(b,x,y,2.4,[200,255,140],.4*Math.sin(Math.PI*f)); }
        shadow(b,X,59.4,44,3.6,.5);
        // pieds
        for(const sg of [-1,1]){ const f=[X+sg*29,53]; E(b,f[0],f[1],10,7.6,DK); ellipse(b,f[0],f[1]+1,6.8,5,CR[1]); for(let k=-1;k<=1;k++) dot(b,f[0]+k*3,f[1]-2.6,1,[250,250,240]); }
        // bras
        for(const sg of [-1,1]) CP(b,X+sg*33,36,X+sg*36,50,9,DK);
        // corps
        const by=37-up*.4; E(b,X,by,37,21+up*1.4,DK);
        // ventre qui respire
        const bs=1+.05*bv; E(b,X,by+2-up,27*bs,16*(1+.07*bv),CR);
        hl(b,X-10,by-7,9,2.6,.3);
        line(b,X-10,by+9,X+10,by+9,.9,CR[2],.5);
        // tete
        const hy=16-up*.3; E(b,X,hy,20,11.2,DK);
        const mk=ellipse(b,X,hy+2.4,15,8,CR[1]);
        for(const sg of [-1,1]){ poly(b,[X+sg*12,hy-7,X+sg*16,hy-14,X+sg*19,hy-5],DK[1]); polyline(b,[X+sg*12,hy-7,X+sg*16,hy-14,X+sg*19,hy-5],1.1,OUT);
          poly(b,[X+sg*13.6,hy-8,X+sg*16,hy-12,X+sg*17.6,hy-6],[200,140,130],.8); }
        for(const sg of [-1,1]){ polyline(b,[X+sg*10,hy-.2,X+sg*7,hy+1.8,X+sg*4,hy-.2],1.3,OUT); }
        ellipse(b,X,hy+4.4,3.2,1.6+.8*up,[90,40,50]); poly(b,[X-2.6,hy+3.6,X-1.6,hy+6,X-.6,hy+3.6],[255,255,248]); poly(b,[X+2.6,hy+3.6,X+1.6,hy+6,X+.6,hy+3.6],[255,255,248]);
        ellipse(b,X,hy+1.8,1.6,.8,[60,40,40]);
        // Zzz
        for(let i=0;i<3;i++){ const f=ph(p,C,2,i,3), z=6+f*8, x=X+26+f*34+i*3, y=14-f*8+(f*f)*0, a=Math.sin(Math.PI*f)*.95;
          vtext(b,'Z',x+1,y+1,z,[0,0,0],{th:z*.22,a:a*.5}); vtext(b,'Z',x,y,z,[210,224,255],{th:z*.22,a}); }
        title(b,'RONFLEX',8,45,12,[170,210,230],[90,140,200]);
        bloom(b,.15,2,200);
      });
  }

  /* ═══ ECTOPLASMA ════════════════════════════════════════════════════ */
  {
    const C=8;
    const PU=[[170,124,220],[112,70,166],[56,30,100]];
    const bgG=skyBg('gengar',[10,6,26],[40,20,66],a=>{
      disc(a,206,16,10,[236,226,250],.9); glow(a,206,16,20,[190,150,255],.35);
      for(let k=0;k<9;k++){ const x=k*30+10+rnd(k,1)*12, h=6+rnd(k,2)*5; rrect(a,x-5,46-h,10,h+12,4,[26,14,48]); line(a,x-2,50-h,x+2,50-h,1,[60,40,90],.8); line(a,x,48-h,x,54-h,1,[60,40,90],.8); }
      for(const x of [30,98,230]){ polyline(a,[x,52,x,36,x-8,26,x+9,20],3,[18,8,32]); polyline(a,[x,36,x+10,30,x+13,22],2,[18,8,32]); polyline(a,[x,44,x-9,40],2,[18,8,32]); }
      for(let y=52;y<64;y++) for(let x=0;x<256;x++){ const i=(y*256+x)*3, k=(y-52)/12; a[i]=26-8*k; a[i+1]=14-4*k; a[i+2]=44-10*k; }
    });
    const grin=(b,cx,cy,w,hh,a)=>{
      const top=[], bot=[];
      for(let i=0;i<=12;i++){ const u=i/6-1, x=cx+u*w, m=1-u*u; top.push(x,cy-hh*.2+m*hh*.12); bot.push(x,cy-hh*.2+m*hh); }
      const all=top.slice(); for(let i=12;i>=0;i--) all.push(bot[i*2],bot[i*2+1]);
      poly(b,all,[120,16,44],a);
      const n=7; for(let i=0;i<n;i++){ const u=((i+.5)/n)*2-1, x=cx+u*w*.84, y0=cy-hh*.2+(1-u*u)*hh*.12, dw=w/n*.46; poly(b,[x-dw,y0,x+dw,y0,x+dw*.8,y0+hh*.34*(1-u*u*.5),x-dw*.8,y0+hh*.34*(1-u*u*.5)],[255,255,250],a); }
      polyline(b,all.concat(all[0],all[1]),1.2,OUT,a); };
    P('ectoplasma','Ectoplasma','FANTÔME',
      "Ectoplasma sourit de toutes ses dents dans le cimetière, puis son corps s'efface dans l'ombre : seuls les yeux rouges et le sourire flottent avant qu'il ne réapparaisse.",
      'Sourire géant, yeux rouges, aura violette déformée, disparition et réapparition',C,
      [['#704ea6','Violet Ectoplasma'],['#dc2030','Yeux rouges'],['#fffff8','Dents'],['#28143e','Cimetière']],
      function(b,t){
        const p=t%C, X=156, Yg=58, bv=br(p,C,4);
        b.set(bgG);
        // brume
        for(let i=0;i<7;i++){ const f=ph(p,C,1,i,7), x=((rnd(i,1)*300+f*300)%330)-40, y=50+rnd(i,2)*8; ellipse(b,x,y,34,3.2,[110,70,170],.16); }
        for(let i=0;i<9;i++){ const f=ph(p,C,1,i,9), x=rnd(i,3)*256+Math.sin(f*TAU*2+i)*10, y=62-f*60; glow(b,x,y,3,[170,110,255],.45*Math.sin(Math.PI*f)); }
        const vis=1-fenetre(p,2.6,5.2,.7)*1;           // 1 = visible
        const ghost=1-vis;
        const dx=(p>2.6&&p<5.2?Math.sin(clamp((p-2.6)/2.6,0,1)*Math.PI)*-22:0), dy=-Math.sin(p/C*TAU*2)*2*ghost;
        const sx=1+.025*bv, sy=1-.03*bv, A=vis;
        const cx=X+dx, L=(x,y)=>[cx+x*sx, Yg+y*sy+dy];
        // ombre qui se deforme
        { const pts=[]; for(let i=0;i<16;i++){ const a=i/16*TAU, r=1+.22*Math.sin(3*a+p/C*TAU*2)+.12*Math.sin(5*a-p/C*TAU*3); pts.push(X+Math.cos(a)*r*34, 58+Math.sin(a)*r*4.4); }
          poly(b,pts,[10,0,24],.55); }
        { const pts=[]; for(let i=0;i<18;i++){ const a=i/18*TAU, r=1+.16*Math.sin(3*a+p/C*TAU*2)+.1*Math.sin(5*a-p/C*TAU*3)+.1*Math.sin(2*a+p/C*TAU); pts.push(cx+Math.cos(a)*r*32, Yg-26+dy+Math.sin(a)*r*30); }
          poly(b,pts,[120,60,220],.22*(.5+A*.5),true); poly(b,pts.map((v,i)=>i%2?Yg-26+dy+(v-(Yg-26+dy))*.8:cx+(v-cx)*.8),[160,90,255],.18*(.5+A*.5),true); }
        if(A>.02){
          for(const sg of [-1,1]){ const f=L(sg*10,-3); E(b,f[0],f[1],8*sx,4.6*sy,PU,A); }
          // pointes dorsales
          for(const sg of [-1,1]) for(const q of [[18,-30,30,-36,20,-22],[20,-20,32,-20,22,-12]]) PG(b,q.map((v,i)=>i%2?Yg+v*sy+dy:cx+sg*v*sx),PU[1],A);
          const bc=L(0,-24); E(b,bc[0],bc[1],24*sx,22*sy,PU,A);
          for(const sg of [-1,1]){ const s0=L(sg*21,-22), s1=L(sg*29,-12); CP(b,s0[0],s0[1],s1[0],s1[1],6*(sx+sy)/2,PU,A); }
          // oreilles
          for(const sg of [-1,1]){ const q=[[8,-40],[10,-55],[20,-38]]; const pts=q.flatMap(v=>L(sg*v[0],v[1])); PG(b,pts,PU[1],A); }
          // ventre clair
          hl(b,bc[0]-8*sx,bc[1]-10*sy,8*sx,2.6*sy,.3*A);
          const bl=L(0,-12); ellipse(b,bl[0],bl[1],10*sx,8*sy,PU[0],.35*A);
        }
        // yeux et sourire : toujours la
        const ea=.4+.6*A+.0;
        const blk=blinkAt(p,[1.2,6.8]);
        for(const sg of [-1,1]){ const e=L(sg*10.5,-32);
          if(blk>.6&&A>.5) line(b,e[0]-4,e[1],e[0]+4,e[1]+(sg>0?-1.5:1.5),1.6,OUT);
          else { const q=tf([-6,-3,5,-1.2,6,3,-4,2.2],0,0,1,1); const pts=[]; for(let i=0;i<q.length;i+=2) pts.push(e[0]+(sg>0?q[i]:-q[i]),e[1]+(sg>0?q[i+1]:q[i+1])+0);
            poly(b,pts,[236,36,48],ea); polyline(b,pts.concat(pts[0],pts[1]),1,OUT,ea);
            dot(b,e[0]+(sg>0?-.6:.6),e[1]-.2,.9,[255,230,230],ea); glow(b,e[0],e[1],5,[255,40,60],.35*ghost); } }
        const g=L(0,-19); grin(b,g[0],g[1],15*sx,10*sy,ea);
        if(ghost>.4) glow(b,g[0],g[1],16,[255,60,90],.1*ghost);
        title(b,'ECTOPLASMA',8,45,11,[190,140,255],[130,70,230]);
        bloom(b,.22,2,170);
      });
  }

  /* ═══ MEW ═══════════════════════════════════════════════════════════ */
  {
    const C=10;
    const PK=[[255,222,238],[250,170,204],[206,110,160]];
    const bgM=skyBg('mew',[34,18,76],[120,52,130],a=>{
      for(let k=0;k<22;k++){ const x=rnd(k,1)*256, y=rnd(k,2)*64, r=14+rnd(k,3)*26; glow(a,x,y,r,k%2?[200,80,180]:[90,70,220],.22); }
      for(let i=0;i<110;i++) setPx(a,rnd(i,4)*256,rnd(i,5)*64,255,236,255,.18+rnd(i,6)*.5);
      // planete bagouée, eclairee en haut a gauche, et lunes
      ellipse(a,44,46,25,5,[190,150,240],.45);
      disc(a,44,46,13,volc(44,46,13,13,[[255,200,240],[200,110,200],[70,36,120]]));
      ellipse(a,44,46,25,5,[230,190,255],.0);
      for(let k=0;k<3;k++){ ellipse(a,86+k*22,52-k*6,2.4-k*.4,2.4-k*.4,[255,220,250],.8-k*.2); }
    });
    // ellipse tournee en polygone contoure
    const ER=(b,cx,cy,rx,ry,rot,pal,a=1)=>{ const pts=[]; for(let i=0;i<18;i++){ const t=i/18*TAU, x=Math.cos(t)*rx, y=Math.sin(t)*ry, c=Math.cos(rot), s=Math.sin(rot); pts.push(cx+x*c-y*s,cy+x*s+y*c); }
      const fn=volc(cx,cy,Math.max(rx,ry),Math.max(rx,ry),pal); poly(b,pts,fn,a); polyline(b,pts.concat(pts[0],pts[1]),1.3,OUT,a); };
    const pos=q=>[140+60*Math.sin(q*TAU), 32+2*Math.sin(q*TAU*2+.8)];
    P('mew','Mew','PSY',
      "Mew flotte dans sa bulle rose en laissant une traînée de paillettes, en se balançant doucement sous un ciel de rêve étoilé.",
      'Bulle rose, traînée scintillante, balancement, queue ondulante, nébuleuse',C,
      [['#faaacc','Rose Mew'],['#3c78ff','Yeux bleus'],['#c850b4','Nébuleuse'],['#22124c','Espace']],
      function(b,t){
        const p=t%C, q=p/C;
        b.set(bgM);
        for(let i=0;i<8;i++){ const f=ph(p,C,1,i,8), x=rnd(i,1)*256, y=64-f*70; ring(b,x,y,2+rnd(i,2)*2,.5,[200,170,255],.4*Math.sin(Math.PI*f),true); }
        // trainee : positions passees de la bulle (le chemin est periodique, la boucle est exacte)
        for(let i=26;i>=1;i--){ const lag=i*.075, pq=((p-lag)/C%1+1)%1, pp=pos(pq), a=(1-i/27);
          const tw=.5+.5*Math.sin(i*2.1+p*8);
          if(i%2) twinkle(b,pp[0]-2+Math.sin(i)*5,pp[1]+Math.cos(i*1.3)*8,1.6+(i%3),i%4?[255,190,240]:[170,220,255],a*tw);
          glow(b,pp[0],pp[1]+6,3,[255,150,220],a*.25); }
        const [bx,by]=pos(q);
        const rot=.32*Math.sin(q*TAU*2), fl=Math.sin(q*TAU*4)*1.6;
        shadow(b,bx,60,16+2*Math.sin(q*TAU*4),2.2,.2);
        // bulle (fond)
        disc(b,bx,by,22,[255,170,230],.12); disc(b,bx,by,22,[120,100,255],.08,true);
        const S=.74, R=(x,y)=>{ const c=Math.cos(rot), s=Math.sin(rot), u=x*S, v=(y+4)*S; return [bx+u*c-v*s, by+fl+u*s+v*c]; };
        const wag=Math.sin(q*TAU*5);
        // queue
        { const pts=[]; for(let i=0;i<=8;i++){ const k=i/8, x=-3-k*14+Math.sin(k*5+q*TAU*5)*2.2, y=12+k*10-Math.sin(k*3.2)*8; pts.push(...R(x*1.0,y)); }
          polyline(b,pts,5*S,OUT); polyline(b,pts,3.2*S,PK[1]); const e=R(-17+wag,15); ER(b,e[0],e[1],4.2*S,4.2*S,0,PK); }
        const bob=Math.sin(q*TAU*4)*.6;
        // jambes
        for(const sg of [-1,1]){ const c=R(sg*6,12), f=R(sg*8,19); CP(b,c[0],c[1],f[0],f[1],5.2*S,PK); }
        // bras
        for(const sg of [-1,1]){ const s0=R(sg*8,2), s1=R(sg*13,8+Math.sin(q*TAU*4+sg)*1.4); CP(b,s0[0],s0[1],s1[0],s1[1],3.4*S,PK); }
        const bc=R(0,5); ER(b,bc[0],bc[1],9.2*S,11.4*S,rot,PK);
        // oreilles
        for(const sg of [-1,1]){ const pts=[[-1,-18],[-13,-34],[-14,-10]].flatMap(v=>R(sg*v[0],v[1])); PG(b,pts,PK[1]); poly(b,[[-3,-18],[-11.4,-29],[-11.6,-13]].flatMap(v=>R(sg*v[0],v[1])),[255,200,226],.8); }
        const hc=R(0,-9); ER(b,hc[0],hc[1],13.6*S,11.8*S,rot,PK);
        const ct=R(-3,-15); hl(b,ct[0],ct[1],4,1.6,.35);
        const blk=blinkAt(p,[1.4,4.2,8.6]);
        for(const sg of [-1,1]){ const e=R(sg*5.6,-8); eye(b,e[0],e[1],3.2,blk,Math.cos(q*TAU)*.5,0,[50,110,255]); }
        const n=R(0,-4.6); dot(b,n[0],n[1],.8,PK[2]);
        const m=[R(-3.4,-2),R(-1.7,-.6),R(0,-2),R(1.7,-.6),R(3.4,-2)].flat(); polyline(b,m,1,OUT);
        // bulle (avant) : brillances
        ring(b,bx,by,22,.9,[255,200,240],.8); arc(b,bx,by,19.8,.8,Math.PI*1.1,Math.PI*1.45,[255,255,255],.75); arc(b,bx,by,19.8,.6,-.35,-.1,[255,255,255],.5);
        dot(b,bx-11,by-12,1.6,[255,255,255],.6);
        title(b,'MEW',10,12,13,[255,190,230],[255,110,200]);
        bloom(b,.28,2,150);
      });
  }

  /* ═══ RONDOUDOU ═════════════════════════════════════════════════════ */
  {
    const C=12;
    const PK=[[255,226,240],[255,178,208],[214,112,158]];
    const bgJ=skyBg('jigg',[86,160,236],[190,226,248],a=>{
      for(let c=0;c<6;c++){ const cx=c*50+rnd(c,1)*20, cy=8+rnd(c,2)*14; ellipse(a,cx,cy,24,5,[244,250,255],.85); ellipse(a,cx+10,cy-3,14,4.4,[252,255,255],.85); }
      for(let x=0;x<256;x++){ const h=40+6*Math.sin(x*.035+1)+3*Math.sin(x*.12); for(let y=Math.floor(h);y<64;y++){ const i=(y*256+x)*3; a[i]=80;a[i+1]=160;a[i+2]=120; } }
      for(let y=50;y<64;y++) for(let x=0;x<256;x++){ const i=(y*256+x)*3, k=(y-50)/14; a[i]=86-26*k; a[i+1]=170-60*k; a[i+2]=84-20*k; }
      for(let k=0;k<30;k++){ const x=rnd(k,3)*256, y=52+rnd(k,4)*10; line(a,x,y,x,y-3,1,[60,130,60]); dot(a,x,y-4,1.4,[[255,240,120],[255,150,190],[255,255,255]][k%3]); }
      rrect(a,96,57,96,5,2,[150,100,60]); rrect(a,96,57,96,1.6,1,[196,142,88]);
    });
    const note=(b,x,y,s,col,a)=>{ ellipse(b,x,y,2.6*s,2*s,col,a); line(b,x+2.2*s,y,x+2.2*s,y-8*s,1.1,col,a); polyline(b,[x+2.2*s,y-8*s,x+5.4*s,y-5.4*s,x+4*s,y-3],1.1,col,a); };
    const blob=(b,x,y,sleep,p,i)=>{ const bs=Math.sin(p/C*TAU*4+i)*.5; E(b,x,y-5+bs,8,6.6,[[190,160,230],[130,96,196],[76,50,130]]); for(const sg of [-1,1]) poly(b,[x+sg*4,y-9+bs,x+sg*7,y-13+bs,x+sg*8,y-8+bs],[130,96,196]);
      for(const sg of [-1,1]){ if(sleep>.5) line(b,x+sg*3-1.4,y-6+bs,x+sg*3+1.4,y-6+bs,1,OUT); else { dot(b,x+sg*3,y-6+bs,1.7,[255,255,255]); dot(b,x+sg*3,y-6+bs,.9,OUT); } }
      if(sleep>.5){ const z=ph(p,C,3,i,4); vtext(b,'Z',x+6,y-14-z*5,7,[200,220,255],{th:1,a:Math.sin(Math.PI*z)}); } else { vtext(b,'!',x-1,y-17,6,[255,230,90],{th:1.2,a:.9}); } };
    P('rondoudou','Rondoudou','CHANT',
      "Rondoudou chante au micro et ses notes endorment tout le monde : le ciel s'assombrit, puis, vexé, il gonfle les joues de colère.",
      'Notes de musique, public endormi, ciel qui s\'assombrit, joues gonflées',C,
      [['#ffb2d0','Rose Rondoudou'],['#3cbcbc','Yeux turquoise'],['#56a0ec','Ciel'],['#ff4650','Colère']],
      function(b,t){
        const p=t%C, X=140, Yg=58;
        b.set(bgJ);
        const sleep=easeInOut(clamp((p-3)/2.6,0,1))*(p<10.2?1:1-easeInOut((p-10.2)/1.4));
        const dk=sleep*.5; for(let i=0;i<b.length;i+=3){ b[i]=b[i]*(1-dk)+0; b[i+1]=b[i+1]*(1-dk*.8); b[i+2]=b[i+2]*(1-dk*.4)+22*dk; }
        for(let i=0;i<40;i++) if(sleep>.1) setPx(b,rnd(i,1)*256,rnd(i,2)*34,255,250,220,sleep*(.3+.5*Math.sin(p*3+i)*.5+.25));
        const sing=fenetre(p,1.4,5.8,.4), angry=fenetre(p,6.4,10.2,.5);
        const bv=br(p,C,6), pf=angry, sh=angry*Math.sin(p/C*TAU*40)*.7;
        const sx=1-.012*bv+.14*pf, sy=1+.02*bv-.04*pf, cx=X+sh, L=(x,y)=>[cx+x*sx, Yg+y*sy], R=(sx+sy)/2;
        // public endormi
        for(let i=0;i<3;i++) blob(b,200+i*22,Yg+1-(i%2)*1,sleep,p,i);
        shadow(b,X,59.4,26*sx,3.4,.45);
        for(const sg of [-1,1]){ const f=L(sg*10,-3); E(b,f[0],f[1],7*sx,4.4*sy,PK); }
        const bc=L(0,-21), rx=21*sx, ry=21*sy;
        E(b,bc[0],bc[1],rx,ry,PK);
        // oreilles
        for(const sg of [-1,1]){ const q=[[8,-37],[15,-52],[19,-34]].flatMap(v=>L(sg*v[0],v[1])); PG(b,q,PK[1]); poly(b,[[10.4,-39],[15,-48],[17,-37]].flatMap(v=>L(sg*v[0],v[1])),[255,150,190],.85); }
        // meche
        const m0=L(0,-42); { const pts=[]; for(let i=0;i<=10;i++){ const k=i/10, a=k*TAU*1.15, r=2.4+k*3.4; pts.push(m0[0]+Math.sin(a)*r*.9+1.5, m0[1]-3-k*2.6-Math.cos(a)*r*.55); } polyline(b,pts,3.6,OUT); polyline(b,pts,2,PK[1]); }
        hl(b,bc[0]-7*sx,bc[1]-12*sy,6*sx,2.4*sy,.4);
        // bras et micro
        const hs=Math.sin(p/C*TAU*6)*.8*sing;
        { const s0=L(-18,-16), s1=L(-23,-9); CP(b,s0[0],s0[1],s1[0],s1[1],4.4,PK); }
        { const s0=L(18,-17), s1=L(21,-26+hs); CP(b,s0[0],s0[1],s1[0],s1[1],4.4,PK);
          line(b,s1[0],s1[1]+2,s1[0]+1,s1[1]-7,2.2,[60,56,70]); E(b,s1[0]+1,s1[1]-9,3.4,3.4,[[220,220,230],[150,150,170],[80,80,100]]); }
        // yeux
        const blk=sing>0?0:blinkAt(p,[.7,10.9]);
        const squint=angry*.6;
        for(const sg of [-1,1]){ const e=L(sg*8.2,-22);
          if(sleep>.97&&false){}
          eye(b,e[0],e[1],5.4*R,Math.max(blk,squint),sg*.2,.1,[50,190,190],[255,255,255]);
          if(angry>.3) line(b,e[0]-sg*6,e[1]-6.2+(1-angry)*3,e[0]+sg*4,e[1]-3.6,2,OUT); }
        // bouche
        const mo=L(0,-12.4);
        if(sing>0){ const o=.5+.5*Math.sin(p/C*TAU*12); ellipse(b,mo[0],mo[1],4.2*sx,(2.4+2.6*o)*sy,[150,30,70]); ellipse(b,mo[0],mo[1]+1.6,2.6*sx,1.2+o,[240,100,130]); }
        else if(angry>.2){ polyline(b,[...L(-5,-10.4),...L(-2.4,-12),...L(2.4,-12),...L(5,-10.4)],1.2,OUT); }
        else polyline(b,[...L(-3,-12.6),...L(0,-11),...L(3,-12.6)],1.1,OUT);
        // colere : veine et vapeur
        if(angry>.3){ const v=L(14,-34), k=angry; for(let i=0;i<4;i++){ const a=i*Math.PI/2+.8; line(b,v[0]+Math.cos(a)*1.4,v[1]+Math.sin(a)*1.4,v[0]+Math.cos(a)*5.2,v[1]+Math.sin(a)*5.2,1.6,[236,50,56],k); }
          for(let i=0;i<6;i++){ const f=ph(p,C,6,i,6), sg=i%2?1:-1, x=cx+sg*(24+f*8), y=Yg-24-f*16; dot(b,x,y,2+f*2,[255,255,255],.5*(1-f)*k); } }
        // notes
        if(sing>0) for(let i=0;i<7;i++){ const f=ph(p,C,3,i,7), x=X+22+f*52+Math.sin(f*10+i)*3, y=Yg-34-f*26+Math.sin(f*7+i)*4, col=hsv(i*.15+.9,.55,1);
          note(b,x+1,y+1,1,[0,0,0],sing*Math.sin(Math.PI*f)*.4); note(b,x,y,1,col,sing*Math.sin(Math.PI*f)); }
        title(b,'RONDOUDOU',8,43,11,[255,190,215],[255,110,170]);
        bloom(b,.14,2,210);
      });
  }

  // ellipse tournee (polygone contoure), partagee par les derniers lots
  const ER2=(b,cx,cy,rx,ry,rot,pal,a=1)=>{ const pts=[]; for(let i=0;i<18;i++){ const t=i/18*TAU, x=Math.cos(t)*rx, y=Math.sin(t)*ry, c=Math.cos(rot), s=Math.sin(rot); pts.push(cx+x*c-y*s,cy+x*s+y*c); }
    poly(b,pts,volc(cx,cy,Math.max(rx,ry),Math.max(rx,ry),pal),a); polyline(b,pts.concat(pts[0],pts[1]),1.3,OUT,a); };

  /* ═══ PSYKOKWAK ═════════════════════════════════════════════════════ */
  {
    const C=8;
    const YL=[[255,240,140],[250,208,64],[206,150,36]], BK=[[255,252,226],[250,236,190],[214,186,130]];
    const bgP=skyBg('psy',[28,46,92],[70,92,140],a=>{
      for(let x=0;x<256;x++){ const h=38+5*Math.sin(x*.04)+3*Math.sin(x*.14+1); for(let y=Math.floor(h);y<64;y++){ const i=(y*256+x)*3; a[i]=24;a[i+1]=50;a[i+2]=70; } }
      for(let y=46;y<64;y++) for(let x=0;x<256;x++){ const i=(y*256+x)*3, k=(y-46)/18; a[i]=44-14*k; a[i+1]=92-26*k; a[i+2]=140-34*k; }
      for(let k=0;k<22;k++){ const x=k*12+rnd(k,1)*8; line(a,x,50,x+(rnd(k,2)-.5)*3,34-rnd(k,3)*8,1.2,[30,80,70]); ellipse(a,x+(rnd(k,2)-.5)*3,32-rnd(k,3)*8,1.6,3.6,[100,60,40]); }
      for(let i=0;i<40;i++) setPx(a,rnd(i,1)*256,rnd(i,2)*30,230,230,255,.2+rnd(i,3)*.4);
    });
    P('psykokwak','Psykokwak','MIGRAINE',
      "Psykokwak se tient la tête à deux mains : sa migraine déclenche des ondes psychiques qui pulsent sur toute la dalle, avec des étoiles qui tournent autour du crâne.",
      'Ondes psy concentriques, tête qui tremble, étoiles étourdies, pupilles qui tourbillonnent',C,
      [['#fad040','Jaune Psykokwak'],['#fff0be','Bec crème'],['#c850ff','Ondes psy'],['#1c2e5c','Crépuscule']],
      function(b,t){
        const p=t%C, X=152, Yg=58, bv=br(p,C,4), q=((p/C*4)%1);
        b.set(bgP);
        const pulse=Math.pow(Math.max(0,Math.sin(Math.PI*clamp(q*1.6,0,1))),2);
        const hcx=X, hcy=Yg-33;
        for(let k=0;k<4;k++){ const f=ph(p,C,2,k,4), r=14+f*150; ring(b,hcx,hcy,r,1.6+f*1.4,hsv(.78-.08*Math.sin(k+p),.6,1),.65*(1-f),true); ring(b,hcx,hcy,r*.86,.8,[120,220,255],.35*(1-f),true); }
        const shk=pulse*1.6*Math.sin(p/C*TAU*40), sx=(1+.02*bv)*.93, sy=(1-.02*bv)*.93;
        const L=(x,y)=>[X+x*sx+shk, Yg+y*sy], R=(sx+sy)/2;
        shadow(b,X,59.4,20,3.2,.45);
        for(const sg of [-1,1]){ const f=L(sg*7.4,-3); E(b,f[0],f[1],7*sx,3.6*sy,[[255,200,100],[240,160,50],[180,100,30]]); for(let k=-1;k<=1;k++) line(b,f[0]+k*2.4,f[1]-1,f[0]+k*3,f[1]+3,.8,[150,80,20],.7); }
        const bc=L(0,-16); E(b,bc[0],bc[1],11.6*sx,12.6*sy,YL);
        const bl=L(0,-14); ellipse(b,bl[0],bl[1],7*sx,8.4*sy,BK[1],.9);
        // bras : mains sur les tempes
        for(const sg of [-1,1]){ const s0=L(sg*10.6,-20), s1=L(sg*17,-30), h=L(sg*16,-37); CP(b,s0[0],s0[1],s1[0],s1[1],4.6*R,YL); CP(b,s1[0],s1[1],h[0],h[1],4.2*R,YL); E(b,h[0],h[1],3*sx,3*sy,YL); }
        const hc=L(0,-35); E(b,hc[0],hc[1],15.6*sx,13.2*sy,YL);
        hl(b,hc[0]-6*sx,hc[1]-8*sy,6*sx,2.4*sy,.38);
        // meches
        for(let k=-1;k<=1;k++){ const b0=L(k*3.4,-47); polyline(b,[b0[0],b0[1]+1,b0[0]+k*2+Math.sin(p/C*TAU*8+k)*.8,b0[1]-4,b0[0]+k*3,b0[1]-7],1.4,OUT); }
        // bec
        const bk=L(0,-29); E(b,bk[0],bk[1],12.6*sx,6.8*sy,BK); dot(b,bk[0]-4.6*sx,bk[1]-1,1,[120,90,60]); dot(b,bk[0]+4.6*sx,bk[1]-1,1,[120,90,60]);
        const mu=L(0,-25.6); polyline(b,[...L(-8,-27.4),...L(-3,-25.4),...L(3,-25.4),...L(8,-27.4)],1,[150,110,70]);
        // yeux hagards, pupilles qui tournent
        for(const sg of [-1,1]){ const e=L(sg*7.4,-39.6), a=p/C*TAU*4*sg;
          ellipse(b,e[0],e[1],4.7*R,4.7*R,OUT); ellipse(b,e[0],e[1],4*R,4*R,[255,255,255]);
          const ex=e[0]+Math.cos(a)*1.5*(.6+pulse), ey=e[1]+Math.sin(a)*1.5*(.6+pulse); dot(b,ex,ey,1.5,OUT); dot(b,ex-.5,ey-.6,.5,[255,255,255]); }
        // sueur
        const sw=ph(p,C,2,0,1); dot(b,hcx+19*sx,hcy-4+sw*14,1.6,[170,220,255],Math.sin(Math.PI*sw)*.9);
        // etoiles etourdies
        for(let i=0;i<4;i++){ const a=p/C*TAU*2+i*TAU/4, sxp=hcx+Math.cos(a)*24, syp=hcy-16+Math.sin(a)*5; star(b,sxp,syp,3.4,1.5,5,a*2,[255,236,110],.5+.5*Math.sin(a+1)>.2?1:.4); }
        // eclats psy de douleur
        for(let i=0;i<6;i++){ const a=i/6*TAU+.4, d=22+pulse*14; line(b,hcx+Math.cos(a)*d,hcy+Math.sin(a)*d*.8,hcx+Math.cos(a)*(d+7),hcy+Math.sin(a)*(d+7)*.8,1.4,[255,170,255],pulse,true); }
        title(b,'PSYKOKWAK',8,45,11,[255,226,110],[220,120,255]);
        bloom(b,.25,2,160);
      });
  }

  /* ═══ MAGICARPE ═════════════════════════════════════════════════════ */
  {
    const C=12, WL=50;
    const RD=[[255,150,110],[232,84,52],[150,36,40]], FY=[[255,246,170],[246,206,80],[196,150,40]], LV=[[130,196,255],[56,126,220],[28,64,150]];
    const bgK=skyBg('karp',[246,140,110],[250,196,150],a=>{
      disc(a,46,36,13,[255,236,170],.9); glow(a,46,36,26,[255,200,120],.5);
      for(let c=0;c<6;c++){ const cx=c*46+rnd(c,1)*20, cy=6+rnd(c,2)*16; ellipse(a,cx,cy,24,4.4,[255,190,170],.8); ellipse(a,cx+9,cy-3,13,4,[255,214,190],.8); }
      for(let x=0;x<256;x++){ const h=40+4*Math.sin(x*.05+2)+3*Math.sin(x*.16); for(let y=Math.floor(h);y<WL;y++){ const i=(y*256+x)*3; a[i]=120;a[i+1]=70;a[i+2]=110; } }
      for(let y=WL;y<64;y++) for(let x=0;x<256;x++){ const i=(y*256+x)*3, k=(y-WL)/14; a[i]=70-24*k; a[i+1]=110-30*k; a[i+2]=170-36*k; }
      for(let k=0;k<7;k++){ const x=k*40+rnd(k,1)*20; for(let m=0;m<2;m++) line(a,x+m*3,WL,x+m*3+(rnd(k,m)-.5)*3,WL-8-rnd(k,m+3)*5,1.2,[40,90,70]); }
    });
    const waterFront=(b,p)=>{ // eau devant : fondu + vaguelettes
      for(let y=WL;y<64;y++){ const k=.35+.25*(y-WL)/14; for(let x=0;x<256;x++){ const i=(y*256+x)*3; b[i]=b[i]*(1-k)+30*k; b[i+1]=b[i+1]*(1-k)+80*k; b[i+2]=b[i+2]*(1-k)+150*k; } }
      for(let i=0;i<18;i++){ const f=ph(p,C,1,i,18), x=(rnd(i,1)*256+f*40)%256, y=WL+1+rnd(i,2)*12; line(b,x,y,x+8+rnd(i,3)*8,y,1,[190,230,255],.3+.3*Math.sin(f*TAU*3),true); } };
    const karp=(b,X,Y,s,rot,p,sad)=>{
      const R=(x,y)=>{ const c=Math.cos(rot), sn=Math.sin(rot); return [X+(x*c-y*sn)*s, Y+(x*sn+y*c)*s]; };
      const flap=Math.sin(p/C*TAU*12)*2;
      // queue
      PG(b,[[-18,0],[-30,-10+flap],[-27,0],[-30,10-flap]].flatMap(v=>R(v[0],v[1])),FY[1]);
      // nageoire dorsale
      PG(b,[[-8,-13],[-2,-23],[4,-19],[8,-14]].flatMap(v=>R(v[0],v[1])),FY[1]);
      const bc=R(0,0); ER2(b,bc[0],bc[1],21*s,15*s,rot,RD);
      const bl=R(4,6); ellipse(b,bl[0],bl[1],14*s,6*s,[250,232,190],.85);
      for(let k=0;k<3;k++){ const c=R(-8+k*7,-3); arc(b,c[0],c[1],4*s,.6,.2,Math.PI-.2,RD[2],.6); }
      PG(b,[[-4,3],[-12,10+flap*.5],[2,8]].flatMap(v=>R(v[0],v[1])),FY[1]);
      // bouche et levres
      const lp=R(21,3); ER2(b,lp[0],lp[1],5.6*s,6.8*s,rot,[[255,224,200],[244,180,150],[190,110,100]]);
      const e=R(12,-5); ellipse(b,e[0],e[1],4.6*s,4.6*s,OUT); ellipse(b,e[0],e[1],3.9*s,3.9*s,[255,255,255]); dot(b,e[0]+.4,e[1]+(sad?.8:.2),2*s,OUT); dot(b,e[0]-.4,e[1]-.6,.7,[255,255,255]);
      if(sad) line(b,e[0]-5,e[1]-4.6*s,e[0]+3,e[1]-3.4,1.2,OUT);
      // moustaches
      for(const sg of [-1,1]){ const pp=[]; for(let i=0;i<=6;i++){ const k=i/6; pp.push(...R(23+k*12,3+sg*(2+k*6)+Math.sin(k*5+p/C*TAU*6)*2)); } polyline(b,pp,1.5,OUT); polyline(b,pp,.9,[255,236,170]); } };
    P('magicarpe','Magicarpe','TREMPETTE',
      "Magicarpe fait sa trempette inutile en sautant dans l'étang, puis, dans un halo bleu, évolue en Léviator qui surgit des eaux et rugit sur le couchant.",
      'Sauts et éclaboussures, évolution lumineuse, Léviator rugissant, couchant sur l\'étang',C,
      [['#e85434','Rouge Magicarpe'],['#38a0e8','Léviator'],['#f6ce50','Nageoires'],['#f68c6e','Couchant']],
      function(b,t){
        const p=t%C;
        b.set(bgK);
                const showK=p<6.1||p>11.4, showL=p>=6.1&&p<11.4;
        const gl=Math.max(fenetre(p,5.2,6.9,.6),fenetre(p,10.6,11.8,.5));
        // Magicarpe : sauts
        if(showK){ let h=0, rot=0; const jp=(p>11.4?p-12:p);
          for(const j0 of [0.4,2.4,4.2]){ const q=(p-j0)/1.4; if(q>=0&&q<=1){ h=hop(q); rot=-.5+q*1.0; } }
          if(p>11.4){ const q=(p-12.4)/1.4; if(q>=0&&q<=1){ h=hop(q); rot=-.5+q*1; } }
          const X=146, Y=WL-3-h*16;
          shadow(b,X,WL+3,18,2,.0);
          karp(b,X,Y,1.15,rot*.9,p,true);
          for(let i=0;i<12;i++){ const f=ph(p,C,3,i,12), x=X-18+f*36+Math.sin(i*3)*3, y=WL-4-Math.sin(f*Math.PI)*(10+h*10); if(h>.05||i%3==0) dot(b,x,y,1.3,[200,236,255],.7*Math.sin(Math.PI*f),true); } }
        if(showL){ const e=clamp((p-6.1)/1.2,0,1), sink=p>10.2?easeIn((p-10.2)/1.2):0, rise=easeOut(e)*(1-sink);
          const roar=fenetre(p,7.4,10.0,.3), n=36, S=p/C*TAU, dn=(1-rise)*46, spine=[];
          for(let i=0;i<=n;i++){ const t=i/n, ny=smooth(.72,.97,t);
            const hump=15*Math.pow(Math.max(0,Math.sin(t*TAU*2.5-S+1.1)),.85)*smooth(0,.14,t);
            spine.push([lerp(24,206,t)-Math.sin(ny*Math.PI)*9, lerp(WL+5-hump,31+Math.sin(S*2)*1.2,ny)+dn*Math.sin(Math.PI*.5*(.3+.7*t))]); }
          const rad=i=>{ const t=i/n; return 2.4+5.6*smooth(0,.7,t)+2*smooth(.8,1,t); };
          for(let i=0;i<n;i++) disc(b,spine[i][0],spine[i][1],rad(i)+1,OUT);
          for(let i=0;i<n;i++){ const sp=spine[i], r=rad(i), t=i/n, v=smooth(.7,.9,t);
            disc(b,sp[0],sp[1],r,volc(sp[0],sp[1],r,r,LV)); disc(b,sp[0]-v*r*.55,sp[1]+(1-v)*r*.5,r*.58,[250,238,190],.95);
            if(i>4&&i%3===0){ const q=spine[i+1], tx=q[0]-sp[0], ty=q[1]-sp[1], l=Math.hypot(tx,ty)||1, nx=ty/l, ny=-tx/l;
              PG(b,[sp[0]-tx/l*r*.5+nx*r*.9,sp[1]-ty/l*r*.5+ny*r*.9, sp[0]+nx*r*1.9-tx/l*r*.6,sp[1]+ny*r*1.9-ty/l*r*.6, sp[0]+tx/l*r*.5+nx*r*.9,sp[1]+ty/l*r*.5+ny*r*.9],FY[1],1,1); } }
          const hd=spine[n], hx=hd[0], hy=hd[1], jaw=2+roar*8;
          PG(b,[hx+3,hy-7,hx+7,hy-23,hx+10,hy-9,hx+15,hy-22,hx+16,hy-6,hx+22,hy-14,hx+17,hy+2,hx+3,hy+2],FY[1]);
          ER2(b,hx-3,hy,15,11,-.1,LV);
          ER2(b,hx-15,hy+1.5,9,6.2,-.05,LV);
          poly(b,[hx-24,hy+3,hx-5,hy+3,hx-8,hy+8+jaw,hx-22,hy+7+jaw],[136,24,52]);
          for(const q of [-21,-16.4,-11.6]) poly(b,[hx+q,hy+3,hx+q+1.7,hy+6.4,hx+q+3.4,hy+3],[255,255,248]);
          ER2(b,hx-14,hy+9+jaw,9,3.6,.05,LV);
          for(const q of [-19,-13]) poly(b,[hx+q,hy+7+jaw,hx+q+1.6,hy+3.6+jaw,hx+q+3.2,hy+7+jaw],[255,255,248]);
          ellipse(b,hx-21.4,hy-3,1.4,1,[60,30,70]);
          const bl=blinkAt(p,[8.6]); eye(b,hx-6,hy-4.4,3.4,bl,-.3,0,[236,40,60],[255,236,200]);
          line(b,hx-11,hy-9,hx-2,hy-6.8,1.8,OUT);
          for(const sg of [-1,1]){ const pp=[]; for(let i=0;i<=9;i++){ const k=i/9; pp.push(hx-22-k*34, hy+4+sg*k*8+Math.sin(k*5-S*3)*3.2*k); } polyline(b,pp,2.2,OUT); polyline(b,pp,1.2,[250,242,200]); }
          if(roar>.05) for(let k=0;k<4;k++){ const f=ph(p,C,4,k,4); arc(b,hx-24,hy+6,6+f*30,1.2,Math.PI-.8,Math.PI+.8,[200,236,255],roar*(1-f)*.8,true); } }
        waterFront(b,p);
        if(gl>0){ const cx=showK?146:186, cy=showK?WL-14:30; glow(b,cx,cy,20+gl*8,[90,140,255],.3*gl); for(let i=0;i<10;i++){ const a=i/10*TAU+p, d=10+gl*30; line(b,cx+Math.cos(a)*d*.4,cy+Math.sin(a)*d*.4,cx+Math.cos(a)*d,cy+Math.sin(a)*d,1.4,[150,190,255],.25*gl,true); } }
        title(b,'MAGICARPE',8,8,11,[255,230,120],[255,120,60]);
        bloom(b,.2,2,190);
      });
  }

  /* ═══ DRACAUFEU ═════════════════════════════════════════════════════ */
  {
    const C=10;
    const OR=[[255,196,120],[238,128,48],[160,64,28]], WG=[[96,206,208],[40,140,166],[22,80,118]], CR=[[255,244,200],[246,210,140],[200,150,84]];
    const bgD=skyBg('dracau',[44,106,214],[170,214,248],a=>{ glow(a,214,48,60,[255,230,170],.3); });
    const cloud=(b,x,y,s,a,col)=>{ ellipse(b,x,y,16*s,4.4*s,col,a); ellipse(b,x+8*s,y-3*s,10*s,4.2*s,col,a); ellipse(b,x-8*s,y-2*s,9*s,3.6*s,col,a); };
    const tear=[0,-1,.45,-.45,.9,.05,.75,.55,0,.95,-.75,.55,-.9,.05,-.45,-.45];
    const flame=(b,x,y,s,p)=>{ const f=(n,q)=>Math.sin((p/C*n+q)*TAU), h=13*s*(1+.12*f(30,0)+.08*f(50,.3)), w=4.8*s*(1+.1*f(40,.5)), sw=2*s*f(20,.2);
      glow(b,x,y-h*.4,12*s,[255,120,30],.45);
      const Lf=k=>{ const r=tear.slice(); for(let i=0;i<r.length;i+=2){ const yy=r[i+1]; r[i]=x+r[i]*w*k+(yy<0?sw*(-yy)*k:0); r[i+1]=y+(yy<0?yy*h*k:yy*w*k); } return r; };
      poly(b,Lf(1),[236,70,24]); poly(b,Lf(.74),[255,150,34]); poly(b,Lf(.46),[255,226,110]); };
    // cone de feu : colonnes au profil elargi, bruit en sinus periodiques, extinction en fondu
    const fireCone=(b,mx,my,len,p,k)=>{
      const x1=Math.min(255,Math.floor(mx+len)), w1=p/C*TAU;
      for(let x=Math.floor(mx);x<=x1;x++){
        const d=(x-mx)/len, hw=2.4+14*Math.pow(d,.8), yc=my+d*3+Math.sin(d*9-w1*4)*1.6*d;
        const y0=Math.max(0,Math.floor(yc-hw*1.5)), y1=Math.min(63,Math.ceil(yc+hw*1.5)), fd=(1-Math.pow(d,1.4))*k;
        for(let y=y0;y<=y1;y++){
          const u=Math.abs(y-yc)/hw, n=.5+.5*(Math.sin(x*.23-w1*10+y*.5)*.55+Math.sin(x*.11-w1*6-y*.35)*.45);
          const h=(1-u*(.7+.6*n))*fd*(.75+.4*n)*(1+(1-d)*.4);
          if(h<=.04) continue;
          const col=h>.78?[255,250,196]:h>.5?mix([255,200,72],[255,250,196],(h-.5)/.28):h>.26?mix([255,118,24],[255,200,72],(h-.26)/.24):mix([196,40,22],[255,118,24],clamp((h-.04)/.22,0,1));
          setPx(b,x,y,col[0],col[1],col[2],clamp(h*4.5,0,1)); } } };
    P('dracaufeu','Dracaufeu','LANCE-FLAMMES',
      "Dracaufeu fend le ciel au-dessus des nuages, ailes déployées en V, et crache un lance-flammes qui balaie toute la largeur de la dalle jusqu'à s'éteindre en volutes.",
      'Vol battu, lance-flammes en cône vivant, nuages en parallaxe, lueur chaude',C,
      [['#ee8030','Orange Dracaufeu'],['#28a0b8','Ailes bleu-vert'],['#fff0be','Ventre'],['#2c6ad6','Ciel']],
      function(b,t){
        const p=t%C, X=92, Y=43+2*Math.sin(p/C*TAU*2), fl=fenetre(p,2.4,7.8,.7);
        b.set(bgD);
        for(let i=0;i<6;i++){ const x=((rnd(i,1)*300-p/C*300)%300+300)%300-30; cloud(b,x,10+rnd(i,2)*40,1.1+rnd(i,3)*.6,.5,[170,186,222]); }
        for(let i=0;i<8;i++){ const x=((rnd(i,7)*300-p/C*600)%300+300)%300-30, y=58+rnd(i,8)*4; ellipse(b,x,y,30,9,[128,142,184]); ellipse(b,x+14,y-4,20,7,[160,174,210]); }
        const flap=Math.sin(p/C*TAU*10), L=(x,y)=>[X+x,Y+y];
        const wing=(sh,ang,len,dark)=>{
          const T=[sh[0]+Math.cos(ang)*len, sh[1]+Math.sin(ang)*len*.95], B=[sh[0]-30, sh[1]+17-flap*2], E=[T];
          for(let i=1;i<=4;i++){ const k=i/4; E.push([lerp(T[0],B[0],k), lerp(T[1],B[1],k)]); }
          const pts=[sh[0],sh[1],T[0],T[1]];
          for(let i=1;i<=4;i++){ const a=E[i-1], c=E[i], m=[(a[0]+c[0])/2+(sh[0]-(a[0]+c[0])/2)*.28,(a[1]+c[1])/2+(sh[1]-(a[1]+c[1])/2)*.28]; pts.push(m[0],m[1],c[0],c[1]); }
          PG(b,pts,(x,y)=>mix(WG[0],WG[2],clamp(((x-sh[0])*.4+(y-sh[1])*.5+10)/40,0,1)*(dark?1:.75)+(dark?.2:0)));
          for(let i=1;i<=4;i++) line(b,sh[0],sh[1],E[i][0],E[i][1],1,WG[2],.75);
          line(b,sh[0],sh[1],T[0],T[1],3.4,OUT); line(b,sh[0],sh[1],T[0],T[1],2.2,OR[1]); disc(b,T[0],T[1],1.2,CR[0]); };
        wing(L(-3,-10),-1.95+flap*.3,26,true);
        { const tp=[...L(-9,6),...L(-19,13),...L(-30,12),...L(-37,5),...L(-39,-3)], ws=[9.4,8.4,7,5.4];
          for(let i=0;i<4;i++) line(b,tp[i*2],tp[i*2+1],tp[i*2+2],tp[i*2+3],ws[i]+2,OUT);
          for(let i=0;i<4;i++) line(b,tp[i*2],tp[i*2+1],tp[i*2+2],tp[i*2+3],ws[i],OR[1]);
          line(b,tp[0],tp[1],tp[4],tp[5]+1.4,2,CR[1],.7);
          flame(b,tp[8]-1,tp[9]-3,1.15,p); }
        for(const q of [-2,8]){ const h=L(q,7), f=L(q-8,16); CP(b,h[0],h[1],f[0],f[1],6,OR); const ft=L(q-9,17.4); E(b,ft[0],ft[1],5,2.6,OR); for(let k=0;k<3;k++) dot(b,ft[0]-3+k*1.8,ft[1]+2,.8,CR[0]); }
        const bc=L(0,-1); E(b,bc[0],bc[1],14.4,14,OR);
        const bl=L(4,1); ellipse(b,bl[0],bl[1],8.2,11.4,CR[1]); ellipse(b,bl[0]-2,bl[1]-3,3.4,6,CR[0],.6);
        for(let k=0;k<4;k++) line(b,bl[0]-6,bl[1]-7+k*4.6,bl[0]+6,bl[1]-7+k*4.6,.8,CR[2],.55);
        const nk=L(12,-9); E(b,nk[0],nk[1],7.6,9.6,OR); ellipse(b,nk[0]+2.4,nk[1]+1,3.8,6.6,CR[1],.9);
        const jaw=fl*4.2, hc=L(21,-17);
        for(const q of [[17,-22,3,-30,10,-21],[18,-19,6,-22,12,-16]]){ PG(b,q.map((v,i)=>i%2?Y+v:X+v),CR[1]); }
        E(b,hc[0],hc[1],10.6,8.6,OR); hl(b,hc[0]-3,hc[1]-5,4,1.6,.4);
        const sn=L(30,-14); E(b,sn[0],sn[1],7.4,5,OR);
        poly(b,[X+24,Y-12.6,X+36,Y-12.6,X+35,Y-11.6+jaw*.9,X+24,Y-9.6+jaw*.4],[130,24,40]);
        { const jw=L(30,-8.8+jaw); E(b,jw[0],jw[1],6.4,2.8,OR); }
        dot(b,X+35.4,Y-16,.9,OR[2]);
        eye(b,hc[0]+3.4,hc[1]-2.2,2.6,blinkAt(p,[1.0,8.6]),.5,0,[30,120,150],[255,255,255]); line(b,hc[0]-.6,hc[1]-6.2,hc[0]+7,hc[1]-4.2,1.3,OUT);
        { const s0=L(8,-3), s1=L(15,5); CP(b,s0[0],s0[1],s1[0],s1[1],4.6,OR); for(let k=0;k<3;k++) dot(b,s1[0]+k*1.4-1,s1[1]+2.4,.8,CR[0]); }
        wing(L(3,-10),-1.38+flap*.3,29,false);
        const mx=X+36, my=Y-12+jaw*.4;
        if(fl>.01){ fireCone(b,mx,my,easeOut(fl)*(256-mx),p,fl);
          for(let i=0;i<14;i++){ const f=ph(p,C,3,i,14), x=mx+f*(256-mx)*easeOut(fl), y=my+4+f*14+Math.sin(i*5)*5; dot(b,x,y,1,[255,170,50],(1-f)*.8*fl,true); }
          glow(b,mx+24,my,16,[255,170,60],.22*fl); glow(b,mx+90,my+6,34,[255,110,30],.08*fl); }
        const T2='DRACAUFEU', w2=titleW(T2,11); rrect(b,243-w2,5,w2+10,17,4,[8,18,48],.62); title(b,T2,248-w2,8,11,[255,176,64],[255,100,30]);
        bloom(b,.18,2,200);
      });
  }
})();

/* ═════ MARIO & CIE — 7 animations ═════
   Realise par domo-lab31 - Kenny3231
   Fan-art original en formes vectorielles : Mario, Luigi, Peach, Bowser, Toad,
   Harmonie et ses Lumas, le Lapin Cretin. Aucun sprite officiel reutilise. */
(()=>{
  /* ── Boite a outils locale ─────────────────────────────────────────── */
  const D=[16,10,28], WH=[252,252,255];
  const hi=c=>[Math.min(255,c[0]*1.16+24),Math.min(255,c[1]*1.16+24),Math.min(255,c[2]*1.16+24)];
  const lo=c=>[c[0]*.7,c[1]*.66,c[2]*.74];
  const CA={};
  const cached=(b,k,f)=>{ if(!CA[k]){ const a=newBuf(); f(a); CA[k]=a; } b.set(CA[k]); };
  /* clignement : 1 = ouvert, 0 = ferme ; n clignements par cycle */
  const blink=(p,C,n,ph)=>{ const q=(((p/C*n+(ph||0))%1)+1)%1; return q<.93?1:1-Math.sin((q-.93)/.07*Math.PI); };
  const par=q=>q<=0||q>=1?0:4*q*(1-q);                 // arc de saut parabolique
  const spark=(b,x,y,r,c,a)=>star(b,x,y,r,r*.26,4,0,c||[255,250,200],a==null?1:a,true);

  /* sphere ombree (lumiere haut-gauche) avec contour */
  function ball(b,cx,cy,rx,ry,c,ol){
    if(ol!==0) ellipse(b,cx,cy,rx+.9,ry+.9,ol||D);
    const h=hi(c), l=lo(c), ax=cx-rx*.35, ay=cy-ry*.45, rr=Math.max(rx,ry)*1.5;
    ellipse(b,cx,cy,rx,ry,(x,y)=>mix(h,l,clamp(Math.hypot(x-ax,y-ay)/rr,0,1)));
  }
  /* polygone ombre avec contour ; pts absolus */
  function blob(b,pts,c,ol){
    let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;
    for(let i=0;i<pts.length;i+=2){ if(pts[i]<x0)x0=pts[i]; if(pts[i]>x1)x1=pts[i]; if(pts[i+1]<y0)y0=pts[i+1]; if(pts[i+1]>y1)y1=pts[i+1]; }
    if(ol!==0) polyline(b,pts.concat(pts[0],pts[1]),1.7,ol||D,1);
    const h=hi(c), l=lo(c), w=x1-x0, hh=y1-y0, ax=x0+w*.3, ay=y0+hh*.15, rr=Math.hypot(w,hh)*.8;
    poly(b,pts,(x,y)=>mix(h,l,clamp(Math.hypot(x-ax,y-ay)/rr,0,1)));
  }
  /* « stylo » : coordonnees locales (origine aux pieds, y vers le bas), echelle sx/sy, miroir fl */
  function pen(b,cx,cy,sx,sy,fl){
    fl=fl||1; const ex=sx*fl, m=(sx+sy)/2, X=u=>cx+u*ex, Y=v=>cy+v*sy;
    const T=pts=>{ const r=new Array(pts.length); for(let i=0;i<pts.length;i+=2){ r[i]=cx+pts[i]*ex; r[i+1]=cy+pts[i+1]*sy; } return r; };
    return {X,Y,T,m,
      ball:(u,v,rx,ry,c,ol)=>ball(b,X(u),Y(v),rx*sx,ry*sy,c,ol),
      blob:(p,c,ol)=>blob(b,T(p),c,ol),
      poly:(p,c,a,add)=>poly(b,T(p),c,a==null?1:a,add),
      pl:(p,w,c,a)=>polyline(b,T(p),w*m,c,a==null?1:a),
      ln:(u0,v0,u1,v1,w,c,a)=>line(b,X(u0),Y(v0),X(u1),Y(v1),w*m,c,a==null?1:a),
      disc:(u,v,r,c,a,add)=>disc(b,X(u),Y(v),r*m,c,a,add),
      el:(u,v,rx,ry,c,a,add)=>ellipse(b,X(u),Y(v),rx*sx,ry*sy,c,a==null?1:a,add),
      glow:(u,v,r,c,k)=>glow(b,X(u),Y(v),r*m,c,k)
    };
  }
  /* oeil : blanc, iris, pupille, reflet ; op = ouverture 0..1 */
  function eye(g,u,v,rx,ry,op,iris,lx,ly){
    if(op<.2){ g.ln(u-rx,v+ry*.3,u+rx,v+ry*.3,.9,D); return; }
    const ee=ry*op;
    g.el(u,v,rx+.45,ee+.45,D); g.el(u,v,rx,ee,WH);
    const px=u+(lx||0)*rx*.38, py=v+(ly||0)*ee*.3, r=Math.min(rx,ee)*.64;
    g.disc(px,py,r,iris||[50,90,200]); g.disc(px,py,r*.52,[8,8,18]);
    g.disc(px+rx*.22,py-ee*.34,Math.max(.5,r*.34),WH);
  }
  /* titre : degrade vertical c0->c1 avec contour sombre */
  function title(b,str,x,y,size,c0,c1,dk){
    const th=size*.2, col=(px,py)=>mix(c0,c1,clamp((py-y)/size,0,1));
    vtext(b,str,x+.8,y+1.2,size,dk||[8,4,22],{th:th+size*.2,a:.92});
    vtext(b,str,x,y,size,col,{th});
  }
  function cloud(b,x,y,s,a){
    const c=[226,232,246];
    ellipse(b,x,y+3*s,13.5*s,4.6*s,[150,168,206],a==null?1:a);
    ellipse(b,x-7*s,y,6*s,5*s,c,a==null?1:a); ellipse(b,x+1*s,y-3*s,8*s,7*s,c,a==null?1:a);
    ellipse(b,x+8*s,y,6.5*s,5*s,c,a==null?1:a); ellipse(b,x,y+1.6*s,13*s,3.8*s,c,a==null?1:a);
  }
  function coin(b,x,y,r,ph){
    const w=Math.max(.45,Math.abs(Math.cos(ph)))*r;
    ellipse(b,x,y,w+.9,r+.9,[150,70,0]); ellipse(b,x,y,w,r,[255,208,40]);
    if(w>1.6){ ellipse(b,x,y,w*.5,r*.72,[255,240,150]); line(b,x-w*.45,y-r*.55,x-w*.45,y+r*.2,.8,[255,255,230],.8); }
  }
  /* bloc ? / brique / bloc vide, cote c, coin haut-gauche */
  function qblock(b,x,y,c,empty){
    rect(b,x,y,c,c,[60,20,0]);
    rect(b,x+.8,y+.8,c-1.6,c-1.6,empty?[170,110,60]:[252,176,24]);
    rect(b,x+.8,y+.8,c-1.6,1.3,empty?[210,150,90]:[255,226,120]);
    rect(b,x+.8,y+c-2.1,c-1.6,1.3,empty?[110,64,30]:[196,104,0]);
    for(const [dx,dy] of [[1.6,1.6],[c-2.8,1.6],[1.6,c-2.8],[c-2.8,c-2.8]]) rect(b,x+dx,y+dy,1.2,1.2,empty?[90,50,20]:[120,50,0]);
    if(empty){ rect(b,x+2.6,y+2.6,c-5.2,c-5.2,[120,72,34]); rect(b,x+2.6,y+2.6,c-5.2,.9,[84,46,20]); rect(b,x+2.6,y+c-3.5,c-5.2,.9,[206,150,92]);
      rect(b,x+c/2-2.2,y+c/2-.5,4.4,1,[96,56,26]); }
    if(!empty){ const sz=c*.56, w=vtextW('?',sz);
      vtext(b,'?',x+c/2-w/2+.7,y+c*.22+.7,sz,[120,50,0],{th:1.5});
      vtext(b,'?',x+c/2-w/2,y+c*.22,sz,[255,250,225],{th:1.5}); }
  }
  function brick(b,x,y,c){
    rect(b,x,y,c,c,[70,22,0]); rect(b,x+.7,y+.7,c-1.4,c-1.4,[206,86,24]);
    rect(b,x+.7,y+c*.5-.3,c-1.4,.8,[80,26,4]); rect(b,x+c*.5-.3,y+.7,.8,c*.5-1,[80,26,4]);
    rect(b,x+c*.25-.3,y+c*.5+.4,.8,c*.5-1.1,[80,26,4]); rect(b,x+c*.75-.3,y+c*.5+.4,.8,c*.5-1.1,[80,26,4]);
    rect(b,x+.7,y+.7,c-1.4,1,[255,160,90],.7);
  }
  const SKIN=[255,208,162];

  /* ── Mario et Luigi : meme corps, palettes et proportions differentes ─────────── */
  function plumber(b,cx,cy,s,o){
    const P=o.pal, air=o.air||0, sq=o.sq||0, fl=o.fl||1, bl=o.bl==null?1:o.bl, lk=o.look||[0,0];
    const sx=s*(o.wx||1)*(1+sq*.1), sy=s*(o.hy||1)*(1-sq*.13);
    const g=pen(b,cx,cy,sx,sy,fl), gu=pen(b,cx,cy+(o.br||0)*sy,sx,sy,fl);
    const a1=o.arm||0, a2=o.arm2||0, SHOE=[122,64,24];
    const feet=[[-5.4-air*3.6,-2.4-air*5],[5.4+air*3,-2.4-air*9]];
    for(let i=0;i<2;i++) g.ln(i?4.6:-4.6,-15,feet[i][0],feet[i][1]-2,10,D);
    for(let i=0;i<2;i++){ const hx=i?4.6:-4.6, f=feet[i];
      g.ln(hx,-15,f[0],f[1]-2,8.4,P.over); g.ln(hx-1.8,-15,f[0]-1.8,f[1]-2.5,1.5,hi(P.over),.75); }
    for(let i=0;i<2;i++) g.ball(feet[i][0]+.9,feet[i][1],6,3.5,SHOE);
    gu.ball(0,-15.5,9.7,4,P.over);
    gu.ball(0,-22.5,9.6,8,P.shirt);
    gu.blob([-6.8,-27.5,6.8,-27.5,8.4,-16.5,-8.4,-16.5],P.over);
    for(const sg of [-1,1]){ gu.ln(sg*5.2,-29,sg*5.6,-25.5,3.2,D); gu.ln(sg*5.2,-29,sg*5.6,-25.5,2.2,P.over); gu.ball(sg*5.8,-24.4,1.3,1.3,[255,216,64]); }
    const hF=[lerp(13.8,18,a1),lerp(-15.5-air*4,-47,a1)], hB=[lerp(-14,-18,a2),lerp(-15.5-air*3,-47,a2)];
    for(const [sh,h] of [[[-10.2,-25.5],hB],[[10.2,-25.5],hF]]){
      gu.ln(sh[0],sh[1],h[0],h[1],6.6,D); gu.ln(sh[0],sh[1],h[0],h[1],5.2,P.shirt); gu.ball(h[0],h[1],3.9,3.7,WH); }
    // tete
    gu.ball(-10.6,-37.5,2.3,2.9,P.skin); gu.ball(10.6,-37.5,2.3,2.9,P.skin);
    gu.ball(0,-37.8,10.8,10.6,P.skin);
    gu.el(0,-34,8.8,7.4,[255,224,186],.75); gu.ball(-9.9,-34.6,1.5,2.6,P.hair,0); gu.ball(9.9,-34.6,1.5,2.6,P.hair,0);
    eye(gu,-3.7,-34.6,2.6,3.5,bl,P.iris||[50,100,225],lk[0],lk[1]); eye(gu,3.7,-34.6,2.6,3.5,bl,P.iris||[50,100,225],lk[0],lk[1]);
    const nz=o.nose||1;
    gu.ball(0,-31.6,3.8*nz,3.1*nz,[255,184,138]); gu.disc(-1.1,-32.8,1.1,[255,240,222],.9);
    gu.blob([-8.6,-28.8,-5.2,-30.2,-2.2,-29.2,0,-28.6,2.2,-29.2,5.2,-30.2,8.6,-28.8,7.4,-26.4,3.6,-27.2,0,-27.6,-3.6,-27.2,-7.4,-26.4],P.stache||[84,44,16]);
    if(o.open>0){ gu.el(0,-24.2,3,1.9*o.open+.3,[110,14,28]); gu.el(0,-23.4,1.8,.8*o.open,[240,100,110]); }
    else gu.pl([-3,-25,0,-23.8,3,-25],.9,[130,50,36]);
    // casquette
    gu.blob([-11.4,-41.5,-10.8,-47,-7.2,-51.2,-2.5,-53,2.5,-53,7.2,-51.2,10.8,-47,11.4,-41.5,7,-40.2,0,-39.8,-7,-40.2],P.cap);
    gu.ball(0,-40.8,12,2.2,P.capD);
    gu.ln(-7.6,-50,-3.6,-52,1.3,hi(P.cap),.8);
    gu.ball(0,-46.8,5.2,4.9,WH);
    const sz=6.4*s*(o.hy||1), lw=vtextW(P.letter,sz);
    vtext(b,P.letter,gu.X(0)-lw/2+.2,gu.Y(-46.8)-sz/2,sz,P.cap,{th:Math.max(.9,sz*.22)});
  }
  const PMARIO={cap:[226,30,36],capD:[160,12,26],shirt:[226,30,36],over:[40,88,214],skin:SKIN,hair:[88,42,14],letter:'M'};
  const PLUIGI={cap:[36,170,72],capD:[18,108,46],shirt:[36,170,72],over:[50,72,206],skin:SKIN,hair:[96,54,22],letter:'L',iris:[40,150,90]};

  /* ═════════════ 1 — MARIO ═════════════ */
  {
    const C=8;
    const bgMario=a=>{
      vgrad(a,[28,60,156],[72,120,206]);
      for(const [x,w,h] of [[30,50,24],[158,58,20],[238,48,26]]) ellipse(a,x,64,w,h,[66,148,84]);
      for(const [x,w,h] of [[84,44,30],[200,46,24],[6,36,22]]){
        ellipse(a,x,64,w+1.6,h+1.6,[16,84,36]);
        ellipse(a,x,64,w,h,(px,py)=>mix([62,158,66],[26,108,46],clamp((py-(64-h))/h,0,1)));
        ellipse(a,x-5,64-h*.62,1.3,3.4,[10,56,22]); ellipse(a,x+5,64-h*.62,1.3,3.4,[10,56,22]);
      }
      rect(a,0,59,W,5,[196,76,16]); rect(a,0,59,W,1.2,[255,170,80]); rect(a,0,61.6,W,.7,[104,32,4]);
      for(let x=0;x<W;x+=16){ rect(a,x,59,.8,2.6,[104,32,4]); rect(a,x+8,61.6,.8,2.4,[104,32,4]); }
      const pg=(x0,x1)=>px=>{ const k=(px-x0)/(x1-x0); return mix([22,118,40],[150,242,138],k<.35?k/.35*.9:.9-(k-.35)/.65*.9); };
      rrect(a,211,37,32,9,2,[8,40,16]); rrect(a,212,38,30,7,1.5,pg(212,242));
      rect(a,214.5,45,25,14,[8,40,16]); rect(a,215.5,45,23,14,pg(215.5,238.5));
    };
    P('mario','Mario','SUPER MARIO',
      "Mario saute la tête la première dans un bloc ? : la pièce jaillit et tourne, puis il lève les poings devant un décor de niveau avec collines, tuyau et Goomba qui patrouille.",
      'Saut + bloc ? + pièce + décor de niveau',C,
      [['#e52521','Casquette'],['#2f5fd6','Salopette'],['#fbd000','Pièce'],['#5c94fc','Ciel']],
      function(b,t){
        const p=t%C, u=p/C;
        cached(b,'mario',bgMario);
        cloud(b,98,40,.8); cloud(b,200+6*Math.sin(u*TAU),9,.75); cloud(b,236,40,.6);
        // Goomba
        { const gx=190+17*Math.sin(u*TAU), dir=Math.cos(u*TAU)>0?1:-1, st=Math.abs(Math.sin(u*TAU*16));
          const g=pen(b,gx,59-st*.8,1,1,dir);
          g.ball(-3.6,-1.6,3.6,2.2+st*.5,[70,36,12]); g.ball(3.6,-1.6,3.6,2.2+(1-st)*.5,[70,36,12]);
          g.ball(0,-6.2,3.6,3.8,[238,206,150]);
          g.blob([-8.5,-8,-7,-14,-2,-17,2,-17,7,-14,8.5,-8,4,-6.8,-4,-6.8],[170,92,32]);
          g.ln(-4.4,-11.6,-1.2,-10.4,1.1,D); g.ln(4.4,-11.6,1.2,-10.4,1.1,D);
          g.el(-2.6,-9.6,1.5,2,WH); g.el(2.6,-9.6,1.5,2,WH); g.disc(-2.2,-9.2,.8,D); g.disc(2.2,-9.2,.8,D); }
        // blocs
        const HOPS=[[1.0,.9],[4.2,.9]];
        let jy=0, air=0, sq=0, bump=0, coinT=-1, arm=0, cheer=0;
        for(const [t0,d] of HOPS){
          const q=(p-t0)/d;
          if(q>0&&q<1){ jy=Math.max(jy,3.6*par(q)); air=Math.max(air,smooth(0,.12,q)*smooth(1,.88,q)); arm=Math.max(arm,Math.sin(q*Math.PI)); }
          if(q>-.16&&q<0) sq=Math.max(sq,.75*(1+q/.16));
          if(q>=1&&q<1.2) sq=Math.max(sq,.7*(1-(q-1)/.2));
          if(q>.5&&q<.78) bump=Math.max(bump,3.2*Math.sin((q-.5)/.28*Math.PI));
          const tc=p-(t0+.5*d); if(tc>0&&tc<1.3) coinT=tc;
        }
        if(p>5.5&&p<7.7){ cheer=1; arm=1; }
        for(let i=0;i<5;i++){ const x=114+i*12;
          if(i===2) qblock(b,x,2-bump,12,false); else brick(b,x,2,12); }
        if(coinT>=0){
          const k=coinT/1.3, cy=lerp(9,3.4,easeOut(Math.min(1,coinT/.35)))+Math.max(0,coinT-.7)*3;
          const r=Math.min(1,coinT/.18)*3.6, fade=1-smooth(.78,1,k);
          if(fade>0){ coin(b,144,cy,r,coinT*16); if(coinT<.5) for(let n=0;n<6;n++){ const an=n/6*TAU+.4, rr=2+coinT*22; spark(b,144+Math.cos(an)*rr*1.3,cy+Math.sin(an)*rr*.8,1.9*(1-coinT*1.8),[255,236,140],Math.max(0,1-coinT*2)); } }
        }
        // Mario
        const hopy=cheer?Math.abs(Math.sin(u*TAU*5))*2.2:0;
        ellipse(b,144,60.4,11-jy*.4-hopy*.5,2.2,[0,0,0],.32);
        plumber(b,144,59-jy-hopy,.82,{pal:PMARIO,air:air||(cheer&&hopy>.4?.6:0),sq,arm,arm2:cheer?1:0,
          br:Math.sin(u*TAU*2)*.5,bl:blink(p,C,2,.3),open:cheer?1:(air>0?.8:0),look:air?[.6,-1]:[.6,0]});
        // textes
        title(b,'MARIO',8,10,15,[255,96,84],[206,22,34]);
        if(cheer){ const q=Math.min(1,(p-5.5)/.3), sc=1+.18*Math.sin(q*Math.PI)*(1-q*.4), S=9*sc, T="LET'S GO !", w=vtextW(T,S);
          title(b,T,246-w,20-(S-9)/2,S,[255,238,90],[255,140,30],[110,16,8]); }
      });
  }

  /* ═════════════ 2 — LUIGI ═════════════ */
  {
    const C=10;
    const bgLuigi=a=>{
      vgrad(a,[44,36,84],[16,14,38]);
      for(let x=0;x<W;x+=16) rect(a,x,0,8,46,[255,255,255],.03);
      rect(a,0,44,W,10,[46,28,38]); rect(a,0,44,W,1.3,[130,84,76]); rect(a,0,53,W,1,[20,10,16]);
      for(let x=4;x<W;x+=24){ rect(a,x,46,.8,7,[26,14,20]); rect(a,x+8,46,10,.7,[26,14,20],.0); }
      rect(a,0,54,W,10,[34,20,24]); for(let y=56;y<64;y+=3) rect(a,0,y,W,.7,[18,8,12]);
      for(let x=0;x<W;x+=28) rect(a,x+((x/28)%2)*14,54,.8,10,[18,8,12]);
      // fenetre au clair de lune + rideaux
      rrect(a,170,7,36,36,2,[100,64,48]); rrect(a,172,9,32,32,1,(px,py)=>mix([34,52,118],[96,116,196],clamp((py-9)/32,0,1)));
      disc(a,194,18,5.4,[252,250,226]); disc(a,192.6,16.8,5.2,[226,226,210],.5);
      rect(a,187.4,9,1.2,32,[100,64,48]); rect(a,172,24.4,32,1.2,[100,64,48]);
      poly(a,[160,4,172,4,170,44,162,44],[120,24,40]); poly(a,[206,4,218,4,214,44,206,44],[120,24,40]);
      for(let k=0;k<4;k++){ line(a,163+k*2,6,164+k*2,42,.7,[70,10,22],.6); line(a,208+k*2,6,209+k*2,42,.7,[70,10,22],.6); }
      // portraits
      for(const [x,y,w,h] of [[126,12,22,28],[226,14,22,26]]){
        rect(a,x-2,y-2,w+4,h+4,[190,140,56]); rect(a,x-1,y-1,w+2,h+2,[70,46,18]); rect(a,x,y,w,h,[24,20,34]);
        ellipse(a,x+w/2,y+h*.42,w*.3,h*.26,[86,78,100]); ellipse(a,x+w/2,y+h+2,w*.55,h*.34,[60,54,76]);
        disc(a,x+w/2-3,y+h*.38,1.2,[250,220,80]); disc(a,x+w/2+3,y+h*.38,1.2,[250,220,80]);
      }
      // chandelier mural
      rect(a,246,30,5,2,[190,140,56]); rect(a,247.6,32,1.8,12,[190,140,56]); rect(a,244.5,44,8,2,[190,140,56]);
      rect(a,246.6,23,3.6,7,[236,226,200]);
    };
    const BOOS=[[152,32,8.5,0],[186,24,6.6,1],[220,46,9,2],[242,24,6.8,3],[172,48,7,4]];
    function boo(b,x,y,r,shy,lit,ph,wob){
      const rx=r*(1+.04*wob), ry=r*(.96-.03*wob);
      glow(b,x,y,r*1.7,[130,150,255],.3*(1-shy*.5));
      if(lit>0) glow(b,x,y,r*1.5,[255,230,150],.35*lit);
      ball(b,x,y,rx,ry,[236,238,252],[60,56,110]);
      ellipse(b,x-r*.3,y-r*.5,r*.4,r*.22,[255,255,255],.55);
      if(shy<.5){
        for(const sg of [-1,1]){ ellipse(b,x+sg*r*.36,y-r*.18,r*.15,r*.26,[18,10,36]); disc(b,x+sg*r*.36-r*.04,y-r*.3,r*.06,WH); }
        ellipse(b,x,y+r*.36,r*.56,r*.3,[70,14,70]);
        ellipse(b,x,y+r*.72,r*.26,r*.34,[240,96,140]); ellipse(b,x,y+r*.72,r*.26,r*.34,[255,150,180],.35); line(b,x,y+r*.5,x,y+r*.9,.7,[190,50,100],.8);
        for(const dx of [-.36,-.12,.12,.36]) poly(b,[x+dx*r-r*.1,y+r*.1,x+dx*r+r*.1,y+r*.1,x+dx*r,y+r*.3],WH);
      }
      { const k=smooth(0,1,shy);
        for(const sg of [-1,1]){ const hx=x+sg*r*lerp(.98,.4,k), hy=y+lerp(r*.2,-r*.16,k), hr=r*lerp(.28,.4,k);
          ball(b,hx,hy,hr,hr,[248,249,255]);
          if(k>.4) for(const d of [-1,0,1]) line(b,hx+d*hr*.4,hy-hr*.1,hx+d*hr*.4,hy-hr*.75,.7,[120,116,170],.8); } }
      if(shy>0){ const k=smooth(0,1,shy);
        if(shy>.5) for(const sg of [-1,1]) ellipse(b,x+sg*r*.62,y+r*.18,r*.2,r*.12,[255,150,190],.6); }
    }
    P('luigi','Luigi','LUIGI MANSION',
      "Luigi avance dans un manoir hanté, lampe torche au poing et genoux tremblants : le faisceau balaie la salle et les Boo, timides, se cachent le visage dès qu'ils sont éclairés.",
      'Lampe torche + Boo timides + manoir hanté',C,
      [['#22aa44','Chapeau vert'],['#3248ce','Salopette'],['#fff0a0','Faisceau'],['#e8e8ff','Boo']],
      function(b,t){
        const p=t%C, u=p/C;
        cached(b,'luigi',bgLuigi);
        // flammes de bougie
        for(const k of [0,1]) glow(b,248.4,21.4+Math.sin(u*TAU*9+k)*.4,5+Math.sin(u*TAU*12)*.6,[255,170,60],.75);
        const cx=100, cy=60, s=.74, wx=.9, hy=1.12;
        const sy=s*hy, sxx=s*wx;
        const ang=.05+.17*Math.sin(u*TAU);
        // position de la lampe (main avant levee)
        const hx=cx+13.4*sxx, hy2=cy-34.4*sy;
        const ox=hx+9*Math.cos(ang), oy=hy2+9*Math.sin(ang);
        // Boo : timidite selon l'angle dans le faisceau
        let scared=0; const bs=[];
        for(const [x0,y0,r,ph] of BOOS){
          const x=x0+7*Math.sin(u*TAU+ph*1.3), y=y0+5*Math.sin(u*TAU*2+ph);
          const an=Math.atan2(y-oy,x-ox), dd=Math.abs(an-ang), shy=smooth(.3,.17,dd);
          bs.push([x,y,r,shy,ph]); if(shy>scared) scared=shy;
        }
        // Luigi, tremblant
        const trem=Math.sin(u*TAU*100)*.5*(.3+scared*.7);
        ellipse(b,cx,61.2,12,2.3,[0,0,0],.4);
        plumber(b,cx+trem,cy-1,s,{pal:PLUIGI,wx,hy,nose:1.15,arm:.6,br:Math.sin(u*TAU*3)*.5,
          bl:blink(p,C,2,.6),open:scared>.4?1:.2,look:[1,Math.sin(ang*5)*.6]});
        // lampe torche
        const lx=hx+2*Math.cos(ang), ly=hy2+2*Math.sin(ang);
        line(b,lx,ly,ox,oy,5,D); line(b,lx,ly,ox,oy,3.6,[88,92,112]); line(b,lx,ly-.7,ox,oy-.7,1,[170,176,200],.8);
        ellipse(b,ox,oy,1.8,2.6,[255,246,190]);
        // faisceau
        const a0=ang-.21, a1=ang+.21, L=190;
        poly(b,[ox,oy,ox+Math.cos(a0)*L,oy+Math.sin(a0)*L,ox+Math.cos(a1)*L,oy+Math.sin(a1)*L],(x,y)=>{
          const d=Math.hypot(x-ox,y-oy), k=Math.max(0,1-d/210), m=Math.abs(Math.atan2(y-oy,x-ox)-ang)/.21, e=(1-m*m*.6)*k;
          return [150*e,136*e,70*e]; },1,true);
        glow(b,ox,oy,5,[255,236,170],.9);
        for(let i=0;i<16;i++){ const dd=((u*2+rnd(i,1))%1)*160+16, an=ang+(rnd(i,3)-.5)*.34;
          disc(b,ox+Math.cos(an)*dd,oy+Math.sin(an)*dd,.8,[255,244,190],.5*(1-dd/190),true); }
        for(const [x,y,r,shy,ph] of bs) boo(b,x,y,r,shy,shy,ph,Math.sin(u*TAU*3+ph));
        title(b,'LUIGI',8,10,15,[130,246,140],[28,156,70]);
        bloom(b,.28,2,150);
      });
  }

  /* ── Peach ─────────────────────────────────────────────────────────── */
  const GOLD=[238,194,62];
  function peach(b,cx,cy,s,o){
    const PINK=[255,142,200], sw=o.sw||0, bl=o.bl==null?1:o.bl;
    const g=pen(b,cx,cy,s,s,1), gu=pen(b,cx+(o.lean||0)*s,cy+(o.br||0)*s,s,s,1);
    gu.blob([-10.5,-52,-12.8,-42,-12,-31,-8.5,-26,8.5,-26,12,-31,12.8,-42,10.5,-52,5,-56.2,0,-57.4,-5,-56.2],GOLD);
    const hem=[]; for(let i=0;i<=8;i++) hem.push(lerp(23,-23,i/8)+sw*(1-Math.abs(i-4)/8), -2+(i%2?-1.8:.6));
    const sk=[-5,-27,5,-27,8,-22,12.6,-15,18.6+sw*.6,-8].concat(hem,[-18.6+sw*.6,-8,-12.6,-15,-8,-22]);
    g.blob(sk,PINK);
    for(const [a,c] of [[-7,-1],[-3,-.4],[0,0],[3,.5],[7,1]]) g.pl([a*.3,-25,a*.9+c*sw*.4,-14,a*1.6+c*sw*.8,-3.4],.9,[212,80,150],.5);
    g.pl(hem,1,[255,238,248],.75);
    gu.ball(0,-37,7,2.6,SKIN,0);
    gu.blob([-5.2,-27.5,5.2,-27.5,4.4,-36,1.8,-37.6,-1.8,-37.6,-4.4,-36],[255,164,208]);
    gu.ball(0,-34,2.1,2.1,[70,150,255]); gu.disc(-.6,-34.6,.6,WH);
    const hx=14+3*(o.wv||0), hy=-45+1.4*(o.wv2||0);
    for(const [sh,h] of [[[-7,-35],[-13,-21.5]],[[7,-35],[hx,hy]]]){
      gu.ln(sh[0],sh[1],h[0],h[1],4.4,D); gu.ln(sh[0],sh[1],h[0],h[1],3.2,SKIN); gu.ball(h[0],h[1],2.9,2.9,WH); }
    gu.ball(-7.2,-35.6,3.8,3.3,[255,206,230]); gu.ball(7.2,-35.6,3.8,3.3,[255,206,230]);
    gu.ball(0,-43,7.4,8.2,SKIN); gu.el(0,-41,5.8,6,[255,232,206],.7);
    for(const sg of [-1,1]){ eye(gu,sg*3.3,-43,2.4,3.1,bl,[60,140,255],0,0); gu.ln(sg*1.2,-47.6,sg*5.2,-47.2,.8,[150,110,40],.9); gu.ln(sg*5.3,-44.6,sg*6.6,-46.2,1,D); gu.el(sg*5.2,-39.6,1.7,1,[255,140,160],.5); gu.ball(sg*7.8,-40,1.1,1.5,[80,170,255],0); }
    gu.el(0,-38.4,1.7,.9,[238,56,88]); gu.el(-.3,-38.7,.7,.3,[255,170,190]);
    gu.blob([-8.4,-44,-7.6,-50.5,-3,-54,3,-54.4,7.6,-50.5,8.4,-44,6.6,-47.8,2,-50,-2,-50,-6.4,-47.8],GOLD);
    gu.blob([-9,-46,-11.4,-36,-9.5,-29,-7,-31,-7.6,-40],GOLD); gu.blob([9,-46,11.4,-36,9.5,-29,7,-31,7.6,-40],GOLD);
    gu.blob([-5.2,-52.2,-5.6,-56.6,-2.8,-54.6,0,-58.8,2.8,-54.6,5.6,-56.6,5.2,-52.2],[255,218,64]);
    gu.disc(0,-54.4,1.1,[236,40,60]); gu.disc(-3.2,-54,.8,[70,150,255]); gu.disc(3.2,-54,.8,[70,150,255]);
  }

  /* ═════════════ 3 — PRINCESSE PEACH ═════════════ */
  {
    const C=8;
    const bgPeach=a=>{
      vgrad(a,[70,34,108],[214,104,118]);
      glow(a,200,46,40,[255,170,110],.7);
      for(let i=0;i<30;i++) disc(a,rnd(i,1)*W,rnd(i,2)*22,.6,[255,230,230],.4);
      for(const [x,w,h,c] of [[40,70,26,[60,128,76]],[110,60,18,[52,116,70]],[250,50,22,[60,128,76]]]) ellipse(a,x,64,w,h,c);
      const wall=(x,y,w,h)=>{ rect(a,x-.9,y-.9,w+1.8,h+.9,[128,56,100]); rect(a,x,y,w,h,px=>mix([206,156,184],[150,100,132],clamp((px-x)/w,0,1))); };
      const roof=(cx,y,w,h)=>{ const p=[cx-w/2-2,y,cx+w/2+2,y,cx,y-h]; polyline(a,p.concat(p[0],p[1]),1.8,[128,40,84]); poly(a,p,(px,py)=>mix([255,120,170],[214,50,110],clamp((py-(y-h))/h,0,1))); };
      wall(176,30,50,29); wall(190,14,22,17); wall(158,26,18,33); wall(226,26,18,33);
      for(let x=176;x<224;x+=6) rect(a,x,27,3.4,3.4,[236,186,212]);
      roof(201,14,22,13); roof(167,26,18,14); roof(235,26,18,14);
      for(const fx of [167,235]){ line(a,fx,12,fx,5,.8,[128,40,84]); poly(a,[fx,5,fx+7,7,fx,9],[255,80,130]); }
      rect(a,195,44,12,15,[130,44,90]); ellipse(a,201,44,6,6,[130,44,90]); rect(a,200.6,40,.8,19,[90,24,60],.6);
      for(const [x,y] of [[163,34],[171,34],[231,34],[239,34],[181,36],[218,36],[199.6,19]]){ rect(a,x,y,3.4,6,[100,34,70]); rect(a,x+.6,y+.6,2.2,4.6,[255,212,110]); }
      disc(a,201,36,3.6,[110,34,80]); disc(a,201,36,2.8,[90,160,255]); star(a,201,36,2.3,.9,5,0,[255,255,255]);
      rect(a,0,57,W,7,[50,120,64]); rect(a,0,57,W,1.3,[100,176,92]);
      for(let i=0;i<46;i++){ const x=rnd(i,1)*W, y=59+rnd(i,2)*4.4; disc(a,x,y,1,i%3?[236,130,180]:[226,224,226]); disc(a,x,y,.4,[255,214,70]); }
    };
    P('peach','Princesse Peach','PRINCESSE',
      "Peach en robe rose sur la pelouse du château : elle salue de la main, sa couronne scintille et une pluie de pétales roses traverse toute la dalle.",
      'Robe qui ondule + couronne étincelante + pétales',C,
      [['#ff8ec8','Robe rose'],['#fad256','Cheveux et couronne'],['#4696ff','Broche'],['#ffeef6','Château']],
      function(b,t){
        const p=t%C, u=p/C;
        cached(b,'peach',bgPeach);
        for(const [x,y,s] of [[110,26,.8],[250,8,.6]]) cloud(b,x+5*Math.sin(u*TAU),y,s,.9);
        ellipse(b,124,60.4,18,2.6,[40,110,40],.35);
        peach(b,124,61,.87,{sw:3.4*Math.sin(u*TAU*2),lean:.5*Math.sin(u*TAU*2+1),br:Math.sin(u*TAU*4)*.35,bl:blink(p,C,2,.4),wv:Math.sin(u*TAU*4),wv2:Math.cos(u*TAU*4)});
        const sp=Math.pow(Math.max(0,Math.sin(u*TAU*2)),6);
        glow(b,124.7,61-58.8*.87,8,[255,230,120],.4+.4*sp);
        spark(b,124.7,61-55.6*.87,2+3*sp,[255,255,230],.4+.6*sp);
        for(let k=0;k<5;k++){ const q=((u*2+k/5)%1), an=k*2.4;
          spark(b,124+Math.cos(an)*(16+q*8),30+Math.sin(an)*(10+q*8),1.6*Math.sin(q*Math.PI)+.2,[255,246,200],Math.sin(q*Math.PI)); }
        for(let i=0;i<30;i++){
          const ph=rnd(i,1), q=(u*(1+i%2)+ph)%1, y=q*76-6, x=rnd(i,2)*W+14*Math.sin(u*TAU*(1+i%3)+ph*TAU), rt=u*TAU*(2+i%3)+ph*6;
          const c=Math.cos(rt), s=Math.sin(rt), pt=[0,-2.6,1.6,0,0,2.6,-1.6,0], r=[];
          for(let k=0;k<8;k+=2) r.push(x+pt[k]*c-pt[k+1]*s*.5, y+pt[k]*s*.5+pt[k+1]*c);
          poly(b,r,i%3?[255,150,196]:[255,208,228],.9);
        }
        title(b,'PEACH',8,10,15,[255,196,230],[255,104,172],[110,20,70]);
        bloom(b,.25,2,170);
      });
  }

  /* ── Bowser (de profil, regard vers +u) ─────────────────────────────── */
  function bowser(b,cx,cy,s,o){
    const fl=o.fl||1, jaw=o.jaw||0, bl=o.bl==null?1:o.bl;
    const g=pen(b,cx,cy,s,s,fl), gu=pen(b,cx,cy+(o.br||0)*s,s,s,fl);
    const GRN=[48,150,60], CRM=[250,238,198], ORG=[240,170,48], BEL=[255,228,146];
    for(const th of [92,122,152,182,212]){ const a=th*Math.PI/180, w=.19;
      gu.blob([-6+Math.cos(a-w)*20,-28-Math.sin(a-w)*19,-6+Math.cos(a)*31,-28-Math.sin(a)*30,-6+Math.cos(a+w)*20,-28-Math.sin(a+w)*19],CRM); }
    gu.ball(-6,-28,21,20,GRN);
    const hx=[]; for(let k=0;k<6;k++) hx.push(-6+Math.cos(k*Math.PI/3)*10.5,-28+Math.sin(k*Math.PI/3)*10);
    gu.pl(hx.concat(hx[0],hx[1]),1,[22,88,34],.75);
    for(let k=0;k<6;k++) gu.ln(-6+Math.cos(k*Math.PI/3)*10.5,-28+Math.sin(k*Math.PI/3)*10,-6+Math.cos(k*Math.PI/3)*20,-28+Math.sin(k*Math.PI/3)*19,1,[22,88,34],.6);
    gu.pl([-24,-18,-16,-8,-2,-6],1.6,[255,212,90],.8);
    g.ball(-6,-4,9,5.5,ORG); g.ball(10,-4,9.5,5.5,ORG);
    for(const x of [3.6,19.8]) for(const dy of [-5.2,-2.8]) g.ball(x,dy,1.9,1.4,CRM,0);
    gu.ball(2,-22,15,16,ORG);
    gu.ball(5,-20,10.5,12.5,BEL,0);
    for(const y of [-26,-21,-16]) gu.pl([-3,y,5,y+1.2,13,y],1,[200,146,56],.65);
    gu.ln(9,-30,22,-27,7.4,D); gu.ln(9,-30,22,-27,5.8,ORG);
    gu.ball(18,-27.6,3.6,4.8,[80,80,100]);
    gu.poly([15.6,-31,17.6,-36.4,19.8,-31],CRM); gu.poly([19.6,-30.6,23.4,-34.4,22.6,-29.6],CRM);
    gu.ball(25,-26,3.8,3.4,ORG); gu.poly([27.4,-28,32,-27.4,28,-25.4],CRM); gu.poly([27.4,-25,32,-24,28,-22.8],CRM);
    gu.blob([0,-44,-4,-50,-1,-54,-3,-60,4,-56,7,-62,11,-57,16,-61,17,-55,22,-53,20,-47,6,-47],[238,80,26]);
    gu.ball(11,-45,12,10.5,ORG);
    gu.el(20,-36.6+jaw*.5,7.6,1.2+jaw*.5,[118,12,22]);
    gu.ball(19,-34.8+jaw,8.2,3.3,[240,160,52]);
    if(jaw>1){ gu.el(20,-35.4+jaw*.8,4,.9+jaw*.2,[240,92,112]);
      gu.poly([15.4,-37.2,17.2,-37.2,16.3,-35],WH); gu.poly([22.4,-37.2,24.2,-37.2,23.3,-35],WH);
      gu.poly([15.6,-35.6+jaw,17.4,-35.6+jaw,16.5,-37.6+jaw],WH); }
    gu.ball(20.5,-43,9,6,[252,198,94]);
    gu.disc(26.6,-44.6,.9,D); gu.disc(24.2,-44.8,.7,D);
    if(bl>.3){ gu.el(14,-48.6,3,3.1,D); gu.el(14,-48.6,2.5,2.6,[255,238,170]); gu.disc(14.8,-48.4,1.2,[200,20,20]); gu.disc(15.2,-48.7,.5,D); }
    else gu.ln(11.6,-48.4,16.4,-48.4,1,D);
    gu.ln(9.2,-53.4,18.2,-49.4,3,D); gu.ln(9.2,-53.4,18.2,-49.4,1.8,[200,62,24]);
    gu.blob([4,-52,2.4,-62.4,10,-54.6],CRM); gu.blob([14,-54.4,20.8,-63.4,19.6,-52.4],CRM);
  }

  /* ═════════════ 4 — BOWSER ═════════════ */
  {
    const C=8;
    const FI=Array.from({length:40},(_,i)=>({ph:i/40,sd:rnd(i,1)-.5,s2:rnd(i,2)}));
    const bgBowser=a=>{
      vgrad(a,[22,4,26],[168,52,18]);
      for(let i=0;i<40;i++) disc(a,rnd(i,1)*W,rnd(i,2)*26,.6,[255,230,200],.2+.4*rnd(i,3));
      poly(a,[36,64,84,14,102,14,156,64],[38,12,20]);
      glow(a,93,14,16,[255,110,30],.8);
      for(const [x,w,h] of [[150,12,30],[166,16,40],[186,12,32],[200,18,44],[224,14,36],[244,18,42]]){
        rect(a,x,64-h-4,w,h+4,[26,10,20]); poly(a,[x-1,64-h-4,x+w+1,64-h-4,x+w/2,64-h-14],[26,10,20]);
        for(let k=0;k<3;k++) if(rnd(x,k)<.6) rect(a,x+w/2-1,64-h+k*9,2,3,[255,170,50]);
      }
      rect(a,150,57,106,7,[62,54,72]); rect(a,150,57,106,1.5,[110,100,122]);
      for(let x=150;x<256;x+=14){ rect(a,x,58.5,.8,5.5,[30,24,38]); rect(a,x+7,61,.8,3,[30,24,38]); }
    };
    P('bowser','Bowser','ROI DES KOOPAS',
      "Bowser se dresse sur la passerelle de son château, carapace à pointes et crinière rousse : il inspire, ouvre grand la gueule et souffle un torrent de flammes au-dessus de la lave.",
      'Souffle de feu + carapace à pointes + lave',C,
      [['#30963c','Carapace'],['#ee501a','Crinière'],['#ffd24a','Flammes'],['#a63410','Lave']],
      function(b,t){
        const p=t%C, u=p/C;
        cached(b,'bowser',bgBowser);
        for(let y=58;y<64;y++) for(let x=0;x<150;x++){
          const v=.5+.5*Math.sin(x*.19+u*TAU*3+Math.sin(y*.9+x*.05+u*TAU*2)*1.6);
          const c=v>.55?mix([255,150,30],[255,226,90],(v-.55)/.45):mix([150,28,10],[255,150,30],v/.55);
          setPx(b,x,y,c[0],c[1],c[2]); }
        for(let x=6;x<150;x+=22) glow(b,x,60,11,[255,100,20],.28+.12*Math.sin(u*TAU*2+x));
        const k=smooth(.9,1.6,p)*smooth(6.8,6,p), jaw=3.4*k;
        const cx=214, cy=58, s=.8, mx=cx-26*s, my=cy-38.5*s+jaw*.4*s;
        ellipse(b,cx,59.6,30,3,[0,0,0],.45);
        bowser(b,cx,cy,s,{fl:-1,jaw,br:Math.sin(u*TAU*2)*.6+k*.5,bl:blink(p,C,2,.15)});
        if(k>0){
          glow(b,mx-6,my,16*k,[255,150,40],.5);
          for(const f of FI){ const q=(u*4+f.ph)%1, d=q*80*k, x=mx-d, y=my+f.sd*q*13*k+Math.sin(q*9+f.s2*6)*q*2.4-q*2;
            const r=(2.4+q*6.2)*(.5+.5*k), col=q<.22?[255,250,206]:q<.55?[255,190,56]:[226,66,18];
            disc(b,x,y,r,col,Math.pow(1-q,.8)*.6,true); }
          line(b,mx,my,mx-62*k,my-1.4,3.4,[255,246,200],.5*k,true);
        }
        for(let i=0;i<22;i++){ const q=(u*2+rnd(i,1))%1, x=rnd(i,2)*W+6*Math.sin(u*TAU*2+i), y=62-q*62;
          disc(b,x,y,.9,[255,150+90*q,40],.8*(1-q),true); }
        title(b,'BOWSER',8,7,13,[255,214,76],[236,92,22],[40,6,6]);
        bloom(b,.32,2,140);
      });
  }

  /* ── Toad ──────────────────────────────────────────────────────────── */
  function toad(b,cx,cy,s,o){
    const ph=o.ph||0, run=o.run?1:0, bl=o.bl==null?1:o.bl, bn=o.bn||0;
    const g=pen(b,cx,cy,s,s,1), gu=pen(b,cx,cy-bn*s,s,s,1), PANT=[244,244,252], SHOE=[122,64,24], VEST=[48,92,222];
    for(const sg of [-1,1]){ const f=ph+(sg>0?Math.PI:0), fx=sg*3.4+Math.sin(f)*5.5*run, fy=-2.5-Math.max(0,Math.cos(f))*4.5*run;
      const hy0=-11-bn, ex=fy-1.5, kx=(sg*3.4+fx)/2+2.6*run*(1+Math.sin(f+1)*.4), ky=(hy0+ex)/2-1.2*run-Math.max(0,Math.cos(f))*1.2*run;
      g.ln(sg*3.4,hy0,kx,ky,6.8,D); g.ln(kx,ky,fx,ex,6.4,D); g.ln(sg*3.4,hy0,kx,ky,5.4,PANT); g.ln(kx,ky,fx,ex,5,PANT);
      g.ball(fx+1.2,fy,4.8,2.9+Math.max(0,Math.cos(f+.6))*.3*run,SHOE); }
    gu.ball(0,-17,7.8,7.6,PANT);
    gu.blob([-7.6,-22.6,-1.8,-22.6,-1.6,-11.6,-6,-10.6,-8,-15.6],VEST); gu.blob([7.6,-22.6,1.8,-22.6,1.6,-11.6,6,-10.6,8,-15.6],VEST);
    gu.ball(-4.6,-13.2,1.1,1.1,[255,216,64]); gu.ball(4.6,-13.2,1.1,1.1,[255,216,64]);
    for(const sg of [-1,1]){ const f=ph+(sg>0?0:Math.PI), hx=sg*10.4+Math.sin(f)*5*run, hy=-12.5-Math.abs(Math.cos(f))*2.2*run+Math.cos(f)*1.2*run-(o.cheer||0)*14;
      gu.ln(sg*7.6,-20,hx,hy,4.8,D); gu.ln(sg*7.6,-20,hx,hy,3.6,SKIN); gu.ball(hx,hy,2.7,2.7,SKIN); }
    // chapeau champignon
    gu.ball(0,-41,18.6,13.8,[250,250,255]);
    gu.ball(0,-50.4,5.8,4.2,[236,44,52],0); gu.ball(-13,-42.6,4.2,5.4,[236,44,52],0); gu.ball(13,-42.6,4.2,5.4,[236,44,52],0);
    gu.ball(-14.6,-34.2,2.5,2.4,[236,44,52],0); gu.ball(14.6,-34.2,2.5,2.4,[236,44,52],0);
    gu.ball(0,-28,8.8,8.2,SKIN);
    for(const sg of [-1,1]){
      if(bl>.25){ gu.el(sg*3.1,-29,1.7,2.9*bl,D); gu.el(sg*3.1,-29,1.3,2.5*bl,[22,14,34]); gu.disc(sg*3.4,-30.4,.6,WH); }
      else gu.ln(sg*4.4,-29,sg*1.8,-29,.9,D);
      gu.el(sg*5.6,-25.4,1.9,1.1,[255,140,150],.6); }
    gu.pl([-2,-24.2,0,-23,2,-24.2],.8,[140,60,48]);
  }
  function shroom(b,x,y,k,a){
    if(k<=.02) return;
    ball(b,x,y+4.6*k,4.6*k,4.2*k,[255,236,206]);
    ball(b,x,y-1.2*k,8.6*k,6.4*k,[236,44,44]);
    ellipse(b,x,y+2.6*k,7.2*k,.9*k,[160,20,28],.55);
    ball(b,x,y-4.8*k,2.6*k,1.9*k,WH,0); ball(b,x-5.2*k,y-1.4*k,1.9*k,2.2*k,WH,0); ball(b,x+5.2*k,y-1.4*k,1.9*k,2.2*k,WH,0);
    ellipse(b,x-1.6*k,y+4.6*k,.8*k,1.5*k,[20,12,30]); ellipse(b,x+1.6*k,y+4.6*k,.8*k,1.5*k,[20,12,30]);
  }

  /* ═════════════ 5 — TOAD ═════════════ */
  {
    const C=8, WL=280;
    const bgToad=a=>{
      vgrad(a,[30,80,182],[84,146,216]);
      for(const [x,w,h] of [[60,70,24],[170,66,20],[252,58,26]]) ellipse(a,x,64,w,h,[70,150,84]);
      for(const [x,y] of [[78,43],[160,46],[236,40]]){
        rect(a,x-2.4,y,4.8,7,[255,240,214]); rect(a,x-.9,y+3,1.8,4,[130,80,50]);
        ellipse(a,x,y,6.4,4.2,[226,48,52]); ellipse(a,x-2.4,y-1.4,1.2,1,WH); ellipse(a,x+2.2,y-1,1.2,1,WH); }
      rect(a,0,57,W,7,[162,102,52]); rect(a,0,57,W,2.8,[88,202,72]); rect(a,0,57,W,.9,[176,244,124]);
    };
    P('toad','Toad','CHAMPIGNON',
      "Toad file à toute allure sur l'herbe du Royaume Champignon pendant qu'un champignon rouge jaillit d'un bloc ? et grossit en scintillant : le power-up est prêt à être croqué.",
      'Course + champignon power-up qui grandit',C,
      [['#ffffff','Chapeau'],['#ec2c34','Pois rouges'],['#3060de','Gilet'],['#58ca48','Prairie']],
      function(b,t){
        const p=t%C, u=p/C;
        cached(b,'toad',bgToad);
        for(const [x,y,s] of [[120,10,.7],[196,8,.8],[40,44,.6]]) cloud(b,x+6*Math.sin(u*TAU+x),y,s);
        // sol qui defile (35 motifs par cycle : boucle exacte)
        const off=(u*WL)%8;
        for(let k=-1;k<33;k++) rect(b,k*8-off,60.4,4,3.6,[142,88,40]);
        for(const x0 of [20,86,150,214,260]){ const x=((x0-u*WL)%WL+WL)%WL-16;
          ball(b,x,57,7,5,[70,184,80]); ball(b,x+8,57,5.5,4,[86,200,92]); ball(b,x-7,57.4,4.6,3.4,[70,184,80]); }
        // bloc ? et champignon
        const hit=p>=1&&p<1.35?Math.sin((p-1)/.35*Math.PI)*3:0;
        const rise=easeOut(clamp((p-1)/1,0,1)), grow=easeInOut(clamp((p-2)/1.6,0,1)), gone=1-easeIn(clamp((p-6.1)/.5,0,1));
        const k=(.65+.95*grow)*(1+.05*Math.sin(u*TAU*8)*grow)*gone, my=lerp(38,19,rise)+(1-gone)*16;
        if(p>=1&&p<6.7){ glow(b,214,my,14*k,[255,80,60],.35*grow*gone); shroom(b,214,my,k); }
        const rech=p>=7.4?smooth(7.4,7.8,p):0;
        qblock(b,207,30-hit,14,p>=1&&p<7.6);
        if(p>=1&&p<7.6){ const g2=Math.pow(Math.max(0,Math.sin(u*TAU*4)),4); spark(b,209,32,1.6+1.4*g2,[255,236,190],.35+.5*g2); }
        if(rech>0&&rech<1) glow(b,214,37,12,[255,220,90],.8*(1-rech));
        if(grow>0&&gone>.3) for(let i=0;i<6;i++){ const q=(u*3+i/6)%1, an=i*1.05+u*TAU;
          spark(b,214+Math.cos(an)*(14+q*8),my+Math.sin(an)*(9+q*6),2.6*Math.sin(q*Math.PI),[255,250,190],Math.sin(q*Math.PI)*grow); }
        // Toad court
        const ph=u*TAU*16, jq=(p-5.5)/1, jmp=jq>0&&jq<1?par(jq):0, cheer=jq>.1&&jq<1.7?1:0, bn=Math.abs(Math.sin(ph))*2.8*(1-jmp)+jmp*11;
        ellipse(b,112,58.6,14-bn,2.4,[0,0,0],.3);
        toad(b,112,58,.86,{ph:ph*(1-jmp*.7),run:1-jmp*.6,bn,cheer:jmp>.2?1:0,bl:blink(p,C,2,.2)});
        if(p>=6.1&&p<7.9){ const q=(p-6.1)/1.8, S=9, T='1UP', w=vtextW(T,S), a=1-smooth(.75,1,q);
          const gcol=[[170,255,150],[40,170,50]];
          vtext(b,T,134-0,lerp(24,12,easeOut(q))+1,S,[10,50,16],{th:S*.4,a:.9*a}); vtext(b,T,134,lerp(24,12,easeOut(q)),S,(px,py)=>mix(gcol[0],gcol[1],clamp((py-lerp(24,12,easeOut(q)))/S,0,1)),{th:S*.2,a});
          for(let i=0;i<8;i++){ const an=i/8*TAU, rr=4+q*30; spark(b,112+Math.cos(an)*rr*1.4,30+Math.sin(an)*rr*.8,2.4*(1-q),[255,248,170],a); } }
        title(b,'TOAD',8,10,15,[255,250,250],[238,64,72],[70,10,30]);
      });
  }

  /* ── Harmonie ──────────────────────────────────────────────────────── */
  function rosalina(b,cx,cy,s,o){
    const SKN=[255,226,206], HAIR=[246,234,190], GOWN=[96,214,230], sw=o.sw||0, bl=o.bl==null?1:o.bl;
    const g=pen(b,cx,cy,s,s,1), gu=pen(b,cx+(o.lean||0)*s,cy+(o.br||0)*s,s,s,1);
    gu.blob([-9.5,-51,-11.8,-41,-11,-31,-7,-27.5,7,-27.5,11,-31,11.8,-41,9.5,-51,0,-56.5],HAIR);
    const gw=[-4,-30,4,-30,8,-22,13,-12,17.5+sw,-1.5,9+sw*.6,.6,0+sw*.3,-2.6,-9+sw*.6,.6,-17.5+sw,-1.5,-13,-12,-8,-22];
    g.blob(gw,GOWN);
    for(const [a,c] of [[-1,.9],[-.4,.5],[.2,.2],[.8,.7]]) g.pl([a*3,-26,a*7+c*sw*.4,-14,a*11+c*sw*.8,-2.6],.9,[206,250,255],.55);
    g.pl([-17.5+sw,-1.5,-9+sw*.6,.6,0+sw*.3,-2.6,9+sw*.6,.6,17.5+sw,-1.5],1.1,[230,255,255],.7);
    gu.ball(0,-38,6.6,2.4,SKN,0);
    gu.blob([-4,-30,4,-30,3.8,-37,-3.8,-37],[120,226,238]);
    const bx=gu.X(0), by=gu.Y(-33);
    glow(b,bx,by,4*s,[190,250,255],.8); star(b,bx,by,3.2*s,1.4*s,5,0,[226,252,255]);
    const wx=12.2+(o.wv||0)*.8, wy=-33;
    gu.ln(-7,-36,-12.4,-24,4.2,D); gu.ln(-7,-36,-12.4,-24,3,SKN); gu.ball(-12.4,-24,2.4,2.4,SKN);
    gu.ln(7,-36,wx,wy,4.2,D); gu.ln(7,-36,wx,wy,3,SKN);
    gu.ln(wx+.6,wy+3.5,wx+3,-55,1.8,D); gu.ln(wx+.6,wy+3.5,wx+3,-55,1,[255,228,120]);
    gu.ball(wx,wy,2.4,2.4,SKN);
    gu.ball(0,-43.5,6.8,7.6,SKN);
    eye(gu,3.1,-43.4,1.8,2.6,bl,[60,170,222],-.3,0);
    gu.el(0,-38.6,1.5,.8,[240,76,110]); gu.el(4.8,-40,1.6,.9,[255,160,170],.5);
    gu.blob([7.5,-50,3,-55,-3,-55.5,-8.4,-51,-9.5,-42,-8,-37.5,-5.2,-39.6,-3.6,-43.5,-.6,-46.2,3.4,-47.2,6.6,-47.6],HAIR);
    gu.blob([-5,-51.6,-5.4,-55.6,-2.6,-53.8,0,-57.8,2.6,-53.8,5.4,-55.6,5,-51.6],[224,230,246]);
    gu.disc(0,-54.4,1.1,[80,190,242]); gu.disc(7,-39.6,1.2,[150,226,255]);
    // etoile de la baguette
    const sx=gu.X(wx+3.2), sy=gu.Y(-58.6), rot=o.rot||0;
    glow(b,sx,sy,9*s,[255,226,90],.9);
    star(b,sx,sy,7.4*s,3.9*s,5,rot,[150,90,10]);
    star(b,sx,sy,6.3*s,3.1*s,5,rot,(px,py)=>mix([255,250,170],[252,196,40],clamp(((px-sx)+(py-sy))/(12*s)+.5,0,1)));
    return [sx,sy];
  }
  function luma(b,x,y,r,rot,bl){
    glow(b,x,y,r*1.8,[255,216,80],.55);
    star(b,x,y,r+1.2,(r+1.2)*.56,5,rot,[150,84,10]);
    star(b,x,y,r,r*.56,5,rot,(px,py)=>mix([255,248,160],[252,190,36],clamp(((px-x)+(py-y))/(2*r)*.6+.5,0,1)));
    for(const sg of [-1,1]){ if(bl>.3){ ellipse(b,x+sg*r*.28,y-r*.05,Math.max(.6,r*.1),Math.max(.9,r*.2)*bl,[30,18,10]); disc(b,x+sg*r*.28-.2,y-r*.15,Math.max(.35,r*.05),WH); }
      else line(b,x+sg*r*.28-.8,y,x+sg*r*.28+.8,y,.7,[30,18,10]); }
    polyline(b,[x-r*.18,y+r*.24,x,y+r*.34,x+r*.18,y+r*.24],Math.max(.6,r*.08),[120,50,20]);
  }

  /* ═════════════ 6 — HARMONIE ET LUMA ═════════════ */
  {
    const C=10;
    const LU=[[176,14,7,10,4,1,.2],[206,46,8,12,5,1,1.6],[240,22,6.4,8,6,1,2.9],[114,46,6,6,4,1,4.2],[124,12,7,8,5,1,5.1],[178,36,5,8,6,2,3.4]];
    const bgHar=a=>{
      vgrad(a,[8,6,34],[40,18,84]);
      glow(a,50,50,40,[130,44,170],.4); glow(a,215,16,52,[40,96,190],.34); glow(a,128,62,36,[210,60,150],.2);
      for(let i=0;i<110;i++){ const k=rnd(i,3), x=rnd(i,1)*W, y=rnd(i,2)*H; disc(a,x,y,k>.93?1.1:.55,[200+55*k,215+30*k,255],.25+.55*k,true); }
      const ring=(t0,t1)=>{ const pts=[]; for(let i=0;i<=16;i++){ const an=lerp(t0,t1,i/16); pts.push(228+Math.cos(an)*17,50+Math.sin(an)*4.6-Math.cos(an)*3); } polyline(a,pts,1.5,[236,208,255],.8); };
      ring(Math.PI,TAU); ball(a,228,50,9,9,[176,96,206]); ellipse(a,225,47,3.4,2,[236,190,255],.3); ring(0,Math.PI);
    };
    P('harmonie','Harmonie et Luma','LUMAS',
      "Harmonie flotte dans l'espace, baguette étoile levée, entourée de ses Lumas jaunes qui papillonnent entre les étoiles filantes, la nébuleuse et la planète à anneaux.",
      'Flottement + baguette étoile + Lumas + étoiles filantes',C,
      [['#60d6e6','Robe'],['#f6eabe','Cheveux'],['#fcc428','Lumas'],['#28125a','Espace']],
      function(b,t){
        const p=t%C, u=p/C;
        cached(b,'harmonie',bgHar);
        for(let i=0;i<14;i++){ const x=rnd(i,7)*W, y=rnd(i,8)*H, a=.5+.5*Math.sin(u*TAU*(1+i%3)+i*2); spark(b,x,y,1.4+1.6*a,[220,230,255],.35+.5*a); }
        for(let k=0;k<2;k++){ const q=((u*2+k*.5)%1)/.32; if(q<=1){
          const hx=lerp(250-k*90,70-k*30,q), hy=lerp(2+k*14,40+k*10,q);
          for(let i=0;i<7;i++) line(b,hx+i*5,hy-i*1.9,hx+i*5+5,hy-(i+1)*1.9,2.2-i*.25,[200,230,255],(1-i/7)*Math.sin(q*Math.PI),true);
          disc(b,hx,hy,1.6,WH,Math.sin(q*Math.PI),true); } }
        // Harmonie
        const fy=-2.6*Math.sin(u*TAU*2), fx=2.4*Math.sin(u*TAU), cx=150+fx, cy=60+fy;
        glow(b,cx,34,26,[90,220,240],.16);
        const [sx,sy]=rosalina(b,cx,cy,.88,{sw:-4*Math.sin(u*TAU*2+.8),lean:.5*Math.sin(u*TAU),br:Math.sin(u*TAU*4)*.3,bl:blink(p,C,2,.35),wv:Math.sin(u*TAU*3),rot:u*TAU*.5});
        for(let i=0;i<7;i++){ const q=(u*3+i/7)%1; spark(b,sx+Math.sin(q*8+i)*5,sy+q*14,2.8*(1-q),[255,236,150],1-q); }
        // Lumas
        for(const [x0,y0,r,ax,ay,m,ph] of LU) luma(b,x0+ax*Math.sin(u*TAU*m+ph),y0+ay*Math.sin(u*TAU*2*m+ph*1.7),r,Math.sin(u*TAU*m+ph)*.25,blink(p,C,2,ph*.13));
        title(b,'HARMONIE',8,8,12,[196,250,255],[84,200,226],[10,20,70]);
        vtext(b,'ET LES LUMAS',8,25,7,[252,214,80],{th:1.2});
        bloom(b,.3,2,120);
      });
  }

  /* ── Lapin Cretin ──────────────────────────────────────────────────── */
  function rabbid(b,cx,cy,s,o){
    const g=pen(b,cx,cy,s,s,1), gu=pen(b,cx,cy-(o.bn||0)*s,s,s,1), op=o.open||0, ph=o.ph||0, lk=o.look||[0,0], WHT=[242,242,250];
    for(const sg of [-1,1]){ const f=ph+(sg>0?Math.PI:0), fx=sg*4.6+Math.sin(f)*6, fy=-2.4-Math.max(0,Math.cos(f))*5;
      g.ln(sg*4.6,-7-(o.bn||0),fx,fy-1,6.4,D); g.ln(sg*4.6,-7-(o.bn||0),fx,fy-1,5,WHT); g.ball(fx+1,fy,5.2,3,WHT); }
    gu.blob([-9,-48,-14,-52,-15.4,-62,-11,-65.6,-7,-60,-5,-50],WHT); gu.blob([-9.6,-50,-12.6,-53,-13.2,-60.8,-10.6,-62.6,-8.6,-58],[250,160,190],0);
    gu.blob([9,-48,15,-50,19.4,-59,16,-64.6,10,-60,6,-50],WHT); gu.blob([9.8,-50,14,-52,16.6,-58.6,14.6,-61,11.4,-57],[250,160,190],0);
    gu.ball(0,-14,10.5,9.5,WHT);
    const ar=o.arm||0;
    gu.ln(-9,-19,-18-ar*2,-34+ (1-ar)*8,5.6,D); gu.ln(-9,-19,-18-ar*2,-34+(1-ar)*8,4.2,WHT); gu.ball(-18-ar*2,-34+(1-ar)*8,3.6,3.6,WHT);
    gu.ln(9,-19,17,-29,5.6,D); gu.ln(9,-19,17,-29,4.2,WHT); gu.ball(17,-29,3.6,3.6,WHT);
    if(!o.thrown){ gu.ln(17,-23,17.6,-47,2.6,D); gu.ln(17,-23,17.6,-47,1.4,[196,140,80]); gu.ball(17.6,-50,5.8,3.4,[226,36,40]); gu.ball(17.6,-52,4.2,2.2,[150,16,24],0); }
    gu.ball(0,-38,15,14,[250,250,255]);
    for(const sg of [-1,1]){
      gu.ball(sg*6.8,-41,6.9,7.2,[252,252,255]);
      gu.disc(sg*6.8+lk[0]*2,-41+lk[1]*2,2.5,[14,10,22]); gu.disc(sg*6.8+lk[0]*2+.8,-42,.9,WH);
      gu.ln(sg*12.8,-50.6,sg*3.6,-48.8,1.5,D);
      gu.el(sg*11,-31,2,1.2,[255,150,170],.5);
    }
    gu.ball(0,-27.6+op*1.6,9.6,3.6+5*op,[130,14,34]);
    gu.poly([-5.4,-30.8,-.8,-30.8,-.8,-26.6,-5.4,-26.6],WH); gu.poly([.8,-30.8,5.4,-30.8,5.4,-26.6,.8,-26.6],WH);
    gu.el(0,-23.4+op*3,5,1.6+1.8*op,[246,100,130]);
  }
  function plunger(b,x,y,rot,k){
    const c=Math.cos(rot), s=Math.sin(rot), L=11*k, hx=x-c*L, hy=y-s*L;
    line(b,hx,hy,x,y,3.4*k,D); line(b,hx,hy,x,y,2*k,[200,146,84]);
    ellipse(b,x+c*2*k,y+s*2*k,4.2*k,6.6*k,[24,6,10]); ellipse(b,x+c*1.6*k,y+s*1.6*k,3.4*k,5.8*k,[228,38,42]);
    ellipse(b,x+c*3.4*k,y+s*3.4*k,2*k,4.2*k,[150,16,26]);
  }

  /* ═════════════ 7 — LAPIN CRETIN ═════════════ */
  {
    const C=6;
    const bgRab=a=>{
      fill(a,(x,y)=>{ const an=Math.atan2(y-30,x-130), wd=Math.floor(((an+Math.PI)/TAU)*28), d=Math.hypot((x-130)*.7,y-30)/110, c=mix([206,142,44],[150,36,52],clamp(d,0,1)); return wd%2?c:[c[0]*.92,c[1]*.88,c[2]*.9]; });
      for(let y=2;y<56;y+=5) for(let x=((y/5)%2)*3;x<W;x+=6) disc(a,x,y,.8,[255,230,200],.1);
      rect(a,0,56,W,8,[62,26,104]); rect(a,0,56,W,1.4,[190,130,255]);
    };
    P('lapincretin','Lapin Crétin','BWAAAH !',
      "Le Lapin Crétin fonce sur place, yeux ronds et bouche grande ouverte : il hurle « BWAAAH ! » en envoyant des ondes de choc, lance sa ventouse en boomerang et rattrape tout dans la folie.",
      'Course folle + cri BWAAAH + ventouse boomerang',C,
      [['#f2f2fa','Pelage'],['#e22428','Ventouse'],['#ffca46','Fond comique'],['#823ee0','Sol']],
      function(b,t){
        const p=t%C, u=p/C;
        cached(b,'rabbid',bgRab);
        for(let i=0;i<14;i++){ const x=((rnd(i,1)*320-u*640)%320+320)%320-32, y=34+rnd(i,2)*20; line(b,x,y,x+18+rnd(i,3)*20,y,1.3,[255,255,255],.45); }
        const off=(u*640)%16;
        for(let k=-1;k<18;k++) rect(b,k*16-off,57.4,8,6.6,[88,38,140]);
        const sc=Math.pow(Math.max(0,Math.sin(u*TAU*2-.5)),.6), ph=u*TAU*12, bn=Math.abs(Math.sin(ph))*2.6;
        const sh=Math.sin(u*TAU*60)*.7*sc, cx=128+sh, cy=60;
        // ondes de choc depuis la bouche
        const mx=cx, my=cy-(28-bn)*.82;
        if(sc>.05) for(let k=0;k<3;k++){ const q=(u*2+k/3)%1; ring(b,mx+14,my,8+q*34,1.4,[255,250,210],Math.min(1,sc*1.5)*(1-q)*.8,true); }
        ellipse(b,128,60.6,15-bn*.7,2.4,[0,0,0],.35);
        // ventouse boomerang
        const tq=((u*2)%1), th=clamp((tq-.3)/.6,0,1), hx=cx+17*.82+2, hy=cy-(29-bn)*.82, fly=th>0&&th<1;
        rabbid(b,cx,cy,.82,{ph,bn,open:sc,arm:Math.sin(u*TAU*12),look:[Math.sin(u*TAU*6)*.6,Math.cos(u*TAU*4)*.5],thrown:fly});
        if(fly){ const k=Math.sin(th*Math.PI); plunger(b,hx+k*66,hy+7*k,th*TAU*5,1.1); }
        // cri
        if(sc>.12){ const S=12*(.82+.22*sc), T='BWAAAH !', w=vtextW(T,S);
          title(b,T,246-w+sh,15-(S-12)/2,S,[255,255,255],[190,150,255],[60,12,100]); }
        title(b,'LAPIN',8,6,11,[255,255,255],[196,156,255],[50,10,90]);
        title(b,'CRETIN',8,23,11,[255,255,255],[196,156,255],[50,10,90]);
        bloom(b,.18,2,200);
      });
  }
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
  F3, F7, VF, setLogo, LOGO_IDS:['ubb','toulon','clermont','larochelle','racing92','stadefrancais','castres','pau','bayonne','lyon','montpellier','perpignan','vannes','stade']
};
