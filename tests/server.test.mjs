import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {mkdtemp,rm,mkdir,writeFile,readdir,readFile} from 'node:fs/promises'
import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {claimKitchen} from '../server/claim-kitchen.mjs'
import {openDatabase,createAccount} from '../server/accounts.mjs'

test('旧库先备份并保留待认领的数据与图片',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'kitchen-migration-'))
  try{
    const path=join(dir,'kitchen.sqlite'), legacy=new DatabaseSync(path)
    legacy.exec("CREATE TABLE kitchen(contents TEXT); INSERT INTO kitchen VALUES('legacy'); PRAGMA user_version=1");legacy.close()
    await mkdir(join(dir,'pictures'));await writeFile(join(dir,'pictures','old'),'image')
    const db=openDatabase(dir)
    assert.equal(db.prepare('SELECT contents FROM kitchen').get().contents,'legacy')
    assert.equal(db.prepare('SELECT count(*) AS n FROM kitchens').get().n,0);db.close()
    const [backup]=await readdir(join(dir,'backups'))
    const prior=new DatabaseSync(join(dir,'backups',backup,'kitchen.sqlite'),{readOnly:true})
    assert.equal(prior.prepare('PRAGMA user_version').get().user_version,1);prior.close()
    assert.equal(await readFile(join(dir,'backups',backup,'pictures','old'),'utf8'),'image')
    openDatabase(dir).close();assert.equal((await readdir(join(dir,'backups'))).length,1)
  }finally{await rm(dir,{recursive:true,force:true})}
})

test('只接受核实后的厨房成员映射，原库保留，认领可重复执行',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'leilei-claim-')),db=openDatabase(dir)
 try{
   const owner=await createAccount(db,{login:'verified',name:'已核实用户',password:'test-password'})
   db.exec('CREATE TABLE kitchen(id INTEGER PRIMARY KEY,contents TEXT)')
   const old={couples:[{_id:'space',ownerOpenid:'anonymous-id'}],orders:[{_id:'o',coupleId:'space',createdBy:'anonymous-id',number:'123'}]}
   db.prepare('INSERT INTO kitchen VALUES(1,?)').run(JSON.stringify(old))
   assert.throws(()=>claimKitchen(db,{legacyKitchen:'space',members:{}}))
   const mapping={legacyKitchen:'space',members:{'anonymous-id':'verified'}}
   claimKitchen(db,mapping);claimKitchen(db,mapping)
   const records=JSON.parse(db.prepare('SELECT records FROM kitchens WHERE owner=?').get(owner.id).records)
   assert.equal(records.orders.length,1);assert.equal(records.orders[0].createdBy,owner.id)
   assert.equal(JSON.parse(db.prepare('SELECT contents FROM kitchen').get().contents).orders[0].createdBy,'anonymous-id')
 }finally{db.close();await rm(dir,{recursive:true,force:true})}
})

