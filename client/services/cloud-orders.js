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

function ensureOrdersMigrated(localOrders) {
  if (platform.getStorageSync(MIGRATION_KEY)) return Promise.resolve()

  const orders = Array.isArray(localOrders) ? localOrders : []
  if (orders.length === 0) {
    platform.setStorageSync(MIGRATION_KEY, true)
    return Promise.resolve()
  }

  if (!migrationPromise) {
    migrationPromise = callOrders('migrate', { orders })
      .then(() => {
        platform.setStorageSync(MIGRATION_KEY, true)
      })
      .catch((error) => {
        migrationPromise = null
        throw error
      })
  }
  return migrationPromise
}

function syncAndListOrders(localOrders) {
  return ensureOrdersMigrated(localOrders).then(() => callOrders('list'))
}

function createCloudOrder(order) {
  return callOrdersResult('create', { order }).then((result) => ({
    order: result.data,
    notification: result.notification || null
  }))
}

function advanceCloudOrder(orderId) {
  return callOrdersResult('advance', { orderId }).then((result) => ({
    order: result.data,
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
