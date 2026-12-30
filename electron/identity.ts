import { createHash, createPrivateKey, scrypt, X509Certificate } from 'node:crypto'
import { existsSync,readFileSync,renameSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { generate } from 'selfsigned'
import type { SecretStorage } from './navidrome'
import type { Server } from '../src/types'

export type Identity={id:string;cert:string;key:string}
export type Account={id:string;scope:string;key:Buffer;temporary:boolean}
export const digest=(data:string|Buffer)=>createHash('sha256').update(data).digest('hex')
export const validPin=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
export async function account(server:Server&{password:string}):Promise<Account>{
  const isKey=/^nds_[A-Za-z0-9]{22}$/.test(server.password)
  // API-key authentication may have an empty username. Use the same key as
  // a distinct account, never the optional display name supplied at sign-in.
  const scope=digest(JSON.stringify(['aurum-lan/v2',server.url,isKey?digest(server.password):server.username.toLowerCase()]))
  const key=await new Promise<Buffer>((resolve,reject)=>{
    scrypt(server.password,scope,32,{N:32768,r:8,p:1,maxmem:64*1024*1024},(e,b)=>e?reject(e):resolve(b))
  })
  return {id:server.id,scope,key,temporary:!!server.temporary}
}
export const saveFile=(path:string,data:string|Buffer)=>{
  const tmp=path+'.tmp'
  writeFileSync(tmp,data,{mode:0o600,flush:true})
  renameSync(tmp,path)
}
export async function seal(storage:SecretStorage,text:string){
  if('isAsyncEncryptionAvailable' in storage){
    if(await storage.isAsyncEncryptionAvailable())return storage.encryptStringAsync(text)
  }else if(storage.isEncryptionAvailable())return storage.encryptString(text)
  throw new Error('Недоступно хранилище Windows')
}
export async function unseal(storage:SecretStorage,bytes:Buffer){
  if('decryptStringAsync' in storage)return (await storage.decryptStringAsync(bytes)).result
  return storage.decryptString(bytes)
}
export async function deviceIdentity(dir:string,vault:SecretStorage):Promise<Identity>{
  const path=join(dir,'aurum-device.bin')
  if(existsSync(path)){
    try{
      const data=JSON.parse(await unseal(vault,readFileSync(path)))
      const cert=new X509Certificate(data.cert)
      if(Date.parse(cert.validTo)>Date.now()&&cert.checkPrivateKey(createPrivateKey(data.key)))
        return {id:digest(cert.raw),cert:data.cert,key:data.key}
    }catch{ /* A different Windows account cannot reuse the previous identity. */ }
  }
  const keys=await generate([{name:'commonName',value:'Aurum Local Device'}],{
    keyType:'ec',algorithm:'sha256',notBeforeDate:new Date(Date.now()-86400_000),
    notAfterDate:new Date(Date.now()+3650*86400_000),
    extensions:[{name:'keyUsage',digitalSignature:true},{name:'extKeyUsage',serverAuth:true,clientAuth:true}]
  })
  const identity={cert:keys.cert,key:keys.private}
  saveFile(path,await seal(vault,JSON.stringify(identity)))
  return {...identity,id:digest(new X509Certificate(keys.cert).raw)}
}
