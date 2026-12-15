import * as T from 'three';
import {Reflector} from 'three/addons/objects/Reflector.js';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';

/* Видео над сайтом: 3D-склад, который играет по кругу */
const $=s=>document.querySelector(s),film=$('#film'),calm=matchMedia('(prefers-reduced-motion:reduce)').matches;
const clamp=(v,a=0,b=1)=>Math.min(b,Math.max(a,v)),sm=(a,b,v)=>{const t=clamp((v-a)/(b-a));return t*t*(3-2*t)};
const END=1.3,root=document.documentElement; /* шкала сцен: 0…1.3 */
/* ход видео: [секунда, сцена]. Чтобы ускорить или замедлить, меняйте секунды */
const PLAN=[[0,0],[2.4,.13],[3.6,.22],[5.4,.33],[6.4,.39],[9.2,.575],[9.9,.61],[11.3,.69],[13.2,.81],[14.6,.93],[16.2,1.04],[18.3,1.13],[19.6,1.21],[20.9,1.3]];
const OPEN=6; /* через сколько секунд видео поднимается вверх и открывается сайт */
const LOOP=PLAN[PLAN.length-1][0];
let playing=false,clock=0,veil=0;
const atTime=s=>{let i=0;while(i<PLAN.length-2&&s>PLAN[i+1][0])i++;const[a,p]=PLAN[i],[b,q]=PLAN[i+1];return p+(q-p)*clamp((s-a)/(b-a))};
const target=()=>playing?atTime(clock):0;
/* видео играет по кругу и не останавливается, открытие сайта на него не влияет */
const openSite=()=>root.classList.remove('intro');
$('#kopen').onclick=openSite;$('#kplay').onclick=e=>{playing=true;e.target.hidden=true};
addEventListener('keydown',e=>{if(e.key==='Escape')openSite()});
for(const ev of['wheel','touchmove'])addEventListener(ev,openSite,{passive:true});
const lift=p=>12.5*sm(.39,.57,p);
const chs=[...film.querySelectorAll('.ch')].map(e=>({e,a:+e.dataset.a,b:+e.dataset.b}));
function texts(p){
 const mob=innerWidth<=900;
 for(const c of chs){const o=sm(c.a-.035,c.a,p)*(1-sm(c.b,c.b+.035,p)),y=calm?0:(sm(c.a-.035,c.a,p)-1)*-46-sm(c.b,c.b+.035,p)*46;c.e.style.opacity=o;c.e.style.visibility=o>.02?'visible':'hidden';c.e.style.transform=`translateY(calc(${mob?0:-50}% + ${y}px))`}
 $('#kh').textContent=lift(p).toFixed(1).replace('.',',');$('#kbar i').style.transform=`scaleY(${playing?Math.min(1,clock/OPEN):0})`;$('#kfade').style.opacity=Math.max(veil,sm(1.235,1.275,p));
}
addEventListener('scroll',()=>{if(!window.gl3d)texts(target())},{passive:true});
texts(target());

const small=Math.min(innerWidth,innerHeight)<700;
const R=new T.WebGLRenderer({canvas:$('#kgl'),antialias:small,powerPreference:'high-performance'});
R.setPixelRatio(Math.min(devicePixelRatio,small?1.6:1.5));R.toneMapping=T.ACESFilmicToneMapping;R.toneMappingExposure=1.15;
const S=new T.Scene(),BG=new T.Color('#07090c');S.background=BG;S.fog=new T.FogExp2(BG,.034);
const C=new T.PerspectiveCamera(42,1,.1,120);
let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
const std=(color,rough=.7,metal=0)=>new T.MeshStandardMaterial({color,roughness:rough,metalness:metal});
const inst=(geo,mat,list)=>{const m=new T.InstancedMesh(geo,mat,list.length),o=new T.Object3D();list.forEach((t,i)=>{o.position.set(...t.p);o.scale.set(...(t.s||[1,1,1]));o.rotation.y=t.r||0;o.updateMatrix();m.setMatrixAt(i,o.matrix);if(t.c)m.setColorAt(i,t.c)});m.frustumCulled=false;S.add(m);return m};

