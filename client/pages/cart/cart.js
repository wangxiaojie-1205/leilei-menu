const app = platform.app
import { normalizeDishPresentation } from '../../data/menu.js'
import { createCloudOrder } from '../../services/cloud-orders.js'
import { ensureCouple } from '../../services/cloud-couple.js'

import {
  syncAndGetCart,
  removeCloudCartItems,
  changeCloudCartQuantity
} from '../../services/cloud-cart.js'

let cartSaveQueue = Promise.resolve()
let revision=0
let needsReview = false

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
    image: item.image,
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
    selectedCount: 0, selectedDishCount: 0,
    allSelected: false,review:null,unknown:false,
    submitting: false
  },

  onShow() {
    this.loadCart()
    app.updateCartBadge()
    return this.onPullDownRefresh().then(synced=>{if(synced===false)platform.showToast({title:'购物车加载失败，请下拉重试'})})
  },
  async onPullDownRefresh(){
    if(this.data.submitting || this.data.review)return
    const seen=++revision
    await cartSaveQueue
    return ensureCouple()
      .then(() => syncAndGetCart(platform.getStorageSync(app.globalData.cartKey) || []))
      .then((cloudCart) => {
        if(seen!==revision)return
        needsReview=false
        platform.setStorageSync(app.globalData.cartKey, cloudCart)
        this.loadCart()
        app.updateCartBadge()
        return true
      })
      .catch(()=>false)
  },

  persistCart(items, mutation) {
    revision++
    cartSaveQueue = cartSaveQueue
      .catch(() => {})
      .then(() => ensureCouple())
      .then(() => mutation())
      .catch((error) => {
        platform.showToast({title:error.message || '购物车修改失败'})
        needsReview = true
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

    if (this.data.submitting || itemIndex < 0) return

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
        if (this.data.submitting || !result.confirm) return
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
      selectedDishCount:new Set(selectedItems.map(item=>item.dishId || item.id)).size,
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
      id: crypto.randomUUID(),
      number: String(now.getTime()).slice(-8),
      createdAt: this.formatDate(now),
      statusIndex: 0,
      status: '已接单',
      items: selectedItems
    }

    const key=JSON.stringify(selectedItems)
    const pending=platform.getStorageSync("pending-checkout")
    if(pending?.key===key)order.id=pending.id
    platform.setStorageSync("pending-checkout",{key,id:order.id})
    revision++
    this.setData({ submitting: true })
    platform.showLoading({title:'正在下单',mask:true})
    return cartSaveQueue.then(async () => {
      if (!needsReview) return
      let latest
      try { latest = await syncAndGetCart() }
      catch { throw Error('购物车尚未同步，请恢复连接后核对') }
      platform.setStorageSync(app.globalData.cartKey, latest)
      this.loadCart()
      app.updateCartBadge()
      needsReview = false
      throw Error('购物车修改失败，已刷新，请核对后提交')
    })
      .then(()=>{platform.hideLoading();this.setData({review:order,submitting:false,unknown:false})})
      .catch(error=>{platform.hideLoading();this.setData({submitting:false});platform.showModal({title:'请核对购物车',content:error.message,showCancel:false})})
  },
  cancelReview(){if(!this.data.submitting && !this.data.unknown)this.setData({review:null})},
  confirmOrder(){
    if(this.data.submitting || !this.data.review)return
    const order=this.data.review
    this.setData({submitting:true})
    return createCloudOrder(order)
      .then(({ order: cloudOrder, cartItems, notification }) => (
        this.finishOrder(cloudOrder, cartItems || [], true, notification)
      ))
      .catch((error) => {
        platform.hideLoading()
        this.setData({submitting:false})
        const unknown=['TypeError','TimeoutError','AbortError'].includes(error.name)
        this.setData({unknown,review:unknown?order:null})
        if(!unknown){
          platform.removeStorageSync('pending-checkout')
          this.onPullDownRefresh()
        }
        platform.showModal({title:'下单提示',content:unknown?'暂未确认下单结果，请重试':error.message,showCancel:false})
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
    platform.removeStorageSync("pending-checkout")
    const orders = platform.getStorageSync(app.globalData.orderKey) || []
    if (!orders.some((item) => item.id === order.id)) orders.unshift(order)

    platform.setStorageSync(app.globalData.orderKey, orders)
    platform.setStorageSync(app.globalData.cartKey, remainingCart.map(({ checked, ...item }) => item))
    platform.hideLoading()
    this.setData({
      review:null,unknown:false,cart: remainingCart,
      selectedIds: [],
      submitting: false
    }, () => this.refreshSummary())
    app.updateCartBadge()

    platform.setStorageSync('offer-ready-reminder', true)
    platform.showToast({title:'订单已创建',icon:'success'})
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
