const MIGRATION_KEY = 'leilei_orders_cloud_migrated_v2'
import { getMiniProgramState } from './subscribe-messages.js'

let migrationPromise = null

function callOrdersResult(action, data = {}) {
  if (!platform.cloud) return Promise.reject(new Error('服务暂不可用'))

  return platform.cloud.callFunction({
    name: 'orders',
    data: { action, ...data, miniprogramState: getMiniProgramState() }
  }).then((response) => {
    const result = response.result
    if (!result || result.ok !== true) {
      throw new Error(result && result.message ? result.message : '订单服务暂时不可用')
    }
    return result
  })
}

function callOrders(action, data = {}) {
  return callOrdersResult(action, data).then((result) => result.data)
}

function syncAndListOrders() {return callOrders('list')}

function createCloudOrder(order) {
  return callOrdersResult('create', { order }).then((result) => ({
    order: result.data,cartItems:result.cartItems,
    notification: result.notification || null
  }))
}

function advanceCloudOrder(orderId,expectedStatus) {
  return callOrdersResult('advance', { orderId,expectedStatus }).then((result) => ({
    order: result.data,cartItems:result.cartItems,
    notification: result.notification || null
  }))
}

function deleteCloudOrder(orderId) {
  return callOrders('delete', { orderId })
}

function markOrdersPendingMigration() {
  migrationPromise = null
  platform.removeStorageSync(MIGRATION_KEY)
}

export {
  syncAndListOrders,
  createCloudOrder,
  advanceCloudOrder,
  deleteCloudOrder,
  markOrdersPendingMigration
}