/* ── склад ── */
const X=3.5,DEP=1.15,BAY=2.9,BAYS=19,LV=1.62,LEVELS=9,Z0=0,Z1=-BAY*BAYS;
const posts=[],beams=[],pal=[],box=[],tones=['#a57b50','#b58a5c','#94693f','#c09a6c','#7f8a94'].map(c=>new T.Color(c));
const FREE=5; /* ячейка, куда ставим паллету */
for(const sx of[-1,1]){
 for(let i=0;i<=BAYS;i++)for(const d of[0,DEP])posts.push({p:[sx*(X+d),LV*LEVELS/2,Z0-i*BAY],s:[.1,LV*LEVELS,.1]});
 for(let i=0;i<BAYS;i++)for(let l=0;l<LEVELS;l++){
  const y=l*LV,z=Z0-(i+.5)*BAY;
  if(l)for(const d of[0,DEP])beams.push({p:[sx*(X+d),y-.07,z],s:[.07,.13,BAY-.1]});
  for(const k of[-1,1]){
   if((sx===1&&i===FREE&&k===-1&&l>=7)||rnd()<.13)continue;
   const pz=z+k*.68,x=sx*(X+DEP/2);pal.push({p:[x,y+.07,pz],s:[1.1,.13,1.15]});
   const c=tones[rnd()*tones.length|0],h=.55+rnd()*.65;
   if(rnd()<.5)box.push({p:[x,y+.14+h/2,pz],s:[1,h,1.06],c});
   else for(const a of[-1,1])for(const b of[-1,1])box.push({p:[x+a*.25,y+.14+h/2,pz+b*.27],s:[.48,h*(.82+rnd()*.18),.51],c});
  }}}
const cube=new T.BoxGeometry(1,1,1);
inst(cube,std('#20364f',.45,.5),posts);inst(cube,std('#d97a12',.5,.3),beams);inst(cube,std('#6a4f34',.9),pal);
inst(new RoundedBoxGeometry(1,1,1,1,.02),std('#ffffff',.82),box);

/* потолок, стены, светильники */
const tr=[];for(let z=12;z>Z1-2;z-=5.8)tr.push({p:[0,15.6,z],s:[26,.28,.22]});inst(cube,std('#1a2028',.7,.4),tr);
const strips=[];for(let z=10;z>Z1;z-=5.8)for(const x of[-1.5,1.5])strips.push({p:[x,15,z],s:[.14,.07,3.6],c:new T.Color(0,0,0)});
const lamps=inst(cube,new T.MeshBasicMaterial({fog:false}),strips);
const floorLine=[];for(const x of[-2.75,2.75])floorLine.push({p:[x,.012,Z1/2+4],s:[.09,.004,-Z1+10]});inst(cube,new T.MeshStandardMaterial({color:'#f5b700',roughness:.6}),floorLine);

/* мокрый пол: отражение со смазом */
const floor=new Reflector(new T.PlaneGeometry(40,90),{textureWidth:small?512:1024,textureHeight:small?512:1024,clipBias:.002,shader:{name:'Wet',
 uniforms:{color:{value:null},tDiffuse:{value:null},textureMatrix:{value:null}},
 vertexShader:'uniform mat4 textureMatrix;varying vec4 u;varying vec3 w;void main(){u=textureMatrix*vec4(position,1.);vec4 m=modelMatrix*vec4(position,1.);w=m.xyz;gl_Position=projectionMatrix*viewMatrix*m;}',
 fragmentShader:`uniform sampler2D tDiffuse;varying vec4 u;varying vec3 w;
 float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  #define H(a) fract(sin(dot(a,vec2(127.1,311.7)))*43758.5)
  return mix(mix(H(i),H(i+vec2(1,0)),f.x),mix(H(i+vec2(0,1)),H(i+vec2(1,1)),f.x),f.y);}
 void main(){vec2 q=u.xy/u.w;float d=length(cameraPosition-w),g=n(w.xz*.7)*.6+n(w.xz*2.3)*.4;vec3 c=vec3(0.);float t=0.;
  for(int i=-5;i<=5;i++){float k=float(i),a=exp(-k*k*.09);c+=texture2D(tDiffuse,q+vec2((g-.5)*.004,k*.0055)).rgb*a;t+=a;}
  c/=t;vec3 v=normalize(cameraPosition-w);float f=.2+.62*pow(1.-max(v.y,0.),3.);
  vec3 base=vec3(.011,.013,.016)*(.75+.5*g);
  gl_FragColor=vec4(mix(base+c*f*(.55+.6*g),vec3(.0021,.0027,.0037),1.-exp(-d*d*.0011)),1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
 }`}});
