// Builds the game page.
//   bun build.mjs          output/Embers-V4.6.html, one file with everything inline, for offline play and the QA scripts.
//   PACK=../packs/x ...    another game pack (docs/FRAMEWORK.md): its content, strings, cards, art, music and engine,
//                          built into packs/x/dist/ (packs/build.mjs also builds its engine first).
//   bun build.mjs --web    web/: the hosted site. Each picture, sound and the engine is its own file (named by its
//                          content), fetched when a scene first needs it (src/assets.js); the scripts are split into
//                          an inline boot, the card renderer and the game. ckbfs/ holds the CKBFS mirror loader.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {loadPack} from './pack.mjs'
const P=loadPack(),web=process.argv.includes('--web'),target=P.isDefault?(web?'web':'output'):path.join(P.dir,'dist',web?'web':'output')
const read=f=>fs.readFileSync(f,'utf8')
const write=(name,data)=>{const file=path.join(target,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data)}
const b64=(file,fmt)=>'data:'+fmt+';base64,'+fs.readFileSync(file).toString('base64')
// A hosted file is named by its content, so a new version is never served from an old cache.
const hashed=(dir,file,data=fs.readFileSync(file))=>{
 const {name,ext}=path.parse(file),out=dir+'/'+name+'.'+crypto.createHash('sha256').update(data).digest('hex').slice(0,10)+ext
 write(out,data);return out
}

// The engine: the bridge crate in ../engine, built from the repository's rules. A fresh local build replaces the
// committed copy; without Rust the committed one is used.
// A pack with rules of its own brings its engine (packs/<name>/build/bridge.wasm).
const bridge=P.bridge||'engine/bridge.wasm',built='../engine/target/wasm32-unknown-unknown/release/embers_bridge.wasm'
if(!P.bridge&&fs.existsSync(built)&&(!fs.existsSync(bridge)||fs.statSync(built).mtimeMs>fs.statSync(bridge).mtimeMs)){
 fs.copyFileSync(built,bridge);console.log('engine: '+built)
}

if(web)fs.rmSync(target,{recursive:true,force:true})
// Pictures and sounds: client/assets, then each pack's client/assets over it (a file of the same name replaces).
const A={},bgmFiles={},art={}
for(const dir of P.assets)for(const f of fs.readdirSync(dir).sort())if(/\.(webp|wav)$/.test(f))art[path.parse(f).name]=path.join(dir,f)
for(const k of Object.keys(art).sort()){
 const src=art[k]
 A[k]=web?hashed(src.endsWith('.wav')?'sfx':'art',src):b64(src,src.endsWith('.wav')?'audio/wav':'image/webp')
}
for(let k of ['chapel','crown','vigil','march','pursuit','oath']){
 const f=P.audio.map(d=>path.join(d,k+'.mp3')).filter(f=>fs.existsSync(f)).pop()
 bgmFiles[k]=web?hashed('audio',f):b64(f,'audio/mpeg')
}
const lib=['lib/masks','lib/staging','lib/base','lib/matte','lib/silhouettes','lib/layers','lib/relief','lib/depth','lib/finish','lib/render','lib/three']
const boot=['src/assets','src/main','src/soundtrack','src/replay']
const game=['src/engine','src/views','hand','skins','src/space','src/chamber','src/sculpt','src/enamel','src/craft','src/illumination','src/atelier','src/salon','src/ledger','src/folio','src/vfx','src/night','gallery','src/pilgrim','src/events']
const engine=web?'':"const V4BIN='"+fs.readFileSync(bridge).toString('base64')+"';\n"
// The deployed rules' engine, which the chain code replays a tape with before it is recorded (game.ts loads it).
if(web){
 const fresh='../engine/target/wasm32-unknown-unknown/release/embers_wasm.wasm'
 write('embers.wasm',fs.readFileSync(fs.existsSync(fresh)?fresh:'../game/public/embers.wasm'))
}
// The pack's words and numbers: CATALOG the playing cards, JA the Japanese, STRINGS overrides of the code's Chinese and
// English, FOLIO what the cards and the run say, RULES what the page reads of the rules (pack.mjs).
const words={CATALOG:P.cards,JA:P.strings.ja||{},STRINGS:{zh:P.strings.zh||{},en:P.strings.en||{},terms:P.strings.terms||{}},FOLIO:{catalog:P.content.catalog,deployed:P.content.deployed,curses:P.content.curses},RULES:P.rules}
const init='const A='+JSON.stringify(A)+','+Object.entries(words).map(([k,v])=>k+'='+JSON.stringify(v)).join(',')+',bgmFiles='+JSON.stringify(bgmFiles)
 +',HOSTED='+web+',UNLOCK_SKINS='+(process.env.EMBERS_UNLOCK_SKINS==='1')+(web?',BRIDGE='+JSON.stringify(hashed('engine',bridge))+',CHAIN='+JSON.stringify('./'+await chainModule()):'')+';\n'
