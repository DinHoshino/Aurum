import test from 'node:test'
import { strict as assert } from 'node:assert'
import { mkdtempSync,readFileSync,rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomInt } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { Discovery,type Channel } from '../electron/discovery'
import { account,deviceIdentity } from '../electron/identity'

const storage={isEncryptionAvailable:()=>true,encryptString:(s:string)=>Buffer.from(s).reverse(),decryptString:(b:Buffer)=>b.reverse().toString()}
const loopback=[{address:'127.0.0.1',netmask:'255.0.0.0'}]
const credentials={name:'library',url:'http://nav.local:4533',username:'Alice',password:'only-a-test',enabled:true,id:'first'}
test('authenticated multicast uses the common account, excludes other credentials and retains device identity',async t=>{
  const group={group:'239.255.49.75',port:randomInt(45550,47100)}
  const pin=async()=>{
    const dir=mkdtempSync(join(tmpdir(),'aurum-tls-'))
    t.after(()=>rmSync(dir,{recursive:true,force:true}))
    const a=await deviceIdentity(dir,storage)
    const b=await deviceIdentity(dir,storage)
    assert.equal(a.id,b.id)
    assert.ok(!readFileSync(join(dir,'aurum-device.bin')).includes('PRIVATE KEY'))
    return b
  }
  const peers:Channel[][]=[[],[],[],[]]
  const issues:string[]=[],messages:string[]=[]
  const nodes=await Promise.all([credentials,{...credentials,username:'alice',id:'second'},
    {...credentials,password:'different'},{...credentials,username:'someone-else'}].map(async (user,i)=>
    new Discovery(await pin(),[await account(user)],'device-'+i,{
      up:channel=>peers[i].push(channel),
      down:channel=>peers[i]=peers[i].filter(p=>p!==channel),
      message:(_peer,data)=>{messages.push(String(data.text));return true},
      issue:s=>{if(s)issues.push(s)}
    },loopback,group)))
  t.after(()=>{for(const n of nodes)n.stop()})
  await Promise.all(nodes.map(n=>n.start()))
  for(let i=0;i<80;i++){
    if(peers[0].length&&peers[1].length)break
    if(i%10===0)nodes.forEach(n=>n.announce())
    await delay(60)
  }
  assert.deepEqual(issues,[])
  assert.deepEqual(peers.map(list=>list.map(p=>p.name)),[['device-1'],['device-0'],[],[]])
  const [a]=peers[0],[b]=peers[1]
  assert.deepEqual([...a.scopes.keys()],[...b.scopes.keys()])
  assert.equal([...a.scopes.values()][0].id,'first')
  assert.equal([...b.scopes.values()][0].id,'second')
  a.send({type:'test',text:'hello'})
  await delay(140)
  assert.deepEqual(messages,['hello'])
  assert.deepEqual(peers.map(p=>p.length),[1,1,0,0])
  nodes[0].stop()
  await delay(150)
  assert.deepEqual(peers[1],[])
})
