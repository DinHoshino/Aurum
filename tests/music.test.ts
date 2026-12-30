import test from 'node:test'
import { strict as assert } from 'node:assert'
import { activeLine,parseText,structuredLyrics } from '../src/lyrics'
import { byGenre,genreTags } from '../src/genres'
import { identify,migrateEQ,presets } from '../src/equalizer'
import { recommend } from '../src/wave'
import type { Track } from '../src/types'

test('LRC sorts repeated and shared timestamps, advances offsets, keeps later words and parses fractions',()=>{
  const lyric=parseText('\uFEFF[ar:Aurum]\r\n[00:02.30][1:01.5]Вместе\n[00:00:250]<0:00.250>Тест\n[00:02.300]Test\n[offset:+120]')
  assert.equal(lyric?.synced,true)
  assert.deepEqual(lyric!.lines.map(l=>l.start),[130,2180,61380])
  assert.deepEqual(lyric!.lines.map(l=>l.text),['Тест','Вместе\nTest','Вместе'])
  assert.deepEqual([0,129,130,4100,90000,140].map(t=>activeLine(lyric!.lines,t)),[-1,-1,0,1,2,0])
  assert.equal(parseText('[al:No words]'),undefined)
  assert.equal(parseText('hello\nworld')?.synced,false)
  assert.equal(parseText('[00:00.00]Test\n[offset:-500]')?.lines[0].start,500)
})
test('OpenSubsonic lyrics support multiple languages, plain and timed lines and voice gaps',()=>{
  const sheets=structuredLyrics([{lang:'eng',synced:false,line:[{value:'abc'},{value:'def'}]},
    {lang:'rus',synced:true,offset:125,line:[{value:'Строка',start:0,end:1600},{start:3000,value:''},{start:4200,value:'Снова'}]},
    {line:['bad']},{line:null},null])
  assert.equal(sheets.length,2)
  assert.equal(sheets[0].lang,'rus')
  assert.deepEqual(sheets[0].lines[0],{start:-125,end:1475,text:'Строка'})
  assert.equal(sheets[0].lines[1].text,'')
  assert.equal(sheets[1].lines.length,2)
  assert.equal(sheets[1].synced,false)
  assert.equal(parseText(Array(5000).fill('test').join('\n'))?.lines.length,4000)
})
const song=(i:string,genre?:string,genres?:string[]):Track=>({
  key:'library:'+i,serverId:'library',id:i,title:i,artist:'Aurum',album:'Demo',duration:178,genre,genres
})
test('genre listing keeps secondary tags, deduplicates per song and lets a secondary label seed radio',()=>{
  assert.deepEqual(genreTags(' Jazz ; Rock | jazz '),['Jazz','Rock'])
  const list=[song('1','Metal',['Metal','Rock']),song('2','Rock'),song('3','rock'),song('4')]
  const groups=byGenre(list)
  assert.deepEqual(groups.map(g=>g.name),['Rock','Metal','Без жанра'])
  assert.deepEqual(groups[0].tracks.map(t=>t.id),['1','2','3'])
  const results=recommend(list,{history:[],likes:[],dislikes:[]},{genre:'Rock',limit:8,randomSeed:2})
  assert.deepEqual(results.map(r=>r.track.id).sort(),['1','2','3'])
})
test('five-band profiles keep log-spaced frequency emphasis, presets are unique and values are safe',()=>{
  assert.deepEqual(migrateEQ([0,0,0,0,0]),Array(8).fill(0))
  const migrated=migrateEQ([7,3,0,-1,5])
  assert.equal(migrated[0],7)
  assert.ok(migrated[1]<7&&migrated[1]>3)
  assert.deepEqual(migrated.slice(-2),[-1,5])
  assert.deepEqual(migrateEQ([-90,NaN,Infinity,undefined,44,'2',0,1.7]),[-12,0,0,0,12,0,0,1.5])
  for(const p of presets){
    assert.equal(p.gains.length,8)
    assert.equal(identify(p.gains),p.id)
    assert.deepEqual(migrateEQ(p.gains),p.gains)
  }
})