floor.rotation.x=-Math.PI/2;floor.position.z=-20;S.add(floor);

/* ворота в конце прохода */
const ZD=Z1-3,DW=5.4,DH=5.6,wall=std('#171c22',.9);
for(const[a,b,w,h]of[[-(DW/2+6),8,12,16],[DW/2+6,8,12,16],[0,DH+(16-DH)/2,DW,16-DH]]){const m=new T.Mesh(cube,wall);m.position.set(a,b,ZD);m.scale.set(w,h,.3);S.add(m)}
const outside=new T.Mesh(new T.PlaneGeometry(60,40),new T.MeshBasicMaterial({color:new T.Color(.98,1,1.03),fog:false}));outside.position.set(0,6,ZD-6);S.add(outside);
const door=new T.Group();for(let i=0;i<14;i++){const m=new T.Mesh(cube,std(i%2?'#2c343d':'#262d35',.55,.5));m.position.set(0,(i+.5)*DH/14,0);m.scale.set(DW,DH/14-.015,.09);door.add(m)}
door.position.z=ZD+.3;S.add(door);

/* свет */
S.add(new T.HemisphereLight('#9fb6d0','#0c0e11',.34));
const key=new T.DirectionalLight('#c9dcf2',.55);key.position.set(4,16,14);S.add(key);
const pts=[8,-5,-18,-32,-47].map(z=>{const l=new T.PointLight('#e4eeff',0,26,1.25);l.position.set(0,14.4,z);S.add(l);return l});
const doorL=new T.PointLight('#ffffff',0,40,1.1);doorL.position.set(0,2.6,ZD+1.4);S.add(doorL);

/* ── техника: фото без фона стоит в 3D-складе ── */
const tl=new T.TextureLoader(),glowT=(()=>{const c=document.createElement('canvas');c.width=c.height=128;const x=c.getContext('2d'),g=x.createRadialGradient(64,64,0,64,64,64);g.addColorStop(0,'rgba(255,255,255,1)');g.addColorStop(.18,'rgba(255,255,255,.5)');g.addColorStop(.5,'rgba(255,255,255,.09)');g.addColorStop(1,'rgba(255,255,255,0)');x.fillStyle=g;x.fillRect(0,0,128,128);return new T.CanvasTexture(c)})();
const ready=[];
function unit(id,h,x,z,lampsAt){const g=new T.Group(),mat=new T.MeshBasicMaterial({transparent:true,alphaTest:.04,fog:true,toneMapped:true});
 const m=new T.Mesh(new T.PlaneGeometry(1,1),mat);g.add(m);g.position.set(x,0,z);S.add(g);
 const u={g,m,mat,h,x,glow:[]};
 ready.push(tl.loadAsync('img/cut/'+id+'.webp').then(t=>{t.colorSpace=T.SRGBColorSpace;t.anisotropy=8;mat.map=t;mat.needsUpdate=true;const w=h*t.image.width/t.image.height;m.scale.set(w,h,1);m.position.y=h/2-.02;
  for(const[a,b,c,s,amber]of lampsAt){const p=new T.Sprite(new T.SpriteMaterial({map:glowT,color:c,blending:T.AdditiveBlending,depthWrite:false,transparent:true}));p.position.set((a-.5)*w,(1-b)*h,.06);p.scale.setScalar(s);g.add(p);u.glow.push({p,amber,s})}
 }));return u}
