const app = platform.app
import { normalizeDishPresentation } from '../../data/menu.js'
import {
  createCloudOrder,
  markOrdersPendingMigration
} from '../../services/cloud-orders.js'
import { ensureCouple } from '../../services/cloud-couple.js'
import { requestOrderReadySubscription } from '../../services/subscribe-messages.js'
import {
  syncAndGetCart,
  saveCloudCart,
  removeCloudCartItems,
  changeCloudCartQuantity,
  hasPendingCartSync,
  markCartPendingSync
} from '../../services/cloud-cart.js'

let cartSaveQueue = Promise.resolve()

function normalizeCartItem(item) {
  const { price, ...itemWithoutPrice } = item
  const cleanItem = normalizeDishPresentation(itemWithoutPrice)
  const dishId = cleanItem.dishId || cleanItem.id
  const spiceId = cleanItem.spiceId || 'default'
  const spiceLabel = cleanItem.spiceLabel || '默认'
  const avoidIds = Array.isArray(cleanItem.avoidIds) ? cleanItem.avoidIds : []
  const avoidLabels = Array.isArray(cleanItem.avoidLabels) ? cleanItem.avoidLabels : []
  const avoidText = avoidLabels.length ? avoidLabels.join('、') : '默认'
  return {
    ...cleanItem,
    id: cleanItem.dishId ? cleanItem.id : `${dishId}_${spiceId}_${avoidIds.join('_') || 'normal'}`,
    dishId,
    spiceId,
    spiceLabel,
    avoidIds,
    avoidLabels,
    remark: cleanItem.remark || '',
    preferenceText: `辣度：${spiceLabel} · 忌口：${avoidText}`
  }
}

