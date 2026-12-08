import {usePullRefresh} from './pull-refresh.js'
import {recipeIngredients} from './ingredient-art.js'
import {ref,reactive,onMounted} from 'vue'
import platform,{ui,go,toast,assetUrl} from './platform.js'
import {request,post,signIn,signOut,contextChanged,refreshMe} from './account-session.js'
import {render as loginView} from './pages/account/login.html'
import {render as profileView} from './pages/account/profile.html'
import {render as usersView} from './pages/account/users.html'
import {render as recipeView} from './pages/account/recipe.html'

function actions(){
  const busy=ref(false), error=ref('')
  const run=async fn=>{
    if(busy.value)return
    busy.value=true;error.value=''
    try{await fn()}catch(e){error.value=e.message||'操作失败，请重试'}finally{busy.value=false}
  }
  return {busy,error,run}
}
const confirm=(title,content)=>new Promise(resolve=>platform.showModal({title,content,success:r=>resolve(r.confirm)}))
export const Login={render:loginView,setup(){
  const form=reactive({login:'',password:''}), action=actions()
  return {...action,form,settings:()=>ui.serverSettings=true,submit:()=>action.run(()=>signIn(form.login.trim(),form.password))}
}}
export const Profile={render:profileView,setup(){
  const invite=ref(''),action=actions()
  usePullRefresh(async()=>{await refreshMe();return true},()=>action.busy.value)
  const select=role=>action.run(async()=>{
    try{ui.me=await post('role',{role})}
    catch(e){
      if(!e.partner)throw e
      if(!await confirm('切换做饭方',e.message))return
      ui.me=await post('role',{role,confirmPartner:e.partner})
    }
    platform.enableReminders()
    go(role==='chef'?'orders':'index')
  })
  const pair=()=>action.run(async()=>{
    const target=await post('pair',{action:'lookup',invite:invite.value})
    if(!await confirm('与'+target.name+'配对','你将加入 '+target.name+' 的厨房，共享该厨房的菜单、购物车和订单。解除配对后，你可以回到原个人厨房。'))return
    await post('pair',{action:'join',invite:invite.value,target:target.id});contextChanged()
  })
  const leave=()=>action.run(async()=>{
    const me=ui.me
    if(!await confirm('解除与'+me.partner.name+'的配对？','加入的一方将回到原个人厨房，原菜单、做法、购物车和订单都保留。共享期间的数据留在当前厨房。'))return
    await post('pair',{action:'leave',partner:me.partner.id});contextChanged()
  })
  return {...action,installedVersion:window.KitchenAndroid?.installedVersion?.(),checkUpdate:()=>window.KitchenAndroid?.checkUpdate(),select,ui,invite,pair,leave,users:()=>go('users'),copy:()=>platform.setClipboardData({data:ui.me.invite,success:()=>toast('邀请码已复制')}),
    exit:()=>action.run(async()=>{if(await confirm('退出登录','退出当前设备上的账号？'))await signOut()})}
}}
export const Users={render:usersView,setup(){
  const list=ref([]),form=reactive({name:'',login:'',password:'',gender:''}),reset=ref(null),nextPassword=ref(''),action=actions()
  const load=async()=>list.value=await request('/api/users')
  usePullRefresh(load,()=>action.busy.value||Boolean(reset.value))
  onMounted(()=>action.run(load))
  const create=()=>action.run(async()=>{
    await post('users',{action:'create',...form})
    Object.assign(form,{name:'',login:'',password:'',gender:''});await load();toast('用户已创建')
  })
  const savePassword=()=>action.run(async()=>{
    await post('users',{action:'reset',id:reset.value.id,password:nextPassword.value})
    reset.value=null;nextPassword.value='';toast('密码已重置')
  })
  return {...action,list,form,reset,nextPassword,create,savePassword,disable:u=>action.run(async()=>{
    if(await confirm('停用账号',u.name+' 将退出所有设备，厨房数据保留。确定停用？')){
      await post('users',{action:'disable',id:u.id});await load()
    }
  }),edit:u=>{reset.value=u;nextPassword.value=''}}
}}
export const Recipe={render:recipeView,setup(){
  const dish=ui.recipe, versions=ref([]),editor=ref(null),ready=ref(false), action=actions()
  const send=(op,data={})=>post('recipes',{action:op,dish:dish.id,...data})
  const load=async()=>{const result=await send('get');versions.value=result.versions;ready.value=true}
  onMounted(()=>action.run(load))
  usePullRefresh(load,()=>action.busy.value||Boolean(editor.value))
  const edit=v=>editor.value=v?{...v,steps:[...v.steps]}:{name:'',ingredients:'',steps:['']}
  const move=(i,n)=>{const steps=editor.value.steps;steps.splice(i+n,0,steps.splice(i,1)[0])}
  const save=()=>action.run(async()=>{versions.value=(await send('save',editor.value)).versions;editor.value=null;toast('做法已保存')})
  const del=v=>action.run(async()=>{if(await confirm('删除这个做法？','确定删除「'+v.name+'」？'))versions.value=(await send('delete',{id:v.id,revision:v.revision})).versions})
  return {...action,assetUrl,recipeIngredients,dish,versions,editor,ready,edit,move,save,del}
}}