const amber='#ff9a1f',cold='#dfeaff';
const fork=unit('57',2.25,2.55,4.6,[[.6,.2,cold,.55],[.978,.17,amber,.8,1]]);
const reach=unit('41',3.15,.95,1.7,[[.655,.355,amber,1,1],[.7,.385,cold,.42]]);
const tank=unit('35',2.0,-.75,6.1,[[.51,.045,amber,.95,1]]);
const hero=unit('35',2.0,1.02,-31,[[.51,.045,amber,.9,1]]);
/* погрузчик выезжает из ворот */
const truck=unit('50',2.35,3,-60,[[.865,.19,amber,.7,1]]);
const wheels=[],fade=[],spinMat=new T.MeshBasicMaterial({transparent:true});
ready.push(ready[ready.length-1].then(()=>{const W=809,H=669,k=truck.h/H;spinMat.map=truck.mat.map;
 for(const[cx,cy,r]of[[298,577,57],[725,599,46]]){const g=new T.CircleGeometry(r*k,40),a=g.attributes.position,u=g.attributes.uv;for(let i=0;i<a.count;i++)u.setXY(i,(cx+a.getX(i)/k)/W,1-(cy-a.getY(i)/k)/H);const m=new T.Mesh(g,spinMat);m.position.set((cx-W/2)*k,(H-cy)*k-.02,.02);truck.g.add(m);wheels.push([m,r*1.5*k])}
 /* груз на вилах */
 const x=(128-W/2)*k,y=(H-243)*k,put=(mat,dy,a,b,c)=>{mat.transparent=true;fade.push(mat);const m=new T.Mesh(cube,mat);m.position.set(x,y+dy+b/2,-.12);m.scale.set(a,b,c);truck.g.add(m)};
 put(std('#8a6945',.9),0,.86,.1,.8);put(std('#c79a68',.8),.1,.8,.68,.74);put(std('#f5b700',.6),.38,.806,.1,.746);
}));
const units=[fork,reach,tank,hero,truck];

/* подъём паллеты: мачта, каретка, груз */
const zl=Z0-(FREE+.5)*BAY-.68,rig=new T.Group(),black=std('#15181c',.38,.65),steel=std('#4b545d',.3,.9);rig.position.set(1.55,0,zl);S.add(rig);
const bx=(g,m,x,y,z,a,b,c)=>{const o=new T.Mesh(cube,m);o.position.set(x,y,z);o.scale.set(a,b,c);g.add(o);return o};
for(const s of[-1,1]){bx(rig,black,-.45,2.3,s*.42,.18,4.6,.12);}
const stage2=new T.Group(),stage3=new T.Group(),car=new T.Group();rig.add(stage2,stage3,car);
for(const s of[-1,1]){bx(stage2,steel,-.42,2.2,s*.32,.14,4.4,.09);bx(stage3,black,-.39,2.15,s*.23,.12,4.3,.08)}
bx(stage2,black,-.42,4.35,0,.16,.14,.74);bx(stage3,black,-.39,4.25,0,.14,.14,.54);bx(rig,std('#c3161c',.35,.3),-.45,4.63,0,.34,.09,1.02);
bx(car,black,-.24,.42,0,.09,.74,.98);for(const s of[-1,1])bx(car,black,.38,.06,s*.28,1.2,.06,.13);
bx(car,std('#8a6945',.9),.42,.16,0,1.1,.13,1.15);{const m=new T.Mesh(new RoundedBoxGeometry(1,.98,1.06,2,.02),std('#c79a68',.8));m.position.set(.42,.72,0);car.add(m);bx(car,std('#f5b700',.6),.42,.72,0,1.006,.12,1.066)}
/* корпус ричтрака за мачтой */
{const red=std('#c8141b',.32,.25),B=(m,x,y,z,a,b,c,r=.05)=>{const o=new T.Mesh(new RoundedBoxGeometry(a,b,c,3,r),m);o.position.set(x,y,z);rig.add(o)};
B(black,-1.35,.36,0,1.7,.5,1.2);B(red,-1.02,.92,0,.95,.78,1.16,.1);B(red,-2.02,.86,0,.34,.66,1.16,.1);B(black,-1.62,.75,0,.5,.36,1.02);
for(const s of[-1,1]){B(black,-.72,1.72,s*.5,.08,1,.08,.02);B(black,-2.08,1.68,s*.5,.08,1.1,.08,.02);B(black,.1,.17,s*.6,1.5,.2,.14,.03)}
B(black,-1.4,2.24,0,1.5,.07,1.12,.03);B(black,-1.72,1.22,0,.14,.6,.5,.05);
const wh=new T.CylinderGeometry(.17,.17,.13,28);for(const s of[-1,1]){const o=new T.Mesh(wh,std('#e0a020',.6));o.rotation.x=Math.PI/2;o.position.set(.78,.17,s*.6);rig.add(o)}
const g=new T.Sprite(new T.SpriteMaterial({map:glowT,color:'#ff9a1f',blending:T.AdditiveBlending,depthWrite:false}));g.position.set(-.8,2.36,.4);g.scale.setScalar(.9);rig.add(g)}
const truckL=new T.PointLight('#f2f6ff',0,9,1.3);S.add(truckL);
const carL=new T.PointLight('#fff1d6',0,9,1.4);S.add(carL);

