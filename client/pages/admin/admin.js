import { listAdminSpaces, getAdminSpace, advanceAdminOrder } from '../../services/cloud-admin.js'

const ROLE_LABELS = { chef: '做饭方', diner: '吃饭方', admin: '管理员', legacy: '历史记录' }

function formatHistoryTime(value) {
  const date = new Date(Number(value) || 0)
  if (!Number(value) || Number.isNaN(date.getTime())) return '时间未记录'
  const pad = (part) => String(part).padStart(2, '0')
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function decorateOrders(orders) {
  return (Array.isArray(orders) ? orders : []).map((order) => ({
    ...order,
    statusHistory: (Array.isArray(order.statusHistory) ? order.statusHistory : []).map((entry) => ({
      ...entry,
      changedAtText: formatHistoryTime(entry.changedAtMs),
      changedByLabel: entry.changedByName || (entry.changedById && (entry.changedById === order.createdBy ? order.creatorName : entry.changedById === order.cookId ? order.cookName : null)) || ROLE_LABELS[entry.changedByRole] || '历史记录'
    }))
  }))
}

export default ({
  data: {
    loading: true,
    detailLoading: false,
    loadError: '',
    summary: { spaceCount: 0, dishCount: 0, orderCount: 0 },
    spaces: [],
    activeSpaceId: '',
    activeSpace: null,
    viewMode: 'orders',
    categories: [],
    orders: [],
    dishCount: 0,
    advancingOrderId: ''
  },

  onLoad() {
    this.loadSpaces()
  },

  onPullDownRefresh() {
    this.loadSpaces().then(() => platform.stopPullDownRefresh())
  },

  loadSpaces() {
    this.setData({ loading: true, loadError: '' })
    return listAdminSpaces()
      .then(({ spaces, summary }) => {
        const activeSpaceId = spaces.some((space) => space.id === this.data.activeSpaceId)
          ? this.data.activeSpaceId
          : (spaces[0] ? spaces[0].id : '')
        const activeSpace = spaces.find((space) => space.id === activeSpaceId) || null
        this.setData({ spaces, summary, activeSpaceId, activeSpace, loading: false })
        if (activeSpaceId) return this.loadDetail(activeSpaceId)
        this.setData({ categories: [], orders: [], dishCount: 0 })
        return null
      })
      .catch((error) => {
        console.error('管理员总览加载失败', error)
        this.setData({ loading: false, loadError: error.message || '加载失败，请稍后重试' })
      })
  },

  loadDetail(coupleId) {
    this.setData({ detailLoading: true })
    return getAdminSpace(coupleId)
      .then((detail) => {
        if (this.data.activeSpaceId !== coupleId) return
        this.setData({
          categories: detail.categories || [],
          orders: decorateOrders(detail.orders),
          dishCount: detail.dishCount || 0,
          detailLoading: false
        })
      })
      .catch((error) => {
        console.error('情侣空间详情加载失败', error)
        this.setData({ detailLoading: false })
        platform.showToast({ title: error.message || '详情加载失败', icon: 'none' })
      })
  },

  chooseSpace(event) {
    const activeSpaceId = event.currentTarget.dataset.id
    if (activeSpaceId === this.data.activeSpaceId) return
    const activeSpace = this.data.spaces.find((space) => space.id === activeSpaceId) || null
    this.setData({ activeSpaceId, activeSpace, categories: [], orders: [], dishCount: 0 })
    this.loadDetail(activeSpaceId)
  },

  chooseView(event) {
    this.setData({ viewMode: event.currentTarget.dataset.mode })
  },

  advanceOrder(event) {
    const orderId = event.currentTarget.dataset.id
    const coupleId = this.data.activeSpaceId
    if (!orderId || !coupleId || this.data.advancingOrderId) return
    this.setData({ advancingOrderId: orderId })
    advanceAdminOrder(coupleId, orderId)
      .then(({ order: updatedOrder, notification }) => {
        const orders = this.data.orders.map((order) => (
          order.id === orderId ? decorateOrders([updatedOrder])[0] : order
        ))
        this.setData({ orders, advancingOrderId: '' })
        if (notification && !notification.sent) {
          platform.showModal({
            title: '进度已更新，提醒未送达',
            content: notification.message || '开饭提醒发送失败',
            showCancel: false
          })
          return
        }
        platform.showToast({
          title: notification && notification.sent ? '可以开饭，已提醒' : updatedOrder.status,
          icon: 'none'
        })
      })
      .catch((error) => {
        console.error('管理员更新订单失败', error)
        this.setData({ advancingOrderId: '' })
        platform.showModal({ title: '更新失败', content: error.message || '请稍后重试', showCancel: false })
      })
  }
})
