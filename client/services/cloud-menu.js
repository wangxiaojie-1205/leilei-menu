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
      throw Object.assign(new Error(result?.message || '菜单服务暂时不可用'), { latest: result?.latest })
    }
    return data.includeOrderCounts ? result : result.data
  })
}

function rememberSynced() {
  platform.setStorageSync(MIGRATION_KEY, true)
  platform.removeStorageSync(PENDING_KEY)
}

function syncAndGetMenu() {return callMenu('get')}

function getMenuWithCounts() {return callMenu('get', {includeOrderCounts:true})}

function saveCloudMenu(change) {
  return callMenu('change', { change }).then((savedCategories) => {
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
  getMenuWithCounts,
  saveCloudMenu,
  checkCloudDishImage,
  markMenuPendingSync,
  resetMenuCloudState
}
