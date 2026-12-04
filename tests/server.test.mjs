import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'

test('独立 HTTP 会话、配对及 SQLite 重启恢复',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'leilei-test-'))
 let server,base
 async function start(){
   server=spawn(process.execPath,['server/main.mjs'],{env:{...process.env,PORT:'0',DATA_DIR:dir,HOST:'127.0.0.1'},stdio:['ignore','pipe','pipe']})
   const [output]=await once(server.stdout,'data')
   base=output.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
 }
 async function stop(){if(!server)return;const exit=once(server,'exit');server.kill();await exit;server=null}
 const session=async()=>(await fetch(base+'/api/session',{method:'POST'})).json()
 const call=async(token,name,arg)=>(await fetch(base+'/api/'+name,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(arg)})).json()
 try{
  await start()
  assert.equal((await fetch(base+'/api/events')).status,401)
  const a=await session(),b=await session()
  const space=(await call(a.token,'couples',{action:'create'})).data
  assert.equal((await call(b.token,'couples',{action:'join',inviteCode:space.inviteCode})).data.coupleId,space.coupleId)
  await call(a.token,'cart',{action:'add',item:{id:'r1',name:'鸡翅',quantity:2}})
  await stop();await start()
  assert.equal((await call(b.token,'cart',{action:'get'})).data[0].quantity,2)
  assert.equal((await call(a.token,'admin',{action:'check'})).data.isAdmin,false)
 }finally{await stop();await rm(dir,{recursive:true,force:true})}
})
