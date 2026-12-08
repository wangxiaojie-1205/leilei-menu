import {onMounted,onBeforeUnmount,ref} from 'vue'
import {ui,toast} from './platform.js'

export const pullDistance=ref(0)
export const pullLoading=ref(false)

export function usePullRefresh(refresh, blocked=()=>false){
  let start=null, current=null
  const layers='.editor-mask,.config-mask,.sort-mask,.profile-mask,.dialog-shade,[role="dialog"]'
  function reset(){
    start=null
    if(!current)pullDistance.value=0
  }
  function begin(event){
    if(current || blocked() || window.scrollY>1 || event.touches.length!==1 ||
       document.querySelector(layers) || event.target.closest('input,textarea,select,[contenteditable]'))return
    const {clientX,clientY}=event.touches[0]
    start={x:clientX,y:clientY,route:ui.route}
  }
  function move(event){
    if(!start)return
    if(event.touches.length!==1){reset();return}
    const {clientX,clientY}=event.touches[0]
    const down=clientY-start.y
    if(down < -8 || Math.abs(clientX-start.x)>Math.max(12,down)){reset();return}
    if(down<8)return
    if(event.cancelable)event.preventDefault()
    pullDistance.value=Math.min(56,down*.54)
  }
  async function end(){
    const refreshNow=start?.route===ui.route && pullDistance.value>=42 && !blocked() && !current
    reset()
    if(!refreshNow)return
    const route=ui.route
    const task=current=Symbol()
    pullDistance.value=42
    pullLoading.value=true
    try{
      const result=await refresh()
      if(current===task && ui.route===route && result!==undefined)toast(result===false?'刷新失败，请下拉重试':'刷新成功')
    }catch{
      if(current===task && ui.route===route)toast('刷新失败，请下拉重试')
    }finally{
      if(current===task){current=null;pullLoading.value=false;reset()}
    }
  }
  onMounted(()=>{
    window.addEventListener('touchstart',begin,{passive:true})
    window.addEventListener('touchmove',move,{passive:false})
    window.addEventListener('touchend',end)
    window.addEventListener('touchcancel',reset)
  })
  onBeforeUnmount(()=>{
    window.removeEventListener('touchstart',begin)
    window.removeEventListener('touchmove',move)
    window.removeEventListener('touchend',end)
    window.removeEventListener('touchcancel',reset)
    if(current){current=null;pullLoading.value=false}
    reset()
  })
}
