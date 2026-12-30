import { useEffect, useRef } from 'react'
import { player } from './player'
import { fallback } from './helpers'
import { ascii, type Density, type VisualStyle } from './ascii'
import { asciiCanvas } from './asciiCanvas'
import { SpectrumSignal } from './signal'

// One instanced draw for a relief of independently moving cover tiles and two wings
// of spectrum columns. Each tile has its own UV, sides, luminance and audio bin.
const vert=`#version 300 es
precision highp float;
uniform sampler2D art;
uniform sampler2D fft;
uniform float time;
uniform float aspect;
uniform float scale;
uniform float tilt;
uniform float power;
out vec2 uv;
out vec2 face;
out vec3 tint;
out float shine;
out float light;
out float wing;
out float alpha;
const int N=52;
const int H=24;
const vec2 corners[6]=vec2[](vec2(0,0),vec2(0,1),vec2(1,1),vec2(1,1),vec2(1,0),vec2(0,0));
float freq(float f){return texture(fft,vec2(clamp(f,0.,1.),0.5)).r;}
float hash(vec2 p){return fract(sin(dot(p,vec2(15.7,63.9)))*2593.73);}
void main(){
 int i=gl_InstanceID;
 int side=gl_VertexID/6;
 vec2 v=corners[gl_VertexID%6];
 vec2 p=v-.5;
 face=v;
 vec3 cube=side==0?vec3(p,.5):side==1?vec3(-.5,p.y,p.x):side==2?vec3(.5,p.y,-p.x):side==3?vec3(p.x,.5,-p.y):vec3(p.x,-.5,p.y);
 light=side==0?1.:side==3?.80:side==1?.47:.28;
 vec3 pos;
 float bass=freq(.1);
 alpha=1.;
 if(i<N*N){
   wing=0.;
   vec2 index=vec2(i%N,i/N);
   vec2 st=(index+.5)/float(N);
   vec2 a=st-.5;
   vec2 sampleUv=vec2(st.x,1.-st.y);
   vec3 col=textureLod(art,sampleUv,0.).rgb;
   float lum=dot(col,vec3(.299,.587,.114));
   float r=length(a);
   float b=freq(.06+abs(a.x)*1.6+.08*st.y);
   float amp=(.35+.65*lum)*b*b;
   float d=.058+.026*lum+power*(amp*(.068+.050*sin(time*4.-r*24.))+.024*bass*lum+.028*hash(index)*b);
   float stepSize=(.972-.07*amp)/float(N);
   pos=vec3(a+cube.xy*stepSize,(cube.z+.5)*d-.045);
   uv=sampleUv+vec2(cube.x,-cube.y)/float(N);
   tint=col;
   shine=amp*.16+.055*lum;
   float yaw=-.32+tilt*.22+.05*sin(time*.45);
   float pitch=.12+.03*cos(time*.45);
   pos.xz=mat2(cos(yaw),-sin(yaw),sin(yaw),cos(yaw))*pos.xz;
   pos.yz=mat2(cos(pitch),-sin(pitch),sin(pitch),cos(pitch))*pos.yz;
   pos.y+=.014*sin(time*1.35)*power;
   pos.xy*=1.+.022*bass;
 }else{
   wing=1.;
   int k=i-N*N;
   int col=(k/H)%56;
   int row=k%H;
   float signX=k>=56*H?1.:-1.;
   float x=float(col)/55.;
   float rand=hash(vec2(col,signX));
   float f=freq(fract(.07+x*.89+signX*.05));
   float env=.33+.35*sin(5.8*x+1.+time*.35)+.12*sin(16.*x-time*.6);
   float size=(.07+env*.4+rand*.22+f*.65*power)*(1.-x*.62);
   float dist=abs(float(row)-11.5);
   float count=ceil(11.*size);
   float h=hash(vec2(col,row));
   bool particle=dist>count && h>.937;
   if(dist>count&&!particle){gl_Position=vec4(3.,3.,3.,1.);return;}
   float cell=particle?.006+.009*rand:.015+.006*f;
   pos=cube*cell;
   pos.x+=signX*(.43+.031*float(col));
   pos.y+=.032*(float(row)-11.5)+.07*sin(8.*x+time*.9+signX*1.5);
   pos.z+=-.14-.055*sin(x*5.)+.07*rand;
   if(particle)pos.y+=.17*sin(time*.6+h*55.+x*14.);
   vec3 c=textureLod(art,vec2(x,.46),0.).rgb;
   vec3 jade=vec3(.13,.74,.5);
   vec3 gold=vec3(1.,.63,.19);
   tint=mix(mix(gold,jade,smoothstep(.04,.65,x)),c,.24)+vec3(.11)*rand;
   if(dist>count-1.&&f>.45)tint+=vec3(.35,.19,.09);
   alpha=(1.-smoothstep(.42,1.,x))*(particle?.44:1.-.52*dist/12.);
   shine=.15+f*.48;
   uv=vec2(0);
 }
 float w=1.-pos.z*.68;
 gl_Position=vec4(pos.x*scale/aspect,pos.y*scale,-pos.z,w);
}`
const frag=`#version 300 es
precision highp float;
uniform sampler2D art;
in vec2 uv;
in vec2 face;
in vec3 tint;
in float light;
in float shine;
in float wing;
in float alpha;
out vec4 outColor;
void main(){
 vec3 rgb=wing>.5?tint:mix(texture(art,uv).rgb,tint,.22);
 float bevel=step(.93,face.y)*.055+step(face.x,.06)*.037;
 rgb=rgb*(1.07+shine)*light+bevel*(rgb+.08)+vec3(.025,.018,.009);
 outColor=vec4(rgb,alpha);
}`

