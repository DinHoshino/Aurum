import { alphabet } from './glyphs'
import { coverGrid, type Density, type VisualStyle } from './ascii'

// Hardware acceleration can be unavailable in Remote Desktop or after a GPU
// reset. Reuse a cached downsampled font mosaic; animate it in narrow slices.
export function asciiCanvas(canvas:HTMLCanvasElement,style:VisualStyle){
  const c=canvas.getContext('2d')!
  const sample=document.createElement('canvas'),pixels=sample.getContext('2d',{willReadFrequently:true})!
  const mosaic=document.createElement('canvas'),board=mosaic.getContext('2d')!
  let cover:HTMLImageElement,cols=0,rows=0
  function cache(s:number,density:Density,dpr:number){
    ;[cols,rows]=coverGrid(s/dpr,density)
    sample.width=cols;sample.height=rows
    mosaic.width=mosaic.height=s
    const crop=Math.min(cover.naturalWidth,cover.naturalHeight)
    const source=[(cover.naturalWidth-crop)/2,(cover.naturalHeight-crop)/2,crop,crop] as const
    pixels.drawImage(cover,...source,0,0,cols,rows)
    const data=pixels.getImageData(0,0,cols,rows).data
    board.fillStyle='#06110d';board.fillRect(0,0,s,s)
    board.globalAlpha=.35
    board.drawImage(cover,...source,0,0,s,s)
    board.globalAlpha=1
    board.font='bold '+s/rows+'px monospace';board.textAlign='center';board.textBaseline='middle'
    for(let i=0;i<cols*rows;i++){
      const r=data[i*4],g=data[i*4+1],b=data[i*4+2]
      const lum=(r*.26+g*.64+b*.1)/255
      board.fillStyle='rgb('+(r*1.35+9)+','+(g*1.35+26)+','+(b*1.35+16)+')'
      board.fillText(alphabet[Math.floor(23*Math.sqrt(lum))],(i%cols+.5)*s/cols,(Math.floor(i/cols)+.5)*s/rows)
    }
  }
  return {
    load(img:HTMLImageElement){cover=img;cols=0},
    draw(bins:Uint8Array,t:number,x:number,power:number,zones:Float32Array,density:Density,dpr:number){
      const w=canvas.width,h=canvas.height,orbit=style==='orbit'
      const s=Math.round(Math.min(w*.53,h*(orbit?.51:.63)))
      if(!s)return
      if(s!==mosaic.width||cols!==coverGrid(s/dpr,density)[0])cache(s,density,dpr)
      const size=s/rows
      const amp=(i:number)=>Math.min(1.2,zones[i]*power)
      const kick=amp(4),bass=amp(5),burst=amp(6),treble=amp(2)
      const val=(u:number)=>Math.min(1.24,bins[Math.floor(Math.min(1,Math.max(0,u))*95)]/255*power)
      c.clearRect(0,0,w,h)
      c.save();c.translate(w/2,h/2)
      c.font='bold '+size+'px monospace';c.textAlign='center'
      const glow=c.createLinearGradient(0,-s*.56,0,s*.64)
      glow.addColorStop(0,'#ffb354');glow.addColorStop(.42,'#ffe39d');glow.addColorStop(1,'#43dfaa')
      if(orbit){
        c.strokeStyle=c.fillStyle=glow
        const base=(.543+.04*bass+.055*kick)*s
        c.beginPath();c.arc(0,0,base,0,Math.PI*2);c.lineWidth=Math.max(2,s*.01);c.stroke()
        for(const dir of [-1,1]){
          c.beginPath()
          for(let i=0;i<=158;i++){
            const u=i/158,a=(u-.5)*Math.PI
            const x=Math.cos(a)*dir,y=-Math.sin(a)
            const f=val(Math.abs(u-.69)*1.44+.02),b=val(.29+.62*Math.abs(Math.sin(a*2.7)))
            const ear=Math.exp(-((u-.72)**2)*130)
            const d=(.065+Math.sin(a*11+t*2)*.027+.044*ear+(.23*f+.14*b+.08*amp(3))*(.48+.55*x*x)+ear*kick*.17)*s
            for(let j=0;j<9;j++){
              c.globalAlpha=.35+f*.42
              const r=base+d*(j/9)+Math.cos(a*7+j+t*2)*size*.6
              c.fillText(alphabet[(i*3+j+Math.floor(t*4+f*10))%32],x*r,y*r)
            }
            const px=x*(base+d),py=y*(base+d)
            if(!i)c.moveTo(px,py);else c.lineTo(px,py)
          }
          c.lineWidth=1.5+kick;c.globalAlpha=.87;c.stroke()
        }
      }else for(const dir of [-1,1]){
        for(let i=0;i<96;i++){
          const u=i/95,f=val(u)
          const a=(.07+f*.15+.12*kick)*s
          c.fillStyle=u<.45?'#ffbf6a':'#48dda0'
          const step=(w*.5-s*.4)/96
          const pos=dir*(s*.44+i*step)
          if(style==='pulse'){
            c.fillStyle=glow
            c.globalAlpha=(1-u*.74)*.87
            for(let j=0;j<(.08+f*.66+kick*.17)*s/(size*.8);j++){
              c.fillRect(pos,-j*size*.8,step*.73,size*.62)
              c.fillRect(pos,j*size*.55,step*.73,size*.38)
            }
          }else for(let j=0;j<12;j++){
            const phase=7*u-1.6*t+dir+(j%2)*Math.PI
            const y=Math.sin(phase)*a+(j-5.5)*size*(1+f+burst)
            c.globalAlpha=Math.min(1,(.46+.47*f)*(1-u*.77))
            c.fillText(alphabet[(i*3+j+Math.floor(t*4+f*10))%32],pos,y)
          }
        }
      }
      c.fillStyle=glow
      for(let j=0;j<1150;j++){
        const a=j*2.39996+.19*t,age=(j*.61803+t*.2)%1
        const r=s*(.6+age*(.66+.44*burst))
        const px=Math.cos(a)*r*(1+age*(w/h-1)*.52),py=Math.sin(a)*r
        c.globalAlpha=Math.max(0,(.19+.23*treble+.31*burst)*Math.sin(age*Math.PI)*(1-(py/(h*.5))**4))
        c.fillRect(px,py,dpr*(1+2*burst),dpr*(1+age))
      }
      c.globalAlpha=1
      const scale=1+bass*.034+kick*.05
      c.transform(scale,orbit?0:(-.045+x*.05),0,scale,0,0)
      const round=orbit?1:Math.min(1,bass*.88+burst*.74)
      for(let i=0;i<cols;i++){
        const d=s/cols,r=(i+.5)/cols-.5,a=val(i/cols)
        const rise=s*.014*a*Math.sin(t*5-i*.32)
        const edge=s*(.5-round*(.5-Math.sqrt(Math.max(0,.25-r*r))))
        c.drawImage(mosaic,i*d,s*.5-edge,d,edge*2,i*d-s/2,rise-edge,d+.4,edge*2)
      }
      if(burst>.012)for(let i=0;i<750;i++){
        const theta=i*2.39996
        const vx=Math.cos(theta),vy=Math.sin(theta)
        const distance=.26+.235*((i*.24)%1)
        const r=s*distance,flight=r+s*burst*(.08+.6*((i*.347)%1))
        const d=s/cols
        c.drawImage(mosaic,s*.5+vx*r,s*.5+vy*r,d,size,vx*flight,vy*flight,d,size)
      }
      c.restore()
    },
    dispose(){sample.width=mosaic.width=0}
  }
}
