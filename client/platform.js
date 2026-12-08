import {native,ui,endpoint,read,write,remove,enableReminders,request,post,refreshMe,assetUrl,saveEndpoint} from './account-session.js'
export {ui,endpoint,request,assetUrl,saveEndpoint}
const dialogQueue=[]
let toastTimer
const localPics=new Map()
const app={globalData:{entryRoleSelected:true,cartKey:'leilei_cart',orderKey:'leilei_orders',menuKey:'leilei_menu'},
 updateCartBadge(){const n=(read('leilei_cart')||[]).reduce((sum,i)=>sum+i.quantity,0);ui.badge=n>99?'99+':n?String(n):''}}
const routes=['index','cart','orders','us','menu-manager','users','recipe']
export function go(next){
 if(!ui.me || !routes.includes(next) || (next==='users'&&!ui.me.admin))return
 ui.route=next
 const nested=!native && next!=='index'
 if(nested && !history.state?.kitchenPage)history.pushState({kitchenPage:true},'','#/'+next)
 else history.replaceState(history.state||{},'','#/'+next)
 window.scrollTo(0,0)
}
export function openRecipe(dish){
 ui.recipe={id:dish.dishId||dish.id,name:dish.name,image:dish.image,from:ui.route,scroll:window.scrollY}
 go('recipe')
}
export function back(){
 if(ui.dialog){answer(false);return true}
 if(ui.serverSettings){ui.serverSettings=false;return true}
 const overlay=document.querySelector('#screen [data-back-dismiss]')
 if(overlay){overlay.click();return true}
 if(ui.route==='recipe'){
   const {from,scroll}=ui.recipe;go(from);ui.recipe=null
   requestAnimationFrame(()=>window.scrollTo(0,scroll));return true
 }
 if(ui.route==='users'){go('us');return true}
 if(ui.route==='menu-manager'){go('index');return true}
 if(ui.me && ui.route!=='index'){go('index');return true}
 return false
}
window.kitchenBack=back
window.addEventListener('popstate',()=>{
 if(!native && back() && ui.me && ui.route!=='index' && !history.state?.kitchenPage)
   history.pushState({kitchenPage:true},'','#/'+ui.route)
})
window.addEventListener('keydown',e=>{if(e.key==='Escape' && back())e.preventDefault()})
function navigate({url,success}){go(url.split('/').pop());success?.()}
function showModal(options){dialogQueue.push(options);if(!ui.dialog)ui.dialog=dialogQueue.shift()}
export function answer(confirm){const options=ui.dialog;if(!options)return;ui.dialog=null
 const result={confirm,cancel:!confirm};options.success?.(result);options.complete?.(result)
 if(!ui.dialog)ui.dialog=dialogQueue.shift() || null}
export function toast(title,duration=2000){clearTimeout(toastTimer);ui.notice=title;toastTimer=setTimeout(()=>ui.notice='',duration)}

let checking=false
async function checkEvents(){
 if(document.hidden||!ui.me||checking)return
 checking=true
 try{
   await refreshMe()
   if(!native){
     const key='menu-events:'+endpoint+':'+ui.me.id+':'+ui.me.kitchen
     const {events}=await request('/api/events?after='+encodeURIComponent(sessionStorage.getItem(key)||''))
     for(const event of events){sessionStorage.setItem(key,event.id);toast(event.message,3500)}
   }
 }catch{}finally{checking=false}
}
setInterval(checkEvents,5000)
window.addEventListener('focus',checkEvents)
document.addEventListener('visibilitychange',checkEvents)
export const isNative=!!native
function picturePicker(options){
 const input=document.createElement('input');input.type='file';input.accept='image/*'
 input.onchange=async()=>{
  const file=input.files[0];if(!file)return
  try{
   if(file.size>10*1024*1024)throw Error('原图需小于 10 MB')
   const url=URL.createObjectURL(file),img=new Image()
   try{img.src=url;await img.decode();const scale=Math.min(1,1280/Math.max(img.width,img.height))
    const c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.width*scale));c.height=Math.max(1,Math.round(img.height*scale))
    const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height)
    const blob=await new Promise(resolve=>c.toBlob(resolve,'image/jpeg',.72))
    if(!blob||blob.size>1048576)throw Error('压缩后图片需小于 1 MB')
    const key=crypto.randomUUID()+'.jpg';localPics.set(key,blob);options.success({tempFiles:[{tempFilePath:key,size:blob.size}]})
   }finally{URL.revokeObjectURL(url)}
  }catch(e){toast(e.message);options.fail?.({errMsg:e.message})}
 };input.click()
}
const platform={
 app,localOnly:false,getStorageSync:read,setStorageSync:write,removeStorageSync:remove,
 getWindowInfo:()=>({statusBarHeight:0,windowWidth:innerWidth}),
 switchTab:opts=>navigate(opts,true),navigateTo:opts=>navigate(opts,false),reLaunch:opts=>navigate(opts,true),
 setClipboardData:async({data,success})=>{try{await navigator.clipboard.writeText(data);success?.()}catch{showModal({title:'邀请码',content:data,showCancel:false})}},
 showModal,showToast:({title,duration})=>toast(title,duration),showLoading:({title})=>ui.busy=title,hideLoading:()=>ui.busy='',
 stopPullDownRefresh(){},chooseMedia:picturePicker,
 enableReminders,
 cloud:{
 async callFunction({name,data}){return {result:await post(name,data)}},
 async uploadFile({filePath}){const blob=localPics.get(filePath);localPics.delete(filePath);if(!blob)throw Error('请选择图片')
 return request('/api/images',{method:'POST',headers:{'Content-Type':'image/jpeg'},body:blob})},
 deleteFile:({fileList})=>post('images/remove',{fileList})
 }}
globalThis.platform=platform
export default platform
