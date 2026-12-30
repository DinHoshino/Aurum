import { glyphAtlas } from './glyphs'

export type VisualStyle='orbit'|'ascii'|'voxel'|'pulse'
export type Density='large'|'fine'|'micro'
export function coverGrid(size:number,density:Density){
  const cell=density==='large'?9.5:density==='micro'?4.15:6.25
  const across=Math.min(192,Math.max(density==='large'?32:density==='micro'?65:46,Math.round(size/cell)))
  return [across,Math.round(across*.765)]
}

const vertex=`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D art;
uniform sampler2D fft;
uniform vec2 grid;
uniform vec2 wing;
uniform float time;
uniform float aspect;
uniform float scale;
uniform float tilt;
uniform float motion;
uniform vec4 sound;
uniform vec3 bassMotion;
uniform int style;
uniform int layer;
out vec2 uv;
out vec2 letter;
out vec3 tint;
out float opacity;
flat out float glyph;
flat out float illumination;

const vec2 corners[6]=vec2[](vec2(0,0),vec2(0,1),vec2(1,1),vec2(1,1),vec2(1,0),vec2(0,0));
const vec3 amber=vec3(1.,.49,.112);
const vec3 jade=vec3(.11,.88,.57);
const vec3 cream=vec3(1.,.87,.55);
float luma(vec3 c){return dot(c,vec3(.26,.64,.10));}
float hash(float n){
  vec3 p=fract(vec3(n)*vec3(.1031,.11369,.13787));
  p+=dot(p,p.yzx+19.19);
  return fract((p.x+p.y)*p.z);
}
float band(float x){
  float v=textureLod(fft,vec2(clamp(x,.001,.999),.5),0.).r;
  return min(1.34,v*motion);
}
mat2 turn(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
void main(){
 float id=float(gl_InstanceID);
 vec2 p=corners[gl_VertexID]-.5;
 letter=vec2(p.x,-p.y)+.5;
 float h=hash(id+11.1);
 float j=hash(id+397.3);
 float k=hash(id+621.7);
 float bass=sound.x;
 float mid=sound.y;
 float high=sound.z;
 float beat=sound.w;
 float kick=bassMotion.x;
 float pressure=bassMotion.y;
 float burst=bassMotion.z;
 float span=aspect/scale;
 float yaw=-.245+tilt*.23+.042*sin(time*.78)*motion;
 float pitch=.088+.038*cos(time*.62)*motion;
 float pulse=(1.+.025*bass+.018*beat+.041*kick);
 if(style==1){yaw*=.39;pitch*=.48;}
 vec3 pos;
 uv=vec2(0.);
 opacity=1.;
 illumination=0.;
 if(layer==1){
   // Local luminance changes the letter, depth, spectral bin and displacement.
   // Bright points push forward. Bass travels from the middle towards the rim.
   vec2 pix=vec2(mod(id,grid.x),floor(id/grid.x));
   vec2 st=(pix+.5)/grid;
   vec2 a=st-.5;
   vec2 tc=vec2(st.x,1.-st.y);
   vec3 col=textureLod(art,tc,1.).rgb;
   float lum=luma(col);
   float r=length(a);
   float f=band(.04+abs(a.x)*1.25+.28*st.y+.06*lum);
   float b=band(.10+.76*st.y);
   float edge=smoothstep(.33,.51,max(abs(a.x),abs(a.y)));
   float ripple=sin(26.*r-time*7.6+lum*1.6);
   float wave=.5+.5*ripple;
   float morph=style==1?.83+.17*clamp(pressure+kick,0.,1.):
     clamp(.94*pressure+.71*burst,0.,1.);
   // Turn the outer corners into an arc and progressively free individual
   // characters. Their deterministic orbits return to the exact source cell.
   float boundary=mix(max(abs(a.x),abs(a.y)),r,morph);
   float shard=pow(h,5.7)*burst*(.15+.85*smoothstep(.04,.53,r));
   float scatter=pow(h,5.)*edge*(b*.15+beat*.22+high*.19);
   float escape=smoothstep(.498,.59,boundary);
   float flight=shard*(.17+.77*k)+escape*burst*(.04+.29*h);
   float relief=(lum*.56+.44)*(.038*f+.063*bass*wave+.039*mid*b+.068*beat*h);
   float z=lum*.027-.024+relief+.043*scatter;
   vec2 shift=vec2(.005*sin(17.*a.y-time*4.)*mid,.008*ripple*f);
   shift+=(a+vec2(j-.5,k-.5)*.8)*scatter*.125;
   shift+=(vec2(j,k)-.5)*(.002+edge*.008)*high;
   vec2 axis=a/max(.01,r);
   shift+=(axis+vec2(-axis.y,axis.x)*.46*(j-.5))*flight;
   z+=flight*(.72*j-.29);
   float cell=(1.03-.09*scatter)*(1.-.4*escape-.15*shard);
   pos=vec3(a+shift+turn(flight*7.)*p/grid*cell,z);
   if(boundary>.499&&h>.24*burst*burst)pos.x+=42.;
   pos.xz=turn(yaw)*pos.xz;
   pos.yz=turn(pitch)*pos.yz;
   pos.xy*=pulse;
   pos.y+=.007*sin(time*1.6)*motion;
   uv=tc+vec2(p.x,-p.y)/grid;
   tint=col+flight*mix(jade,cream,j);
   // The center remains legible even as the outer cells separate.
   float hot=clamp(sqrt(lum)*.88+.08*f+.12*beat,0.,1.);
   glyph=clamp(floor(hot*23.+(h-.5)*4.+(j-.5)*3.*b),0.,23.);
   if(k>.91-.20*high&&edge>.05)glyph=24.+mod(floor(2.*h+time*(1.9+3.*j)),3.);
   illumination=min(1.,.22*f+.26*bass*wave+.30*beat+.46*scatter+flight*.9);
 }else if(layer==0&&style==1){
   // A mirrored polar spectrogram. Radius is driven by the live FFT, while
   // the kick moves the rim out and the three ribbons relax independently.
   float side=id>=wing.x*wing.y?1.:-1.;
   float colId=floor(mod(id,wing.x*wing.y)/wing.y);
   float u=(colId+.5)/wing.x;
   float row=mod(id,wing.y);
   float angle=(u-.5)*3.14159265;
   vec2 axis=vec2(side*cos(angle),sin(angle));
   vec2 tangent=vec2(-axis.y,axis.x);
   float ear=exp(-pow(abs((u-.723)*10.8),2.));
   float hip=exp(-pow(abs((u-.327)*9.),2.));
   float freq=clamp(.015+abs(u-.69)*1.44,.015,.986);
   float f=band(freq);
   float nearF=band(freq*.73+.19);
   float detail=band(.31+.64*abs(sin(angle*2.7)));
   float phase=angle*11.+time*2.14;
   float rim=.55+pressure*.036+kick*.059+.015*mid;
   float swing=sin(phase)*.017+cos(angle*6.-time*2.8)*.026;
   float shape=.065+.028*cos(angle*8.+.7*time)+.041*ear+.029*hip+swing;
   float energy=(.143*f+.084*nearF+.086*detail+.091*beat)*(.42+.6*axis.x*axis.x);
   shape+=energy+ear*(.104*pressure+.156*kick)+hip*(.11*mid+.075*beat);
   float lane=mod(row,3.);
   float v=clamp((row-3.)/max(1.,wing.y-4.),0.,1.);
   float spin=(lane-1.)*sin(angle*9.5+time*2.)*(.018+mid*.043+kick*.02);
   float offset=v*shape+spin*v*.86;
   if(row<.5)offset=-.011;
   else if(row<1.5)offset=shape;
   else if(row<2.5)offset=shape*.67+.018*cos(phase*1.6);
   float rad=rim+offset;
   float z=sin(angle*6.+time*1.5+lane*1.04)*(.027+.039*v)+v*.065*(h-.55);
   if(row<2.5)z=.013*sin(angle*5.+time*1.6+row);
   pos=vec3(axis*rad,z);
   pos.x+=side*v*v*axis.x*axis.x*(.072+.21*f+.108*kick+.042*sin(time*2.1));
   float glyphSize=(.58+.39*k+.39*detail+.1*beat)/grid.x;
   pos.xy+=(p.x*tangent+p.y*axis*1.17)*glyphSize;
   vec3 col=textureLod(art,vec2(.5)+vec2(axis.x,-axis.y)*.45,2.).rgb;
   float warm=smoothstep(.04,.94,u+.115*sin(phase*.66)+.06*side);
   vec3 color=mix(jade,amber,warm);
   vec3 tone=mix(color,cream,.28*pow(1.-v,3.)+.13*kick);
   tint=(tone+col*.25)*(.8+.44*k+.33*f);
   glyph=mod(2.+floor(h*29.+time*3.+detail*5.),32.);
   opacity=(.35+.40*j+.22*f+.24*kick)*(.72+.28*abs(cos(phase)));
   illumination=.24+f*.42+beat*.38;
   if(row<2.5){
     float thickness=(row<.5?.012:.007)+.003*detail+.005*kick;
     float width=max(.011,4.2*rad/wing.x);
     pos.xy-=(p.x*tangent+p.y*axis*1.17)*glyphSize;
     pos.xy+=p.x*tangent*width+p.y*axis*thickness;
     tint=mix(color,vec3(1.,.96,.79),row<.5?.55:.23)+col*.27;
     opacity=row<.5?.93:row<1.5?.79:.46;
     glyph=-1.;
   }
 }else if(layer==0&&style==2){
   // Equalizer of glowing, stepped columns with an independently moving crest.
   float side=id>=wing.x*wing.y?1.:-1.;
   float colId=floor(mod(id,wing.x*wing.y)/wing.y);
   float u=(colId+.5)/wing.x;
   float row=mod(id,wing.y);
   float div=wing.y*.5;
   float v=(mod(row,div)+.5)/div;
   float signY=row<div?-1.:1.;
   float f=band(.024+u*.88);
   float f2=band(.14+.82*abs(sin(u*5.7)));
   float beatWave=cos(17.*u-time*4.2)*.5+.5;
   float intensity=.09+.085*beatWave+.04*sin(u*8.3+1.6)+.52*f+.14*f2+.18*kick+.09*high;
   intensity=clamp(intensity*(1.-.77*pow(u,2.)),.035,.99);
   float stepX=(span*1.1-.43)/wing.x;
   float stepY=.68/div;
   float base=.05*sin(7.*u-time*2.)+.105*mid*sin(13.*u-time*3.5);
   float waveY=signY*v*.68*(signY<0.?.72:1.);
   vec2 center=vec2(side*(.436+(colId+.5)*stepX),base+waveY);
   pos=vec3(center,-.144+.083*cos(u*6.-time)+v*.15*beat);
   pos.xy+=p*vec2(stepX*.66,stepY*.76);
   vec3 col=textureLod(art,vec2(.5+side*(.4-u*.39),v),2.).rgb;
   vec3 color=mix(jade,amber,smoothstep(.08,.72,v+.12*f));
   tint=color+col*.31;
   float value=1.-smoothstep(intensity-.012,intensity+.01,v);
   if(abs(v-intensity-.061)<.46/div){value=.88;tint=cream;}
   opacity=value*(signY<0.?.57:.91)*(1.-smoothstep(.72,1.,u));
   illumination=.24+f*.42+beat*.38;
   glyph=-1.;
 }else if(layer==0){
   // Counter-rotating surfaces of characters driven by logarithmic bands.
   float side=id>=wing.x*wing.y?1.:-1.;
   float u=(floor(mod(id,wing.x*wing.y)/wing.y)+.5)/wing.x;
   float row=mod(id,wing.y);
   float lane=mod(row,2.);
   float v=(floor(row/2.)+.5)/(wing.y*.5);
   float d=v*2.-1.;
   float freq=clamp(.015+.91*u+.042*lane+side*.022,0.,1.);
   float f=band(freq);
   float f2=band(clamp(freq+.05*d,0.,1.));
   float warp=.20*sin(u*13.-time*1.23+side)+.13*mid*sin(27.*u-time*4.);
   float phase=u*8.6-time*(1.65+.22*lane)+.85*side+lane*3.14159+warp;
   float scroll=.13*sin(u*5.4-time*.84+side*1.2);
   float env=.55+.45*sin(u*4.+.30);
   float curve=sin(phase)*(.091+.047*env+.089*pressure+.067*mid+.082*kick)*(.82+.18*cos(6.*u));
   float strength=.04+.064*env+.227*f+.09*beat+.152*burst;
   float spread=strength*(.22+.78*abs(cos(phase+.3)))*(.74+.26*f2);
   float dz=cos(phase)*.18+d*.064;
   float extent=(span*1.25-.395)*u;
   pos=vec3(side*(.396+extent+.004*(h-.5)),curve+scroll*.30+d*spread,-.17+dz);
   pos.y+=(j-.5)*(.006+.017*f+.012*high)+.012*f*sin(57.*u+time*5.);
   pos.y+=d*(.105*kick+.113*high*abs(sin(29.*u+time))+.122*f2*f);
   pos.z+=(h-.5)*(.16*f+.25*beat);
   float size=(.78+.31*k+.24*mid+.25*beat)*(1.-.17*abs(d));
   pos.xy+=p/grid*vec2(1.04,1.08)*size;
   vec3 col=textureLod(art,vec2(.5+side*(.49-.48*u),v),2.).rgb;
   vec3 paint=mix(amber,jade,smoothstep(.12,.75,u+.21*lane-.1*cos(phase)));
   paint=mix(paint,cream,.46*pow(1.-abs(d),4.)+.18*beat);
   tint=(paint*.87+col*.30)*(.7+.5*k+.46*f+.26*high);
   float mask=(1.-.78*pow(abs(d),1.6))*(.81+.19*cos(phase));
   opacity=mask*(.68+.37*f+.23*j)*(1.-smoothstep(.65,1.,u));
   float symbol=floor(7.*h+high*j*7.+time*.95+5.*f+4.*v);
   glyph=h>.66?24.+mod(symbol,2.):mod(3.*symbol+floor(j*10.),22.);
   illumination=f*.6+beat*.3;
 }else if(style==1){
   // There is no ambient outward velocity in silence. Highs shed fine
   // sparks around the ring, the bass drives longer trails on the flanks.
   float a=6.2831853*h+.12*time*(j-.5);
   vec2 axis=vec2(cos(a),sin(a));
   vec2 tangent=vec2(-axis.y,axis.x);
   float f=band(.023+.94*k);
   float age=fract(j+time*(.052+.22*k));
   float life=sin(age*3.141593);
   float flanks=pow(abs(axis.x),1.3);
   float reach=.22+.17*high+.32*f+.33*burst+.42*flanks;
   float flight=(.65+age*reach+.06*pressure+.055*kick);
   float z=-.21+.53*hash(id+98.)+.20*age*beat;
   pos=vec3(axis*flight,z);
   pos.x*=1.+max(0.,span-1.)*pow(age,1.35);
   pos.xy+=tangent*life*sin(a*7.+time*2.9)*(.04+.19*high+.11*f);
   float spark=hash(id+1299.);
   float sz=(.23+.53*spark*spark+.188*f+.15*burst)/grid.x;
   float trail=1.+spark*spark*(1.38*kick+.64*high+burst*1.2);
   pos.xy+=(p.x*axis*trail+p.y*tangent)*sz;
   vec3 col=textureLod(art,.5+vec2(.48,-.48)*axis,2.).rgb;
   vec3 paint=mix(jade,amber,smoothstep(-.77,.57,axis.y+.46*(k-.5)));
   tint=mix(paint+col*.33,cream,pow(j,8.))*(.91+.64*k+.59*beat);
   opacity=life*(.09+.12*flanks+.12*high+.33*burst+.14*f)*smoothstep(.62,.86,flight);
   opacity*=.18+.82*smoothstep(hash(id+83.)-.17,hash(id+83.)+.17,.20+.26*high+.51*burst);
   glyph=spark<.74?-2.:mod(floor(32.*k+time*1.8+high*5.),32.);
   illumination=f+.36*beat;
 }else{
   // Particles originate at sampled cover pixels. Their flight phase is
   // independent from the spectrum, so a new kick never resets the whole cloud.
   float side=mod(id,2.)<.5?-1.:1.;
   float age=fract(h+time*(.116+.30*k));
   float life=sin(age*3.141593);
   float f=band(.04+.91*j);
   vec2 source=vec2(.5+side*(.28+.22*k),j);
   vec3 col=textureLod(art,source,1.).rgb;
   float l=luma(col);
   float nearZ=hash(1081.+id);
   float ang=6.283185*nearZ+time*.67;
   float edgeY=.5-source.y;
   float distanceX=age*(span-.23)*(.58+.62*k)+burst*life*k*.44;
   float distanceY=sin(ang)*life*(.13+.22*f+.17*beat+.32*burst);
   float x=side*(.42+distanceX);
   float y=edgeY*(1.-age*.5)+distanceY+.12*sin(2.4*age+id)*age;
   float z=-.08+.36*(nearZ-.45)+.12*sin(ang)*life;
   float small=hash(id+1900.);
   float radius=.23+.59*pow(small,2.)+.19*f+.15*high;
   pos=vec3(x,y,z);
   pos.xy+=p/grid*radius;
   tint=mix(side<0.?amber:jade,col,.42)+vec3(.042,.049,.016);
   tint=mix(tint,cream,k*.5)*(1.+f*.70+high*.39+beat*.55);
   opacity=life*(.15+.3*l+.33*high+.24*beat+.15*k)*smoothstep(.41,.54,abs(x));
   glyph=small<.45?3.:mod(floor(32.*j+time*(1.+3.*k)+f*5.),32.);
   illumination=f+.36*beat;
 }
 float w=1.-pos.z*.58;
 if(layer!=1){
   float edgeFade=1.-smoothstep(.72,1.,abs(pos.y*scale/w));
   float limitX=1.-smoothstep(.88,1.,abs(pos.x*scale/aspect/w));
   opacity*=edgeFade*limitX;
 }
 gl_Position=vec4(pos.x*scale/aspect,pos.y*scale,-pos.z,w);
}`
const fragment=`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D art;
uniform sampler2D atlas;
uniform int layer;
in vec2 uv;
in vec2 letter;
in vec3 tint;
in float opacity;
flat in float glyph;
flat in float illumination;
out vec4 outColor;
void main(){
 if(glyph<-.5){
   float dist=length(letter-.5);
   float weight=glyph< -1.5?1.-smoothstep(.15,.55,dist):1.;
   outColor=vec4(tint,clamp(opacity*weight,0.,1.));
   return;
 }
 vec2 sampleCoord=vec2((glyph+letter.x)/32.,letter.y);
 float ink=textureLod(atlas,sampleCoord,0.).r;
 float coverage=smoothstep(.04,.77,ink);
 if(layer==1){
   vec3 color=mix(texture(art,uv).rgb,tint,.28);
   float lum=dot(tint,vec3(.26,.64,.10));
   vec3 dark=vec3(.002,.016,.012);
   vec3 paper=color*(.46+.095*illumination)+dark;
   vec3 neon=color*(1.46+.47*illumination)+vec3(.033,.12,.068)+lum*.084;
   vec3 rgb=mix(paper,neon,coverage);
   outColor=vec4(rgb,1.);
 }else{
   float a=coverage+.065*ink+.052*illumination;
   outColor=vec4(tint,clamp(opacity*a,0.,1.));
 }
}`
const fullscreen=`#version 300 es
precision highp float;
precision highp int;
out vec2 uv;
void main(){
 vec2 p=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
 uv=p;
 gl_Position=vec4(p*2.-1.,0.,1.);
}`
const halo=`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D source;
uniform sampler2D bloom;
uniform vec2 stepSize;
uniform int pass;
in vec2 uv;
out vec4 outColor;
void main(){
 if(pass==0){
   // A reduced, bright-pass copy is shared by the horizontal and vertical blur.
   vec3 c=texture(source,uv).rgb;
   c+=texture(source,uv+stepSize*vec2(.5,.5)).rgb;
   c+=texture(source,uv+stepSize*vec2(.5,-.5)).rgb;
   c+=texture(source,uv+stepSize*vec2(-.5,-.5)).rgb;
   c+=texture(source,uv+stepSize*vec2(-.5,.5)).rgb;
   c*=.2;
   outColor=vec4(c*smoothstep(.04,.8,max(c.r,max(c.g,c.b))),1.);
 }else if(pass<3){
   vec3 blur=texture(source,uv).rgb*.227027;
   blur+=(texture(source,uv+stepSize*1.3846).rgb+texture(source,uv-stepSize*1.3846).rgb)*.316216;
   blur+=(texture(source,uv+stepSize*3.2308).rgb+texture(source,uv-stepSize*3.2308).rgb)*.070270;
   outColor=vec4(blur,1.);
 }else{
   vec4 col=texture(source,uv);
   vec3 glow=texture(bloom,uv).rgb;
   vec3 rgb=col.rgb+glow*(1.-col.rgb)*.64;
   outColor=vec4(rgb,max(col.a,max(rgb.r,max(rgb.g,rgb.b))));
 }
}`