// Rasterize once per track. In particular, re-rendering an entire SVG inside
// each of the thousands of tile draws can stall the Canvas fallback.
function voxelTexture(img:HTMLImageElement){
  const c=document.createElement('canvas')
  const crop=Math.min(img.naturalWidth,img.naturalHeight)
  c.width=c.height=Math.min(768,crop)||512
  c.getContext('2d')!.drawImage(img,(img.naturalWidth-crop)/2,(img.naturalHeight-crop)/2,crop,crop,0,0,c.width,c.height)
  return c
}

function gpu(gl:WebGL2RenderingContext,coverOnly:boolean) {
  function shader(type:number,src:string){
    const s=gl.createShader(type)!
    gl.shaderSource(s,src);gl.compileShader(s)
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s)!)
    return s
  }
  const prog=gl.createProgram()!
  const vs=shader(gl.VERTEX_SHADER,vert),fs=shader(gl.FRAGMENT_SHADER,frag)
  gl.attachShader(prog,vs);gl.attachShader(prog,fs);gl.linkProgram(prog)
  if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prog)!)
  gl.useProgram(prog)
  const uniform=(s:string)=>gl.getUniformLocation(prog,s)
  const [aspect,scale,time,tilt,power]=['aspect','scale','time','tilt','power'].map(uniform)
  const textures=['art','fft'].map((name,i)=>{
    const tex=gl.createTexture()
    gl.activeTexture(gl.TEXTURE0+i)
    gl.bindTexture(gl.TEXTURE_2D,tex)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
    gl.uniform1i(uniform(name),i)
    return tex
  })
  gl.enable(gl.DEPTH_TEST)
  return {
    load(img:HTMLImageElement){
      const c=voxelTexture(img)
      gl.activeTexture(gl.TEXTURE0)
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,c)
    },
    draw(bins:Uint8Array,t:number,x:number,motion:number){
      const a=gl.drawingBufferWidth/gl.drawingBufferHeight
      gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight)
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
      gl.activeTexture(gl.TEXTURE1)
      gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,bins.length,1,0,gl.RED,gl.UNSIGNED_BYTE,bins)
      // The lyrics stage has extra transparent space around the moving relief.
      // Only draw the cover instances there. The two spectrum wings follow them.
      gl.uniform1f(aspect,a);gl.uniform1f(scale,coverOnly?1.16:Math.min(1.48,a*1.14))
      gl.uniform1f(time,t);gl.uniform1f(tilt,x);gl.uniform1f(power,motion)
      gl.drawArraysInstanced(gl.TRIANGLES,0,30,52*52+(coverOnly?0:2*56*24))
    },
    dispose(){
      gl.deleteShader(vs);gl.deleteShader(fs);gl.deleteProgram(prog)
      textures.forEach(tex=>gl.deleteTexture(tex))
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
}

