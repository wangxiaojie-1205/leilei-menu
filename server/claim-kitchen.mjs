import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {openDatabase, transaction} from './accounts.mjs'
import {getDefaultCategories} from '../domain/menu.js'

// Operator-only import. Every old member must be independently verified.
export function claimKitchen(db,{legacyKitchen,members}){
  return transaction(db,()=>{
    const archive=JSON.parse(db.prepare('SELECT contents FROM kitchen WHERE id=1').get().contents)
    const source=archive.couples?.find(c=>c._id===legacyKitchen)
    if(!source || source.menuSourceCoupleId && source.menuSourceCoupleId!==legacyKitchen)throw Error('找不到独立来源厨房，保留待认领')
    const actors=[source.ownerOpenid,source.partnerOpenid].filter(Boolean)
    if(!members || !actors.length || Object.keys(members).length!==actors.length)throw Error('需要核实全部旧成员')
    const mapped=new Map(actors.map(id=>[id,db.prepare('SELECT id,active FROM accounts WHERE login=?').get(String(members[id]||''))]))
    const owner=mapped.get(source.ownerOpenid)?.id
    if(!owner || [...mapped.values()].some(a=>!a || a.active!==owner) || new Set([...mapped.values()].map(a=>a.id)).size!==actors.length ||
       db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE active=?').get(owner).n!==actors.length)throw Error('新厨房成员与已核实映射不一致')
    db.exec('CREATE TABLE IF NOT EXISTS legacy_claims(source TEXT PRIMARY KEY,destination TEXT UNIQUE,claimed INTEGER NOT NULL)')
    const prior=db.prepare('SELECT destination FROM legacy_claims WHERE source=?').get(legacyKitchen)
    if(prior?.destination===owner)return '已经认领'
    if(prior)throw Error('旧厨房已有认领记录')
    const records=JSON.parse(db.prepare('SELECT records FROM kitchens WHERE owner=?').get(owner).records)
    if(records.orders?.length || records.cart_items?.some(c=>c.items?.length) ||
       JSON.stringify(records.dishes?.[0]?.categories)!==JSON.stringify(getDefaultCategories()) ||
       db.prepare('SELECT 1 FROM recipes WHERE owner=?').get(owner))throw Error('目标厨房已有业务数据，保留待认领')
    for(const key of ['dishes','cart_items','orders','image_audits']){
      const rows=(archive[key]||[]).filter(r=>r.coupleId===legacyKitchen).map(r=>{
        const next={...r,coupleId:owner}
        for(const field of ['createdBy','checkedBy'])if(next[field]){
          if(!mapped.has(next[field]))throw Error('存在未经核实的记录归属，保留待认领')
          next[field]=mapped.get(next[field]).id
        }
        return next
      })
      if(rows.length)records[key]=rows
    }
    const photos=new Set(JSON.stringify(records).match(/\/dish-images\/[a-f0-9-]{36}\.jpg/g)||[])
    for(const path of photos){
      const id=path.slice(13,-4),old=db.prepare('SELECT owner FROM pictures WHERE id=?').get(id)
      if(!old||!mapped.has(old.owner))throw Error('图片归属尚未核实，保留待认领')
      db.prepare('INSERT INTO account_pictures VALUES(?,?,?)').run(id,owner,mapped.get(old.owner).id)
    }
    db.prepare('UPDATE kitchens SET records=? WHERE owner=?').run(JSON.stringify(records),owner)
    db.prepare('INSERT INTO legacy_claims VALUES(?,?,?)').run(legacyKitchen,owner,Date.now())
    return '已认领，旧版快照继续保留'
  })
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  const db=openDatabase(process.env.DATA_DIR||'.var')
  try{console.log(claimKitchen(db,JSON.parse(readFileSync(process.argv[2],'utf8'))))}
  catch(e){console.error(e.message);process.exitCode=1}finally{db.close()}
}
