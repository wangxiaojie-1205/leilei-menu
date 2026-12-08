import {usePullRefresh,pullDistance,pullLoading} from './pull-refresh.js'
import platform,{ui,go,back,answer,openRecipe,assetUrl,isNative,endpoint,saveEndpoint,toast} from './platform.js'
import {createApp,h,reactive,ref,toRefs,onMounted,onBeforeUnmount,watch,Fragment} from 'vue'
import model1 from './pages/index/index.js'
import {render as render1} from './pages/index/view.html'
import { normalizeDishPresentation } from '../domain/menu.js'
import model2 from './pages/cart/cart.js'
import {render as render2} from './pages/cart/view.html'
import model3 from './pages/orders/orders.js'
import {render as render3} from './pages/orders/view.html'
import model5 from './pages/menu-manager/menu-manager.js'
import {render as render5} from './pages/menu-manager/view.html'

import {Login,Profile,Users,Recipe} from './account-pages.js'
import {boot,native} from './account-session.js'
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
  if(model===model3)watch(()=>ui.me?.chef,chef=>{
    state.canManageOrders=!!ui.me && chef===ui.me.id
    state.kitchenRoleLabel=state.canManageOrders?'我要做饭':'我要吃饭'
  })
  if(page.onPullDownRefresh)usePullRefresh(page.onPullDownRefresh,()=>ui.route==='recipe'||state.review||state.submitting)
  onMounted(()=>{page.onLoad?.();page.onShow?.()})
  onBeforeUnmount(()=>{page.onHide?.();page.onUnload?.()})
  return {...toRefs(state),dispatch,assetUrl,cartImage:item=>assetUrl(normalizeDishPresentation(item).image),localOnly:false,openRecipe,manageMenu:()=>go('menu-manager')}
 },render}
}
const pages={login:Login,us:Profile,users:Users,recipe:Recipe,
 index:makePage(model1,render1),cart:makePage(model2,render2),orders:makePage(model3,render3),
 'menu-manager':makePage(model5,render5)}
const tabs=[['index','菜单','home'],['cart','购物车','cart'],['orders','订单','orders'],['us','我的','us']]
const btn=(label,click,props={})=>h('button',{type:'button',onClick:click,...props},label)
const application=createApp({setup(){
 const address=ref(endpoint),error=ref('')
 const styleRoute=id=>id==='recipe'?ui.recipe?.from:id
 watch(()=>styleRoute(ui.route),id=>{
   const link=document.getElementById('page-style')
   if(['index','cart','orders','menu-manager'].includes(id))link.href='/styles/'+id+'.css'
   else link.removeAttribute('href')
   ui.busy=''
 },{flush:'sync'})
 return ()=>{const id=ui.route,hasTabs=tabs.some(t=>t[0]===id),modal=ui.dialog
 const parent=id==='recipe'?ui.recipe.from:id
 return h('div',{id:'screen',class:{'with-tabs':hasTabs}},[
 h('div',{class:'pull-feedback',style:{height:pullDistance.value+'px'},'aria-hidden':'true'},pullDistance.value?(pullLoading.value?'正在刷新…':pullDistance.value>=42?'松开刷新':'下拉刷新'):''),
 ['users','menu-manager','recipe'].includes(id)?btn('‹  返回',back,{class:'app-back'}):null,
 h('div',{key:parent,hidden:id==='recipe'},[pages[parent]?h(pages[parent]):h('p',{class:'account-page'},'正在连接厨房…')]),
 id==='recipe'?h(Recipe):null,
 hasTabs?h('nav',{class:'app-tabs','aria-label':'主导航'},tabs.map(([route,label,icon])=>btn([h('span',{class:'tab-ico'},[h('img',{src:'/images/tabbar/'+icon+(id===route?'-active':'')+'.png',alt:''}),route==='cart'&&ui.badge?h('b',ui.badge):null]),h('span',label)],()=>go(route,true),{'aria-label':label,'aria-current':id===route?'page':undefined,class:{current:id===route}}))):null,
 ui.busy?h('div',{class:'busy',role:'status'},ui.busy):null,ui.notice?h('div',{class:'notice',role:'status'},ui.notice):null,
 modal?h('div',{class:'dialog-shade'},h('section',{class:'app-dialog',role:'dialog'},[h('strong',modal.title),h('p',modal.content),h('div',{class:'dialog-actions'},[modal.showCancel!==false?btn(modal.cancelText || '取消',()=>answer(false)):null,btn(modal.confirmText || '确定',()=>answer(true))])])):null,
 ui.serverSettings?h('div',{class:'dialog-shade'},h('section',{class:'app-dialog',role:'dialog'},[h('strong','厨房服务器'),h('p','填写厨房服务的 HTTPS 根地址。电脑预览默认连接本地测试服务。'),h('input',{class:'service-input',value:address.value,placeholder:'https://menu.example.com',onInput:e=>address.value=e.target.value}),error.value?h('p',error.value):null,h('div',{class:'dialog-actions'},[btn('取消',()=>ui.serverSettings=false),native?.usbOrigin?.()?btn('使用 USB 预览',()=>saveEndpoint(native.usbOrigin())):null,btn('保存',()=>{try{saveEndpoint(address.value)}catch(e){error.value=e.message}})])])):null
 ])}
}})
application.component('BannerSlider',slider).component('ListPicker',picker).component('SortRow',sortRow)
application.mount('#app')

boot().then(()=>history.replaceState({},'','#/'+ui.route))