function flat(c:HTMLCanvasElement,coverOnly:boolean) {
  const ctx=c.getContext('2d')!
  let img:HTMLCanvasElement
  return {
    load(i:HTMLImageElement){img=voxelTexture(i)},
    draw(bins:Uint8Array,t:number,tilt:number,motion:number){
      const w=c.width,h=c.height,s=coverOnly?Math.min(h,w)*.58:Math.min(h*.7,w*.6),d=s/48
      const cell=img.width/48
      ctx.clearRect(0,0,w,h)
      if(coverOnly){
        ctx.save()
        ctx.translate(w/2,h/2+s*motion*.014*Math.sin(t*1.35))
        ctx.transform(.96+tilt*.03,-.034+.015*tilt,-.021,1,0,0)
        ctx.drawImage(img,-s/2,-s/2,s,s)
        ctx.fillStyle='#06120fa8'
        ctx.fillRect(-s/2,-s/2,s,s)
        // Slanted relief and independent tile heights when WebGL is unavailable.
        for(let x=0;x<48;x++)for(let y=47;y>=0;y--){
          const u=(x+.5)/48-.5,v=(y+.5)/48-.5
          const f=bins[Math.floor((.1+Math.abs(u)*1.6-.08*v)*bins.length)]/255
          const phase=Math.sin(t*4-Math.hypot(u,v)*24)
          const lift=motion*f*(f*(1+.68*phase)+.36*(.5+.5*Math.sin(29*x+37*y)))
          ctx.drawImage(img,cell*x,cell*y,cell,cell,
            (x-24-lift*(.79-tilt*.44))*d,(y-24-lift*.38)*d,d*.99,d*.99)
        }
        ctx.restore()
        return
      }
      for(let x=0;x<48;x++){
        const a=bins[x*2]/255*motion
        for(let y=0;y<48;y++){
          const offset=Math.sin(y*.35)*a*1.4
          ctx.drawImage(img,cell*x,cell*y,cell,cell,(w-s)/2+x*d,(h-s)/2+(y+offset)*d,d*.97,d*.97)
        }
        ctx.fillStyle=x<17?'#ffc162':'#4ab589'
        for(let j=0;j<2+a*15;j++)for(const dir of [-1,1])
          ctx.fillRect(w/2+dir*(s*.55+x*d*1.3),h/2+(j-.5-a*7.5)*d,d*.75,d*.75)
      }
    },
    dispose(){}
  }
}