const join=list=>list.map(m=>read(m+'.js')).join('\n')

// The chain (web only): chain/index.ts and the project's chain code in ../game/src, one module the page imports the
// first time a chain screen opens. The earlier page was built by Vite; the few Vite-only lines are given here.
async function chainModule(){
 const gameDir=path.resolve('../game'),env={DEV:false,PROD:true,MODE:'production',SSR:false}
 for(const k of ['VITE_MOCK_CHAIN','VITE_TEST_HOOKS','VITE_OPERATOR_URL','VITE_PUBLIC_URL','VITE_COIN_NAME','VITE_COIN_ARGS','VITE_COSMETIC_ARGS','VITE_SKIN'])env[k]=process.env[k]||''
 const skins=fs.readdirSync(path.join(gameDir,'src/skin')).filter(f=>f.endsWith('.json'))
 const vite={name:'vite-shims',setup(b){
  // Packages are the earlier page's (../game/node_modules), whichever file asks.
  b.onResolve({filter:/^[@a-z]/},a=>a.importer.includes('/client/chain/')?{path:Bun.resolveSync(a.path,gameDir)}:undefined)
  b.onLoad({filter:/\/game\/src\/.*\.tsx?$/},async a=>{
   let src=await Bun.file(a.path).text()
   // The page-held test signers exist in test builds only (VITE_TEST_HOOKS=1); every other build gets a stub.
   if(a.path.endsWith('/src/chain/testsigner.ts')&&env.VITE_TEST_HOOKS!=='1')return {contents:'const no=()=>{throw Error("test builds only")};export const joyIdTestSigner=no,keyTestSigner=no',loader:'ts'}
   if(a.path.endsWith('/src/audio.ts'))return {contents:'export const SFX=[];export const initAudio=()=>{};export const setVolume=()=>{};export function sfx(name){globalThis.embersSfx?.(name)}',loader:'ts'}
   if(a.path.endsWith('/src/skin/index.ts'))src=skins.map((f,i)=>'import skin'+i+' from "./'+f+'";').join('')+src.replace(/import\.meta\.glob<SkinFile>\([^)]*\)/,'{'+skins.map((f,i)=>'"./'+f+'":skin'+i).join(',')+'}')
   return {contents:src.replaceAll('import.meta.env',JSON.stringify(env)),loader:a.path.endsWith('x')?'tsx':'ts'}
  })
 }}
 const out=await Bun.build({entrypoints:['chain/index.ts'],target:'browser',format:'esm',minify:true,plugins:[vite],define:{'process.env.NODE_ENV':'"production"',EMBERS_TEST_HOOKS:String(process.env.VITE_TEST_HOOKS==='1')}})
 if(!out.success)throw Error(out.logs.join('\n'))
 return hashed('chain','chain/chain.js',Buffer.from(await out.outputs[0].arrayBuffer()))
}
let js,setup
if(web){
 const begin="'use strict';\n"+init+join([...boot,'src/intro','src/veil'])
 const cards="'use strict';\n"+join(lib),rest="'use strict';\n"+join(game)
 // One script, as the browser will see the three: a syntax error or a clash fails the build, not the page.
 js=begin+'\n'+cards+'\n'+rest
 new Function(js)
 for(const part of [begin,cards,rest])if(/<\/script/i.test(part))throw Error('Unexpected end script')
 setup='<script>'+begin+'</script>\n<script defer src="'+hashed('stage','stage/cards.js',cards)+'"></script>\n<script defer src="'+hashed('stage','stage/game.js',rest)+'"></script>'
}else{
 js="'use strict';\n"+init+engine+join([...lib,...boot,...game])
 if(/<\/script/i.test(js))throw Error('Unexpected end script')
 new Function(js)
 setup='<script>'+js+'</script>'
}
const notice=['credits.txt','lib/three-LICENSE.txt','engine/RUST-MIT.txt','engine/LICENSE'].map(read).join('\n\n')
// The page's own words come from the pack (pack.json "page"): its title, short name and boot line.
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;')
let page=read('src/base.html')
 .replace('<title>EMBERS · 灰烬圣堂 · 4.6</title>',()=>'<title>'+esc(P.page.title)+'</title>')
 .replace('<img alt="EMBERS"',()=>'<img alt="'+esc(P.page.short)+'"')
 .replace('<aside><span>EMBERS</span>',()=>'<aside><span>'+esc(P.page.short)+'</span>')
 .replace('<span>燃起余火</span>',()=>'<span>'+esc(P.page.boot)+'</span>')
