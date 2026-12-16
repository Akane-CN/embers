// Exhaust the possible steady-state hands, including adjacent hover and selection.
import assert from 'node:assert/strict'
import fs from 'node:fs'
const source = fs.readFileSync(new URL('../src/illumination.js', import.meta.url), 'utf8')
const {fanSpace,layerOf} = Function(source+'\nreturn {fanSpace,layerOf}')()
let cases=0
for(let n=1;n<=8;n++) for(let mask=0;mask<(1<<n);mask++){
 if(mask.toString(2).split('1').length>6)continue
 const chosen=i=>Boolean(mask & (1<<i))
 for(let hot=-1;hot<n;hot++){
  const tag=JSON.stringify({n,mask,hot})
  const dx=Array.from({length:n},(_,i)=>fanSpace(i,n,hot,chosen))
  const z=i=>layerOf({sel:chosen(i),pose:{focus:i===hot?1:0}})
  // Every descending run expands equally at its two ends. The middle
  // may be off-centre because the hovered face is wider than a selected one.
  for(let j=0;j<n;){
   let k=j
   while(k<n-1&&z(k)>z(k+1))k++
   assert.equal(dx[j]+dx[k],0,tag)
   j=k+1
  }
  for(let i=0;i<n;i++){
   assert.ok(Math.abs(dx[i])<=38,tag)
   if(!i)continue
   const spacing=112+dx[i]-dx[i-1]
   assert.ok(spacing>=56,tag)
   if(z(i-1)>z(i))assert.ok(spacing>=(hot===i-1?152:144),tag)
  }
  cases++
 }
}
assert.equal(layerOf({sel:false,pose:{focus:.01}}),0)
console.log(cases+' hand layouts passed, including 2 + 5 selected with 4 hovered.')

