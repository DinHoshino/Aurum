// Original low-resolution dashboard scene. Cache the skyline, then move
// the road markings and light poles in perspective by distance travelled.
export function nightRoad(canvas:HTMLCanvasElement,speed:()=>number,power:()=>number){
  const g=canvas.getContext('2d',{alpha:false})
  if(!g)return
  const w=344,h=84,horizon=47,x0=235
  canvas.width=w;canvas.height=h
  const bg=document.createElement('canvas')
  bg.width=w;bg.height=h
  const s=bg.getContext('2d')!
  let seed=217
  const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
  const box=(c:CanvasRenderingContext2D,x:number,y:number,width:number,height:number,color:string)=>{
    c.fillStyle=color;c.fillRect(Math.round(x),Math.round(y),Math.round(width),Math.round(height))
  }
  function glow(c:CanvasRenderingContext2D,x:number,y:number,r:number,color:string){
    const fill=c.createRadialGradient(x,y,0,x,y,r)
    fill.addColorStop(0,color);fill.addColorStop(1,'#00000000')
    c.fillStyle=fill;c.fillRect(x-r,y-r,r*2,r*2)
  }
  const sky=s.createLinearGradient(0,0,0,horizon)
  sky.addColorStop(0,'#051411');sky.addColorStop(.58,'#154037');sky.addColorStop(1,'#957040')
  s.fillStyle=sky;s.fillRect(0,0,w,h)
  glow(s,x0,29,53,'#ffb15575')
  for(let i=0;i<64;i++)box(s,110+random()*234,random()*36,random()>.95?3:1,1,'#d7fada88')
  // Stepped crescent.
  for(let y=-9;y<=9;y++)for(let x=-9;x<=9;x++){
    if(x*x+y*y<81&&(x-4)**2+(y+3)**2>65)box(s,x0+6+x,19+y,1,1,'#ffe5a0')
  }
  glow(s,x0+4,20,19,'#ffb94b38')
  for(let layer=0;layer<3;layer++){
    for(let x=85;x<w;){
      const size=4+Math.floor(random()*(8+layer*3))
      const reach=Math.min(1,Math.abs(x+size/2-x0)/65)
      const length=Math.floor(3+(reach*.8+.17)*(.32+random()*.72)*(32+layer*11))
      const y=horizon-length
      const color=['#244234','#102c24','#081c19'][layer]
      box(s,x,y,size,length+1,color)
      if(random()>.66){
        box(s,x+1,y-3,size*.44,4,color)
        box(s,x+2,y-8,1,8,color)
        box(s,x+2,y-8,1,1,'#ff9864')
      }
      for(let j=x+1;j<x+size-1;j+=3)for(let k=y+2;k<horizon-1;k+=3)
        if(random()>.64)box(s,j,k,random()>.45?2:1,1,random()>.5?'#5ad4a488':'#ffb461aa')
      if(length>17&&layer===2&&random()>.44){
        box(s,x+size-2,y+2,1,length*.45,'#ffab40')
        glow(s,x+size-1,y+6,7,'#ff9b2449')
      }
      x+=size+1
    }
  }
  for(const [x,y,width] of [[152,14,24],[165,25,11],[272,23,14],[307,12,22]]){
    box(s,x,y,width,4,'#0a1c17')
    box(s,x,y,width,1,'#fac06a')
    box(s,x+2,y+2,width*.6,1,'#67d59e')
  }
  // Motorway and reflected light.
  for(let y=horizon;y<h;y++){
    const t=(y-horizon)/(h-horizon)
    box(s,0,y,w,1,'#061712')
    box(s,x0-6-160*t,y,12+320*t,1,t<.18?'#404536':'#15231e')
    box(s,x0-3-63*t,y,5+126*t,1,'#101917')
    for(const sign of [-1,1]){
      const x=x0+sign*(7+144*t)
      box(s,x-2*t,y,1+6*t,1,'#c28640')
      box(s,x0+sign*(6+117*t),y,1+3*t,1,'#f8cb78')
      box(s,x0+sign*(10+208*t),y,3+24*t,1,'#295843')
    }
    for(let j=0;j<5;j++)box(s,x0+(random()-.5)*t*270,y,1+random()*5,1,'#bbc4a00b')
  }
  for(const sign of [-1,1]){
    s.strokeStyle='#ffae52';s.lineWidth=1
    s.beginPath();s.moveTo(x0+sign*7,horizon);s.lineTo(x0+sign*170,horizon+22);s.stroke()
    s.strokeStyle='#568f69';s.beginPath();s.moveTo(x0+sign*6,horizon);s.lineTo(x0+sign*180,horizon+7);s.stroke()
  }
  const reduce=matchMedia('(prefers-reduced-motion: reduce)')
  let last=0,frame=0,distance=0,was=-1,previousPower=-1
  const draw=(now:number)=>{
    frame=requestAnimationFrame(draw)
    if(now-last<33)return
    const v=Math.max(0,Math.min(speed(),420))
    const boost=power()
    const dt=Math.min(.09,(now-last)/1000)
    last=now
    if((!v||reduce.matches)&&was===v&&previousPower===boost)return
    was=v;previousPower=boost
    if(!reduce.matches)distance+=dt*v/3.6
    g.drawImage(bg,0,0)
    const streak=Math.min(1,v/240)
    // Project successive identical lamps toward the vanishing point.
    for(let i=14;i>=0;i--){
      const z=4+i*13+13-distance%13
      const q=11/z
      const base=horizon+Math.round(27*q)
      for(const sign of [-1,1]){
        const x=x0+sign*(5+121*q)
        const pole=1+Math.floor(q*2)
        box(g,x,base-65*q,pole,65*q,'#03120f')
        const sx=sign<0?x:x-15*q
        box(g,sx,base-65*q,15*q+pole,pole,'#0a1815')
        box(g,sx+(sign<0?8*q:0),base-65*q+pole,1+7*q,1+q,'#ffe0a2')
        glow(g,sx+(sign<0?10*q:2*q),base-65*q+pole,2+14*q,'#ffa63e95')
        const lane=x0+sign*(2+54*q)
        for(let j=0;j<Math.ceil(q*q*10);j++)box(g,lane+j*2*sign,base+j,1+q*4,1,'#ffe4a0')
        box(g,x,base-3*q,2+q*15*streak,1+q,'#ff7b32')
      }
    }
    if(v>55&&!reduce.matches)for(let i=0;i<22+Math.floor(boost*13);i++){
      const sign=i%2?1:-1,q=((distance*.043+i*.271)%1)**2
      const x=x0+sign*(40+q*86),y=horizon+q*((i*23%54)-27)
      box(g,x,y,2+q*streak*(24+boost*18),1,i>=22?'#ffbf6a87':i%3?'#ffc3724a':'#5cffbc55')
    }
    // Rear view of a low, wide coupe with paired amber tail lights.
    const cx=x0+6+Math.round(Math.sin(distance*.021)*4)
    g.save();g.translate(cx,0)
    glow(g,0,72,37,'#f774194d')
    const car=(x:number,y:number,w:number,h:number,color:string)=>box(g,x,y,w,h,color)
    car(-32,73,64,3,'#060d0a');car(-27,62,54,10,'#050b0a')
    car(-26,65,7,10,'#010808');car(19,65,7,10,'#010808')
    car(-25,58,50,5,'#081310');car(-20,56,40,4,'#173329')
    for(let i=0;i<8;i++)car(-14-i,51+i,28+2*i,1,i<1?'#efae5c':i===1?'#507657':'#061411')
    car(-15,55,30,1,'#274435');car(-29,57,58,2,'#030e0b');car(-29,57,58,1,'#977a42')
    car(-25,60,50,1,'#a97334');car(-17,68,34,2,'#283a2b')
    car(-4,65,8,3,'#ffce87')
    for(const sign of [-1,1]){
      const x=sign<0?-25:10
      car(x,62,15,3,'#ff4b1f')
      car(x+2,62,11,1,'#ffe39d')
      car(x+3,70,6,1,'#977c4a')
      glow(g,x+7,63,12,'#ff6327ae')
      for(let j=0;j<10;j++)car(sign*(19+j)-4,75+j,7+j,1,'#ff612522')
      if(boost>0){
        const nozzle=sign*16
        const tail=boost*(10+(reduce.matches?0:Math.sin(distance*.13)*2))
        g.globalAlpha=boost
        glow(g,nozzle,74,16,'#ff9b24c2')
        for(let i=0;i<tail;i++){
          const width=Math.max(1,Math.round((1-i/tail)*6))
          const left=nozzle+sign*i*.62-width/2
          car(left,71+i,width,1,i<tail*.68?'#ff8b21':'#ff60287a')
          if(i<tail*.6)car(left+1,71+i,width-2,1,i<2?'#ffffdd':'#ffe77d')
        }
        g.globalAlpha=1
      }
    }
    g.restore()
  }
  frame=requestAnimationFrame(draw)
  return ()=>cancelAnimationFrame(frame)
}
