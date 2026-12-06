const app = platform.app
import { normalizeDishPresentation } from '../../data/menu.js'
import {
  syncAndListOrders,
  advanceCloudOrder,
  deleteCloudOrder
} from '../../services/cloud-orders.js'
import { ensureCouple } from '../../services/cloud-couple.js'
const STATUS_LABELS = ['已接单', '准备中', '制作中', '可以开饭']
const ROLE_LABELS = { chef: '做饭方', diner: '吃饭方', admin: '管理员', legacy: '历史记录' }

function formatHistoryTime(value) {
  const date = new Date(Number(value) || 0)
  if (!Number(value) || Number.isNaN(date.getTime())) return '时间未记录'
  const pad = (part) => String(part).padStart(2, '0')
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function normalizeOrders(storedOrders) {
  return (Array.isArray(storedOrders) ? storedOrders : []).map(({ total, ...order }) => ({
    ...order,
    statusHistory: (Array.isArray(order.statusHistory) ? order.statusHistory : []).map((entry) => ({
      statusIndex: Number(entry.statusIndex) || 0,
      status: entry.status || STATUS_LABELS[Number(entry.statusIndex) || 0],
      changedAtMs: Number(entry.changedAtMs) || 0,
      changedAtText: formatHistoryTime(entry.changedAtMs),
      changedByRole: entry.changedByRole || 'legacy',
      changedByLabel: ROLE_LABELS[entry.changedByRole] || '历史记录'
    })),
    items: (order.items || []).map(({ price, ...item }) => {
      const cleanItem = normalizeDishPresentation(item)
      const spiceLabel = item.spiceLabel || '默认'
      const avoidLabels = Array.isArray(item.avoidLabels) ? item.avoidLabels : []
      const avoidText = avoidLabels.length ? avoidLabels.join('、') : '默认'
      return {
        ...cleanItem,
        spiceLabel,
        avoidLabels,
        remark: item.remark || '',
        preferenceText: `辣度：${spiceLabel} · 忌口：${avoidText}`
      }
    })
  }))
}

export default ({
  data: {
    offerReminder:false,
    orders: [],
    canManageOrders: false,
    kitchenRoleLabel: '正在确认本次选择',
    advancingOrderId: '',
    deletingOrderId: '',
    refreshing: false
  },

  enableReminder() {
    platform.enableReminders()
    this.setData({offerReminder:false})
  },
  onShow() {
    this.setData({offerReminder:Boolean(platform.getStorageSync('offer-ready-reminder') && window.KitchenAndroid?.canAskForReminders?.())})
    this.loadOrders()
    app.updateCartBadge()
  },

  onPullDownRefresh() {
    this.loadOrders({ manual: true, showToast: false })
      .then(() => platform.stopPullDownRefresh())
  },

  manualRefresh() {
    this.loadOrders({ manual: true, showToast: true })
  },

  loadOrders(options = {}) {
    if (this.orderLoadPromise) return this.orderLoadPromise
    if (options.manual) this.setData({ refreshing: true })

    const storedOrders = platform.getStorageSync(app.globalData.orderKey) || []
    const cleanOrders = normalizeOrders(storedOrders)
    if (JSON.stringify(storedOrders) !== JSON.stringify(cleanOrders)) {
      platform.setStorageSync(app.globalData.orderKey, cleanOrders)
    }
    this.showOrders(cleanOrders)

    const couplePromise = ensureCouple()
    const identityPromise = couplePromise.then(couple => {
      this.setData({canManageOrders: Boolean(couple?.canManageOrders), kitchenRoleLabel:couple?.myKitchenRoleLabel || '我要吃饭'})
    }).catch((error) => {
      console.error('订单身份读取失败', error)
      this.setData({ canManageOrders: false, kitchenRoleLabel: '我要吃饭' })
    })

    const ordersPromise = couplePromise
      .then(() => {
        const currentOrders = platform.getStorageSync(app.globalData.orderKey) || []
        const normalizedOrders = normalizeOrders(currentOrders)
        this.showOrders(normalizedOrders)
        return syncAndListOrders(normalizedOrders)
      })
      .then((cloudOrders) => {
        const nextOrders = normalizeOrders(cloudOrders)
        platform.setStorageSync(app.globalData.orderKey, nextOrders)
        this.showOrders(nextOrders)
        return true
      })
      .catch((error) => {
        console.error('云端订单同步失败，继续使用本地缓存', error)
        return false
      })

    this.orderLoadPromise = Promise.all([identityPromise, ordersPromise])
      .then(([, synced]) => {
        if (options.showToast) {
          platform.showToast({ title: synced ? '订单已刷新' : '刷新失败，请重试', icon: 'none' })
        }
        return synced
      })
      .then((synced) => {
        this.orderLoadPromise = null
        this.setData({ refreshing: false })
        return synced
      })
    return this.orderLoadPromise
  },

  showOrders(cleanOrders) {
    const orders = cleanOrders.map((order) => ({
      ...order,
      dishCount: order.items.reduce((total, item) => total + item.quantity, 0),
      stages: (order.stagesLabels||STATUS_LABELS).map((label, index) => ({
        label,
        index,
        done: index <= order.statusIndex,
        current: index === order.statusIndex
      }))
    }))
    this.setData({ orders })
  },

  advanceOrder(event) {
    if (this.data.advancingOrderId) {
      if (!this.data.canManageOrders) platform.showToast({ title: '只有做饭方可以更新进度', icon: 'none' })
      return
    }
    const id = event.currentTarget.dataset.id
    const orders = platform.getStorageSync(app.globalData.orderKey) || []
    const orderIndex = orders.findIndex((order) => order.id === id)

    if (orderIndex < 0 || orders[orderIndex].statusIndex >= STATUS_LABELS.length - 1) return

    this.setData({ advancingOrderId: id })
    advanceCloudOrder(id,orders[orderIndex].statusIndex)
      .then(({ order: result, notification }) => {
        orders[orderIndex] = normalizeOrders([result])[0]
        platform.setStorageSync(app.globalData.orderKey, orders)
        this.showOrders(normalizeOrders(orders))
        this.setData({ advancingOrderId: '' })
        if (notification && !notification.sent) {
          platform.showModal({
            title: '进度已更新，提醒未送达',
            content: notification.message || '开饭提醒发送失败',
            showCancel: false
          })
          return
        }
        platform.showToast({
          title: notification && notification.sent ? '可以开饭，提醒已保存' : result.status,
          icon: 'none'
        })
      })
      .catch((error) => {
        console.error('云端进度更新失败', error)
        this.setData({ advancingOrderId: '' })
        platform.showModal({
          title: '更新失败',
          content: error.message || '请检查网络后重试',
          showCancel: false
        })
      })
  },

  deleteOrder(event) {
    const id = event.currentTarget.dataset.id
    if (!id || this.data.deletingOrderId) return
    const order = this.data.orders.find((item) => item.id === id)
    if (!order || !order.canDelete) {
      platform.showToast({ title: order?.flowVersion===2?'当前订单不能撤回':'当前订单不能删除', icon: 'none' })
      return
    }

    platform.showModal({
      title: order.flowVersion===2?'撤回订单':'删除订单',
      content: order.flowVersion===2?'确认撤回？菜品会放回购物车，订单记录保留。':'确定删除这个订单吗？菜品会放回购物车，方便重新选择。',
      confirmText: order.flowVersion===2?'撤回':'删除',
      confirmColor: '#b55248',
      success: (result) => {
        if (!result.confirm) return
        this.setData({ deletingOrderId: id })
        deleteCloudOrder(id)
          .then(({ cartItems,order:withdrawn }) => {
            const orders = (platform.getStorageSync(app.globalData.orderKey) || []).filter((item) => item.id !== id)
            if(withdrawn)orders.unshift(withdrawn)
            platform.setStorageSync(app.globalData.orderKey, orders)
            if (Array.isArray(cartItems)) platform.setStorageSync(app.globalData.cartKey, cartItems)
            this.showOrders(normalizeOrders(orders))
            this.setData({ deletingOrderId: '' })
            app.updateCartBadge()
            platform.showToast({ title: withdrawn?'订单已撤回':'已删除并放回购物车', icon: 'none' })
          })
          .catch((error) => {
            console.error('删除订单失败', error)
            this.setData({ deletingOrderId: '' })
            platform.showModal({
              title: order.flowVersion===2?'撤回失败':'删除失败',
              content: error.message || '请检查网络后重试',
              showCancel: false
            })
          })
      }
    })
  },

  goMenu() {
    platform.switchTab({ url: '/pages/index/index' })
  }
})
