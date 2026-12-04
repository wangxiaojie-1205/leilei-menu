import http from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {mkdirSync,readFileSync,existsSync,statSync,writeFileSync} from 'node:fs'
import {resolve,join,extname,sep} from 'node:path'
import {randomUUID,randomBytes,createHash} from 'node:crypto'
import {createKitchen} from '../domain/engine.js'

const dataDir=resolve(process.env.DATA_DIR || '.var'), root=resolve('dist')
mkdirSync(join(dataDir,'pictures'),{recursive:true})
const database=new DatabaseSync(join(dataDir,'kitchen.sqlite'))
database.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS kitchen(id INTEGER PRIMARY KEY CHECK(id=1), contents TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY,user TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS pictures(id TEXT PRIMARY KEY,owner TEXT,mime TEXT);
 INSERT OR IGNORE INTO kitchen VALUES(1,'{}'); PRAGMA user_version=1;`)
const storage={
 read:()=>JSON.parse(database.prepare('SELECT contents FROM kitchen WHERE id=1').get().contents),
 write:records=>database.prepare('UPDATE kitchen SET contents=? WHERE id=1').run(JSON.stringify(records))
}
const pictureId=url=>/^\/dish-images\/([\da-f-]{36})\.jpg$/.exec(url)?.[1]
async function reviewImage(file,user){
 const id=pictureId(file)
 if(!id || !database.prepare('SELECT id FROM pictures WHERE id=? AND owner=?').get(id,user)) throw Error('图片不属于当前上传者')
 const url=process.env.IMAGE_REVIEW_URL
 if(!url) throw Error('共享相册图片需要配置内容审核服务，可以先选择内置图片')
 const result=await fetch(url,{method:'POST',headers:{'Content-Type':'image/jpeg',...(process.env.IMAGE_REVIEW_TOKEN?{Authorization:'Bearer '+process.env.IMAGE_REVIEW_TOKEN}:{})},body:readFileSync(join(dataDir,'pictures',id)),signal:AbortSignal.timeout(7000)})
 if(!result.ok || (await result.json()).approved!==true)throw Error('图片审核未通过')
}
const kitchen=createKitchen(storage,{adminIds:process.env.ADMIN_USER_IDS,sharedMenuInvite:process.env.SHARED_MENU_INVITE},reviewImage)
const digest=token=>createHash('sha256').update(token).digest('hex')
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.json':'application/json','.apk':'application/vnd.android.package-archive'}
async function body(req,max){
 const chunks=[];let length=0
 for await (const chunk of req){length+=chunk.length;if(length>max)throw Error('请求内容过大');chunks.push(chunk)}
 return Buffer.concat(chunks)
}
const server=http.createServer(async(req,res)=>{
 const json=(code,obj)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj))}
 try{
 const path=new URL(req.url,'http://localhost').pathname
 res.setHeader('X-Content-Type-Options','nosniff')
 if(req.headers.origin==='https://app.leilei.invalid'){
  res.setHeader('Access-Control-Allow-Origin',req.headers.origin)
  res.setHeader('Access-Control-Allow-Headers','Authorization,Content-Type')
  res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS')
 }
 if(req.method==='OPTIONS'){res.writeHead(204);return res.end()}
 if(path.startsWith('/api/')){
  if(path==='/api/session' && req.method==='POST'){
   const token=randomBytes(32).toString('hex'), user=randomUUID()
   database.prepare('INSERT INTO sessions VALUES(?,?)').run(digest(token),user)
   return json(201,{token,user})
  }
  const token=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization||'')?.[1]
  const user=token && database.prepare('SELECT user FROM sessions WHERE digest=?').get(digest(token))?.user
  if(!user)return json(401,{message:'设备身份无效，请重新连接'})
  if(path==='/api/events' && req.method==='GET'){
    const cursor=new URL(req.url,'http://localhost').searchParams.get('after') || ''
    const events=(storage.read().notifications || []).filter(event=>event.user===user)
    const at=events.findIndex(event=>event._id===cursor)
    return json(200,{events:events.slice(at+1,at+101).map(({_id,message,time})=>({id:_id,message,time}))})
  }
  if(req.method!=='POST')return json(405,{message:'请求方式错误'})
  if(path==='/api/images'){
   const bytes=await body(req,1024*1024)
   if(bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)return json(400,{message:'请选择有效的 JPEG 图片'})
   const id=randomUUID();writeFileSync(join(dataDir,'pictures',id),bytes)
   database.prepare('INSERT INTO pictures VALUES(?,?,?)').run(id,user,'image/jpeg')
   return json(201,{fileID:'/dish-images/'+id+'.jpg'})
  }
  if(path==='/api/images/remove'){
   const {fileList}=JSON.parse(await body(req,8000))
   const doc=storage.read()
   for(const file of fileList || []){
    const id=pictureId(file)
    if(!id || !database.prepare('SELECT id FROM pictures WHERE id=? AND owner=?').get(id,user))continue
    if(['dishes','cart_items','orders'].some(key=>JSON.stringify(doc[key] || []).includes(file)))continue
    database.prepare('DELETE FROM pictures WHERE id=?').run(id)
    const {rmSync}=await import('node:fs');rmSync(join(dataDir,'pictures',id),{force:true})
   }
   return json(200,{ok:true})
  }
  const name=path.slice(5)
  if(!['couples','orders','admin','cart','dishes'].includes(name))return json(404,{message:'未知服务'})
  const input=JSON.parse(await body(req,2*1024*1024))
  return json(200,await kitchen.dispatch(name,input,user))
 }
 if(req.method!=='GET' && req.method!=='HEAD')return json(405,{message:'请求方式错误'})
 const id=pictureId(path)
 if(id && !database.prepare('SELECT id FROM pictures WHERE id=?').get(id))return json(404,{message:'图片不存在'})
 let file=id?join(dataDir,'pictures',id):resolve(root,'.'+decodeURIComponent(path==='/'?'/index.html':path))
 if(!id && !file.startsWith(root+sep))return json(404,{message:'文件不存在'})
 if(!existsSync(file)||!statSync(file).isFile())return json(404,{message:'文件不存在'})
 res.writeHead(200,{'Content-Type':id?'image/jpeg':(types[extname(file)]||'application/octet-stream'),'Cache-Control':'no-cache'})
 res.end(req.method==='HEAD'?undefined:readFileSync(file))
 }catch(error){console.error(error.message);if(!res.headersSent)json(400,{message:'请求未完成，请检查输入后重试'});else res.end()}
})
server.listen(Number(process.env.PORT || 8765),process.env.HOST || '127.0.0.1',()=>console.log('蕾蕾菜单预览 http://'+server.address().address+':'+server.address().port+'/preview.html'))
