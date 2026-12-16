// A shared renderer for the enlarged card, collection thumbnails and in-game hand.
function cardRenderer(card,img,W,style,canvas){
 img=prepareArt(img,card,canvas)
 const H=1.5*W,base=paintBase(img,card,canvas(W,H))
 if(style===0)return ()=>base
 if(style===2)return makeDepth(img,base,card.id,W,canvas)
 const ctx=base.getContext('2d'),src=ctx.getImageData(0,0,W,H),foil=ctx.getImageData(0,0,W,H)
 const move=makeFoil(src.data,W,H,card.id)
 return (x,y)=>{move(foil.data,x,y);ctx.putImageData(foil,0,0);return base}
}