export function ascii(gl:WebGL2RenderingContext,style:VisualStyle){
  function program(vertexSource:string,fragmentSource:string){
    const p=gl.createProgram()!
    for(const [type,src] of [[gl.VERTEX_SHADER,vertexSource],[gl.FRAGMENT_SHADER,fragmentSource]] as const){
      const s=gl.createShader(type)!
      gl.shaderSource(s,src)
      gl.compileShader(s)
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s)!)
      gl.attachShader(p,s);gl.deleteShader(s)
    }
    gl.linkProgram(p)
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p)!)
    return p
  }
  const glyph=program(vertex,fragment)
  const glow=program(fullscreen,halo)
  const uni=(s:string)=>gl.getUniformLocation(glyph,s)
  const bassMotion=uni('bassMotion')
  const [aspect,scale,grid,wing,time,tilt,motion,sound,layer]=
    ['aspect','scale','grid','wing','time','tilt','motion','sound','layer'].map(uni)
  const [source,bloom,pass,stepSize]=['source','bloom','pass','stepSize'].map(s=>gl.getUniformLocation(glow,s))
  gl.useProgram(glyph)
  gl.uniform1i(uni('style'),style==='orbit'?1:style==='pulse'?2:0)
  const textures=['art','fft','atlas','scene','glowX','glowY'].map((name,i)=>{
    const tex=gl.createTexture()!
    gl.activeTexture(gl.TEXTURE0+i)
    gl.bindTexture(gl.TEXTURE_2D,tex)
    for(const option of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,option,gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,i===0?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
    if(i<3)gl.uniform1i(uni(name),i)
    return tex
  })
  const atlas=glyphAtlas()
  gl.activeTexture(gl.TEXTURE2)
  gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,atlas.width,atlas.height,0,gl.RED,gl.UNSIGNED_BYTE,atlas.pixels)
  const frames=textures.slice(3).map(tex=>{
    const f=gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER,f)
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0)
    return f
  })
  const depth=gl.createRenderbuffer()!
  gl.bindFramebuffer(gl.FRAMEBUFFER,frames[0])
  gl.bindRenderbuffer(gl.RENDERBUFFER,depth)
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth)
  gl.bindFramebuffer(gl.FRAMEBUFFER,null)
  gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA)
  let w=0,h=0,sw=0,sh=0
  function resize(){
    w=gl.drawingBufferWidth;h=gl.drawingBufferHeight
    sw=Math.max(1,Math.ceil(w/4));sh=Math.max(1,Math.ceil(h/4))
    for(let i=0;i<frames.length;i++){
      gl.activeTexture(gl.TEXTURE3+i)
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,i?sw:w,i?sh:h,0,gl.RGBA,gl.UNSIGNED_BYTE,null)
    }
    gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,w,h)
  }
  function filter(index:number,from:number,dest:WebGLFramebuffer|null,dx:number,dy:number){
    gl.bindFramebuffer(gl.FRAMEBUFFER,dest)
    gl.uniform1i(pass,index)
    gl.uniform1i(source,from)
    // Keep active samplers off the render target even on the intermediate passes.
    gl.uniform1i(bloom,index===3?4:from)
    gl.uniform2f(stepSize,dx,dy)
    gl.drawArrays(gl.TRIANGLES,0,3)
  }
  return {
    load(img:HTMLImageElement){
      const c=document.createElement('canvas')
      const crop=Math.min(img.naturalWidth,img.naturalHeight)
      c.width=c.height=Math.max(32,Math.min(1024,crop||512))
      c.getContext('2d')!.drawImage(img,(img.naturalWidth-crop)/2,(img.naturalHeight-crop)/2,crop,crop,0,0,c.width,c.height)
      gl.activeTexture(gl.TEXTURE0)
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,c)
      gl.generateMipmap(gl.TEXTURE_2D)
    },
    draw(bins:Uint8Array,t:number,x:number,power:number,zones:Float32Array,density:Density,dpr:number){
      if(w!==gl.drawingBufferWidth||h!==gl.drawingBufferHeight)resize()
      const a=w/h,s=style==='orbit'?Math.min(1.015,a*.94):Math.min(1.29,a*1.09)
      const [cols,rows]=coverGrid(s*h*.5/dpr,density)
      const columns=style==='orbit'?Math.max(145,Math.min(420,Math.round(cols*3.35))):
        Math.max(38,Math.min(270,Math.round((a/s-.23)*cols)))
      const lanes=style==='orbit'?Math.min(44,Math.max(21,Math.round(rows*.48))):
        Math.min(style==='pulse'?80:54,Math.max(22,Math.round(rows*(style==='pulse'?.53:.29))*2))
      gl.useProgram(glyph)
      gl.bindFramebuffer(gl.FRAMEBUFFER,frames[0])
      gl.viewport(0,0,w,h)
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
      gl.activeTexture(gl.TEXTURE1)
      gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,bins.length,1,0,gl.RED,gl.UNSIGNED_BYTE,bins)
      gl.uniform1f(aspect,a);gl.uniform1f(scale,s)
      gl.uniform1f(time,t);gl.uniform1f(tilt,x);gl.uniform1f(motion,power)
      gl.uniform2f(grid,cols,rows);gl.uniform2f(wing,columns,lanes)
      const amp=(i:number)=>Math.min(1.32,zones[i]*power)
      gl.uniform4f(sound,amp(0),amp(1),amp(2),amp(3))
      gl.uniform3f(bassMotion,Math.min(1.22,amp(4)),amp(5),Math.min(1.13,amp(6)))
      gl.enable(gl.BLEND)
      gl.uniform1i(layer,0)
      gl.drawArraysInstanced(gl.TRIANGLES,0,6,2*columns*lanes)
      gl.disable(gl.BLEND);gl.enable(gl.DEPTH_TEST)
      gl.uniform1i(layer,1)
      gl.drawArraysInstanced(gl.TRIANGLES,0,6,cols*rows)
      gl.disable(gl.DEPTH_TEST);gl.enable(gl.BLEND)
      gl.uniform1i(layer,2)
      gl.drawArraysInstanced(gl.TRIANGLES,0,6,Math.min(9500,Math.round(columns*lanes*1.9)))
      gl.disable(gl.BLEND)
      gl.useProgram(glow)
      gl.viewport(0,0,sw,sh)
      filter(0,3,frames[1],2/w,2/h)
      filter(1,4,frames[2],1.3/sw,0)
      filter(2,5,frames[1],0,1.3/sh)
      gl.viewport(0,0,w,h)
      filter(3,3,null,0,0)
    },
    dispose(){
      gl.deleteProgram(glyph);gl.deleteProgram(glow)
      gl.deleteRenderbuffer(depth)
      frames.forEach(f=>gl.deleteFramebuffer(f))
      textures.forEach(t=>gl.deleteTexture(t))
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
}