/* ── камера: [прогресс, позиция, взгляд] ── */
const K=[[0,[-.1,1.35,13.6],[-.35,1.7,0]],[.14,[-.1,1.4,12.6],[-.35,1.75,0]],[.2,[-1.1,1.5,12],[-.2,1.75,0]],[.33,[-1.6,1.9,9.4],[-.2,2.2,0]],[.39,[-1.5,1.7,-7.2],[.7,1.1,zl]],[.575,[-1.75,12.5,-9.4],[.9,12.9,zl]],[.61,[-1.6,12.4,-11],[.5,12,zl-6]],[.69,[-.75,1.2,-25.4],[.02,1.06,-31]],[.81,[-.62,1.12,-26.4],[.1,1.02,-31]],[.87,[-.9,1.7,-38],[0,2.4,ZD]],[.95,[-.5,1.45,-42],[.2,1.9,ZD]],[1.04,[-.1,1.25,-46.6],[.35,1.4,ZD+5]],[1.14,[-.1,1.15,-47.5],[.45,1.3,ZD+5]],[1.21,[-1.9,1.9,-50.2],[0,2.4,ZD]],[1.3,[0,2.2,ZD+1],[0,2.4,ZD-6]]].map(([t,a,b])=>({t,a:new T.Vector3(...a),b:new T.Vector3(...b)}));
const look=new T.Vector3(),tmp=new T.Color();let wide=1;
function pose(p,time){
 let i=0;while(i<K.length-2&&p>K[i+1].t)i++;const a=K[i],b=K[i+1],t=sm(a.t,b.t,p);
 C.position.lerpVectors(a.a,b.a,t);look.lerpVectors(a.b,b.b,t);
 if(!calm){C.position.x+=Math.sin(time*.35)*.04;C.position.y+=Math.sin(time*.5)*.018}
 C.lookAt(look);
 const on=sm(.12,.34,p);
 strips.forEach((s,k)=>{const d=(10-s.p[2])/(10-Z1),v=.12+sm(d*.85,d*.85+.15,on)*2.1;lamps.setColorAt(k,tmp.setRGB(v*.92,v*.97,v*1.05))});lamps.instanceColor.needsUpdate=true;
 pts.forEach((l,k)=>l.intensity=20+sm(k*.17,k*.17+.22,on)*50);
 const h=lift(p);car.position.y=h+.02;stage2.position.y=Math.max(0,(h-3.6)*.5);stage3.position.y=Math.max(0,h-3.6);
 carL.position.set(.2,h+2.1,zl+1.7);carL.intensity=5*sm(.35,.41,p)*(1-sm(.6,.64,p));
 const op=sm(.84,.93,p);door.position.y=op*DH*.98;doorL.intensity=op*38;outside.visible=p>.8;
 const go=sm(.9,1.04,p);truck.g.position.set((C.aspect<1?1.9:3.1)-(C.aspect<1?1.45:1.85)*go,calm?0:Math.sin(p*260)*.006*(1-go),ZD-4.5+9.8*go);for(const[m,r]of wheels)m.rotation.z=11*go/r;spinMat.color.copy(truck.mat.color);{const o=sm(2.7,4.2,C.position.z-truck.g.position.z);spinMat.opacity=o;for(const m of fade)m.opacity=o}if(bloom)bloom.strength=.42-.34*sm(.9,.99,p);
 truckL.position.set(truck.g.position.x-1.2,2.6,truck.g.position.z+2.2);truckL.intensity=15*go*(p>.86);
 const beat=calm?.7:Math.pow(Math.max(0,Math.sin(time*3.1)),6);
 for(const u of units){const d=u.g.position.z;u.g.visible=C.position.z>d+.7&&(u!==hero||p>.6)&&(u!==truck||p>.86);if(!u.g.visible)continue;
  u.m.material.opacity=u===truck?sm(2.7,4.2,C.position.z-d):sm(.8,2,C.position.z-d);const br=u===truck?.3+.85*sm(.93,1.03,p):u===hero?sm(.61,.69,p)*1.15:.86+.3*sm(.13,.22,p);u.mat.color.setRGB(br*.95,br*.98,br*1.04);
  u.g.rotation.y=Math.atan2(C.position.x-u.g.position.x,C.position.z-d)*.55;
  for(const g of u.glow){g.p.material.opacity=u.m.material.opacity*(g.amber?.16+.8*beat:.62);}}
}
let bloom;const comp=small?null:new EffectComposer(R);if(comp){comp.addPass(new RenderPass(S,C));comp.addPass(bloom=new UnrealBloomPass(new T.Vector2(512,512),.42,.6,.86));comp.addPass(new OutputPass())}
function size(){const w=$('#kstage').clientWidth,h=$('#kstage').clientHeight,a=w/h;R.setSize(w,h,false);comp?.setSize(w,h);C.aspect=a;C.fov=a<1?66:a<1.4?50:42;
 /* на телефоне техника ниже текста и ближе к центру */
 const n=a<1;C.setViewOffset(w,h,n?0:-w*.07,n?-h*.17:0,w,h);fork.g.position.x=n?1.35:2.55;reach.g.position.x=n?.35:.95;tank.g.position.x=n?-.75:-.75;hero.g.position.x=n?.35:1.02;C.updateProjectionMatrix()}
size();
let cur=target(),last=0;
function frame(ms){requestAnimationFrame(frame);const t=target(),dt=Math.min(.1,(ms-last)/1000);last=ms;
 if(playing){clock+=dt;if(clock>=OPEN)openSite();if(clock>=LOOP){clock-=LOOP;cur=0;veil=1}}veil=Math.max(0,veil-dt*1.4);
 if(scrollY>film.offsetHeight||document.hidden)return;
 cur=cur+(t-cur)*(1-Math.exp(-dt*7));if(Math.abs(t-cur)<.0002)cur=t;draw(cur,ms/1000)}
function draw(p,time){texts(p);pose(p,time);comp?comp.render():R.render(S,C)}
await Promise.all(ready);window.gl3d={draw,R,C,set cur(v){cur=v}};playing=!calm;$('#kplay').hidden=!calm;new ResizeObserver(()=>{size();draw(cur,last/1000)}).observe($('#kstage'));requestAnimationFrame(frame);
