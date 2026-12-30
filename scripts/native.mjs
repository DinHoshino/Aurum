// Compile the x64 helper against the .NET Framework included with Windows.
// No SDK or external COM package is required on the machine running Aurum.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve,join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const compiler=join(process.env.SystemRoot||'C:\\Windows','Microsoft.NET','Framework64','v4.0.30319','csc.exe')
export function compileNative(source,destination,options=[]){
  execFileSync(compiler,['/nologo','/target:exe','/platform:x64','/optimize+','/warnaserror+','/codepage:65001',
    '/out:'+resolve(destination),...options,resolve(source)],{windowsHide:true,stdio:'inherit'})
}
if(process.platform!=='win32')throw Error('The Windows session meter requires Windows x64')
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  mkdirSync('dist-native',{recursive:true})
  const {author,version}=JSON.parse(readFileSync('package.json','utf8'))
  const numbers=/^(\d+\.\d+\.\d+)(?:[-+].*)?$/.exec(version)
  if(!numbers||typeof author!=='string')throw Error('Missing Windows version or author')
  const metadata=resolve('dist-native/AssemblyInfo.cs')
  writeFileSync(metadata, `using System.Reflection;
[assembly: AssemblyCompany(${JSON.stringify(author)})]
[assembly: AssemblyVersion("${numbers[1]}.0")]
[assembly: AssemblyInformationalVersion(${JSON.stringify(version)})]
`)
  compileNative('native/SessionMeter.cs','dist-native/Aurum.Meter.exe',['/win32icon:'+resolve('build/icon.ico'),'/unsafe+',resolve('native/ProcessLevel.cs'),metadata])
}
