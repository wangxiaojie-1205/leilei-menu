import {createHandler as couples} from './couples.js'
import {createHandler as dishes} from './dishes.js'
import {createHandler as cart} from './cart.js'
import {createHandler as orders} from './orders.js'
import {createHandler as admin} from './admin.js'

// Each request owns its snapshot until commit. An unsuccessful business action discards its writes.
function documentDatabase(records) {
  const db = {
    serverDate: () => new Date().toISOString(),
    runTransaction: callback => callback(db),
    collection(name) {
      const rows = records[name] ||= []
      let filter = {}, skip = 0, limit = Infinity, id = null
      const matching = () => rows.filter(row => (id === null || row._id === id) &&
        Object.entries(filter).every(([key,value]) => row[key] === value)).slice(skip,skip+limit)
      const query = {
        where(value){ filter=value; return query }, doc(value){ id=value; return query },
        skip(value){ skip=value; return query }, limit(value){ limit=value; return query },
        get(){ const result=matching(); return {data:structuredClone(id === null ? result : result[0])} },
        add({data}){ const _id=crypto.randomUUID(); rows.push({...structuredClone(data),_id}); return {_id} },
        update({data}){ matching().forEach(row=>Object.assign(row,structuredClone(data))); return {} },
        remove(){ for(const row of matching()) rows.splice(rows.indexOf(row),1); return {} }
      }
      return query
    }
  }
  return db
}

const handlers = {couples,dishes,cart,orders,admin}
export function createKitchen(storage,config={},reviewImage) {
  let pending = Promise.resolve()
  function dispatch(name,event,user) {
    const run = async () => {
      if (!Object.hasOwn(handlers,name)) throw Error('未知操作')
      const records = storage.read(), db = documentDatabase(records)
      const adapters = {
        reviewImage,
        notify({touser,data}) {
          db.collection('notifications').add({data:{user:touser,message:(data.thing3 || data.thing2).value,time:Date.now()}})
        }
      }
      const result = await handlers[name](db,config,adapters)(event,user)
      if(result.ok) storage.write(records)
      return result
    }
    const result = pending.then(run)
    pending=result.catch(()=>{})
    return result
  }
  return {dispatch}
}
