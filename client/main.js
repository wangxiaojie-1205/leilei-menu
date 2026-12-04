import platform,{ui,go,back,answer,assetUrl,isNative,endpoint,saveEndpoint,toast} from './platform.js'
import {createApp,h,reactive,ref,toRefs,onMounted,onBeforeUnmount,watch,Fragment} from 'vue'
import {getDefaultCategories} from './data/menu.js'
import model0 from './pages/role-select/role-select.js'
import {render as render0} from './pages/role-select/view.html'
import model1 from './pages/index/index.js'
import {render as render1} from './pages/index/view.html'
import model2 from './pages/cart/cart.js'
import {render as render2} from './pages/cart/view.html'
import model3 from './pages/orders/orders.js'
import {render as render3} from './pages/orders/view.html'
import model4 from './pages/us/us.js'
import {render as render4} from './pages/us/view.html'
import model5 from './pages/menu-manager/menu-manager.js'
import {render as render5} from './pages/menu-manager/view.html'
import model6 from './pages/admin/admin.js'
import {render as render6} from './pages/admin/view.html'

for(const [key,value] of [['leilei_cart',[]],['leilei_orders',[]],['leilei_menu',getDefaultCategories()]])
 if(!Array.isArray(platform.getStorageSync(key)))platform.setStorageSync(key,value)
