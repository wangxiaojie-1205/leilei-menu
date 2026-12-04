const CURRENT_COUPLE_KEY = 'leilei_current_couple_id'
const CURRENT_MENU_SOURCE_KEY = 'leilei_current_menu_source_id'

function rememberCouple(couple) {
  if (!couple || !couple.coupleId) return couple
  const previousCoupleId = platform.getStorageSync(CURRENT_COUPLE_KEY)
  const previousMenuSourceId = platform.getStorageSync(CURRENT_MENU_SOURCE_KEY)
  const menuSourceCoupleId = couple.menuSourceCoupleId || couple.coupleId
  if (previousCoupleId && previousCoupleId !== couple.coupleId) {
    platform.setStorageSync('leilei_cart', [])
    platform.setStorageSync('leilei_orders', [])
    platform.removeStorageSync('leilei_menu')
    const cloudStateKeys = [
      'leilei_menu_cloud_migrated_v1',
      'leilei_menu_cloud_pending_v1',
      'leilei_cart_cloud_migrated_v1',
      'leilei_cart_cloud_pending_v1',
      'leilei_orders_cloud_migrated_v2'
    ]
    cloudStateKeys.forEach((key) => platform.removeStorageSync(key))
  }
  if (previousMenuSourceId !== menuSourceCoupleId && menuSourceCoupleId !== couple.coupleId) {
    platform.removeStorageSync('leilei_menu')
    platform.removeStorageSync('leilei_menu_cloud_migrated_v1')
    platform.removeStorageSync('leilei_menu_cloud_pending_v1')
  }
  platform.setStorageSync(CURRENT_COUPLE_KEY, couple.coupleId)
  platform.setStorageSync(CURRENT_MENU_SOURCE_KEY, menuSourceCoupleId)
  return couple
}

function callCouples(action, data = {}) {
  if (!platform.cloud) return Promise.reject(new Error('服务暂不可用'))
  return platform.cloud.callFunction({
    name: 'couples',
    data: { action, ...data }
  }).then((response) => {
    const result = response.result
    if (!result || result.ok !== true) {
      throw new Error(result && result.message ? result.message : '情侣空间服务暂时不可用')
    }
    return result.data
  })
}

function getCouple() {
  return callCouples('get')
}

function ensureCouple() {
  return getCouple()
    .then((couple) => couple || callCouples('create'))
    .then(rememberCouple)
}

function joinCouple(inviteCode) {
  return callCouples('join', { inviteCode }).then(rememberCouple)
}

function updateCoupleProfile(spaceName, nickname) {
  return callCouples('updateProfile', { spaceName, nickname }).then(rememberCouple)
}

function setKitchenRole(kitchenRole) {
  return callCouples('setKitchenRole', { kitchenRole }).then(rememberCouple)
}

function regenerateInviteCode() {
  return callCouples('regenerateInvite').then(rememberCouple)
}

function disconnectCouple() {
  return callCouples('disconnect').then(rememberCouple)
}

export {
  getCouple,
  ensureCouple,
  joinCouple,
  updateCoupleProfile,
  setKitchenRole,
  regenerateInviteCode,
  disconnectCouple
}
