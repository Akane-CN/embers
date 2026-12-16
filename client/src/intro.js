// On the hosted build, create the same sound controller before the game script and the hall's artwork arrive.
// No second player or restart is needed when control passes to the canvas.
const bootTitle=$('#boot span'),bootBar=$('#loadingFill'),bootSound=$('#bootSound')
let bootShare=0
const currentProgress=()=>{
 if(!bootTitle.isConnected)return
 const v=Math.min(99,Math.floor(3+96*bootShare))
 bootBar.style.width=v+'%'
 bootTitle.textContent=t('燃起余火','Kindling')+'　'+v+'%'
}
const updateSound=()=>{
 if(!bootSound.isConnected){clearInterval(introPulse);return}
 let msg=mute||!musicOn?t('音乐已关闭','Music off'):orchestra.disabled?t('重试音乐','Retry music'):orchestra.locked?t('点此开启音乐','Enable music'):orchestra.pending?t('正在载入','Loading'):t('正在播放','Playing')
 const title=msg+'　·　'+orchestra.label()
 if(bootSound.textContent!==title)bootSound.textContent=title
 bootSound.setAttribute('aria-pressed',String(!mute&&musicOn&&!orchestra.locked&&!orchestra.disabled))
}
let intent=null
function planToggle(){intent=!!(mute||!musicOn||orchestra.locked||orchestra.disabled)}
window.addEventListener('pointerdown',e=>{if(e.target===bootSound)planToggle()},{capture:true,passive:true})
window.addEventListener('keydown',e=>{if(e.target===bootSound&&!e.repeat)planToggle()},true)
bootSound.onclick=()=>{
 const on=intent??!!(mute||!musicOn||orchestra.locked||orchestra.disabled)
 intent=null
 if(on&&mute){mute=false;save('mute',false)}
 musicOn=on;save('musicOn',on)
 if(on)orchestra.wake();else orchestra.sleep()
 updateSound()
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopSounds();else startMusic()})
orchestra.enable()
const introPulse=setInterval(updateSound,260)
updateSound()
currentProgress()
// The hall's artwork starts at once, alongside the game script.
let bootDone=0
for(const k of assets.boot)assets.image(k).then(()=>{bootShare=++bootDone/assets.boot.length;currentProgress()})
window.addEventListener('error',event=>{
 if(event.target?.tagName==='SCRIPT'&&bootTitle.isConnected){
  bootTitle.textContent=t('载入中断，请刷新重试','Please reload to retry')
 }
},true)
