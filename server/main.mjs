import http from 'node:http'
import {openDatabase} from './accounts.mjs'
import {makeApi} from './api.mjs'
import {mkdirSync,readFileSync,existsSync,statSync,writeFileSync} from 'node:fs'
import {resolve,join,extname,sep} from 'node:path'
const dataDir=resolve(process.env.DATA_DIR || '.var'), root=resolve('dist')
mkdirSync(join(dataDir,'pictures'),{recursive:true})
const database=openDatabase(dataDir)
const api=makeApi(database,dataDir)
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
 if(req.headers.origin==='https://app.leilei.invalid' || /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(req.headers.origin||'')){
  res.setHeader('Access-Control-Allow-Origin',req.headers.origin)
  res.setHeader('Access-Control-Allow-Headers','Authorization,Content-Type,X-Kitchen-Id')
  res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS')
 }
 if(req.method==='OPTIONS'){res.writeHead(204);return res.end()}
 if(path.startsWith('/api/') || path.startsWith('/dish-images/')){
   const bytes=req.method==='POST'?await body(req,path==='/api/images'?1048576:2*1024*1024):Buffer.alloc(0)
   const result=await api(path,req,bytes)
   if(Buffer.isBuffer(result)){res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'no-store'});return res.end(result)}
   return json(200,result)
 }
 if(req.method!=='GET' && req.method!=='HEAD')return json(405,{message:'请求方式错误'})
 const file=resolve(root,'.'+decodeURIComponent(path==='/'?'/index.html':(['/app','/app/','/download','/download/'].includes(path)?'/download/index.html':path==='/app/version.json'?'/release.json':path)))
 if(!file.startsWith(root+sep))return json(404,{message:'文件不存在'})
 if(!existsSync(file)||!statSync(file).isFile())return json(404,{message:'文件不存在'})
 res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Cache-Control':'no-cache'})
 res.end(req.method==='HEAD'?undefined:readFileSync(file))
 }catch(error){console.error(error.message);if(!res.headersSent)json(error.status||400,{message:error.status?error.message:'请求未完成，请检查输入后重试',...error.extra});else res.end()}
})
server.listen(Number(process.env.PORT || 8765),process.env.HOST || '127.0.0.1',()=>console.log('蕾蕾菜单预览 http://'+server.address().address+':'+server.address().port+'/preview.html'))