test('账号登录、权限、配对竞争、做法、订单、解绑、注销与服务重启',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'leilei-test-')), env={...process.env,PORT:'0',DATA_DIR:dir,HOST:'127.0.0.1'}
 const password='local-test-password'
 let server,base
 async function start(){
   server=spawn(process.execPath,['server/main.mjs'],{env,stdio:['ignore','pipe','inherit']})
   const [output]=await once(server.stdout,'data')
   base=output.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
 }
 async function stop(){if(!server)return;const exit=once(server,'exit');server.kill();await exit;server=null}
 async function http(path,a,data){
   const res=await fetch(base+'/api/'+path,{method:data?'POST':'GET',headers:{'Content-Type':'application/json',Authorization:'Bearer '+(a?.token||''),'X-Kitchen-Id':a?.kitchen||''},body:data?JSON.stringify(data):undefined}).catch(e=>{throw Error(base+'/'+path+' '+e.cause)})
   return {status:res.status,obj:await res.json()}
 }
 async function ok(path,a,data){const r=await http(path,a,data);assert.equal(r.status,200,JSON.stringify(r.obj));return r.obj}
 async function signin(login){const a=await ok('login',null,{login,password});return {...a,...await ok('me',a)}}
 try{
  const init=()=>spawnSync(process.execPath,['server/init-admin.mjs'],{env,input:JSON.stringify({login:'root',name:'管理员',password})})
  assert.equal(init().status,0);assert.notEqual(init().status,0)
  await start()
  const root=await signin('root')
  for(const login of ['a','b','c'])await ok('users',root,{action:'create',login,name:login.toUpperCase(),password})
  const a=await signin('a'),b=await signin('b'),c=await signin('c')
  const dbEvents=new DatabaseSync(join(dir,'kitchen.sqlite'))
  const notifications=Array.from({length:251},(_,i)=>({_id:'seed-'+i,user:c.id,message:'test',time:i+1}))
  dbEvents.prepare("UPDATE kitchens SET records=json_set(records,'$.notifications',json(?)) WHERE owner=?").run(JSON.stringify(notifications),c.kitchen)
  dbEvents.close()
  let cursor='', received=[]
  const began=performance.now()
  for(let page=0;page<4;page++){
    const {events}=await ok('events?after='+cursor,c)
    assert.equal(events.length,[100,100,51,0][page])
    received.push(...events.map(e=>e.id))
    if(events.length)cursor=events.at(-1).id
  }
  assert.deepEqual(received,notifications.map(e=>e._id))
  console.log('251 events, 4 HTTP requests, ms:',Math.round(performance.now()-began))
  const personal=a.kitchen
  assert.equal((await http('users',a)).status,403)
  assert.equal((await http('users',a,{action:'create',name:'x'})).status,403)
  assert.equal((await http('pair',a,{action:'lookup',invite:a.invite})).status,400)
  assert.equal((await http('pair',a,{action:'lookup',invite:'invalid'})).status,404)
  const menu=(await ok('dishes',a,{action:'get'})).data
  assert.equal(menu.flatMap(c=>c.dishes).length,46)
  menu[0].dishes[0].name='个人菜';await ok('dishes',a,{action:'save',categories:menu})
  const dish=menu[0].dishes[0].id,item={id:'one',dishId:dish,name:'鸡翅',quantity:1}
  const addCart=()=>ok('cart',a,{action:'add',item})
  await addCart();await addCart()
  const ownOrder={id:'own',number:'1',createdAt:'1900-01-01',items:[{...item,expectedQuantity:2}]}
  const first=(await ok('orders',a,{action:'create',order:ownOrder})).data
  assert.notEqual(first.createdAt,ownOrder.createdAt)
  assert.notEqual(first.number,ownOrder.number)
  const replay=(await ok('orders',a,{action:'create',order:ownOrder})).data
  assert.deepEqual([replay.number,replay.createdAt,replay.createdAtMs],[first.number,first.createdAt,first.createdAtMs])
  await ok('recipes',a,{dish,action:'save',name:'个人做法',steps:['煮']})
  assert.equal((await ok('pair',a,{action:'lookup',invite:b.invite})).name,'B')
  const bMenu=(await ok('dishes',b,{action:'get'})).data
  bMenu[0].dishes[0].name='B的私人菜'
  await ok('dishes',b,{action:'save',categories:bMenu})
  await ok('role',b,{role:'chef'})
  await ok('cart',b,{action:'add',item})
  await ok('orders',b,{action:'create',order:{id:'b-history',number:'B1',items:[item]}})
  for(let step=1;step<=3;step++)assert.equal((await ok('orders',b,{action:'advance',orderId:'b-history',expectedStatus:step-1})).data.statusIndex,step)
  const joinPair=(u,v)=>http('pair',u,{action:'join',invite:v.invite,target:v.id})
  const results=await Promise.all([joinPair(a,b),joinPair(a,b),joinPair(b,a)])
  assert.ok(results.every(r=>r.status===200 && r.obj.kitchen===b.kitchen));a.kitchen=b.kitchen
  assert.equal((await joinPair(c,b)).status,409)
  assert.notEqual((await ok('dishes',a,{action:'get'})).data[0].dishes[0].name,'个人菜')
  for(const name of ['清淡版','蕾蕾版'])await ok('recipes',a,{dish,action:'save',name,steps:['洗','煮']})
  const versions=(await ok('recipes',b,{dish,action:'get'})).versions
  assert.deepEqual(versions.map(v=>v.name),['清淡版','蕾蕾版'])
  await ok('recipes',b,{dish,action:'save',...versions[0],name:'清淡版2',steps:['煮','盛出']})
  assert.equal((await http('recipes',a,{dish,action:'delete',...versions[0]})).status,409)
  await ok('role',a,{role:'diner'})
  const replace=await http('role',a,{role:'chef'});assert.equal(replace.obj.partner,b.id)
  await ok('role',a,{role:'chef',confirmPartner:b.id});await ok('role',a,{role:'diner'})
  await addCart();await ok('orders',a,{action:'create',order:{id:'shared',number:'2',items:[item]}})
  if(process.env.PREVIEW_PLAYWRIGHT){
    const {chromium}=await import(process.env.PREVIEW_PLAYWRIGHT)
    const browser=await chromium.launch({channel:'msedge'})
    try{
      for(const [account,label] of [[a,'等B接单'],[b,'接单']]){
        const page=await browser.newPage({viewport:{width:430,height:860}})
        await page.addInitScript(({base,token})=>localStorage.setItem('menu-account:'+base,token),{base,token:account.token})
        await page.goto(base+'/preview.html')
        const phone=page.frameLocator('#phone')
        await phone.getByRole('button',{name:'订单',exact:true}).click()
        await phone.getByText(label,{exact:true}).first().waitFor({timeout:5000})
        if(account===a){
          await addCart()
          await phone.getByRole('button',{name:'购物车',exact:true}).click()
          await phone.getByText('全选',{exact:true}).click()
          let creates=0
          await page.route('**/api/cart',async route=>{
            if(route.request().postDataJSON()?.action==='changeQuantity'){
              await new Promise(resolve=>setTimeout(resolve,150))
              return route.abort()
            }
            return route.continue()
          })
          page.on('request',r=>{if(r.url().endsWith('/api/orders') && r.postDataJSON()?.action==='create')creates++})
          await phone.getByLabel('增加数量').click()
          await phone.getByRole('button',{name:'下单',exact:true}).click()
          await phone.getByText('购物车修改失败，已刷新，请核对后提交').waitFor({timeout:5000})
          assert.equal(creates,0)
          assert.equal(await phone.locator('.item-check').isChecked(),true)
          assert.equal(await phone.locator('.step-count').textContent(),'1')
          await phone.getByRole('button',{name:'确定'}).click()
          await page.unroute('**/api/cart')
          await phone.getByLabel('增加数量').click()
          await phone.getByRole('button',{name:'下单',exact:true}).click()
          let lost=true
          await page.route('**/api/orders',async route=>{
            if(lost && route.request().postDataJSON()?.action==='create'){
              lost=false;await route.fetch();return route.abort()
            }
            return route.continue()
          })
          await phone.getByRole('button',{name:'确认下单',exact:true}).click()
          await phone.getByText('暂未确认下单结果，请重试').waitFor({timeout:5000})
          await phone.getByRole('button',{name:'确定'}).click()
          await phone.getByRole('button',{name:'重试',exact:true}).click()
          await phone.getByText('订单已创建',{exact:true}).waitFor({timeout:5000})
          assert.equal(creates,2)
          const newOrders=(await ok('orders',a,{action:'list'})).data.filter(o=>o.statusIndex===0 && o.id!=='shared');assert.equal(newOrders.length,1);const pending=newOrders[0]
          await ok('orders',a,{action:'delete',orderId:pending.id})
          assert.equal((await ok('cart',a,{action:'get'})).data.find(i=>i.id===item.id).quantity,2);await ok('cart',a,{action:'remove',itemIds:[item.id]})
        }
        await page.close()
      }
    }finally{await browser.close()}
  }
  assert.equal((await ok('orders',a,{action:'advance',orderId:'shared'})).ok,false)
  assert.equal((await http('pair',b,{action:'leave',partner:a.id})).status,409)
  for(let i=1;i<=3;i++){
    const cmd={action:'advance',orderId:'shared',expectedStatus:i-1}
    const actor=i===3?a:b
    if(i===3)assert.equal((await http('pair',b,{action:'leave',partner:a.id})).status,409)
    const before=(await ok('events',i===3?b:a)).events.length
    const results=await Promise.all([ok('orders',actor,cmd),ok('orders',i===3?b:actor,cmd)])
    for(const r of results)assert.equal(r.data.statusIndex,i)
    assert.equal((await ok('events',i===3?b:a)).events.length,before+1)
  }
  await ok('cart',b,{action:'add',item})
  await ok('cart',a,{action:'add',item:{...item,id:'extra'}})
  const reverse={action:'create',order:{id:'reverse',items:[item]}}
  const created=await ok('orders',b,reverse)
  assert.equal(created.data.cookId,a.id)
  assert.equal((await ok('orders',b,reverse)).data.id,'reverse')
  assert.deepEqual(created.cartItems.map(i=>i.id),['extra'])
  for(let i=0;i<3;i++)assert.equal((await ok('orders',i===2?b:a,{action:'advance',orderId:'reverse',expectedStatus:i})).data.statusIndex,i+1)
  await stop()
  const fixture=new DatabaseSync(join(dir,'kitchen.sqlite'))
  const rec=JSON.parse(fixture.prepare('SELECT records FROM kitchens WHERE owner=?').get(b.id).records)
  rec.orders.push({_id:'old',coupleId:b.id,orderId:'old',createdBy:a.id,statusIndex:2,status:'制作中',items:[item],statusHistory:[]})
  fixture.prepare('UPDATE kitchens SET records=? WHERE owner=?').run(JSON.stringify(rec),b.id);fixture.close()
  await start()
  assert.equal((await ok('orders',a,{action:'create',order:{id:'old',items:[item]}})).data.flowVersion,1)
  assert.equal((await http('pair',b,{action:'leave',partner:a.id})).status,409)
  assert.equal((await ok('orders',b,{action:'advance',orderId:'old',expectedStatus:2})).data.status,'可以开饭')
  await stop();await start()
  assert.equal((await ok('me',a)).kitchen,b.kitchen)
  assert.equal((await ok('recipes',b,{dish,action:'get'})).versions[0].steps[0],'煮')
  for(const v of versions){
    await ok('cart',a,{action:'add',item:{...item,id:v.id,recipeId:v.id,recipeName:v.name}})
  }
  for(const v of versions){
    const cmd={action:'create',order:{id:'recipe-'+v.id,items:[{...item,id:v.id}]}}
    const result=await ok('orders',a,cmd)
    assert.deepEqual(result.data.items[0].recipeSnapshot.steps,v===versions[0]?['煮','盛出']:['洗','煮'])
    for(let i=0;i<3;i++)await ok('orders',i===2?a:b,{action:'advance',expectedStatus:i,orderId:cmd.order.id})
  }
  await ok('recipes',b,{action:'delete',dish,...versions[1]})
  const historical=(await ok('orders',b,{action:'list'})).data.find(o=>o.id==='recipe-'+versions[1].id)
  assert.equal(historical.items[0].recipeSnapshot.name,'蕾蕾版')
  assert.equal((await http('recipes',c,{action:'delete',dish,...versions[0]})).status,409)
  await ok('cart',a,{action:'add',item:{...item,id:'gone',recipeId:versions[1].id}})
  assert.equal((await ok('orders',a,{action:'create',order:{id:'missing',items:[{...item,id:'gone'}]}})).ok,false)
  const pending={...item,id:'conflict'}
  await ok('cart',a,{action:'add',item:pending})
  await ok('cart',b,{action:'add',item:pending})
  assert.equal((await ok('orders',a,{action:'create',order:{id:'conflict',items:[pending]}})).ok,false)
  assert.equal((await ok('cart',b,{action:'get'})).data.find(i=>i.id==='conflict').quantity,2)
  const retry={action:'create',order:{id:'withdraw',items:[{...pending,quantity:2}]}}
  const eventCount=(await ok('events',b)).events.length
  const stale={...retry,order:{...retry.order,items:[{...retry.order.items[0],avoidIds:['garlic']}]}}
  assert.match((await ok('orders',a,stale)).message,/购物车已变化/)
  const withdrawnNumber=Number((await ok('orders',a,retry)).data.number)
  assert.equal(Number((await ok('orders',a,retry)).data.number),withdrawnNumber)
  assert.equal((await ok('events',b)).events.length,eventCount+1)
  for(let i=0;i<2;i++)assert.equal((await ok('orders',a,{action:'delete',orderId:'withdraw'})).data.order.withdrawn,true)
  assert.equal((await ok('cart',a,{action:'get'})).data.find(i=>i.id==='conflict').quantity,2)
  await stop()
  const aged=new DatabaseSync(join(dir,'kitchen.sqlite'))
  const state=JSON.parse(aged.prepare('SELECT records FROM kitchens WHERE owner=?').get(b.id).records)
  state.orders.find(o=>o.orderId==='withdraw').withdrawnAtMs=Date.now()-600001
  aged.prepare('UPDATE kitchens SET records=? WHERE owner=?').run(JSON.stringify(state),b.id)
  aged.close();await start()
  assert.ok(!(await ok('orders',a,{action:'list'})).data.some(o=>o.id==='withdraw'))
  assert.equal((await ok('orders',a,retry)).ok,false)
  assert.equal((await ok('cart',a,{action:'get'})).data.find(i=>i.id==='conflict').quantity,2)
  const next={...retry,order:{...retry.order,id:'after-expiry'}}
  const [one,two]=await Promise.all([ok('orders',a,next),ok('orders',a,next)])
  assert.equal(Number(one.data.number),withdrawnNumber+1)
  assert.equal(one.data.number,two.data.number)
  await ok('orders',a,{action:'delete',orderId:next.order.id})
  const sharedMenu=(await ok('dishes',b,{action:'get'})).data;sharedMenu[0].dishes.shift()
  await ok('dishes',b,{action:'save',categories:sharedMenu})
  assert.equal((await http('recipes',b,{dish,action:'get'})).status,404)
  assert.ok((await ok('orders',b,{action:'list'})).data.some(o=>o.items[0].name==='鸡翅'))
  await ok('pair',b,{action:'leave',partner:a.id})
  assert.equal((await http('cart',a,{action:'get'})).status,409)
  assert.equal((await signin('a')).kitchen,personal)
  assert.ok((await ok('orders',b,{action:'list'})).data.some(o=>o.id==='b-history'))
  a.kitchen=personal
  assert.equal((await ok('dishes',a,{action:'get'})).data[0].dishes[0].name,'个人菜')
  assert.equal((await ok('recipes',a,{dish,action:'get'})).versions[0].name,'个人做法')
  assert.equal((await ok('cart',a,{action:'get'})).data[0].quantity,1)
  assert.equal((await ok('orders',a,{action:'list'})).data[0].id,'own')
  await ok('logout',a,{});assert.equal((await http('me',a)).status,401)
  await ok('users',root,{action:'disable',id:c.id})
  assert.equal((await http('me',c)).status,401)
  assert.equal((await http('login',null,{login:'c',password})).status,401)
  await ok('users',root,{action:'reset',id:b.id,password:'new-test-password'})
  assert.equal((await http('me',b)).status,401)
 }finally{await stop();await rm(dir,{recursive:true,force:true})}
})
