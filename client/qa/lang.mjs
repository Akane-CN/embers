// Every text the page can show has a Japanese entry: each t(Chinese, English) pair in the sources, the catalog's
// names and texts, the curses, the music and the card sets. A missing entry would show English to a Japanese reader.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {loadPack} from '../pack.mjs'
const P=loadPack()
const files=[...fs.readdirSync('src').map(f=>'src/'+f),...fs.readdirSync('.').filter(f=>f.endsWith('.js'))].filter(f=>f.endsWith('.js'))
const pairs=new Map(); let dynamic=0
function lit(src,i){ // parse a JS string literal at i, return [value,end]
 const q=src[i]; if(q!=="'"&&q!=='"'&&q!=='`')return null
 let j=i+1,v=''
 while(j<src.length&&src[j]!==q){ if(src[j]==='\\'){v+=src[j]+src[j+1];j+=2;continue} if(q==='`'&&src[j]==='$'&&src[j+1]==='{')return null; v+=src[j];j++ }
 return [eval(q+v+q),j+1]
}
function arr(src,i){ if(src[i]!=='[')return null; let j=i+1,out=[]; while(true){ while(/\s/.test(src[j]))j++; if(src[j]===']')return [out,j+1]; const l=lit(src,j); if(!l)return null; out.push(l[0]); j=l[1]; while(/\s/.test(src[j]))j++; if(src[j]===',')j++ } }
function val(src,i){ while(/\s/.test(src[i]))i++; let v=lit(src,i)||arr(src,i); if(v&&Array.isArray(v[0])){let j=v[1]; if(src[j]==='['){let d=0; for(;j<src.length;j++){if(src[j]==='[')d++; else if(src[j]===']'){d--; if(!d){j++;break}}} v=[v[0],j]}} return v }
for(const f of files){
 const src=fs.readFileSync(f,'utf8')
 const re=/(?<![\w$.])t\(/g; let m
 while((m=re.exec(src))){
  const a=val(src,m.index+2); if(!a){dynamic++;continue}
  let k=a[1]; while(/\s/.test(src[k]))k++; if(src[k]!==','){dynamic++;continue}
  const b=val(src,k+1); if(!b){dynamic++;continue}
  const zs=[].concat(a[0]),es=[].concat(b[0])
  zs.forEach((z,i)=>{ if(es[i]!=null&&String(es[i]).trim()) pairs.set(es[i]+'\u0000'+z,{en:es[i],zh:z,file:f}) })
 }
}
// The pack's Japanese (client/strings.json) and its cards' titles; the catalog, the deployed texts and the curses
// are the pack's (client/content.json).
const ja={JA:P.strings.ja||{},JA_TITLES:P.cards.map(c=>c.ja)}
const english=new Set([...pairs.values()].map(p=>p.en))
for(const r of P.content.catalog){english.add(r[1]);if(r[3])english.add(r[3])}
for(const r of [...P.content.deployed,...P.content.curses])english.add(r[1])
for(const m of fs.readFileSync('src/soundtrack.js','utf8').matchAll(/\['\w+','[^']*','([^']*)'\]/g))english.add(m[1])
for(const m of fs.readFileSync('skins.js','utf8').matchAll(/\['[^']*','([^']*)',\d+\]/g))english.add(m[1])
const missing=[...english].filter(e=>e.trim()&&!(e in ja.JA)&&!/^(keydown|pointerup)$/.test(e))
assert.equal(ja.JA_TITLES.length,52)
assert.ok(ja.JA_TITLES.every(Boolean))
assert.deepEqual(missing,[],'Japanese missing for: '+missing.slice(0,12).join(' | '))
console.log(english.size+' texts and 52 card titles have Japanese.')