export default ({
  data: {
    cart: [],
    selectedIds: [],
    selectedCount: 0,
    allSelected: false,
    submitting: false
  },

  onShow() {
    this.loadCart()
    app.updateCartBadge()
    ensureCouple()
      .then(() => syncAndGetCart(platform.getStorageSync(app.globalData.cartKey) || []))
      .then((cloudCart) => {
        platform.setStorageSync(app.globalData.cartKey, cloudCart)
        this.loadCart()
        app.updateCartBadge()
      })
      .catch((error) => {
        console.error('购物车云同步失败，继续使用本地缓存', error)
      })
  },

  persistCart(items, mutation) {
    const cleanItems = items.map(({ checked, ...item }) => item)
    cartSaveQueue = cartSaveQueue
      .catch(() => {})
      .then(() => ensureCouple())
      .then(() => (hasPendingCartSync() ? saveCloudCart(cleanItems) : mutation()))
      .catch((error) => {
        console.error('购物车修改云同步失败，已保存在本地', error)
        markCartPendingSync()
      })
    return cartSaveQueue
  },

  loadCart() {
    const storedCart = platform.getStorageSync(app.globalData.cartKey) || []
    const cleanCart = storedCart.map(normalizeCartItem)
    const availableIds = cleanCart.map((item) => item.id)
    const selectedIds = this.data.selectedIds.filter((id) => availableIds.includes(id))
    const cart = cleanCart.map((item) => ({
      ...item,
      checked: selectedIds.includes(item.id)
    }))
    if (JSON.stringify(storedCart) !== JSON.stringify(cleanCart)) {
      platform.setStorageSync(app.globalData.cartKey, cleanCart)
    }
    this.setData({ cart, selectedIds }, () => this.refreshSummary())
  },

  onSelectionChange(event) {
    const selectedIds = event.detail.value
    const cart = this.data.cart.map((item) => ({
      ...item,
      checked: selectedIds.includes(item.id)
    }))
    this.setData({ selectedIds, cart }, () => this.refreshSummary())
  },

  toggleAll() {
    const selectedIds = this.data.allSelected ? [] : this.data.cart.map((item) => item.id)
    const cart = this.data.cart.map((item) => ({
      ...item,
      checked: selectedIds.includes(item.id)
    }))
    this.setData({ selectedIds, cart }, () => this.refreshSummary())
  },

  changeQuantity(event) {
    const { id, delta } = event.currentTarget.dataset
    const cart = this.data.cart.map((item) => ({ ...item }))
    const itemIndex = cart.findIndex((item) => item.id === id)

    if (itemIndex < 0) return

    cart[itemIndex].quantity += Number(delta)
    if (cart[itemIndex].quantity <= 0) {
      cart.splice(itemIndex, 1)
    }

    platform.setStorageSync(app.globalData.cartKey, cart.map(({ checked, ...item }) => item))
    this.setData({ cart }, () => this.loadCart())
    app.updateCartBadge()
    this.persistCart(cart, () => changeCloudCartQuantity(id, Number(delta)))
  },

  removeItem(event) {
    const id = event.currentTarget.dataset.id
    platform.showModal({
      title: '移出购物车',
      content: '确定不吃这道菜了吗？',
      confirmText: '移出',
      confirmColor: '#e65f4f',
      success: (result) => {
        if (!result.confirm) return
        const cart = this.data.cart.filter((item) => item.id !== id)
        platform.setStorageSync(app.globalData.cartKey, cart.map(({ checked, ...item }) => item))
        this.setData({ cart }, () => this.loadCart())
        app.updateCartBadge()
        this.persistCart(cart, () => removeCloudCartItems([id]))
      }
    })
  },

  refreshSummary() {
    const selectedItems = this.data.cart
      .filter((item) => this.data.selectedIds.includes(item.id))
      .map(({ checked, ...item }) => item)
    const selectedCount = selectedItems.reduce((total, item) => total + item.quantity, 0)

    this.setData({
      selectedCount,
      allSelected: this.data.cart.length > 0 && selectedItems.length === this.data.cart.length
    })
  },

  submitOrder() {
    if (this.data.submitting) return

    if (this.data.selectedIds.length === 0) {
      platform.showToast({ title: '请先选择菜品', icon: 'none' })
      return
    }

    const selectedItems = this.data.cart
      .filter((item) => this.data.selectedIds.includes(item.id))
      .map(({ checked, ...item }) => item)
    if (selectedItems.length > 50) { platform.showToast({title:'每单最多选择 50 项'}); return }
    const remainingCart = this.data.cart.filter((item) => !this.data.selectedIds.includes(item.id))
    const now = new Date()
    const order = {
      id: `order_${now.getTime()}`,
      number: String(now.getTime()).slice(-8),
      createdAt: this.formatDate(now),
      statusIndex: 0,
      status: '已接单',
      items: selectedItems
    }

    this.setData({ submitting: true })
    requestOrderReadySubscription()
      .then((subscription) => this.showSubscriptionNotice(subscription))
      .then(() => {
        platform.showLoading({ title: '正在下单', mask: true })
        return cartSaveQueue
      })
      .catch(() => {})
      .then(() => createCloudOrder(order))
      .then(({ order: cloudOrder, notification }) => (
        this.finishOrder(cloudOrder, remainingCart, true, notification)
      ))
      .catch((error) => {
        console.error('云端下单失败，订单已转为本地暂存', error)
        markOrdersPendingMigration()
        markCartPendingSync()
        this.finishOrder(order, remainingCart, false, null)
      })
  },

  showSubscriptionNotice(subscription) {
    if (subscription.accepted) return Promise.resolve()
    return new Promise((resolve) => {
      platform.showModal({
        title: '未开启开饭提醒',
        content: `${subscription.message || '本次订阅未获授权'}。订单仍会正常提交，但做好后不会收到应用提醒。`,
        showCancel: false,
        complete: resolve
      })
    })
  },

  finishOrder(order, remainingCart, cloudSynced, notification) {
    const orders = platform.getStorageSync(app.globalData.orderKey) || []
    if (!orders.some((item) => item.id === order.id)) orders.unshift(order)

    platform.setStorageSync(app.globalData.orderKey, orders)
    platform.setStorageSync(app.globalData.cartKey, remainingCart.map(({ checked, ...item }) => item))
    platform.hideLoading()
    this.setData({
      cart: remainingCart,
      selectedIds: [],
      submitting: false
    }, () => this.refreshSummary())
    app.updateCartBadge()

    if (!platform.localOnly && cloudSynced && notification && !notification.sent) {
      platform.showModal({
        title: '下单成功，提醒未送达',
        content: notification.message || '新订单提醒发送失败，请让做饭方打开订单页查看',
        showCancel: false,
        complete: () => platform.switchTab({ url: '/pages/orders/orders' })
      })
      return
    }

    const successWithNotice = cloudSynced && notification && notification.sent
    platform.showToast({
      title: successWithNotice ? '已下单，提醒已保存' : (cloudSynced ? '下单成功' : '已暂存，稍后同步'),
      icon: cloudSynced ? 'success' : 'none',
      duration: cloudSynced ? 1200 : 1800
    })

    setTimeout(() => {
      platform.switchTab({ url: '/pages/orders/orders' })
    }, cloudSynced ? 1200 : 1800)
  },

  formatDate(date) {
    const pad = (value) => (value < 10 ? `0${value}` : String(value))
    return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
  },

  goMenu() {
    platform.switchTab({ url: '/pages/index/index' })
  }
})