for(const [id,data] of Object.entries({'/*STYLE*/':read('src/style.css')+'\n'+read('gallery.css')+"\n#boot{background-image:linear-gradient(90deg,#05081255,#07081300),url("+A.keeper+")}",'__LOGO__':A.logo,'<!--GALLERY-->':read('gallery.html'),'<!--SETUP-->':setup,'<!--CREDITS-->':notice.replaceAll('&','&amp;').replaceAll('<','&lt;')}))page=page.replace(id,()=>data)
if(web){
 // Hosted, the page talks to CKB nodes, the operator and a player's own Fiber node.
 page=page.replace("connect-src 'self' data:","connect-src 'self' data: https: wss: http://localhost:* http://127.0.0.1:*")
 page=page.replace('<span>'+esc(P.page.boot)+'</span>',()=>'<span>'+esc(P.page.boot)+'</span><button type="button" id="bootSound">12A · 空王座</button>')
 .replace('</style>',`#boot #bootSound{position:relative;display:block;opacity:1;color:#fbdba1;font:15px/1.5 Georgia,"Songti SC",serif;letter-spacing:2px;margin:0 auto;background:#140e12a6;border:1px solid #d3af6b78;padding:9px 22px;min-height:44px;border-radius:3px}
 #boot #bootSound:hover,#boot #bootSound:focus-visible{border-color:#ffdc99;background:#382220bf}
 #bootSound::before{content:"▷";margin-right:12px}
 #bootSound[aria-pressed="true"]::before{content:"Ⅱ"}
 #bootSound[aria-pressed="true"]{border-color:#cfa16445}
 #boot .rail{overflow:hidden}
 </style>`)
 // The CKBFS mirror loader (../game/public/ckbfs): a page that reads this whole site from CKB and serves it.
 const mirror='../game/public/ckbfs'
 if(fs.existsSync(mirror))for(const f of fs.readdirSync(mirror))write('ckbfs/'+f,fs.readFileSync(path.join(mirror,f)))
 write('index.html',page)
}
write(web?'play.html':P.page.file,page)
const size=dir=>fs.readdirSync(path.join(target,dir)).reduce((n,f)=>n+fs.statSync(path.join(target,dir,f)).size,0)
console.log(target,Buffer.byteLength(page),web?Object.fromEntries(['stage','art','sfx','audio','engine'].map(d=>[d,size(d)])):'')