type Settings={motion:number;src:string}&(
  {coverOnly:true;style?:never;density?:never}|
  {coverOnly?:false;style:VisualStyle;density:Density}
)
export function Spectrum({src,motion,style='voxel',density='fine',coverOnly=false}:Settings){
  const mount=useRef<HTMLDivElement>(null)
  const settings=useRef({motion,density})
  const receive=useRef<(img:HTMLImageElement)=>void>(()=>{})
  const invalidate=useRef(()=>{})
  useEffect(()=>{
    settings.current={motion,density}
    invalidate.current()
  },[motion,density])
  useEffect(()=>{
    const box=mount.current!
    const letters=style!=='voxel'
    let c=document.createElement('canvas')
    const gl=c.getContext('webgl2',{alpha:true,antialias:!letters,premultipliedAlpha:letters})
    let engine:ReturnType<typeof ascii>
    let hardware=false
    try{
      if(!gl)throw Error('WebGL 2 unavailable')
      engine=letters?ascii(gl,style):gpu(gl,coverOnly)
      hardware=true
    }catch(error){
      if(gl)console.warn('Spectrum renderer:',error)
      c=document.createElement('canvas')
      engine=letters?asciiCanvas(c,style):flat(c,coverOnly)
    }
    c.dataset.renderer=hardware?'webgl2':'canvas'
    c.setAttribute('aria-label',coverOnly?'Воксельная обложка':letters?'ASCII-спектр обложки':'Воксельный спектр обложки')
    box.appendChild(c)
    const signal=new SpectrumSignal()
    let raw=new Float32Array(1024)
    let target=0,x=0,frame=0,last=0,visible=true,ready=false,dirty=true,dpr=1
    let time=0,release=0,wasPlaying=false
    invalidate.current=()=>{dirty=true}
    const resize=new ResizeObserver(()=>{
      const area=Math.max(1,c.clientWidth*c.clientHeight)
      dpr=Math.min(1.75,devicePixelRatio,Math.sqrt(4_000_000/area))
      c.width=Math.max(1,Math.round(c.clientWidth*dpr))
      c.height=Math.max(1,Math.round(c.clientHeight*dpr))
      dirty=true
    })
    resize.observe(box)
    const observer=new IntersectionObserver(([e])=>{visible=e.isIntersecting;dirty=true})
    observer.observe(box)
    const pointer=(e:PointerEvent)=>{
      const rect=box.getBoundingClientRect()
      target=((e.clientX-rect.x)/rect.width-.5)*2
    }
    const leave=()=>target=0
    box.addEventListener('pointermove',pointer)
    box.addEventListener('pointerleave',leave)
    let current:HTMLImageElement|undefined
    receive.current=img=>{
      current=img;engine.load(img);ready=true;dirty=true
    }
    const lost=(e:Event)=>{
      e.preventDefault()
      if(!hardware)return
      const old=c
      old.removeEventListener('webglcontextlost',lost)
      const next=document.createElement('canvas')
      next.width=c.width;next.height=c.height;next.dataset.renderer='canvas'
      next.setAttribute('aria-label',c.getAttribute('aria-label')||'Спектр')
      c.replaceWith(next);c=next;hardware=false
      engine.dispose()
      engine=letters?asciiCanvas(c,style):flat(c,coverOnly)
      if(current)receive.current(current)
    }
    c.addEventListener('webglcontextlost',lost)
    function render(ms:number){
      frame=requestAnimationFrame(render)
      if(!visible||!ready||!c.height||document.hidden)return
      const {motion,density}=settings.current
      const playing=player.state.playing&&motion>0
      if(wasPlaying&&!playing)release=ms+700
      if(!dirty&&!playing&&ms>release&&(!motion||Math.abs(x-target)<.001))return
      if(!dirty&&ms-last<(hardware?15.7:32))return
      const dt=Math.max(.001,Math.min(.08,(ms-last)/1000))
      last=ms;dirty=false;wasPlaying=playing
      x=motion?x+(target-x)*(1-Math.exp(-dt*8)):0
      const analyser=player.analyser
      if(playing&&analyser){
        if(raw.length!==analyser.frequencyBinCount)raw=new Float32Array(analyser.frequencyBinCount)
        analyser.getFloatFrequencyData(raw)
        signal.update(raw,analyser.context.sampleRate,dt)
        time+=dt*(.4+motion*.6+signal.zones[1]*.43+signal.zones[3]*.32)
      }else signal.update(null,48000,motion?dt:.12)
      if(!motion){signal.bins.fill(0);signal.zones.fill(0)}
      engine.draw(signal.bins,motion?time:0,x,motion,signal.zones,density,dpr)
    }
    frame=requestAnimationFrame(render)
    return ()=>{
      cancelAnimationFrame(frame);resize.disconnect();observer.disconnect()
      box.removeEventListener('pointermove',pointer);box.removeEventListener('pointerleave',leave)
      c.removeEventListener('webglcontextlost',lost)
      invalidate.current=()=>{};receive.current=()=>{}
      engine.dispose();c.remove()
    }
  },[style,coverOnly])
  useEffect(()=>{
    const img=new Image()
    img.crossOrigin='anonymous'
    img.onload=()=>receive.current(img)
    img.onerror=()=>{img.onerror=null;img.src=fallback}
    img.src=src
    return ()=>{img.onload=img.onerror=null}
  },[src,style,coverOnly])
  return <div className={'visual '+(style==='voxel'?style:'ascii')} data-style={style} data-density={density} ref={mount}><div className="aura" style={{backgroundImage:'url("'+src+'")'}}/></div>
}
