import {reactive} from 'vue'
export const native=window.KitchenAndroid
export const endpoint=native?native.endpoint():(new URLSearchParams(location.search).has('phone-preview') ? location.origin : (localStorage.getItem('menu-service')||location.origin))
const tokenKey='menu-account:'+endpoint
let token=localStorage.getItem(tokenKey)||''
export const ui=reactive({route:'loading',me:null,recipe:null,badge:'',notice:'',busy:'',dialog:null,serverSettings:false})
const cache=new Map(), pictures=reactive(new Map())
export const read=key=>cache.has(key)?JSON.parse(cache.get(key)):null
export const write=(key,value)=>cache.set(key,JSON.stringify(value))
export const remove=key=>cache.delete(key)
function forget(){
  if(ui.me){const prefix='menu-events:'+endpoint+':'+ui.me.id+':';for(const key of Object.keys(sessionStorage))if(key.startsWith(prefix))sessionStorage.removeItem(key)}
  token='';localStorage.removeItem(tokenKey);native?.clearReminders()
  cache.clear()
  for(const url of pictures.values())if(url)URL.revokeObjectURL(url)
  pictures.clear()
  ui.me=null;ui.recipe=null;ui.badge='';ui.notice='';ui.busy='';ui.dialog=null;ui.route='login'
}
function restart(){location.replace(location.pathname+location.search)}
export async function request(path,options={}){
  if(!endpoint)throw Error('请先在连接设置填写厨房的 HTTPS 服务地址')
  const headers={...(token?{Authorization:'Bearer '+token}:{}),...(ui.me?{'X-Kitchen-Id':ui.me.kitchen}:{}),...options.headers}
  const res=await fetch(endpoint+path,{...options,headers,cache:'no-store',signal:AbortSignal.timeout(15000)})
  if(!res.ok){
    const error=await res.json().catch(()=>({}))
    if(res.status===401 && path!=='/api/login' && token){forget();restart()}
    if(error.contextChanged){native?.clearReminders();restart()}
    throw Object.assign(Error(error.message||'连接失败，请检查服务地址'),error)
  }
  return path.startsWith('/dish-images/')?res.blob():res.json()
}
export const post=(path,data)=>request('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
export async function refreshMe(){
  const me=await request('/api/me')
  if(ui.me && (ui.me.kitchen!==me.kitchen || ui.me.id!==me.id)){native?.clearReminders();restart();throw Error('正在切换厨房')}
  ui.me=me
}
export async function boot(){
  if(token){
    try{await refreshMe();if(native?.notificationGranted?.())enableReminders();ui.route='index';return}
    catch(e){ui.notice=e.message;setTimeout(()=>ui.notice='',4000)}
  }
  native?.clearReminders();ui.route='login'
}
export async function signIn(login,password){
  const result=await post('login',{login,password})
  native?.clearReminders()
  localStorage.setItem(tokenKey,result.token);restart()
}
export async function signOut(){await post('logout',{});forget();restart()}
export function contextChanged(){native?.clearReminders();restart()}
export function enableReminders(){if(native && token && ui.me)native.enableReminders(token)}
export function saveEndpoint(value){
  const address=value.trim()
  if(!address && native)throw Error('请输入服务的 HTTPS 根地址')
  let url=address?new URL(address):new URL(location.origin)
  const usb=native?.usbOrigin?.() && address===native.usbOrigin()
  const local=!native && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&url.protocol==='http:'
  if((!local&&!usb&&url.protocol!=='https:')||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('请输入服务根地址')
  if(native){native.setEndpoint(url.origin);location.replace((native.appOrigin?.()||location.origin)+'/')}
  else {localStorage.setItem('menu-service',url.origin);restart()}
}
export function assetUrl(file){
  if(!file?.startsWith('/dish-images/'))return file?.startsWith('/images/')?file:undefined
  if(!pictures.has(file)){
    pictures.set(file,'')
    request(file).then(blob=>pictures.set(file,URL.createObjectURL(blob))).catch(()=>{})
  }
  return pictures.get(file)||undefined
}
window.addEventListener('storage',e=>{if(e.key===tokenKey && e.newValue!==token)restart()})
