import {terminal} from './order-flow.mjs'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes, randomInt, randomUUID, createHash, scrypt, timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'
import {mkdirSync, existsSync, cpSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {getDefaultCategories} from '../domain/menu.js'

const derive = promisify(scrypt)
const digest = value => createHash('sha256').update(value).digest('hex')
export function fail(status, message, extra={}) {
  throw Object.assign(new Error(message), {status, extra})
}
export function openDatabase(dir) {
  mkdirSync(dir,{recursive:true})
  const db = new DatabaseSync(join(dir,'kitchen.sqlite'))
  db.exec('PRAGMA busy_timeout=10000')
  const version = db.prepare('PRAGMA user_version').get().user_version
  if (version > 2) throw Error('数据库来自更新版本')
  if (version < 2 && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' LIMIT 1").get()) {
    const backup = resolve(dir,'backups','before-accounts-'+Date.now()+'-'+randomUUID())
    mkdirSync(backup,{recursive:true})
    db.prepare('VACUUM INTO ?').run(join(backup,'kitchen.sqlite'))
    if(existsSync(join(dir,'pictures'))) cpSync(join(dir,'pictures'),join(backup,'pictures'),{recursive:true})
    console.log('旧数据库及图片已备份',backup)
  }
  db.exec(`PRAGMA journal_mode=WAL;
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY, login TEXT UNIQUE COLLATE NOCASE NOT NULL,
      name TEXT NOT NULL, gender TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL,
      admin INTEGER NOT NULL, invite TEXT UNIQUE NOT NULL, active TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS one_superuser ON accounts(admin) WHERE admin=1;
    CREATE TABLE IF NOT EXISTS disabled_accounts(id TEXT PRIMARY KEY);
    CREATE INDEX IF NOT EXISTS members ON accounts(active);
    CREATE TABLE IF NOT EXISTS account_sessions(digest TEXT PRIMARY KEY, account TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS kitchens(owner TEXT PRIMARY KEY, records TEXT NOT NULL, chef TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS recipes(owner TEXT NOT NULL, dish TEXT NOT NULL, id TEXT PRIMARY KEY, revision INTEGER NOT NULL, content TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS dish_recipes ON recipes(owner,dish);
    CREATE TABLE IF NOT EXISTS account_pictures(id TEXT PRIMARY KEY, kitchen TEXT NOT NULL, uploader TEXT NOT NULL);
    PRAGMA user_version=2; COMMIT;`)
  return db
}
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {const result=fn(); db.exec('COMMIT'); return result} catch(e){db.exec('ROLLBACK');throw e}
}
async function credentials(password){
  if(typeof password!=='string'||password.length<8||password.length>128)fail(400,'密码长度需为 8 至 128 个字符')
  const salt=randomBytes(16).toString('hex')
  return [salt,(await derive(password,salt,64)).toString('hex')]
}
export async function createAccount(db,input,admin=false){
  const login=String(input.login||'').trim().toLowerCase(), name=String(input.name||'').trim(), gender=String(input.gender||'').trim()
  if(!/^[a-z0-9_.-]{1,48}$/.test(login)||!name||name.length>32||gender.length>12)fail(400,'请填写显示名称和有效账号（字母、数字、点、下划线或短横线）')
  const [salt,hash]=await credentials(input.password)
  return transaction(db,()=>{
    if(admin && db.prepare('SELECT 1 FROM accounts WHERE admin=1').get())fail(409,'首个超级管理员已初始化')
    if(db.prepare('SELECT 1 FROM accounts WHERE login=?').get(login))fail(409,'登录账号已存在')
    const id=randomUUID()
    let invite
    do{invite=String(randomInt(1000000)).padStart(6,'0')}while(db.prepare('SELECT 1 FROM accounts WHERE invite=?').get(invite))
    db.prepare('INSERT INTO accounts VALUES(?,?,?,?,?,?,?,?,?)').run(id,login,name,gender,salt,hash,Number(admin),invite,id)
    const records={dishes:[{_id:randomUUID(),coupleId:id,categories:getDefaultCategories()}]}
    db.prepare('INSERT INTO kitchens VALUES(?,?,?)').run(id,JSON.stringify(records),'')
    return {id,login,name,gender}
  })
}
export async function resetPassword(db,id,password){
  if(!db.prepare('SELECT 1 FROM accounts WHERE id=? AND admin=0').get(id))fail(404,'普通用户不存在')
  const [salt,hash]=await credentials(password)
  transaction(db,()=>{db.prepare('UPDATE accounts SET salt=?,hash=? WHERE id=?').run(salt,hash,id);db.prepare('DELETE FROM account_sessions WHERE account=?').run(id)})
}
export async function login(db,input){
  const row=db.prepare('SELECT * FROM accounts WHERE login=?').get(String(input.login||'').trim())
  const password=input.password
  if(typeof password!=='string'||password.length>128)fail(401,'账号或密码错误')
  const key=await derive(password,row?.salt||'824152d543bc4548a973fee712703f64',64)
  if(!row || db.prepare("SELECT 1 FROM disabled_accounts WHERE id=?").get(row.id) || !timingSafeEqual(key,Buffer.from(row.hash,'hex')) || db.prepare('SELECT hash FROM accounts WHERE id=?').get(row.id).hash!==row.hash)fail(401,'账号或密码错误')
  const token=randomBytes(32).toString('hex')
  db.prepare('DELETE FROM account_sessions WHERE expires<=?').run(Date.now())
  db.prepare('INSERT INTO account_sessions VALUES(?,?,?)').run(digest(token),row.id,Date.now()+30*86400000)
  return {token}
}
export function authenticate(db, header){
  const token=/^Bearer ([a-f0-9]{64})$/.exec(header||'')?.[1]
  const row=token && db.prepare('SELECT a.* FROM accounts a JOIN account_sessions s ON s.account=a.id WHERE s.digest=? AND s.expires>?').get(digest(token),Date.now())
  if(!row)fail(401,'请重新登录')
  return row
}
export const logout=(db,header)=>db.prepare('DELETE FROM account_sessions WHERE digest=?').run(digest(header.slice(7)))
const members=(db,id)=>db.prepare('SELECT id,name FROM accounts WHERE active=?').all(id)
export function profile(db,a){
  const partner=members(db,a.active).find(m=>m.id!==a.id)||null
  const {chef}=db.prepare('SELECT chef FROM kitchens WHERE owner=?').get(a.active)
  return {id:a.id,name:a.name,login:a.login,gender:a.gender,admin:!!a.admin,invite:a.invite,kitchen:a.active,partner,chef}
}
export function pairing(db,a,input,action){
  return transaction(db,()=>{
    a=db.prepare('SELECT * FROM accounts WHERE id=?').get(a.id)
    const me=profile(db,a)
    if(action==='leave'){
      if(!me.partner)return me
      if(input.partner!==me.partner.id)fail(409,'搭档已变化，请刷新确认')
      const records=JSON.parse(db.prepare('SELECT records FROM kitchens WHERE owner=?').get(a.active).records)
      if((records.orders||[]).some(order=>!terminal(order)))fail(409,'厨房还有未结束订单，请先处理后再解除配对')
      const guest=a.id===a.active?me.partner.id:a.id
      db.prepare('UPDATE accounts SET active=id WHERE id=?').run(guest)
      db.prepare("UPDATE kitchens SET chef='' WHERE owner=? AND chef=?").run(a.active,guest)
    }else{
      const target=db.prepare('SELECT * FROM accounts WHERE invite=?').get(String(input.invite||'').trim())
      if(!target || db.prepare("SELECT 1 FROM disabled_accounts WHERE id=?").get(target.id))fail(404,'邀请码无效')
      if(target.id===a.id)fail(400,'不能输入自己的邀请码')
      if(me.partner?.id===target.id)return action==='lookup'?{id:target.id,name:target.name}:me
      if(me.partner||profile(db,target).partner)fail(409,'你或对方已有搭档')
      if(action==='lookup')return {id:target.id,name:target.name}
      if(input.target!==target.id)fail(409,'请先确认对方的名称')
      db.prepare('UPDATE accounts SET active=? WHERE id=?').run(target.id,a.id)
    }
    return profile(db,db.prepare('SELECT * FROM accounts WHERE id=?').get(a.id))
  })
}
export function selectRole(db,a,input){
  const me=profile(db,a)
  if(!['chef','diner'].includes(input.role))fail(400,'请选择分工')
  if(input.role==='chef' && me.partner && me.chef===me.partner.id && input.confirmPartner!==me.partner.id)
    fail(409,me.partner.name+' 正在做饭，确定接替吗？',{partner:me.partner.id})
  db.prepare('UPDATE kitchens SET chef=? WHERE owner=?').run(input.role==='chef'?a.id:(me.partner?.id||''),a.active)
  return profile(db,a)
}
export function kitchenStorage(db,a){
  const me=profile(db,a), owner=db.prepare('SELECT name,invite FROM accounts WHERE id=?').get(a.active)
  const guest=members(db,a.active).find(m=>m.id!==a.active)
  return {
    read(){const records=JSON.parse(db.prepare('SELECT records FROM kitchens WHERE owner=?').get(a.active).records)
      records.couples=[{_id:a.active,ownerOpenid:a.active,partnerOpenid:guest?.id||'',ownerNickname:owner.name,partnerNickname:guest?.name||'',ownerKitchenRole:me.chef===a.active?'chef':'diner',partnerKitchenRole:guest&&me.chef===guest.id?'chef':'diner',inviteCode:owner.invite}]
      return records},
    write(records){delete records.couples;db.prepare('UPDATE kitchens SET records=? WHERE owner=?').run(JSON.stringify(records),a.active)}
  }
}
