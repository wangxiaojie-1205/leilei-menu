import { getMiniProgramState } from './subscribe-messages.js'

function callAdminResult(action, data = {}) {
  if (!platform.cloud) return Promise.reject(new Error('服务暂不可用'))
  return platform.cloud.callFunction({
    name: 'admin',
    data: { action, ...data, miniprogramState: getMiniProgramState() }
  }).then((response) => {
    const result = response.result
    if (!result || result.ok !== true) {
      throw new Error(result && result.message ? result.message : '管理员服务暂时不可用')
    }
    return result
  })
}

function callAdmin(action, data = {}) {
  return callAdminResult(action, data).then((result) => result.data)
}

function checkAdmin() {
  return callAdmin('check').then((data) => Boolean(data && data.isAdmin))
}

function listAdminSpaces() {
  return callAdmin('listSpaces')
}

function getAdminSpace(coupleId) {
  return callAdmin('detail', { coupleId })
}

function advanceAdminOrder(coupleId, orderId) {
  return callAdminResult('advanceOrder', { coupleId, orderId }).then((result) => ({
    order: result.data,
    notification: result.notification || null
  }))
}

export {
  checkAdmin,
  listAdminSpaces,
  getAdminSpace,
  advanceAdminOrder
}
