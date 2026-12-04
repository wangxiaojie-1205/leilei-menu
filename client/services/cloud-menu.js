const MIGRATION_KEY = 'leilei_menu_cloud_migrated_v1'
const PENDING_KEY = 'leilei_menu_cloud_pending_v1'

function callMenu(action, data = {}) {
  if (!platform.cloud) return Promise.reject(new Error('服务暂不可用'))
  return platform.cloud.callFunction({
    name: 'dishes',
    data: { action, ...data }
  }).then((response) => {
    const result = response.result
    if (!result || result.ok !== true) {
      throw new Error(result && result.message ? result.message : '菜单服务暂时不可用')
    }
    return result.data
  })
}

function rememberSynced() {
  platform.setStorageSync(MIGRATION_KEY, true)
  platform.removeStorageSync(PENDING_KEY)
}

function syncAndGetMenu(localCategories) {
  let request
  if (platform.getStorageSync(PENDING_KEY)) {
    request = callMenu('save', { categories: localCategories })
  } else if (!platform.getStorageSync(MIGRATION_KEY)) {
    request = callMenu('migrate', { categories: localCategories })
  } else {
    request = callMenu('get').then((categories) => (
      Array.isArray(categories) && categories.length ? categories : callMenu('migrate', { categories: localCategories })
    ))
  }
  return request.then((categories) => {
    rememberSynced()
    return categories
  })
}

function saveCloudMenu(categories) {
  return callMenu('save', { categories }).then((savedCategories) => {
    rememberSynced()
    return savedCategories
  })
}

function checkCloudDishImage(fileID) {
  return callMenu('checkImage', { fileID })
}

function markMenuPendingSync() {
  platform.setStorageSync(PENDING_KEY, true)
}

function resetMenuCloudState() {
  platform.removeStorageSync(MIGRATION_KEY)
  platform.removeStorageSync(PENDING_KEY)
}

export {
  syncAndGetMenu,
  saveCloudMenu,
  checkCloudDishImage,
  markMenuPendingSync,
  resetMenuCloudState
}
