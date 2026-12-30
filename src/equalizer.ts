export const bands=[40,80,160,315,630,1600,4000,12000]
const old=[60,250,1000,4000,12000]
export const presets=[
  {id:'flat',name:'Ровный',gains:[0,0,0,0,0,0,0,0],hint:'Исходный баланс частот, без обработки.'},
  {id:'meat',name:'Мясо',gains:[11,8,4,-2,-2,1,2,2],hint:'Ударный бас с дополнительными гармониками для небольших динамиков.'},
  {id:'car',name:'В машине',gains:[6,5,1,-2,0,1.5,2.5,3],hint:'Глубокий низ и короткие отражения слева и справа, как в салоне.'},
  {id:'hifi',name:'Аудиофилл',gains:[3.5,2,0,-1,0,1,1.5,2],hint:'Тёплый бас, чистый вокал и мягкое сияние высоких частот.'},
  {id:'rock',name:'Рок',gains:[3,4,0,-2,-1,2,4,3],hint:'Атака барабанов и плотные гитары.'},
  {id:'pop',name:'Поп',gains:[2,2,0,1,2,3,1,2],hint:'Выразительный вокал поверх ритма.'},
  {id:'electro',name:'Электроника',gains:[6,4,1,-2,-1,0,3,4],hint:'Акцент на саббасе и высоких синтезаторах.'},
  {id:'jazz',name:'Джаз',gains:[2,1.5,1,0,-1,0,1,2],hint:'Мягкий контрабас и лёгкие тарелки.'},
  {id:'voice',name:'Речь',gains:[-6,-4,-1,0,1.5,3,2,-1],hint:'Уменьшает гул и подчёркивает разборчивость речи.'},
  {id:'classical',name:'Классика',gains:[1.5,1,0,0,0,0,1,2],hint:'Естественная середина и лёгкий акцент на краях диапазона.'},
  {id:'night',name:'Ночной',gains:[-5,-3,-1,0,1,1,-1,-3],hint:'Сдержанный бас и смягчённый верх.'},
]
export function migrateEQ(input:unknown):number[]{
  if(!Array.isArray(input)||![8,5].includes(input.length))return [...presets[0].gains]
  const clamp=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)?Math.round(Math.max(-12,Math.min(12,n))*2)/2:0
  if(input.length===bands.length)return input.map(clamp)
  return bands.map(freq=>{
    const j=old.findIndex(x=>x>=freq)
    if(j<=0)return clamp(input[j===0?0:4])
    const fraction=Math.log(freq/old[j-1])/Math.log(old[j]/old[j-1])
    return clamp((1-fraction)*clamp(input[j-1])+fraction*clamp(input[j]))
  })
}
export function identify(values:number[]){
  return presets.find(p=>p.gains.every((n,i)=>values[i]===n))?.id||'custom'
}
export function headroom(values:number[]){
  // Leave some crest factor for brief peaks. More headroom for several adjacent boosts.
  const positive=values.map(v=>Math.max(0,v))
  const peak=Math.max(...positive.map((n,i)=>n+.26*((positive[i-1]||0)+(positive[i+1]||0))))
  return Math.min(16,.64*peak)
}
const curve=(fn:(x:number)=>number)=>Float32Array.from({length:32769},(_,i)=>fn(i/16384-1))

export function equalizerGraph(ctx:BaseAudioContext,source:AudioNode,output:AudioNode,initial:number[],id:string){
  const bus=ctx.createGain(),pre=ctx.createGain(),cabin=ctx.createGain(),drive=ctx.createGain()
  let prev=source
  const filters=bands.map((frequency,i)=>{
    const f=ctx.createBiquadFilter()
    f.type=i===0?'lowshelf':i===bands.length-1?'highshelf':'peaking'
    f.frequency.value=Math.min(frequency,ctx.sampleRate*.46)
    f.Q.value=i<4?1.18:1.04
    prev.connect(f)
    prev=f
    return f
  })
  prev.connect(bus)
  // Parallel bass exciter. Band-limit before and after shaping so midrange,
  // vocals and treble never pass through the distortion stage.
  const filter=(type:BiquadFilterType,hz:number)=>{
    const f=ctx.createBiquadFilter()
    f.type=type;f.frequency.value=hz;f.Q.value=.707
    return f
  }
  const growl=ctx.createWaveShaper()
  growl.curve=curve(x=>Math.tanh(5.5*x+.22)-Math.tanh(.22))
  growl.oversample='2x'
  source.connect(filter('lowpass',108)).connect(filter('lowpass',120)).connect(growl)
    .connect(filter('highpass',115)).connect(filter('lowpass',310)).connect(drive).connect(bus)
  // Early lateral reflections, no feedback. A mono source is upmixed to stereo.
  const split=ctx.createChannelSplitter(2),join=ctx.createChannelMerger(2)
  const stereo=ctx.createGain()
  stereo.channelCount=2;stereo.channelCountMode='explicit'
  source.connect(stereo).connect(filter('lowpass',5500)).connect(split)
  for(const [from,to,delay,level] of [[0,1,.0036,.11],[1,0,.0042,.11],[0,0,.012,.075],[1,1,.014,.075]]){
    const echo=ctx.createDelay(.05),g=ctx.createGain()
    echo.delayTime.value=delay;g.gain.value=level
    split.connect(echo,from);echo.connect(g).connect(join,0,to)
  }
  join.connect(cabin).connect(bus)
  // Keep the transfer linear up to 0.81 FS. A smooth knee protects peaks at
  // high EQ settings. The unprocessed path bypasses this stage completely.
  const trim=ctx.createGain(),protectedPath=ctx.createGain(),dry=ctx.createGain()
  const safety=ctx.createWaveShaper()
  trim.gain.value=1/16
  safety.curve=curve(x=>{
    const v=Math.abs(x)*16
    return Math.sign(x)*(v<=.81?v:.81+.18*Math.tanh((v-.81)/.18))
  })
  bus.connect(pre).connect(trim).connect(safety).connect(protectedPath).connect(output)
  source.connect(dry).connect(output)
  function apply(values:number[],preset:string,first=false){
    const set=(param:AudioParam,value:number)=>{
      if(first)param.value=value
      else param.setTargetAtTime(value,ctx.currentTime,.017)
    }
    const bypass=values.every(v=>v===0)&&preset!=='meat'&&preset!=='car'
    filters.forEach((f,i)=>set(f.gain,values[i]))
    set(pre.gain,10**(-headroom(values)/20))
    set(drive.gain,preset==='meat'?.44:0)
    set(cabin.gain,preset==='car'?1:0)
    set(protectedPath.gain,bypass?0:1)
    set(dry.gain,bypass?1:0)
  }
  apply(initial,id,true)
  return apply
}