const slider={setup(_, {slots}){const current=ref(0);let timer,startX=0
 const children=()=>slots.default().flatMap(v=>v.type===Fragment?v.children:[v]).filter(v=>typeof v.type!=='symbol')
 const slide=d=>{const n=children().length;if(n)current.value=(current.value+d+n)%n}
 onMounted(()=>timer=setInterval(()=>{if(!document.hidden)current.value=(current.value+1)%3},4200))
 onBeforeUnmount(()=>clearInterval(timer))
 return ()=>{const list=children();return h('div',{class:'slider',onTouchstart:e=>startX=e.touches[0].clientX,onTouchend:e=>{const d=e.changedTouches[0].clientX-startX;if(Math.abs(d)>35)slide(d<0?1:-1)}},[
 h('div',{class:'slider-slide'},[list[current.value]]),h('div',{class:'slider-dots'},list.map((_,i)=>h('i',{class:{on:i===current.value}})))])}
}}
const picker={props:['range','rangeKey','value','disabled'],emits:['change'],setup(p,{slots,emit}){return ()=>h('div',{class:'picker-wrap'},[slots.default(),h('select',{value:p.value,disabled:p.disabled,'aria-label':'选择选项',onChange:e=>emit('change',e)},p.range.map((item,i)=>h('option',{value:i},item[p.rangeKey])))])}}
const sortRow={props:['y'],emits:['start','move','finish'],setup(p,{slots,emit}){let start=null;const offset=ref(0)
 const finish=()=>{if(start===null)return;start=null;emit('finish',{});offset.value=0}
 return ()=>h('div',{class:'sort-track-row',style:{transform:'translateY('+(p.y+offset.value)+'px)',zIndex:start===null?0:1},
 onPointerdown:e=>{start=e.clientY;offset.value=0;e.currentTarget.setPointerCapture(e.pointerId);emit('start',{})},
 onPointermove:e=>{if(start===null)return;offset.value=e.clientY-start;emit('move',{detail:{source:'touch',y:p.y+offset.value}})},
 onPointerup:finish,onPointercancel:finish},slots.default())
}}
function makePage(model,render){
 return {setup(){
  const state=reactive(structuredClone(model.data)),page={data:state}
  for(const [name,fn] of Object.entries(model))if(typeof fn==='function')page[name]=fn.bind(page)
  page.setData=(changes,done)=>{for(const [path,value] of Object.entries(changes)){
   const keys=path.split('.'),last=keys.pop(),parent=keys.reduce((obj,k)=>obj[k],state);parent[last]=value
  }done?.()}
  function dispatch(name,event,dataset){
   let detail=event.detail && typeof event.detail==='object'?event.detail:{value:event.target?.value}
   if(event.currentTarget?.hasAttribute?.('data-group'))detail={value:[...event.currentTarget.querySelectorAll('input:checked')].map(input=>input.value)}
   page[name]({detail,currentTarget:{dataset},target:event.target})
  }
  let touchY=null
  function pullStart(e){touchY=window.scrollY<=0 && !document.querySelector('.editor-mask,.config-mask,.sort-mask,.profile-mask')?e.touches[0].clientY:null}
  function pullEnd(e){if(touchY!==null && e.changedTouches[0].clientY-touchY>85)page.onPullDownRefresh?.();touchY=null}
  onMounted(()=>{page.onLoad?.();page.onShow?.();window.addEventListener('touchstart',pullStart,{passive:true});window.addEventListener('touchend',pullEnd)})
  onBeforeUnmount(()=>{page.onHide?.();page.onUnload?.();window.removeEventListener('touchstart',pullStart);window.removeEventListener('touchend',pullEnd)})
  return {...toRefs(state),dispatch,assetUrl,localOnly:isNative && !endpoint,chooseRoleAgain:()=>go('role-select')}
 },render}
}
const pages={'role-select':makePage(model0,render0),
'index':makePage(model1,render1),
'cart':makePage(model2,render2),
'orders':makePage(model3,render3),
'us':makePage(model4,render4),
'menu-manager':makePage(model5,render5),
'admin':makePage(model6,render6)}
const tabs=[['index','首页','home'],['cart','购物车','cart'],['orders','订单','orders'],['us','我们','us']]
const btn=(label,click,props={})=>h('button',{type:'button',onClick:click,...props},label)
const application=createApp({setup(){
 const address=ref(endpoint),error=ref('')
 watch(()=>ui.route,id=>{document.getElementById('page-style').href='/styles/'+id+'.css';ui.busy='';window.scrollTo(0,0)},{flush:'sync'})
 return ()=>{const id=ui.route,hasTabs=tabs.some(t=>t[0]===id),modal=ui.dialog
 return h('div',{id:'screen',class:{'with-tabs':hasTabs}},[
 !hasTabs&&id!=='role-select'?btn('‹  返回',back,{class:'app-back'}):null,
 h(pages[id] || pages['role-select'],{key:id}),
 id==='role-select' && isNative?btn(endpoint?'服务器设置':'连接服务器',()=>{address.value=endpoint;error.value='';ui.serverSettings=true},{class:'service-link'}):null,
 hasTabs?h('nav',{class:'app-tabs','aria-label':'主导航'},tabs.map(([route,label,icon])=>btn([h('span',{class:'tab-ico'},[h('img',{src:'/images/tabbar/'+icon+(id===route?'-active':'')+'.png',alt:''}),route==='cart'&&ui.badge?h('b',ui.badge):null]),label],()=>go(route,true),{class:{current:id===route}}))):null,
 ui.busy?h('div',{class:'busy',role:'status'},ui.busy):null,ui.notice?h('div',{class:'notice',role:'status'},ui.notice):null,
 modal?h('div',{class:'dialog-shade'},h('section',{class:'app-dialog',role:'dialog'},[h('strong',modal.title),h('p',modal.content),h('div',{class:'dialog-actions'},[modal.showCancel!==false?btn(modal.cancelText || '取消',()=>answer(false)):null,btn(modal.confirmText || '确定',()=>answer(true))])])):null,
 ui.serverSettings?h('div',{class:'dialog-shade'},h('section',{class:'app-dialog',role:'dialog'},[h('strong','厨房服务器'),h('p','填写两部手机共用的 HTTPS 地址。留空使用本机厨房，两种模式分别保存数据。'),h('input',{class:'service-input',value:address.value,placeholder:'https://menu.example.com',onInput:e=>address.value=e.target.value}),error.value?h('p',error.value):null,h('div',{class:'dialog-actions'},[btn('取消',()=>ui.serverSettings=false),btn('保存',()=>{try{saveEndpoint(address.value)}catch(e){error.value=e.message}})])])):null
 ])}
}})
application.component('BannerSlider',slider).component('ListPicker',picker).component('SortRow',sortRow)
application.mount('#app')

// Desktop preview links may open a particular screen without changing the kitchen role.
if (!isNative && new URLSearchParams(location.search).has('phone-preview') && window.parent !== window && location.hash.startsWith('#/')) {
  go(location.hash.slice(2), true)
}
