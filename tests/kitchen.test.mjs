import test from 'node:test'
import assert from 'node:assert/strict'
import {createKitchen} from '../domain/engine.js'

test('双设备配对、权限、订单和开饭提醒',async()=>{
 let state={}
 const db={read:()=>structuredClone(state),write:next=>{state=next}}
 const kitchen=createKitchen(db,{adminIds:'manager'})
 const call=(user,name,action,data={})=>kitchen.dispatch(name,{action,...data},user)
 const space=(await call('a','couples','create')).data
 await call('b','couples','create')
 assert.equal((await call('b','couples','join',{inviteCode:space.inviteCode})).data.memberCount,2)
 assert.equal((await call('c','couples','join',{inviteCode:space.inviteCode})).ok,false)
 await call('a','couples','setKitchenRole',{kitchenRole:'diner'})
 assert.equal((await call('b','couples','get')).data.myKitchenRole,'chef')
 const item={id:'dish_mild',dishId:'dish',name:'番茄炒蛋',quantity:2,spiceId:'mild',remark:'少油'}
 await call('a','cart','add',{item})
 assert.equal((await call('b','cart','get')).data[0].quantity,2)
 assert.equal((await call('c','cart','get')).data,null)
 const order={id:'order_1730000000000',number:'1001',items:[item]}
 const submitted=await Promise.all([call('a','orders','create',{order}),call('a','orders','create',{order})])
 assert.ok(submitted.every(result=>result.ok))
 assert.equal((await call('b','orders','list')).data.length,1)
 assert.equal((await call('b','cart','get')).data.length,0)
 assert.equal((await call('a','orders','advance',{orderId:order.id})).ok,false)
 assert.equal((await call('b','orders','delete',{orderId:order.id})).ok,false)
 assert.equal((await call('a','orders','delete',{orderId:order.id})).data.cartItems[0].quantity,2)
 await call('a','orders','create',{order})
 for(let i=1;i<=3;i++)assert.equal((await call('b','orders','advance',{orderId:order.id})).data.statusIndex,i)
 assert.equal((await call('a','orders','delete',{orderId:order.id})).ok,false)
 assert.equal((await call('a','admin','listSpaces')).ok,false)
 assert.equal((await call('manager','admin','detail',{coupleId:space.coupleId})).data.orders.length,1)
 assert.ok(state.notifications.some(n=>n.user==='b' && n.message.includes('新订单')))
 assert.ok(state.notifications.some(n=>n.user==='a' && n.message.includes('开饭')))
 await call('b','couples','disconnect')
 assert.equal((await call('b','orders','list')).data.length,0)
})
