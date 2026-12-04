const MIGRATION_KEY = 'leilei_cart_cloud_migrated_v1'
const PENDING_KEY = 'leilei_cart_cloud_pending_v1'

function callCart(action, data = {}) {
  if (!platform.cloud) return Promise.reject(new Error('服务暂不可用'))
  return platform.cloud.callFunction({
    name: 'cart',
    data: { action, ...data }
  }).then((response) => {
    const result = response.result
    if (!result || result.ok !== true) {
      throw new Error(result && result.message ? result.message : '购物车服务暂时不可用')
    }
    return result.data
  })
}

function rememberSynced() {
  platform.setStorageSync(MIGRATION_KEY, true)
  platform.removeStorageSync(PENDING_KEY)
}

function syncAndGetCart(localItems) {
  let request
  if (platform.getStorageSync(PENDING_KEY)) {
    request = callCart('save', { items: localItems })
  } else if (!platform.getStorageSync(MIGRATION_KEY)) {
    request = callCart('migrate', { items: localItems })
  } else {
    request = callCart('get').then((items) => (
      Array.isArray(items) ? items : callCart('migrate', { items: localItems })
    ))
  }
  return request.then((items) => {
    rememberSynced()
    return Array.isArray(items) ? items : []
  })
}

function addCloudCartItem(item) {
  return callCart('add', { item }).then((items) => {
    rememberSynced()
    return items
  })
}

function saveCloudCart(items) {
  return callCart('save', { items }).then((savedItems) => {
    rememberSynced()
    return savedItems
  })
}

function removeCloudCartItems(itemIds) {
  return callCart('remove', { itemIds }).then((items) => {
    rememberSynced()
    return items
  })
}

function changeCloudCartQuantity(itemId, delta) {
  return callCart('changeQuantity', { itemId, delta }).then((items) => {
    rememberSynced()
    return items
  })
}

function syncCloudCartDish(dish) {
  return callCart('syncDish', { dish }).then((items) => {
    rememberSynced()
    return items
  })
}

function removeCloudCartDish(dishId) {
  return callCart('removeDish', { dishId }).then((items) => {
    rememberSynced()
    return items
  })
}

function markCartPendingSync() {
  platform.setStorageSync(PENDING_KEY, true)
}

function hasPendingCartSync() {
  return Boolean(platform.getStorageSync(PENDING_KEY))
}

function resetCartCloudState() {
  platform.removeStorageSync(MIGRATION_KEY)
  platform.removeStorageSync(PENDING_KEY)
}

export {
  syncAndGetCart,
  addCloudCartItem,
  saveCloudCart,
  removeCloudCartItems,
  changeCloudCartQuantity,
  syncCloudCartDish,
  removeCloudCartDish,
  markCartPendingSync,
  hasPendingCartSync,
  resetCartCloudState
}
