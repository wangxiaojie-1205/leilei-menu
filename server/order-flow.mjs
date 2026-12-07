import {randomUUID} from 'node:crypto'
export function purgeWithdrawn(db,now=Date.now()){
  for(const {owner,records} of db.prepare('SELECT owner,records FROM kitchens WHERE instr(records,?)>0').all('"withdrawn":true')){
    const data=JSON.parse(records)
    const expired=(data.orders||[]).filter(o=>{
      if(o.flowVersion!==2 || !o.withdrawn)return false
      const time=o.withdrawnAtMs??o.statusHistory?.find(e=>e.status==='已撤回')?.changedAtMs
      return Number.isFinite(time) && now-time>=600000
    })
    if(!expired.length)continue
    const ids=new Set(expired.map(o=>o.orderId))
    data.withdrawnIds=[...new Set([...(data.withdrawnIds||[]),...ids])]
    data.orders=data.orders.filter(o=>!ids.has(o.orderId))
    db.prepare('UPDATE kitchens SET records=? WHERE owner=?').run(JSON.stringify(data),owner)
  }
}
export const stages=['待接单','制作中','可开饭','已完成']
export function version(order){
  const value=Object.hasOwn(order,'flowVersion')?order.flowVersion:1
  if(value!==1 && value!==2)throw Error('未知订单流程版本 '+value)
  return value
}
export function terminal(order){
  if(version(order)===1)return Number(order.statusIndex)===3
  return order.withdrawn===true || order.statusIndex===stages.length-1
}
function present(o,user){
  const allowed=user===o.cookId || (o.statusIndex===2 && user===o.createdBy)
  return {...o,id:o.orderId,stagesLabels:stages,canAdvance:!terminal(o)&&allowed,
    canDelete:!terminal(o)&&o.statusIndex===0&&o.createdBy===user}
}
export async function orderRequest(storage,a,input,legacy,snapshot=item=>({...item})){
 try{
  const records=storage.read(),rows=records.orders||=[],cart=records.cart_items?.[0],items=cart?.items||[]
  const id=input.orderId||input.order?.id||input.order?.orderId
  let order=rows.find(o=>o.orderId===id)
  if(input.action==='list'){
    rows.forEach(version)
    const result=await legacy()
    if(result.ok)result.data=result.data.map(o=>{const raw=rows.find(r=>r.orderId===o.id);return version(raw)===2?present(raw,a.id):{...o,flowVersion:1}})
    return result
  }
  if(order && version(order)===1){
    if(input.action==='advance' && input.expectedStatus!==undefined && order.statusIndex!==input.expectedStatus)
      return {ok:true,data:{...order,id:order.orderId,flowVersion:1,canDelete:false}}
    return legacy()
  }
  const history=(role)=>order.statusHistory.push({status:order.status,statusIndex:order.statusIndex,changedAtMs:Date.now(),changedByRole:role,changedById:a.id})
  const notify=(user,message)=>{if(user!==a.id)(records.notifications||=[]).push({_id:randomUUID(),time:Date.now(),user,message})}
  if(input.action==='create'){
    if(records.withdrawnIds?.includes(id))throw Error('该订单已撤回')
    if(order && order.createdBy!==a.id)throw Error('单号已被使用')
    if(!order){
      const selected=input.order?.items
      if(typeof id!=='string'||!id||id.length>60||!Array.isArray(selected)||!selected.length||selected.length>50||new Set(selected.map(i=>i.id)).size!==selected.length)throw Error('订单内容不完整')
      const frozen=selected.map(w=>{
        const line=items.find(i=>i.id===w.id)
        if(!line||!Number.isInteger(w.quantity)||w.quantity<1||w.quantity>line.quantity||line.quantity!==(w.expectedQuantity??w.quantity)||['name','dishId','remark','spiceId','recipeId','image'].some(k=>w[k]!==undefined && w[k]!==line[k]))throw Error('购物车已变化，请刷新并重新确认')
        return {...snapshot(line),quantity:w.quantity}
      })
      const couple=records.couples[0],cookId=(a.id===couple.ownerOpenid?couple.partnerOpenid:couple.ownerOpenid)||a.id
      const now=Date.now(), used=new Set(rows.map(row=>String(row.number)))
      let sequence=rows.length+1
      while(used.has(String(sequence).padStart(6,"0")))sequence++
      order={flowVersion:2,orderId:id,coupleId:a.active,createdBy:a.id,creatorName:a.name,cookId,cookName:(cookId===couple.ownerOpenid?couple.ownerNickname:couple.partnerNickname)||a.name,number:String(sequence).padStart(6,'0'),createdAt:new Date(now).toLocaleString('sv-SE',{timeZone:'Asia/Shanghai'}).slice(0,16),createdAtMs:now,statusIndex:0,status:stages[0],statusHistory:[],items:frozen}
      history('diner');rows.push(order);records.orders=rows
      for(const line of frozen)items.find(i=>i.id===line.id).quantity-=line.quantity
      cart.items=items.filter(i=>i.quantity>0)
      notify(cookId,'有新订单待接单');storage.write(records)
    }
    return {ok:true,data:present(order,a.id),cartItems:cart?.items||[]}
  }
  if(!order)throw Error('订单不存在')
  if(input.action==='advance'){
    const expected=input.expectedStatus
    if(!Number.isInteger(expected)||expected<0||expected>2)throw Error('请刷新订单再操作')
    if(a.id!==order.cookId && !(expected===2 && a.id===order.createdBy))throw Error('当前账号不能操作这一步')
    if(order.withdrawn||order.statusIndex<expected)throw Error('订单状态已变化')
    if(order.statusIndex===expected){
      order.status=stages[++order.statusIndex];history(expected===2 && a.id===order.createdBy?'diner':'chef')
      notify(a.id===order.createdBy?order.cookId:order.createdBy,order.status);storage.write(records)
    }
    return {ok:true,data:present(order,a.id)}
  }
  if(input.action==='delete' && order.createdBy===a.id && order.statusIndex===0){
    if(!order.withdrawn){
      const document=cart || {coupleId:a.active,_id:randomUUID(),items}
      for(const bought of order.items){
        const previous=items.find(i=>i.id===bought.id)
        if(previous)previous.quantity+=bought.quantity
        else {const {recipeSnapshot,...line}=bought;items.push(line)}
      }
      if(!cart)(records.cart_items||=[]).push(document)
      order.withdrawnAtMs=Date.now();order.withdrawn=true;order.status='已撤回';history('diner');notify(order.cookId,order.status);storage.write(records)
    }
    return {ok:true,data:{orderId:id,cartItems:items,order:present(order,a.id)}}
  }
  throw Error('该订单无法执行此操作')
 }catch(e){return {ok:false,message:e.message}}
}
