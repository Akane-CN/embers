// Builds the game page.
//   bun build.mjs          output/Embers-V4.6.html, one file with everything inline, for offline play and the QA scripts.
//   bun build.mjs --web    web/: the hosted site. Each picture, sound and the engine is its own file (named by its
//                          content), fetched when a scene first needs it (src/assets.js); the scripts are split into
//                          an inline boot, the card renderer and the game. ckbfs/ holds the CKBFS mirror loader.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
const web=process.argv.includes('--web'),target=web?'web':'output'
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
const bridge='engine/bridge.wasm',built='../engine/target/wasm32-unknown-unknown/release/embers_bridge.wasm'
if(fs.existsSync(built)&&(!fs.existsSync(bridge)||fs.statSync(built).mtimeMs>fs.statSync(bridge).mtimeMs)){
 fs.copyFileSync(built,bridge);console.log('engine: '+built)
}

if(web)fs.rmSync(target,{recursive:true,force:true})
const A={},bgmFiles={}
for(const f of fs.readdirSync('assets').sort()){
 const k=path.parse(f).name,src='assets/'+f
 if(!/\.(webp|wav)$/.test(f))continue
 A[k]=web?hashed(f.endsWith('.wav')?'sfx':'art',src):b64(src,f.endsWith('.wav')?'audio/wav':'image/webp')
}
for(let k of ['chapel','crown','vigil','march','pursuit','oath']){
 const f='audio/'+k+'.mp3'
 bgmFiles[k]=web?hashed('audio',f):b64(f,'audio/mpeg')
}
const lib=['lib/masks','lib/staging','lib/base','lib/matte','lib/silhouettes','lib/layers','lib/relief','lib/depth','lib/finish','lib/render','lib/three']
const boot=['src/assets','src/main','src/soundtrack','src/replay']
const game=['src/engine','src/views','hand','skins','src/space','src/chamber','src/sculpt','src/enamel','src/craft','src/illumination','src/atelier','src/salon','src/ledger','src/folio','src/night','gallery','src/events']
const engine=web?'':"const V4BIN='"+fs.readFileSync(bridge).toString('base64')+"';\n"
const init='const A='+JSON.stringify(A)+',CATALOG='+JSON.stringify(JSON.parse(read('cards.json')))+',bgmFiles='+JSON.stringify(bgmFiles)
 +',HOSTED='+web+(web?',BRIDGE='+JSON.stringify(hashed('engine',bridge)):'')+';\n'
const join=list=>list.map(m=>read(m+'.js')).join('\n')
let js,setup
if(web){
 const begin="'use strict';\n"+init+join([...boot,'src/intro'])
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
let page=read('src/base.html')
for(const [id,data] of Object.entries({'/*STYLE*/':read('src/style.css')+'\n'+read('gallery.css')+"\n#boot{background-image:linear-gradient(90deg,#05081255,#07081300),url("+A.keeper+")}",'__LOGO__':A.logo,'<!--GALLERY-->':read('gallery.html'),'<!--SETUP-->':setup,'<!--CREDITS-->':notice.replaceAll('&','&amp;').replaceAll('<','&lt;')}))page=page.replace(id,()=>data)
if(web){
 // Hosted, the page talks to CKB nodes, the operator and a player's own Fiber node.
 page=page.replace("connect-src 'self' data:","connect-src 'self' data: https: wss: http://localhost:* http://127.0.0.1:*")
 page=page.replace('<span>燃起余火</span>', '<span>燃起余火</span><button type="button" id="bootSound">12A · 空王座</button>')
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
write(web?'play.html':'Embers-V4.6.html',page)
const size=dir=>fs.readdirSync(path.join(target,dir)).reduce((n,f)=>n+fs.statSync(path.join(target,dir,f)).size,0)
console.log(target,Buffer.byteLength(page),web?Object.fromEntries(['stage','art','sfx','audio','engine'].map(d=>[d,size(d)])):'')
