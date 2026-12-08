export function createHandler(db, config, adapters) {
  const ORDERS_COLLECTION = 'orders'
  const COUPLES_COLLECTION = 'couples'
  const CART_COLLECTION = 'cart_items'
  const LEGACY_SPACE_ID = 'leilei-menu'
  const INVITE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const STATUS_LABELS = ['已接单', '准备中', '制作中', '可以开饭']
  const ADMIN_OPENIDS = new Set(
    String(config.adminIds || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  )
  const NEW_ORDER_TEMPLATE_ID = 'order'
  const ORDER_READY_TEMPLATE_ID = 'ready'
  const SUBSCRIBE_MESSAGE_STATE = 'formal'

  function resolveMiniProgramState(value) {
    return ['developer', 'trial', 'formal'].includes(value) ? value : SUBSCRIBE_MESSAGE_STATE
  }

  function text(value, maxLength = 100) {
    return String(value || '').trim().slice(0, maxLength)
  }

  function list(value, maxLength = 10) {
    return Array.isArray(value)
      ? value.map((item) => text(item, 30)).filter(Boolean).slice(0, maxLength)
      : []
  }

  function number(value, fallback = 0) {
    const result = Number(value)
    return Number.isFinite(result) ? result : fallback
  }

  function dateToMs(value) {
    if (value instanceof Date) return value.getTime()
    if (value && typeof value.getTime === 'function') return value.getTime()
    const parsed = new Date(value || 0).getTime()
    return Number.isFinite(parsed) ? parsed : 0
  }

  function getKitchenRole(couple, openid) {
    if (couple.ownerOpenid === openid) {
      return couple.ownerKitchenRole === 'diner' ? 'diner' : 'chef'
    }
    return couple.partnerKitchenRole === 'chef' ? 'chef' : 'diner'
  }

  function canAdvanceOrders(couple, openid) {
    return ADMIN_OPENIDS.has(openid) || getKitchenRole(couple, openid) === 'chef'
  }

  function formatMessageTime(value) {
    const date = new Date((number(value, Date.now())) + 8 * 60 * 60 * 1000)
    const pad = (part) => String(part).padStart(2, '0')
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
  }

  function orderSummary(order) {
    const names = (Array.isArray(order.items) ? order.items : []).map((item) => text(item.name, 12)).filter(Boolean)
    const summary = names.slice(0, 3).join('、') + (names.length > 3 ? `等${names.length}道菜` : '')
    return text(summary || '蕾蕾菜单订单', 20)
  }

  function memberNickname(couple, openid) {
    if (!couple || !openid) return '下单人'
    if (couple.ownerOpenid === openid) return text(couple.ownerNickname, 12) || '下单人'
    if (couple.partnerOpenid === openid) return text(couple.partnerNickname, 12) || '下单人'
    return '下单人'
  }

  function subscribeErrorMessage(error) {
    const errCode = String(error.errCode || error.code || '')
    const messages = {
      '43101': '接收方没有允许本次订阅，或本次订阅次数已经使用',
      '47003': '订阅模板的关键词字段与代码不一致',
      '40037': '订阅模板 ID 无效或不属于当前小程序',
      '41030': '消息跳转页面配置不正确'
    }
    return messages[errCode] || `提醒保存失败${errCode ? `（${errCode}）` : ''}`
  }

  async function sendSubscribeMessage(openid, templateId, data, miniprogramState) {
    if (!openid || !templateId) return { sent: false, reason: 'missing-recipient-or-template' }
    try {
      await adapters.notify({
        touser: openid,
        page: 'pages/orders/orders',
        templateId,
        miniprogramState,
        lang: 'zh_CN',
        data
      })
      console.info('订阅消息发送成功', { templateId, miniprogramState })
      return { sent: true }
    } catch (error) {
      console.error('订阅消息发送失败，不影响订单主流程', {
        templateId,
        miniprogramState,
        errCode: error.errCode || error.code || '',
        errMsg: error.errMsg || error.message || String(error)
      })
      return {
        sent: false,
        errCode: error.errCode || error.code || '',
        errMsg: error.errMsg || error.message || String(error),
        message: subscribeErrorMessage(error)
      }
    }
  }

  async function notifyNewOrder(couple, creatorOpenid, order, miniprogramState) {
    if (!NEW_ORDER_TEMPLATE_ID) {
      console.error('新订单提醒未发送', { reason: 'template-id-missing' })
      return { sent: false, reason: 'template-id-missing', message: '新订单提醒模板尚未配置' }
    }
    const recipients = []
    const creatorRole = getKitchenRole(couple, creatorOpenid)
    if (creatorRole === 'diner') {
      const otherOpenid = couple.ownerOpenid === creatorOpenid ? couple.partnerOpenid : couple.ownerOpenid
      if (otherOpenid) recipients.push(otherOpenid)
    } else {
      if (couple.ownerOpenid && couple.ownerOpenid !== creatorOpenid && getKitchenRole(couple, couple.ownerOpenid) === 'chef') {
        recipients.push(couple.ownerOpenid)
      }
      if (couple.partnerOpenid && couple.partnerOpenid !== creatorOpenid && getKitchenRole(couple, couple.partnerOpenid) === 'chef') {
        recipients.push(couple.partnerOpenid)
      }
    }
    if (recipients.length === 0) {
      console.warn('新订单提醒未发送', {
        reason: 'no-chef-recipient',
        miniprogramState,
        ownerKitchenRole: couple.ownerKitchenRole || '',
        partnerKitchenRole: couple.partnerKitchenRole || '',
        hasPartner: Boolean(couple.partnerOpenid)
      })
      return {
        sent: false,
        reason: 'no-chef-recipient',
        message: couple.partnerOpenid
          ? '没有找到本次订单对应的做饭方，请重新选择进入身份'
          : '当前情侣空间只有1人，请先在“我们”页面绑定另一半'
      }
    }
    const results = await Promise.all(recipients.map((openid) => sendSubscribeMessage(openid, NEW_ORDER_TEMPLATE_ID, {
      time2: { value: formatMessageTime(order.createdAtMs) },
      thing3: { value: text(`新订单：${orderSummary(order)}`, 20) }
    }, miniprogramState)))
    const sentCount = results.filter((result) => result.sent).length
    if (sentCount > 0) return { sent: true, recipientCount: sentCount, message: '提醒已保存' }
    return results[0] || { sent: false, message: '新订单提醒发送失败' }
  }

  async function notifyOrderReady(order, miniprogramState, couple) {
    if (!ORDER_READY_TEMPLATE_ID || !order.createdBy) {
      console.warn('开饭提醒未发送', {
        reason: !ORDER_READY_TEMPLATE_ID ? 'template-id-missing' : 'order-creator-missing',
        miniprogramState
      })
      return {
        sent: false,
        reason: !ORDER_READY_TEMPLATE_ID ? 'template-id-missing' : 'order-creator-missing',
        message: !ORDER_READY_TEMPLATE_ID ? '开饭提醒模板尚未配置' : '订单中没有记录下单人'
      }
    }
    return sendSubscribeMessage(order.createdBy, ORDER_READY_TEMPLATE_ID, {
      thing1: { value: memberNickname(couple, order.createdBy) },
      thing2: { value: text(`可以开饭：${orderSummary(order)}`, 20) }
    }, miniprogramState)
  }

  async function findCoupleByMember(openid) {
    const owned = await db.collection(COUPLES_COLLECTION).where({ ownerOpenid: openid }).limit(1).get()
    if (owned.data[0]) return owned.data[0]
    const joined = await db.collection(COUPLES_COLLECTION).where({ partnerOpenid: openid }).limit(1).get()
    return joined.data[0] || null
  }

  async function createInviteCode() {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      let inviteCode = ''
      for (let index = 0; index < 6; index += 1) {
        inviteCode += INVITE_CHARS[Math.floor((crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296) * INVITE_CHARS.length)]
      }
      const existing = await db.collection(COUPLES_COLLECTION).where({ inviteCode }).limit(1).get()
      if (existing.data.length === 0) return inviteCode
    }
    throw new Error('情侣空间初始化失败')
  }

  async function ensureCouple(openid) {
    const existing = await findCoupleByMember(openid)
    if (existing) return existing

    const inviteCode = await createInviteCode()
    const result = await db.collection(COUPLES_COLLECTION).add({
      data: {
        inviteCode,
        ownerOpenid: openid,
        partnerOpenid: '',
        createdAt: db.serverDate(),
        updatedAt: db.serverDate()
      }
    })
    return { _id: result._id, ownerOpenid: openid, partnerOpenid: '', inviteCode }
  }

  async function migrateLegacyOrders(openid, coupleId) {
    const legacy = await db.collection(ORDERS_COLLECTION)
      .where({ spaceId: LEGACY_SPACE_ID, createdBy: openid })
      .limit(100)
      .get()
    for (const order of legacy.data) {
      if (order.coupleId) continue
      await db.collection(ORDERS_COLLECTION).doc(order._id).update({
        data: { coupleId, updatedAt: db.serverDate() }
      })
    }
  }

  function normalizeItem(item = {}) {
    return {
      id: text(item.id),
      dishId: text(item.dishId || item.id),
      name: text(item.name, 40),
      category: text(item.category, 20),
      image: text(item.image, 200),
      quantity: Math.max(1, Math.min(99, number(item.quantity, 1))),
      spiceId: text(item.spiceId || 'default', 20),
      spiceLabel: text(item.spiceLabel || '默认', 20),
      avoidIds: list(item.avoidIds),
      avoidLabels: list(item.avoidLabels),
      remark: text(item.remark, 120),
      preferenceText: text(item.preferenceText, 100)
    }
  }

  function getCreatedAtMs(orderId) {
    const matched = text(orderId).match(/(\d{13})/)
    return matched ? Number(matched[1]) : Date.now()
  }

  function normalizeOrder(order = {}) {
    const orderId = text(order.id || order.orderId, 60)
    const statusIndex = Math.max(0, Math.min(STATUS_LABELS.length - 1, number(order.statusIndex)))
    return {
      orderId,
      number: text(order.number, 20),
      createdAt: text(order.createdAt, 40),
      createdAtMs: number(order.createdAtMs, getCreatedAtMs(orderId)),
      statusIndex,
      status: STATUS_LABELS[statusIndex],
      items: Array.isArray(order.items) ? order.items.slice(0, 50).map(normalizeItem) : []
    }
  }

  function normalizeStatusHistory(order = {}) {
    const statusIndex = Math.max(0, Math.min(STATUS_LABELS.length - 1, number(order.statusIndex)))
    const rawHistory = Array.isArray(order.statusHistory) ? order.statusHistory : []
    const byStatus = new Map()

    rawHistory.forEach((entry) => {
      const rawIndex = number(entry.statusIndex, -1)
      if (rawIndex < 0 || rawIndex > statusIndex) return
      const index = Math.min(STATUS_LABELS.length - 1, rawIndex)
      byStatus.set(index, {
        statusIndex: index,
        status: STATUS_LABELS[index],
        changedAtMs: Math.max(0, number(entry.changedAtMs, dateToMs(entry.changedAt))),
        changedByName: text(entry.changedByName, 80),
        changedById: text(entry.changedById, 80),
        changedByRole: text(entry.changedByRole || 'legacy', 20)
      })
    })

    for (let index = 0; index <= statusIndex; index += 1) {
      if (byStatus.has(index)) continue
      let changedAtMs = 0
      if (index === 0) changedAtMs = number(order.createdAtMs, getCreatedAtMs(order.orderId))
      if (index === statusIndex && index > 0) changedAtMs = dateToMs(order.updatedAt)
      byStatus.set(index, {
        statusIndex: index,
        status: STATUS_LABELS[index],
        changedAtMs,
        changedByRole: 'legacy'
      })
    }

    return Array.from(byStatus.values()).sort((left, right) => left.statusIndex - right.statusIndex)
  }

  function serializeOrder(order, requesterOpenid = '', couple = null) {
    const statusIndex = Math.max(0, Math.min(STATUS_LABELS.length - 1, number(order.statusIndex)))
    return {
      flowVersion: 1,
      id: order.orderId,
      displayNumber: order.displayNumber,
      number: order.number,
      createdAt: order.createdAt,
      createdAtMs: order.createdAtMs,
      statusIndex,
      status: STATUS_LABELS[statusIndex],
      items: order.items || [],
      statusHistory: normalizeStatusHistory(order),
      creatorName: memberNickname(couple, order.createdBy),
      canDelete: Boolean(requesterOpenid && order.createdBy === requesterOpenid && statusIndex === 0)
    }
  }

  async function findOrder(coupleId, orderId) {
    const result = await db.collection(ORDERS_COLLECTION)
      .where({ coupleId, orderId })
      .limit(1)
      .get()
    return result.data[0] || null
  }

  async function saveOrder(order, openid, couple, actorRole = 'diner') {
    const coupleId = couple._id
    if ((order?.items?.length || 0) > 50) throw new Error("每单最多 50 项")
    const normalized = normalizeOrder(order)
    if (!normalized.orderId || normalized.items.length === 0) throw new Error('订单内容不完整')
    const existing = await findOrder(coupleId, normalized.orderId)
    if (existing) return { order: serializeOrder(existing, openid, couple), rawOrder: existing, created: false }

    const createdAtMs = Date.now()
    normalized.statusIndex = 0
    normalized.status = STATUS_LABELS[0]
    normalized.statusHistory = [{
      statusIndex: 0,
      status: STATUS_LABELS[0],
      changedAtMs: createdAtMs,
      changedByRole: actorRole
    }]

    const rawOrder = { ...normalized, coupleId, createdBy: openid }
    await db.collection(ORDERS_COLLECTION).add({
      data: { ...rawOrder, createdAtCloud: db.serverDate(), updatedAt: db.serverDate() }
    })
    return { order: serializeOrder(rawOrder, openid, couple), rawOrder, created: true }
  }

  async function removeCartItems(coupleId, orderedItems) {
    const quantities = (Array.isArray(orderedItems) ? orderedItems : []).reduce((result, item) => {
      const id = text(item.id, 100)
      if (id) result[id] = (result[id] || 0) + Math.max(1, number(item.quantity, 1))
      return result
    }, {})
    if (Object.keys(quantities).length === 0) return

    await db.runTransaction(async (transaction) => {
      const result = await transaction.collection(CART_COLLECTION).where({ coupleId }).limit(1).get()
      const cart = result.data[0]
      if (!cart) return
      const items = (cart.items || []).map((item) => {
        const orderedQuantity = quantities[item.id] || 0
        return orderedQuantity ? { ...item, quantity: number(item.quantity, 1) - orderedQuantity } : item
      }).filter((item) => item.quantity > 0)
      await transaction.collection(CART_COLLECTION).doc(cart._id).update({
        data: { items, updatedAt: db.serverDate() }
      })
    })
  }

  async function listOrders(couple, openid) {
    const result = await db.collection(ORDERS_COLLECTION).where({ coupleId: couple._id }).limit(100).get()
    return result.data
      .sort((left, right) => number(right.createdAtMs) - number(left.createdAtMs))
      .map((order) => serializeOrder(order, openid, couple))
  }

  async function deleteOrder(couple, openid, orderId) {
    const normalizedOrderId = text(orderId, 60)
    if (!normalizedOrderId) throw new Error('订单信息不完整')

    return db.runTransaction(async (transaction) => {
      const orderResult = await transaction.collection(ORDERS_COLLECTION)
        .where({ coupleId: couple._id, orderId: normalizedOrderId })
        .limit(1)
        .get()
      const existing = orderResult.data[0]
      if (!existing) throw new Error('没有找到该订单')
      if (existing.createdBy !== openid) throw new Error('只有下单人可以删除这个订单')
      if (number(existing.statusIndex) > 0) throw new Error('做饭方已经开始准备，不能再删除订单')

      const cartResult = await transaction.collection(CART_COLLECTION).where({ coupleId: couple._id }).limit(1).get()
      const cart = cartResult.data[0]
      const cartItems = (cart && Array.isArray(cart.items) ? cart.items : []).map((item) => ({ ...item }))
      for (const orderedItem of Array.isArray(existing.items) ? existing.items : []) {
        const itemId = text(orderedItem.id, 100)
        if (!itemId) continue
        const cartItem = cartItems.find((item) => item.id === itemId)
        if (cartItem) {
          cartItem.quantity = Math.min(99, Math.max(1, number(cartItem.quantity, 1)) + Math.max(1, number(orderedItem.quantity, 1)))
        } else {
          cartItems.push({ ...orderedItem, quantity: Math.max(1, number(orderedItem.quantity, 1)) })
        }
      }
      const restoredCart = cartItems.slice(0, 100)

      if (cart) {
        await transaction.collection(CART_COLLECTION).doc(cart._id).update({
          data: { items: restoredCart, updatedAt: db.serverDate() }
        })
      } else {
        await transaction.collection(CART_COLLECTION).add({
          data: { coupleId: couple._id, items: restoredCart, createdAt: db.serverDate(), updatedAt: db.serverDate() }
        })
      }
      await transaction.collection(ORDERS_COLLECTION).doc(existing._id).remove()
      return { orderId: normalizedOrderId, cartItems: restoredCart }
    })
  }

  async function advanceOrder(couple, openid, orderId, miniprogramState) {
    if (!canAdvanceOrders(couple, openid)) throw new Error('只有选择“我要做饭”的人或管理员可以更新订单进度')
    const normalizedOrderId = text(orderId, 60)
    const changedByRole = ADMIN_OPENIDS.has(openid) ? 'admin' : 'chef'

    const result = await db.runTransaction(async (transaction) => {
      const result = await transaction.collection(ORDERS_COLLECTION)
        .where({ coupleId: couple._id, orderId: normalizedOrderId })
        .limit(1)
        .get()
      const existing = result.data[0]
      if (!existing) throw new Error('没有找到该订单')

      const currentStatusIndex = Math.max(0, Math.min(STATUS_LABELS.length - 1, number(existing.statusIndex)))
      if (currentStatusIndex >= STATUS_LABELS.length - 1) return { order: existing, becameReady: false }

      const nextStatusIndex = currentStatusIndex + 1
      const status = STATUS_LABELS[nextStatusIndex]
      const statusHistory = normalizeStatusHistory(existing)
      statusHistory.push({
        statusIndex: nextStatusIndex,
        status,
        changedAtMs: Date.now(),
        changedById: openid,
        changedByName: memberNickname(couple, openid),
        changedByRole
      })
      await transaction.collection(ORDERS_COLLECTION).doc(existing._id).update({
        data: { statusIndex: nextStatusIndex, status, statusHistory, updatedAt: db.serverDate() }
      })
      return {
        order: { ...existing, statusIndex: nextStatusIndex, status, statusHistory },
        becameReady: nextStatusIndex === STATUS_LABELS.length - 1
      }
    })
    const notification = result.becameReady
      ? await notifyOrderReady(result.order, miniprogramState, couple)
      : null
    return { order: serializeOrder(result.order, openid, couple), notification }
  }

  return async function handle(event, userId) {
    const OPENID = userId
    const miniprogramState = resolveMiniProgramState(event.miniprogramState)
    try {
      const couple = await ensureCouple(OPENID)
      await migrateLegacyOrders(OPENID, couple._id)
      switch (event.action) {
        case 'list':
          return { ok: true, data: await listOrders(couple, OPENID) }
        case 'create': {
          const saved = await saveOrder(event.order, OPENID, couple, getKitchenRole(couple, OPENID))
          let notification = null
          if (saved.created) {
            await removeCartItems(couple._id, saved.rawOrder.items)
            notification = await notifyNewOrder(couple, OPENID, saved.rawOrder, miniprogramState)
          }
          return { ok: true, data: saved.order, notification }
        }
        case 'migrate': {
          const orders = Array.isArray(event.orders) ? event.orders.slice(0, 100) : []
          for (const order of orders) await saveOrder(order, OPENID, couple, getKitchenRole(couple, OPENID))
          return { ok: true, data: await listOrders(couple, OPENID) }
        }
        case 'delete':
          return { ok: true, data: await deleteOrder(couple, OPENID, event.orderId) }
        case 'advance': {
          const result = await advanceOrder(couple, OPENID, event.orderId, miniprogramState)
          return { ok: true, data: result.order, notification: result.notification }
        }
        default:
          return { ok: false, message: '不支持的订单操作' }
      }
    } catch (error) {
      console.error('订单云函数执行失败', error)
      return { ok: false, message: error.message || '订单服务暂时不可用' }
    }
  }
}
