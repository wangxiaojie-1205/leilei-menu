import {backfillDisplayNumbers,purgeWithdrawn,orderRequest} from './order-flow.mjs'
import {randomUUID} from 'node:crypto'
import {readFileSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {createKitchen} from '../domain/engine.js'
import {authenticate,createAccount,fail,kitchenStorage,login,logout,pairing,profile,resetPassword,transaction,selectRole} from './accounts.mjs'
import {recipeRequest} from './recipes.mjs'

const actions={couples:['get'],cart:['get','save','add','remove','changeQuantity','syncDish','removeDish'],orders:['list','create','advance','delete'],dishes:['get','change','save','checkImage']}
const pictureId=url=>/^\/dish-images\/([a-f0-9-]{36})\.jpg$/.exec(url)?.[1]

export function makeApi(db,dir){
  let tail=Promise.resolve()
  transaction(db,()=>backfillDisplayNumbers(db))
  purgeWithdrawn(db)
  setInterval(()=>{
    tail=tail.then(()=>purgeWithdrawn(db)).catch(error=>console.error('撤回订单清理失败',error.message))
  },1000).unref()
  const attempts=new Map()
  async function run(path,req,bytes){
    const data=bytes.length && path!=='/api/images'?JSON.parse(bytes.toString()):{}
    const method=req.method
    if(path==='/api/health' && method==='GET')return {protocol:2}
    if(path==='/api/login' && method==='POST'){
      const ip=req.socket.remoteAddress
      const recent=(attempts.get(ip)||[]).filter(t=>Date.now()-t<60000)
      if(recent.length>=15)fail(429,'尝试过于频繁，请稍后重试')
      try{return await login(db,data)}catch(e){recent.push(Date.now());attempts.set(ip,recent);throw e}
    }
    const a=authenticate(db,req.headers.authorization)
    if(path==='/api/logout' && method==='POST'){logout(db,req.headers.authorization);return {ok:true}}
    if(path==='/api/me' && method==='GET')return profile(db,a)
    if(path==='/api/users'){
      if(!a.admin)fail(403,'仅超级管理员可使用用户管理')
      if(method==='GET')return db.prepare('SELECT id,login,name,gender,admin,id IN (SELECT id FROM disabled_accounts) AS disabled FROM accounts ORDER BY rowid').all()
      if(method==='POST' && data.action==='create')return createAccount(db,data)
      if(method==='POST' && data.action==='disable'){
        const id=String(data.id)
        if(!db.prepare('SELECT 1 FROM accounts WHERE id=? AND admin=0').get(id))fail(404,'普通用户不存在')
        transaction(db,()=>{
          db.prepare('INSERT OR IGNORE INTO disabled_accounts VALUES(?)').run(id)
          db.prepare('DELETE FROM account_sessions WHERE account=?').run(id)
        })
        return {ok:true}
      }
      if(method==='POST' && data.action==='reset'){await resetPassword(db,String(data.id),data.password);return {ok:true}}
      fail(400,'无效的用户管理操作')
    }
    const storage=kitchenStorage(db,a)
    if(path==='/api/events' && method==='GET'){
      const cursor=new URL(req.url,'http://localhost').searchParams.get('after')||''
      const events=(storage.read().notifications||[]).filter(e=>e.user===a.id)
      const at=events.findIndex(e=>e._id===cursor)
      const page=events.slice(at+1,at+101)
      if(page.length)console.info('reminder fetched',Date.now(),page.map(e=>e._id).join(','))
      return {events:page.map(e=>({id:e._id,message:e.message,time:e.time}))}
    }
    if(req.headers['x-kitchen-id']!==a.active){
      if(path==='/api/pair' && data.action==='join' && profile(db,a).partner?.id===data.target)return profile(db,a)
      fail(409,'当前厨房已变化，请刷新',{contextChanged:true})
    }
    const checkPicture=id=>db.prepare('SELECT * FROM account_pictures WHERE id=? AND kitchen=?').get(id||'',a.active)
    if(path.startsWith('/dish-images/') && method==='GET'){
      const id=pictureId(path)
      if(!checkPicture(id))fail(404,'图片不存在')
      return readFileSync(join(dir,'pictures',id))
    }
    if(method!=='POST')fail(405,'请求方式错误')
    if(path==='/api/pair' && ['lookup','join','leave'].includes(data.action))return pairing(db,a,data,data.action)
    if(path==='/api/role')return selectRole(db,a,data)
    if(path==='/api/recipes')return recipeRequest(db,a,storage,data)
    if(path==='/api/images'){
      if(bytes.length>1048576||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)fail(400,'请选择有效的 JPEG 图片')
      const id=randomUUID()
      writeFileSync(join(dir,'pictures',id),bytes)
      db.prepare('INSERT INTO account_pictures VALUES(?,?,?)').run(id,a.active,a.id)
      return {fileID:'/dish-images/'+id+'.jpg'}
    }
    if(path==='/api/images/remove'){
      const docs=JSON.stringify(storage.read())
      for(const file of data.fileList||[]){
        const id=pictureId(file)
        if(checkPicture(id)?.uploader!==a.id || docs.includes(file))continue
        db.prepare('DELETE FROM account_pictures WHERE id=?').run(id)
        rmSync(join(dir,'pictures',id),{force:true})
      }
      return {ok:true}
    }
    const name=path.slice(5)
    if(!Object.hasOwn(actions,name)||!actions[name].includes(data.action))fail(403,'此操作不可用')
    const review=async file=>{
      const id=pictureId(file)
      if(checkPicture(id)?.uploader!==a.id)throw Error('图片不属于当前厨房的上传者')
      if(!process.env.IMAGE_REVIEW_URL)throw Error('共享相册图片需要配置内容审核服务，可以先选择内置图片')
      const headers={'Content-Type':'image/jpeg'}
      if(process.env.IMAGE_REVIEW_TOKEN)headers.Authorization='Bearer '+process.env.IMAGE_REVIEW_TOKEN
      const r=await fetch(process.env.IMAGE_REVIEW_URL,{method:'POST',headers,body:readFileSync(join(dir,'pictures',id)),signal:AbortSignal.timeout(7000)})
      if(!r.ok||(await r.json()).approved!==true)throw Error('图片审核未通过')
    }
    const dispatch=()=>createKitchen(storage,{},review).dispatch(name,data,a.id)
    if(name==='dishes' && data.action==='get' && data.includeOrderCounts===true){
      const result=await dispatch()
      if(result.ok){
        const counts=new Map()
        for(const order of storage.read().orders||[]){
          if(order.createdBy!==a.id || order.withdrawn) continue
          const dishIds=new Set((order.items||[]).map(item=>item.dishId).filter(Boolean))
          for(const id of dishIds) counts.set(id,(counts.get(id)||0)+1)
        }
        result.orderCounts=Object.fromEntries(counts)
      }
      return result
    }
    return name==="orders"?orderRequest(storage,a,data,dispatch,(line,records)=>{
      const available=records.dishes?.[0]?.categories?.some(c=>c.dishes.some(d=>d.id===line.dishId))
      if(!available)throw Error('购物车已变化，菜品已删除，请重新确认')
      if(!line.recipeId)return {...line}
      const row=db.prepare('SELECT content FROM recipes WHERE owner=? AND dish=? AND id=?').get(a.active,line.dishId,line.recipeId)
      if(!row)throw Error('所选做法已不可用，请移除该项并重新选择')
      return {...line,recipeSnapshot:JSON.parse(row.content)}
    }):dispatch()
  }
  return (path,req,bytes)=>{
    const result=tail.then(()=>run(path,req,bytes))
    tail=result.catch(()=>{})
    return result
  }
}
