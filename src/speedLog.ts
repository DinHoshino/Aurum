// Only the two class fields and the vehicle's speed are needed. Keep this
// independent of the renderer's frame rate and of the demo speed curve.
export const carClasses=['D','C','B','A','S1','S2','R','X'] as const
export type CarClass=typeof carClasses[number]
// Listening preferences, not top speeds. All values are independently
// adjustable, with live measurements kept apart from these starting points.
export const initialThresholds:Record<CarClass,number>={
  D:90,C:110,B:120,A:140,S1:160,S2:170,R:190,X:210
}
export type CarInfo={group:CarClass;pi:number}
export function identifyCar(id:number,pi:number):CarInfo|undefined{
  if(!Number.isInteger(id)||!Number.isInteger(pi)||pi<100||pi>999)return
  const expected=pi<=400?0:pi<=500?1:pi<=600?2:pi<=700?3:pi<=800?4:pi<=900?5:pi<=998?6:7
  // Some builds report X as ID 6 with index 999.
  if(id!==expected&&!(id===6&&pi===999))return
  return {group:carClasses[expected],pi}
}

export const movingFrom=5
export const enoughDriving=120
export type SpeedPoint={time:number;kmh:number|null;car?:CarInfo}
export type SpeedSummary={
  group:CarClass;pi:number[];elapsed:number;moving:number;distance:number;mean:number
  movingMean:number;median:number;p65:number;p90:number;peak:number
  above160:number;above210:number;bands:number[];thresholds:number[];suggestion:number|null
}
type Bucket={ms:number;movement:number;integral:number;rolling:number;peak:number;pi:Set<number>;hist:Float64Array}
// One-tenth km/h bins retain the displayed precision without growing with
// the length of the trip. Only histograms and running totals survive.
const precision=10
function bucket():Bucket{
  return {ms:0,movement:0,integral:0,rolling:0,peak:0,pi:new Set(),hist:new Float64Array(900*precision+1)}
}
// Integrate a linear speed ramp in time. Crossing a threshold halfway
// through a packet interval contributes exactly half of that interval.
function account(b:Bucket,ms:number,from:number,to:number){
  b.ms+=ms
  b.integral+=ms*(from+to)*.5
  b.peak=Math.max(b.peak,from,to)
  const lo=Math.min(from,to),hi=Math.max(from,to)
  if(hi<movingFrom)return
  const start=Math.max(movingFrom,lo)
  if(lo===hi){
    b.hist[Math.floor(hi*precision)]+=ms
    b.movement+=ms
    b.rolling+=hi*ms
    return
  }
  const moving=ms*(hi-start)/(hi-lo)
  b.movement+=moving
  b.rolling+=moving*(start+hi)*.5
  for(let n=Math.floor(start*precision);n<hi*precision;n++){
    b.hist[n]+=ms*(Math.min(hi*precision,n+1)-Math.max(start*precision,n))/((hi-lo)*precision)
  }
}
function quantile(b:Bucket,p:number){
  let left=b.movement*p
  for(let i=0;i<b.hist.length;i++){
    if(b.hist[i]>0&&left<=b.hist[i])return Math.min(b.peak,(i+left/b.hist[i])/precision)
    left-=b.hist[i]
  }
  return 0
}
export function fullThreshold(speed:number){
  return Math.min(320,Math.max(60,Math.round(speed/10)*10))
}
// Aim to leave roughly the fastest third of driving fully open. Applying
// this estimate is always an explicit choice, never automatic while driving.
function summarize(group:CarClass,b:Bucket):SpeedSummary{
  const p65=quantile(b,.65)
  const bands=Array(17).fill(0) as number[]
  const thresholds:number[]=[]
  let running=0
  for(let i=b.hist.length-1;i>=0;i--){
    const ms=b.hist[i]
    running+=ms
    const speed=i/precision
    if(speed>=60&&speed<=320&&speed%10===0)thresholds[(speed-60)/10]=b.movement?Math.min(1,running/b.movement):0
    bands[Math.min(16,Math.floor(speed/20))]+=ms/1000
  }
  return {
    group,pi:[...b.pi].sort((a,b)=>a-b),elapsed:b.ms/1000,moving:b.movement/1000,
    distance:b.integral/3600000,mean:b.integral/b.ms,movingMean:b.movement?b.rolling/b.movement:0,
    median:quantile(b,.5),p65,p90:quantile(b,.9),peak:b.peak,
    above160:thresholds[10],above210:thresholds[15],bands,thresholds,
    suggestion:b.movement>=enoughDriving*1000?fullThreshold(p65):null
  }
}
export function summaryCsv(rows:SpeedSummary[]){
  const headers=['Класс','Индексы PI','Время за рулём (с)','В движении (с)','Путь (км)','Средняя со стоянками (км/ч)',
    'Средняя в движении (км/ч)','Медиана в движении (км/ч)','Пик (км/ч)','Предложенный порог (км/ч)',
    ...Array.from({length:27},(_,i)=>'От '+(i*10+60)+' км/ч (% времени в движении)')]
  const value=(n:number)=>n.toFixed(3).replace('.',',')
  const data=rows.map(s=>[s.group,s.pi.join(' / '),value(s.elapsed),value(s.moving),value(s.distance),value(s.mean),
    s.moving?value(s.movingMean):'',s.moving?value(s.median):'',value(s.peak),s.suggestion??'',
    ...s.thresholds.map(p=>s.moving?value(p*100):'')].join(';'))
  return '\uFEFF'+[headers.join(';'),...data].join('\r\n')+'\r\n'
}
export class SpeedLog{
  private buckets=new Map<CarClass,Bucket>()
  private last?:{time:number;kmh:number;car:CarInfo;at:number}
  cut(){this.last=undefined}
  clear(){this.cut();this.buckets.clear()}
  add({time,kmh,car}:SpeedPoint,at:number){
    if(!car||kmh===null||!Number.isFinite(kmh)||kmh<0||kmh>900){this.cut();return}
    const old=this.last
    if(old&&at-old.at<850&&at>=old.at){
      const dt=(time-old.time)>>>0
      if(dt===0||dt>=0x80000000)return
      if(dt<=500&&old.car.group===car.group&&old.car.pi===car.pi){
        let b=this.buckets.get(car.group)
        if(!b){b=bucket();this.buckets.set(car.group,b)}
        b.pi.add(car.pi)
        account(b,dt,old.kmh,kmh)
      }
    }
    this.last={time,kmh,car,at}
  }
  summaries(){return [...this.buckets].map(([group,b])=>summarize(group,b))}
}
