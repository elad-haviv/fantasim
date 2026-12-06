/**
 * The map is one fragment shader. For each pixel it undoes the projection to
 * find the point on the sphere, runs the noise layer stack there, and inks the
 * result, in the parchment atlas style or in satellite colours. Because the terrain is a function and not a
 * picture, it follows a slider as you drag it and adds finer octaves as you
 * zoom, and the coastline (where height crosses sea level) stays a crisp line.
 *
 * The noise functions here are mirrored on the CPU in @fantasim/terrain.
 */
import { DISTORT_REACH, MAX_LAYERS } from '@fantasim/core';

export const VERTEX = `#version 300 es
in vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`;

export const FRAGMENT = `#version 300 es
precision highp float;precision highp int;
#define PI 3.14159265
const int ML=${MAX_LAYERS};const float BEND=${DISTORT_REACH.toFixed(4)};
uniform vec2 uCenter;uniform float uK;uniform int uMode,uProj,uOv,uN,uSolo,uGrat,uCont,uHQ,uStyle,uCloud,uOne;uniform mat3 uRot;
uniform vec4 uA[ML],uB[ML],uC[ML],uD[ML],uE[ML],uK1[ML],uK2[ML],uK3[ML];uniform int uNC;uniform sampler2D uImg0,uImg1,uImg2,uImg3;uniform float uSeed,uSea,uCurve,uTemp,uWet,uTilt,uOvA;uniform vec2 uRB;
uniform sampler2D uCell,uIds,uData;uniform vec3 uPal[16];
out vec4 o;
uint h3(ivec3 p,uint s){uint h=uint(p.x)*0x8da6b343u^uint(p.y)*0xd8163841u^uint(p.z)*0xcb1ab31fu^(s*0x9e3779b9u);h^=h>>15;h*=0x2c1b3c6du;h^=h>>12;h*=0x297a2d39u;h^=h>>15;return h;}
vec3 hv(uint h){return vec3(float(h&1023u),float((h>>10)&1023u),float((h>>20)&1023u))/1023.;}
float gd(ivec3 i,vec3 f,uint s){return dot(hv(h3(i,s))*2.-1.,f);}
float gn(vec3 p,uint s){ivec3 i=ivec3(floor(p));vec3 f=fract(p);vec3 u=f*f*f*(f*(f*6.-15.)+10.);
 return 1.25*mix(mix(mix(gd(i,f,s),gd(i+ivec3(1,0,0),f-vec3(1,0,0),s),u.x),mix(gd(i+ivec3(0,1,0),f-vec3(0,1,0),s),gd(i+ivec3(1,1,0),f-vec3(1,1,0),s),u.x),u.y),
  mix(mix(gd(i+ivec3(0,0,1),f-vec3(0,0,1),s),gd(i+ivec3(1,0,1),f-vec3(1,0,1),s),u.x),mix(gd(i+ivec3(0,1,1),f-vec3(0,1,1),s),gd(i+ivec3(1,1,1),f-vec3(1),s),u.x),u.y),u.z);}
float cell(vec3 p,uint s){ivec3 i=ivec3(floor(p));vec3 f=fract(p);float d=9.;for(int x=-uOne;x<=uOne;x++)for(int y=-uOne;y<=uOne;y++)for(int z=-uOne;z<=uOne;z++){ivec3 c=ivec3(x,y,z);vec3 r=vec3(c)+hv(h3(i+c,s))-f;d=min(d,dot(r,r));}return sqrt(d);}
// Fractal sum. fpx is the size of a pixel in noise units: octaves finer than a pixel fade out, except a pattern's
// first octave (its main shape), which always stays. kind 0 is fine grain: FBM whose first octave fades too.
float fb(vec3 q,int oct,float gain,float lac,uint s,float fpx,int kind){float a=1.,f=1.,sum=0.,nrm=0.;
 int n10=min(oct,10);for(int k=0;k<n10;k++){float w=(k==0&&kind>0)?a:a*(1.-smoothstep(.22,.5,f*fpx));if(w>.0005){float n=gn(q*f+float(k)*3.7,s+uint(k));
  if(kind==2){n=1.-sqrt(n*n+.0009)*1.6;n=n*n*2.-1.;}else if(kind==3){n=sqrt(n*n+.01)*2.2-.47;}else if(kind==4){n=sqrt(abs(n))*2.-.81;}
  sum+=n*w;}nrm+=a;a*=gain;f*=lac;}
 return sum/max(nrm,.001);}
// A layer's picture, read at a point on the sphere. Equirectangular, north in the first row. No picture: mid grey, clear.
vec4 img(int s,vec3 p){vec2 uv=vec2(atan(p.y,p.x)/(2.*PI)+.5,.5-asin(clamp(p.z,-1.,1.))/PI);
 if(s==1)return textureLod(uImg0,uv,0.);if(s==2)return textureLod(uImg1,uv,0.);if(s==3)return textureLod(uImg2,uv,0.);if(s==4)return textureLod(uImg3,uv,0.);
 return vec4(.5,.5,.5,0.);}
float layerV(int i,vec3 p,float px){int t=int(uA[i].x);float v=0.;
 if(t<=5){float sc=uA[i].w;uint s=uint(uC[i].x)*131u+uint(uSeed);
  vec3 q=p*sc+vec3(0.,uC[i].x*3.1,0.);float w=uB[i].w;
  if(w>0.)q+=w*.6*vec3(gn(q*.8+11.3,s+7u),gn(q*.8+37.1,s+8u),gn(q*.8+71.7,s+9u));
  if(t==0)v=gn(q,s)*1.3;
  else if(t<=4)v=fb(q,int(uB[i].x),uB[i].y,uB[i].z,s,sc*px,t)*1.7;
  else v=cell(q,s)*2.2-1.;}
 else if(t==6)v=1.-2.*abs(p.z);
 else if(t==7)v=1.;
 else if(t==8){float a=2.*asin(min(1.,.5*length(p-uE[i].xyz)));v=1.-2.*smoothstep(0.,1.,a/max(uE[i].w,.01));}
 else if(t==9)v=dot(p,uE[i].xyz);
 else v=img(int(uD[i].w),p).r*2.-1.;
 return clamp((v+uC[i].w)*uC[i].z,-1.,1.);}
// Every reading of a layer's pattern that one step of the stack needs, taken in one loop so the shader holds the
// pattern code once: Direct3D compiles each use of a function as a fresh copy, and many copies took minutes to build.
// x is the layer's mask (1 when it has none), yzw its pattern: read once (in w), or three times with the axes
// swapped round for a distorter's push. want is false when the caller needs the mask alone.
vec4 probe(int i,vec3 r,float h,float px,bool tri,bool want){int m=int(uC[i].y);float k=1.;bool byLayer=m>=6;
 if(m==1)k=1.-abs(r.z);else if(m==2)k=smoothstep(.3,.8,abs(r.z));else if(m==3)k=smoothstep(uSea-.01,uSea+.12,h);else if(m==4)k=smoothstep(-.15,.15,r.z);else if(m==5)k=1.-smoothstep(-.15,.15,r.z);
 vec3 v=vec3(0.),rr=r;int n=(byLayer?1:0)+(want?(tri?3:1):0);
 for(int s=0;s<n;s++){bool mk=byLayer&&s==0;float x=layerV(mk?int(uD[i].y):i,rr,px);if(mk)k=x*.5+.5;else{v=vec3(v.yz,x);rr=rr.yzx;}}
 if(m!=0&&(int(uD[i].z)&1)==1)k=1.-k;
 return vec4(k,v);}
float blendH(int b,float h,float v,float op){float u=v*.5+.5;
 if(b==0)return h+v*.5*op;if(b==1)return h-u*.5*op;if(b==2)return mix(h,h*u,op);if(b==3)return mix(h,max(h,u),op);if(b==4)return mix(h,min(h,u),op);
 if(b==5)return mix(h,1.-(1.-h)*(1.-u),op);if(b==6)return mix(h,h<.5?2.*h*u:1.-2.*(1.-h)*(1.-u),op);
 if(b==7)return mix(h,u,op);if(b==8)return mix(h,abs(h-u),op);if(b==9)return mix(h,h+u-2.*h*u,op);
 if(b==10)return mix(h,u<.5?2.*h*u:1.-2.*(1.-h)*(1.-u),op);if(b==11)return mix(h,(1.-2.*u)*h*h+2.*u*h,op);
 return mix(h,clamp(h/max(u,.05),0.,1.),op);}
// q is where the layers from here on are read; o is one more push that only the very next layer gets.
// any is the most a shaping layer got through here: with none the planet is a smooth ball, without the fine grain.
// The height never passes 1, so a sea level of 1 covers everything, grain and all.
float height(vec3 p,float px){float h=.5,any=0.;vec3 q=p,o=vec3(0.);bool once=false;
 for(int i=0;i<uN;i++){vec3 r=q;if(once){r=normalize(q+o);once=false;}
  int role=int(uD[i].x);if(role==2)continue;float op=uA[i].z;if(op<=0.)continue;vec4 pr=probe(i,r,h,px,role==1,true);op*=pr.x;
  if(role==1){vec3 d=op*BEND*pr.yzw;if((int(uD[i].z)&2)==2){o=d;once=true;}else q=normalize(q+d);continue;}
  h=blendH(int(uA[i].y),h,pr.w,op);any=max(any,op);}
 if(any>0.)h+=min(1.,any*10.)*.022*fb(p*40.+3.,9,.55,2.,uint(uSeed)+501u,40.*px,0);
 return min(h,1.);}
// A colour layer's colour at a point; alpha is how much of the point it covers before its opacity.
vec4 layerC(int i,vec3 r,float pat,float e,float t,float m){int by=int(uK1[i].w);
 if(by==6)return img(int(uD[i].w),r);
 if(by==0)return vec4(uK1[i].rgb,1.);
 float g;if(by==1)g=pat*.5+.5;else if(by==2)g=e*.5+.5;else if(by==3)g=abs(asin(clamp(r.z,-1.,1.)))/(PI/2.);else if(by==4)g=t;else g=m;
 g=clamp(g,0.,1.);
 return vec4(uK3[i].w>.5?(g<.5?mix(uK1[i].rgb,uK2[i].rgb,g*2.):mix(uK2[i].rgb,uK3[i].rgb,g*2.-1.)):mix(uK1[i].rgb,uK3[i].rgb,g),1.);}
// The colour layers laid over the map's own colours, in stack order. Distorters bend them as they bend the height.
// Masks that read the height use the finished height here.
vec3 paint(vec3 col,vec3 p,float px,float h,float e,float t,float m,float shd){vec3 q=p,o=vec3(0.);bool once=false;
 for(int i=0;i<uN;i++){vec3 r=q;if(once){r=normalize(q+o);once=false;}
  int role=int(uD[i].x);if(role==0)continue;float op=uA[i].z;if(op<=0.)continue;
  vec4 pr=probe(i,r,h,px,role==1,role==1||int(uK1[i].w)==1);op*=pr.x;
  if(role==1){vec3 d=op*BEND*pr.yzw;if((int(uD[i].z)&2)==2){o=d;once=true;}else q=normalize(q+d);continue;}
  vec4 c=layerC(i,r,pr.w,e,t,m);vec3 k=c.rgb;int bm=int(uK2[i].w);
  if(bm==0){if((int(uD[i].z)&4)==4)k*=shd;}
  else if(bm==1)k=col*k;else if(bm==2)k=1.-(1.-col)*(1.-k);else k=mix(2.*col*k,1.-2.*(1.-col)*(1.-k),step(.5,col));
  col=mix(col,k,op*c.a);}
 return col;}
// What this year's history says about the cell under a point of the sphere. uIds holds the number of the cell under
// each texel of an equirectangular map (three bytes, low first) and uData one texel for each cell, 256 to a row.
// Plain fetches, no filtering and no loops: it is read a handful of times for a pixel.
vec4 cdat(vec3 v,vec2 w){v=normalize(v);vec2 uv=vec2(atan(v.y,v.x)/(2.*PI)+.5,.5-asin(clamp(v.z,-1.,1.))/PI)+w;ivec2 sz=textureSize(uIds,0);
 vec4 c=texelFetch(uIds,ivec2(min(int(fract(uv.x)*float(sz.x)),sz.x-1),clamp(int(uv.y*float(sz.y)),0,sz.y-1)),0);
 int id=int(c.r*255.+.5)+int(c.g*255.+.5)*256+int(c.b*255.+.5)*65536;return texelFetch(uData,ivec2(id&255,id>>8),0);}
float elev(float h){float c=h-uSea;return c>0.?pow(clamp(c/max(1.-uSea,.02),0.,1.),uCurve):c/max(uSea,.05);}
float tempF(vec3 p,float e){return clamp(1.03-pow(abs(p.z),1.3)*(1.3-uTilt*.45)-max(e,0.)*.55+uTemp+gn(p*3.+9.,91u)*.07,0.,1.);}
float moistF(vec3 p,float px){float n=fb(p*2.3+5.,5,.5,2.,uint(uSeed)+77u,2.3*px,1)*1.6*.5+.5;float lat=asin(clamp(p.z,-1.,1.));float band=.5+.4*cos(lat*6.);return clamp(mix(n,band,.4)+uWet,0.,1.);}
// Land colour from climate. sat picks the satellite palette over the parchment one.
vec3 biome(float t,float m,float e,bool sat){
 vec3 tundra=vec3(.82,.80,.68),taiga=vec3(.64,.70,.56),forest=vec3(.67,.74,.52),grass=vec3(.82,.82,.57),desert=vec3(.91,.80,.57),savanna=vec3(.86,.78,.50),jungle=vec3(.52,.68,.46),rock=vec3(.74,.67,.57),snow=vec3(.96,.95,.92);
 if(sat){tundra=vec3(.55,.56,.44);taiga=vec3(.20,.36,.25);forest=vec3(.22,.42,.19);grass=vec3(.47,.58,.26);desert=vec3(.82,.70,.46);savanna=vec3(.66,.62,.30);jungle=vec3(.10,.36,.14);rock=vec3(.48,.43,.38);snow=vec3(.95,.96,.98);}
 vec3 dry=mix(tundra,desert,smoothstep(.22,.55,t));vec3 mid=mix(tundra,mix(grass,savanna,smoothstep(.62,.8,t)),smoothstep(.2,.42,t));
 vec3 wet=mix(taiga,mix(forest,jungle,smoothstep(.62,.8,t)),smoothstep(.28,.48,t));
 vec3 c=m<.45?mix(dry,mid,smoothstep(.18,.45,m)):mix(mid,wet,smoothstep(.45,.68,m));
 c=mix(c,rock,smoothstep(.42,.7,e));c=mix(c,snow,max(1.-smoothstep(.09,.16,t),smoothstep(.72,.9,e)));return c;}
// Equal Earth projection (Savric, Patterson and Jenny, 2018). The same numbers are in view.ts.
const float EA1=1.340264,EA2=-.081106,EA3=.000893,EA4=.003796,EM=.8660254,EYMAX=1.3173628,SQ2=1.41421356;
float eeY(float t){float t2=t*t,t6=t2*t2*t2;return t*(EA1+EA2*t2+t6*(EA3+EA4*t2));}
float eeD(float t){float t2=t*t,t6=t2*t2*t2;return EA1+3.*EA2*t2+t6*(7.*EA3+9.*EA4*t2);}
vec3 ramp(float t,vec3 a,vec3 b,vec3 c,vec3 d){t=clamp(t,0.,1.)*3.;return t<1.?mix(a,b,t):t<2.?mix(b,c,t-1.):mix(c,d,t-2.);}
void main(){
 vec3 p,q=vec3(0.,0.,1.);float px,edge=9.,rim=1.;vec2 s=vec2(0.);
 // Mode 2: one layer on its own as a small equirectangular thumbnail. A layer that shapes or bends is drawn here;
 // a colour layer may need the height and the climate, so it is drawn further down.
 if(uMode==2){float lon=gl_FragCoord.x/uRB.x*2.*PI-PI,lat=gl_FragCoord.y/uRB.y*PI-PI/2.;p=vec3(cos(lat)*cos(lon),cos(lat)*sin(lon),sin(lat));px=2.*PI/uRB.x;
}
 else{
 s=(gl_FragCoord.xy-uCenter)/uK;px=1./uK;
 // Undo the projection: 0 flat (equirectangular), 1 globe, 2 Mollweide, 3 Equal Earth, 4 azimuthal equal-area.
 // edge is the distance inside the map's outline in pixels. Pixels up to two outside it are still worked out
 // (at the nearest point on the outline) and then drawn clear, so the screen derivatives that the coastline
 // and the hill shading rely on stay sound right up to the edge.
 // The globe's limb is softened like the other outlines: pixels just outside it are worked out at the limb and
 // then faded into the glow round the planet.
 if(uProj==1){float r=length(s);edge=(1.-r)*uK;if(edge<-2.){float g=(1.-smoothstep(1.,1.06,r))*.3;o=vec4(vec3(.45,.6,.8)*g,g);return;}
  vec2 d=s*min(1.,1./max(r,1e-6));q=vec3(d,sqrt(max(1.-dot(d,d),0.)));px/=max(q.z,.25);
  // coasts crowd together at the limb: the ink lines thin out over the last sliver
  rim=smoothstep(0.,.16,q.z);}
 // On the disc the far side is stretched round the rim: a pixel there spans far more land than one at the centre.
 // The noise is told so (px), and rim fades the ink lines and the hill shading out towards the rim (ch is how
 // much the land is squeezed there: 1 at the centre, 0 at the rim).
 else if(uProj==4){float r=length(s);edge=(2.-r)*uK;if(edge<-2.){o=vec4(0.);return;}vec2 d=s*min(1.,2./max(r,1e-6));float r2=dot(d,d);q=vec3(d*sqrt(max(1.-r2*.25,0.)),1.-r2*.5);
  float ch=sqrt(max(1.-r2*.25,0.));px/=max(ch,.08);rim=smoothstep(.17,.5,ch);}
 else{float lo=s.x,la=s.y;
  if(uProj==0){edge=min(PI-abs(lo),PI/2.-abs(la))*uK;}
  else if(uProj==2){float th=asin(clamp(s.y/SQ2,-1.,1.)),ct=max(cos(th),1e-5);
   la=asin(clamp((2.*th+sin(2.*th))/PI,-1.,1.));lo=PI*s.x/(2.*SQ2*ct);
   // the outline is the ellipse x*x/8+y*y/2=1; this is the distance to it, to first order
   edge=(1.-s.x*s.x/8.-s.y*s.y/2.)/max(length(vec2(s.x/4.,s.y)),1e-4)*uK;}
  else{float y=clamp(s.y,-EYMAX,EYMAX),th=y;for(int i=0;i<6;i++)th-=(eeY(th)-y)/eeD(th);
   float ct=max(cos(th),1e-5),d=eeD(th);la=asin(clamp(sin(th)/EM,-1.,1.));lo=EM*s.x*d/ct;edge=min((PI-abs(lo))*ct/(EM*d),EYMAX-abs(s.y))*uK;}
  // Equal Earth measures its edge sideways, which overstates the distance where the outline slants, so it gets more room.
  if(edge<(uProj==3?-6.:-2.)){o=vec4(0.);return;}
  lo=clamp(lo,-PI,PI);la=clamp(la,-PI/2.,PI/2.);
  q=vec3(cos(la)*sin(lo),sin(la),cos(la)*cos(lo));}
 p=uRot*q;}
 // The height is read once, or three times on a resting map: at the pixel and one pixel along each screen axis, for a
 // clean slope under the hill shading. One loop, so the shader holds the height code once (see probe).
 vec3 ddx=dFdx(p),ddy=dFdy(p),hs=vec3(0.);bool plain=uMode==2&&int(uD[uSolo].x)!=2;
 int nh=plain?0:(uHQ==1&&uMode!=2?3:1);
 for(int k=0;k<nh;k++){hs[k]=height(k==0?p:k==1?p+ddx:p+ddy,px);}
 float h=hs.x,c=h-uSea,e=elev(h);
 float t=tempF(p,e),m=moistF(p,px);
 // The thumbnail: a layer that shapes or bends as its pattern in grey, a colour layer as its colour over a grey card.
 if(uMode==2){float pat=layerV(uSolo,p,px);if(plain){o=vec4(vec3(pat*.5+.5),1.);return;}
  vec4 k=layerC(uSolo,p,pat,e,t,m);o=vec4(mix(vec3(.55),k.rgb,k.a),1.);return;}
 float fw=max(fwidth(c),1e-6);
 // Slope for the hill shading. Screen derivatives are cheap but come in 2x2 pixel blocks, so a resting
 // map uses the two extra height samples taken above.
 vec2 g;if(uHQ==1){g=vec2(elev(hs.y)-e,elev(hs.z)-e)*uK;}else{g=vec2(dFdx(e),dFdy(e))*uK;}
 if(uProj==4)g*=rim;
 float sh=dot(normalize(vec3(-g*.11,1.)),normalize(vec3(-.55,.6,.58)));
 float lat=asin(clamp(p.z,-1.,1.)),lon=atan(p.y,p.x);
 float grain=gn(vec3(gl_FragCoord.xy*.012,1.),3u)*.6+gn(vec3(gl_FragCoord.xy*.21,5.),4u)*.4;
 bool sat=uStyle==1;
 vec3 ink=sat?vec3(.05,.06,.07):vec3(.22,.16,.11),col;bool land=c>0.;
 bool seaice=!land&&t<.07;
 vec3 paper=vec3(.925,.872,.745)*(1.+grain*.05);
 float cloud=0.;
 if(sat){
   // Satellite style: biome-coloured land under hill shading, sea from shallow turquoise to deep blue.
   if(land){col=biome(t,m,e,true)*(.42+.8*sh);}
   else{col=mix(vec3(.10,.36,.50),vec3(.02,.09,.22),smoothstep(0.,.45,-e));col=mix(col,vec3(.22,.55,.6),(1.-smoothstep(0.,.06,-e))*.6);
    if(seaice)col=mix(col,vec3(.9,.93,.96),.85);}}
 else if(land){col=mix(paper,biome(t,m,e,false)*(1.+grain*.04),.62);col*=mix(1.,.5+.62*sh,.75);
   float rk=smoothstep(.5,.75,e);col=mix(col,col*(.86+.14*step(.5,fract((gl_FragCoord.x+gl_FragCoord.y)*.25))),rk*.5);}
 else{col=mix(vec3(.80,.845,.80),vec3(.69,.775,.775),smoothstep(0.,.6,-e))*(1.+grain*.045);if(seaice)col=mix(col,vec3(.95,.95,.93),.8);
   // waterlines: a few fading ink lines parallel to the shore
   float d=-c/fw;float rp=(1.-smoothstep(0.,1.1,abs(d-4.5)))*.5+(1.-smoothstep(0.,1.1,abs(d-10.)))*.3+(1.-smoothstep(0.,1.1,abs(d-17.)))*.16;col=mix(col,ink*1.6,rp*.55*rim);}
 // colour layers go over the map's own colours and under the cloud, the overlays and the ink
 if(uNC>0)col=paint(col,p,px,h,e,t,m,land?mix(1.,.5+.62*sh,.75):1.);
 if(sat&&uCloud==1){float cd=fb(p*2.6+vec3(40.)+.6*vec3(gn(p*1.7,71u),gn(p*1.7+5.,72u),0.),6,.55,2.1,99u,2.6*px,1)*1.7*.5+.5;
  cloud=smoothstep(.56,.82,cd)*.6;col=mix(col,vec3(1.),cloud);}
 // data overlays
 float a=uOvA;vec3 oc=col;bool has=false;
 if(uOv==1){oc=land?ramp(e,vec3(.42,.62,.36),vec3(.85,.80,.50),vec3(.62,.42,.28),vec3(1.)):mix(vec3(.62,.80,.90),vec3(.12,.24,.50),smoothstep(0.,.7,-e));has=true;}
 // what is known per cell comes from the cells the worker computed; a little warp keeps cell edges from reading as polygons
 vec2 wp=vec2(0.);if(uOv==2||uOv>=4)wp=vec2(gn(p*55.,61u),gn(p*55.+9.,62u))*.0018;
 if(uOv==2){
  vec2 uv=vec2(lon/(2.*PI)+.5,.5-lat/PI)+wp;
  int id=int(texture(uCell,uv).r*255.+.5);
  // The cells are far coarser than the inked coast, so the overlay keeps to the coast as drawn: where this pixel is
  // sea it is painted as sea, and where it is land that the cell calls sea it gets the biome of its own climate
  // (the rule of biomeOf in @fantasim/terrain). Ids 0 to 2 are the sea biomes.
  if(!land){if(id>2)id=seaice?2:(e<-.35?0:1);}
  else if(id<3)id=e>.72?14:t<.12?3:e>.45?13:t<.24?4:t<.42?(m>.45?5:6):t<.68?(m>.55?7:m>.3?8:9):(m>.6?10:m>.35?11:12);
  oc=uPal[clamp(id,0,15)];has=true;}
 else if(uOv==3){oc=land?ramp(m,vec3(.86,.74,.48),vec3(.80,.85,.58),vec3(.38,.68,.62),vec3(.14,.30,.62)):mix(vec3(.66,.83,.92),vec3(.10,.22,.48),smoothstep(0.,.7,-e));has=true;}
 if(has)col=mix(col,oc*(land?(.7+.35*sh):1.),a);
 // History overlays, from the year's texel for the cell. They keep to the coast as drawn: 4 and 5 leave the sea alone.
 // 4 is who owns the land (states, cultures, faiths): a tinted fill, and a darker line of the owner's own colour
 // along its edge, found by reading the cells a pixel and a half away on each side. Alpha there is a tag for the owner.
 // 5 and 6 are measures (people, wild life, resources): the colour is laid on as strongly as its alpha says.
 if(uOv==4){if(land){vec4 d0=cdat(p,wp);if(d0.a>0.){vec3 ex=ddx*1.5,ey=ddy*1.5;
   vec4 d1=cdat(p+ex,wp),d2=cdat(p-ex,wp),d3=cdat(p+ey,wp),d4=cdat(p-ey,wp);
   float bd=step(.002,max(max(distance(d1,d0),distance(d2,d0)),max(distance(d3,d0),distance(d4,d0))));
   col=mix(col,d0.rgb*(.8+.25*sh),a*.62);col=mix(col,d0.rgb*.5,bd*min(1.,a*1.4)*rim);}}}
 else if(uOv>=5){if(land||uOv==6){vec4 d0=cdat(p,wp);col=mix(col,d0.rgb*(land?(.75+.3*sh):1.),a*d0.a);}}
 if((uCont==1||uOv==1)&&land){float ce=e*14.;float cl=1.-smoothstep(0.,1.2,abs(fract(ce+.5)-.5)/max(fwidth(ce),1e-5));col=mix(col,ink,cl*.3*rim);}
 // coastline: one crisp ink line at any zoom, because it is the zero-crossing of the height function itself
 // In the satellite style it is a faint dark blue edge, and cloud hides it.
 // A sea level of 1 leaves no land (the height never passes 1), so there is no coast to ink where the land just touches it.
 float coast=(1.-smoothstep(.3,1.5,abs(c)/fw))*rim*step(uSea,.99999);col=sat?mix(col,vec3(.03,.10,.20),coast*.35*(1.-cloud)):mix(col,ink,coast*.92);
 // The grid is dark ink on parchment and pale on the satellite picture, where dark lines vanish into the sea.
 // A line every 15 degrees. How wide a pixel is in longitude comes from the slope of p, not of the longitude itself,
 // which jumps at the 180th meridian and spins at the poles: so no line is lost there. Towards a pole the meridians
 // crowd together and thin out smoothly, first to one in three (45 degrees), then to the four that meet at the pole.
 if(uGrat==1){float r2=max(p.x*p.x+p.y*p.y,1e-9);
  float gx=max((abs(p.x*ddx.y-p.y*ddx.x)+abs(p.x*ddy.y-p.y*ddy.x))/r2/(PI/12.),1e-5),gy=max(fwidth(lat)/(PI/12.),1e-5);
  vec3 gv=gx/vec3(1.,3.,6.);
  vec3 lm=(1.-smoothstep(0.,1.2,abs(fract(lon/(PI/12.)/vec3(1.,3.,6.)+.5)-.5)/gv))*vec3(1.-smoothstep(.12,.3,gv.x),1.-smoothstep(.12,.3,gv.y),1.);
  // the parallels; the one at 90 degrees is the pole itself and is left out
  float lp=(1.-smoothstep(0.,1.2,abs(fract(lat/(PI/12.)+.5)-.5)/gy))*step(abs(lat),PI/2.-PI/24.);
  float ln=max(max(lm.x,lm.y),max(lm.z,lp));col=mix(col,sat?vec3(.92,.96,1.):ink,ln*(sat?.3:.22)*rim);}
 if(uProj==1){col*=.55+.45*smoothstep(0.,.5,q.z);}
 float al=clamp(edge+.5,0.,1.);o=vec4(col*al,al);
 if(uProj==1&&al<1.){float g=(1.-smoothstep(1.,1.06,length(s)))*.3*(1.-al);o+=vec4(vec3(.45,.6,.8)*g,g);}}`;
