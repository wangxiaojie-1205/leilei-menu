import {reactive} from 'vue'
import {createKitchen} from '../domain/engine.js'
const native=window.KitchenAndroid
export const endpoint=native ? native.endpoint() : location.origin
const prefix='leilei:'+(endpoint || 'device')+':'
const read=key=>JSON.parse(localStorage.getItem(prefix+key) || 'null')
const write=(key,value)=>localStorage.setItem(prefix+key,JSON.stringify(value))
export const ui=reactive({route:'role-select',badge:'',notice:'',busy:'',dialog:null,serverSettings:false})
const dialogQueue=[]
let toastTimer, sessionPromise, notifyCursor=read('cursor') || ''
const app={globalData:{entryRoleSelected:false,cartKey:'leilei_cart',orderKey:'leilei_orders',menuKey:'leilei_menu'},
 updateCartBadge(){const n=(read('leilei_cart') || []).reduce((sum,i)=>sum+i.quantity,0);ui.badge=n>99?'99+':n?String(n):''}}
const storage={read:()=>read('device-db') || {},write:state=>write('device-db',state)}
const localPics=new Map()
const localUser=read('user-id')||crypto.randomUUID();write('user-id',localUser)
const localKitchen=createKitchen(storage,{},file=>{
 if(!read('pic:'+file))throw Error('图片读取失败')
})
async function session(){
 if(read('session'))return read('session')
 sessionPromise ||= fetch(endpoint+'/api/session',{method:'POST'}).then(async r=>{
  if(!r.ok)throw Error('无法连接服务器');const value=await r.json();write('session',value);return value
 }).finally(()=>{sessionPromise=null})
 return sessionPromise
}
export async function request(path,options={}){
 const {token}=await session()
 const res=await fetch(endpoint+path,{...options,headers:{Authorization:'Bearer '+token,...options.headers},signal:AbortSignal.timeout(15000)})
 const result=await res.json()
 if(!res.ok)throw Error(result.message || '服务器暂不可用')
 return result
}
export function assetUrl(file){
 if(!file?.startsWith('/dish-images/'))return file?.startsWith('/images/') ? file : undefined
 return endpoint?endpoint+file:read('pic:'+file)
}
function routeTo(next,replace=false){
 if(!['role-select','index','cart','orders','us','menu-manager','admin'].includes(next))return
 const hash='#/'+next
 if(location.hash!==hash)history[replace?'replaceState':'pushState']({},'',hash)
 ui.route=next;ui.dialog=null;window.scrollTo(0,0)
}
export function go(next,replace=false){routeTo(next,replace)}
export function back(){
 if(ui.dialog){answer(false);return true}
 if(ui.serverSettings){ui.serverSettings=false;return true}
 if(['admin','menu-manager'].includes(ui.route)){go('us',true);return true}
 if(ui.route!=='role-select'){go('role-select',true);return true}
 return false
}
window.kitchenBack=back
window.addEventListener('popstate',()=>{ui.route=app.globalData.entryRoleSelected?(location.hash.slice(2)||'role-select'):'role-select'})
function navigate({url,success},replace){routeTo(url.split('/').pop(),replace);success?.()}
function showModal(options){dialogQueue.push(options);if(!ui.dialog)ui.dialog=dialogQueue.shift()}
export function answer(confirm){const options=ui.dialog;if(!options)return;ui.dialog=null
 const result={confirm,cancel:!confirm};options.success?.(result);options.complete?.(result)
 if(!ui.dialog)ui.dialog=dialogQueue.shift() || null}
export function toast(title,duration=2000){clearTimeout(toastTimer);ui.notice=title;toastTimer=setTimeout(()=>ui.notice='',duration)}
async function checkEvents(){
 if(document.hidden || (endpoint && (!read('session') || native))) return
 try{let events
 if(endpoint)({events}=await request('/api/events?after='+encodeURIComponent(notifyCursor)))
 else {const all=(storage.read().notifications || []).filter(n=>n.user===localUser);events=all.slice(all.findIndex(n=>n._id===notifyCursor)+1).map(n=>({id:n._id,message:n.message}))}
 for(const event of events){notifyCursor=event.id;write('cursor',notifyCursor);toast(event.message,3500)}}catch{}
}
setInterval(checkEvents,5000)
export function saveEndpoint(value){
 let url=''
 if(value.trim()){const u=new URL(value);if(u.protocol!=='https:' || u.username || u.password || u.pathname!=='/' || u.search || u.hash)throw Error('请输入服务的 HTTPS 根地址');url=u.origin}
 native.setEndpoint(url);location.replace('/')
}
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
 app,localOnly:!!native && !endpoint,getStorageSync:read,setStorageSync:write,removeStorageSync:k=>localStorage.removeItem(prefix+k),
 getWindowInfo:()=>({statusBarHeight:0,windowWidth:innerWidth}),
 switchTab:opts=>navigate(opts,true),navigateTo:opts=>navigate(opts,false),reLaunch:opts=>navigate(opts,true),
 setClipboardData:async({data,success})=>{try{await navigator.clipboard.writeText(data);success?.()}catch{showModal({title:'邀请码',content:data,showCancel:false})}},
 showModal,showToast:({title,duration})=>toast(title,duration),showLoading:({title})=>ui.busy=title,hideLoading:()=>ui.busy='',
 stopPullDownRefresh(){},chooseMedia:picturePicker,
 enableReminders(){if(native&&endpoint)session().then(({token})=>native.enableReminders(token)).catch(()=>{})},
 cloud:{
 async callFunction({name,data}){
 const result=endpoint?await request('/api/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}):await localKitchen.dispatch(name,JSON.parse(JSON.stringify(data)),localUser)
 return {result}
 },
 async uploadFile({filePath}){const blob=localPics.get(filePath);localPics.delete(filePath);if(!blob)throw Error('请选择图片')
 if(endpoint)return request('/api/images',{method:'POST',headers:{'Content-Type':'image/jpeg'},body:blob})
 const fileID='/dish-images/'+crypto.randomUUID()+'.jpg'
 const data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(blob)})
 write('pic:'+fileID,data);return {fileID}
 },
 async deleteFile({fileList}){if(endpoint)return request('/api/images/remove',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fileList})})
 const docs=JSON.stringify(storage.read());for(const f of fileList)if(!docs.includes(f))localStorage.removeItem(prefix+'pic:'+f)}
 }}
globalThis.platform=platform
export default platform
