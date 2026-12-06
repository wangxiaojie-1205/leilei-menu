import {randomUUID} from 'node:crypto'
import {fail} from './accounts.mjs'
export function recipeRequest(db,a,storage,input){
  const dish=String(input.dish||'')
  const item=storage.read().dishes[0].categories.flatMap(c=>c.dishes).find(d=>d.id===dish)
  if(!item)fail(404,'这道菜已从当前菜单删除，历史订单仍保留原来的菜品信息')
  const owner=a.active, list=()=>db.prepare('SELECT id,revision,content FROM recipes WHERE owner=? AND dish=? ORDER BY rowid').all(owner,dish).map(row=>({id:row.id,revision:row.revision,...JSON.parse(row.content)}))
  if(input.action==='get')return {name:item.name,versions:list()}
  if(input.action==='delete'){
    if(!db.prepare('DELETE FROM recipes WHERE owner=? AND dish=? AND id=? AND revision=?').run(owner,dish,String(input.id),Number(input.revision)).changes)fail(409,'做法已变化，请重新打开')
  }else if(input.action==='save'){
    const name=String(input.name||'').trim(), ingredients=String(input.ingredients||'').trim()
    const steps=Array.isArray(input.steps)?input.steps.map(s=>String(s).trim()):[]
    if(!name||name.length>60||ingredients.length>4000||!steps.length||steps.length>100||steps.some(s=>!s||s.length>2000))fail(400,'请填写版本名称和每个步骤，食材可选')
    const content=JSON.stringify({name,ingredients,steps})
    if(input.id){
      if(!db.prepare('UPDATE recipes SET content=?,revision=revision+1 WHERE owner=? AND dish=? AND id=? AND revision=?').run(content,owner,dish,String(input.id),Number(input.revision)).changes)fail(409,'搭档已修改此做法，请重新打开')
    }else db.prepare('INSERT INTO recipes VALUES(?,?,?,1,?)').run(owner,dish,randomUUID(),content)
  }else fail(400,'未知的做法操作')
  return {name:item.name,versions:list()}
}
