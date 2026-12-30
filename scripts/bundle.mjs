import { build } from 'esbuild'
import { writeFile, readFile, readdir } from 'node:fs/promises'
import sharp from 'sharp'
import toIco from 'png-to-ico'
import {execFileSync} from 'node:child_process'
const {metafile}=await build({entryPoints:['electron/main.ts','electron/preload.ts'],platform:'node',target:'node24',external:['electron'],format:'cjs',outdir:'dist-electron',outExtension:{'.js':'.cjs'},bundle:true,metafile:true,logLevel:'info'})
await build({entryPoints:['src/profile.worklet.ts','src/game.worklet.ts'],platform:'browser',format:'esm',target:'es2023',bundle:true,
  minify:true,outdir:'dist'})
const buffers = await Promise.all([256,128,64,48,32,16].map(size=>sharp('public/mark.svg').resize(size).png().toBuffer()))
await writeFile('build/icon.ico',await toIco(buffers))
execFileSync(process.execPath,['scripts/native.mjs'],{windowsHide:true,stdio:'inherit'})
await writeFile('dist/icon.png',buffers[0])
const packages=new Set(['react','react-dom','scheduler','lucide-react',
  ...['manrope','ibm-plex-mono','orbitron','press-start-2p'].map(name=>'@fontsource/'+name)])
for(const file of Object.keys(metafile.inputs)){
  const module=file.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)/)
  if(module)packages.add(module[1])
}
const notices=[]
for(const name of [...packages].sort()){
  const dir='node_modules/'+name+'/'
  const info=JSON.parse(await readFile(dir+'package.json','utf8'))
  const license=(await readdir(dir)).find(file=>/^licen[cs]e(?:\.\w+)?$/i.test(file))
  notices.push(name+' '+info.version+' — '+info.license+'\n'+(license?await readFile(dir+license,'utf8'):info.homepage||''))
}
await writeFile('dist/ThirdPartyNotices.txt',notices.join('\n\n'+'='.repeat(64)+'\n\n'))
