export function createHandler(db, config, adapters) {
  const ADMIN_OPENIDS = new Set(
    String(config.adminIds || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  )
  const PAGE_SIZE = 100
  const STATUS_LABELS = ['已接单', '准备中', '制作中', '可以开饭']
  const ORDER_READY_TEMPLATE_ID = 'ready'
  const SUBSCRIBE_MESSAGE_STATE = 'formal'

  function resolveMiniProgramState(value) {
    return ['developer', 'trial', 'formal'].includes(value) ? value : SUBSCRIBE_MESSAGE_STATE
  }

  function isAdmin(openid) {
    return ADMIN_OPENIDS.has(openid)
  }

  function text(value, maxLength = 100) {
    return String(value || '').trim().slice(0, maxLength)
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
      '43101': '下单人没有允许本次订阅，或本次订阅次数已经使用',
      '47003': '订阅模板的关键词字段与代码不一致',
      '40037': '订阅模板 ID 无效或不属于当前小程序',
      '41030': '消息跳转页面配置不正确'
    }
    return messages[errCode] || `提醒保存失败${errCode ? `（${errCode}）` : ''}`
  }

  async function notifyOrderReady(order, miniprogramState, couple) {
    if (!ORDER_READY_TEMPLATE_ID || !order.createdBy) {
      return {
        sent: false,
        reason: !ORDER_READY_TEMPLATE_ID ? 'template-id-missing' : 'order-creator-missing',
        message: !ORDER_READY_TEMPLATE_ID ? '开饭提醒模板尚未配置' : '订单中没有记录下单人'
      }
    }
    try {
      await adapters.notify({
        touser: order.createdBy,
        page: 'pages/orders/orders',
        templateId: ORDER_READY_TEMPLATE_ID,
        miniprogramState,
        lang: 'zh_CN',
        data: {
          thing1: { value: memberNickname(couple, order.createdBy) },
          thing2: { value: text(`可以开饭：${orderSummary(order)}`, 20) }
        }
      })
      return { sent: true, recipientCount: 1, message: '已提醒下单人' }
    } catch (error) {
      console.error('管理员发送开饭提醒失败，不影响订单主流程', {
        templateId: ORDER_READY_TEMPLATE_ID,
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

  function getCreatedAtMs(orderId) {
    const matched = text(orderId).match(/(\d{13})/)
    return matched ? Number(matched[1]) : 0
  }

  function normalizeStatusHistory(order = {}) {
    const statusIndex = Math.max(0, Math.min(STATUS_LABELS.length - 1, number(order.statusIndex)))
    const byStatus = new Map()
    const rawHistory = Array.isArray(order.statusHistory) ? order.statusHistory : []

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

  async function getAll(collectionName, query) {
    const records = []
    let offset = 0
    while (true) {
      let request = db.collection(collectionName)
      if (query) request = request.where(query)
      const result = await request.skip(offset).limit(PAGE_SIZE).get()
      records.push(...result.data)
      if (result.data.length < PAGE_SIZE) return records
      offset += PAGE_SIZE
    }
  }

  function dishCount(menu) {
    return (menu && Array.isArray(menu.categories) ? menu.categories : [])
      .reduce((total, category) => total + (Array.isArray(category.dishes) ? category.dishes.length : 0), 0)
  }

  function menuSourceId(couple) {
    return text(couple && couple.menuSourceCoupleId, 100) || (couple && couple._id)
  }

  function serializeOrder(order, couple = null) {
    const statusIndex = Math.max(0, Math.min(STATUS_LABELS.length - 1, number(order.statusIndex)))
    return {
      id: order.orderId,
      displayNumber: text(order.displayNumber, 30),
      number: text(order.number, 20),
      createdAt: text(order.createdAt, 40),
      createdAtMs: Number(order.createdAtMs) || 0,
      statusIndex,
      status: STATUS_LABELS[statusIndex],
      creatorName: memberNickname(couple, order.createdBy),
      statusHistory: normalizeStatusHistory(order),
      items: (Array.isArray(order.items) ? order.items : []).slice(0, 50).map((item) => ({
        id: text(item.id),
        name: text(item.name, 40),
        quantity: Math.max(1, Number(item.quantity) || 1),
        spiceLabel: text(item.spiceLabel || '默认', 20),
        avoidLabels: Array.isArray(item.avoidLabels) ? item.avoidLabels.slice(0, 10).map((label) => text(label, 20)) : [],
        remark: text(item.remark, 120)
      }))
    }
  }

  async function advanceOrder(rawCoupleId, rawOrderId, miniprogramState) {
    const coupleId = text(rawCoupleId, 100)
    const orderId = text(rawOrderId, 60)
    if (!coupleId || !orderId) throw new Error('订单信息不完整')

    const result = await db.runTransaction(async (transaction) => {
      const result = await transaction.collection('orders')
        .where({ coupleId, orderId })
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
        changedByRole: 'admin'
      })
      await transaction.collection('orders').doc(existing._id).update({
        data: { statusIndex: nextStatusIndex, status, statusHistory, updatedAt: db.serverDate() }
      })
      return {
        order: { ...existing, statusIndex: nextStatusIndex, status, statusHistory },
        becameReady: nextStatusIndex === STATUS_LABELS.length - 1
      }
    })
    const coupleResult = await db.collection('couples').doc(coupleId).get()
    const couple = coupleResult.data
    const notification = result.becameReady
      ? await notifyOrderReady(result.order, miniprogramState, couple)
      : null
    return { order: serializeOrder(result.order, couple), notification }
  }

  async function listSpaces() {
    const [couples, menus, orders] = await Promise.all([
      getAll('couples'),
      getAll('dishes'),
      getAll('orders')
    ])
    const menuBySpace = new Map(menus.map((menu) => [menu.coupleId, menu]))
    const orderCounts = orders.reduce((counts, order) => {
      counts[order.coupleId] = (counts[order.coupleId] || 0) + 1
      return counts
    }, {})
    const spaces = couples.map((couple) => ({
      id: couple._id,
      menuSourceCoupleId: menuSourceId(couple),
      inviteCode: text(couple.inviteCode, 12),
      spaceName: text(couple.spaceName, 20) || '我们的厨房',
      memberNames: [
        text(couple.ownerNickname, 12) || '我',
        couple.partnerOpenid ? (text(couple.partnerNickname, 12) || '另一半') : ''
      ].filter(Boolean).join(' · '),
      memberCount: couple.partnerOpenid ? 2 : 1,
      dishCount: dishCount(menuBySpace.get(menuSourceId(couple))),
      menuShareEnabled: Boolean(couple.menuShareRole || menuSourceId(couple) !== couple._id),
      orderCount: orderCounts[couple._id] || 0
    }))
    const countedMenuSources = new Set()
    const uniqueDishCount = spaces.reduce((total, space) => {
      if (countedMenuSources.has(space.menuSourceCoupleId)) return total
      countedMenuSources.add(space.menuSourceCoupleId)
      return total + space.dishCount
    }, 0)
    return {
      spaces,
      summary: {
        spaceCount: spaces.length,
        dishCount: uniqueDishCount,
        orderCount: spaces.reduce((total, space) => total + space.orderCount, 0)
      }
    }
  }

  async function getSpaceDetail(rawCoupleId) {
    const coupleId = text(rawCoupleId, 100)
    if (!coupleId) throw new Error('请选择情侣空间')
    const coupleResult = await db.collection('couples').doc(coupleId).get()
    if (!coupleResult.data || !coupleResult.data._id) throw new Error('情侣空间不存在')
    const menuCoupleId = menuSourceId(coupleResult.data)

    const [menuResult, orders] = await Promise.all([
      db.collection('dishes').where({ coupleId: menuCoupleId }).limit(1).get(),
      getAll('orders', { coupleId })
    ])
    const categories = menuResult.data[0] && Array.isArray(menuResult.data[0].categories)
      ? menuResult.data[0].categories
      : []
    return {
      categories,
      dishCount: categories.reduce((total, category) => total + (category.dishes || []).length, 0),
      orders: orders
        .sort((left, right) => (Number(right.createdAtMs) || 0) - (Number(left.createdAtMs) || 0))
        .map((order) => serializeOrder(order, coupleResult.data))
    }
  }

  return async function handle(event, userId) {
    const OPENID = userId
    const miniprogramState = resolveMiniProgramState(event.miniprogramState)
    if (event.action === 'check') {
      return { ok: true, data: { isAdmin: isAdmin(OPENID) } }
    }
    if (!isAdmin(OPENID)) return { ok: false, message: '当前账号没有管理员权限' }

    try {
      switch (event.action) {
        case 'listSpaces':
          return { ok: true, data: await listSpaces() }
        case 'detail':
          return { ok: true, data: await getSpaceDetail(event.coupleId) }
        case 'advanceOrder': {
          const result = await advanceOrder(event.coupleId, event.orderId, miniprogramState)
          return { ok: true, data: result.order, notification: result.notification }
        }
        default:
          return { ok: false, message: '不支持的管理员操作' }
      }
    } catch (error) {
      console.error('管理员云函数执行失败', error)
      return { ok: false, message: error.message || '管理员服务暂时不可用' }
    }
  }
}
