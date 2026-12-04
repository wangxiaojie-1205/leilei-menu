const app = platform.app
import { getCategories, saveCategories } from '../../data/menu.js'
import {
  syncAndListOrders,
  markOrdersPendingMigration
} from '../../services/cloud-orders.js'
import {
  ensureCouple,
  joinCouple,
  updateCoupleProfile,
  regenerateInviteCode,
  disconnectCouple
} from '../../services/cloud-couple.js'
import {
  syncAndGetMenu,
  resetMenuCloudState
} from '../../services/cloud-menu.js'
import {
  syncAndGetCart,
  resetCartCloudState
} from '../../services/cloud-cart.js'
import { checkAdmin } from '../../services/cloud-admin.js'

export default ({
  data: {
    cartCount: 0,
    orderCount: 0,
    readyCount: 0,
    dishCount: 0,
    coupleLoading: true,
    couple: null,
    inviteInput: '',
    joining: false,
    profileVisible: false,
    profileSaving: false,
    profileForm: { spaceName: '', nickname: '' },
    relationSaving: false,
    isAdmin: false,
    anniversary: '我们一起好好吃饭的每一天'
  },

  onShow() {
    const orders = platform.getStorageSync(app.globalData.orderKey) || []
    this.refreshStats(orders)
    app.updateCartBadge()
    this.syncCloudData()
    checkAdmin()
      .then((isAdmin) => this.setData({ isAdmin }))
      .catch(() => this.setData({ isAdmin: false }))
  },

  syncCloudData() {
    this.setData({ coupleLoading: true })

    return ensureCouple()
      .then((couple) => {
        this.setData({ couple, coupleLoading: false })
        const localOrders = platform.getStorageSync(app.globalData.orderKey) || []
        const localMenu = getCategories()
        const localCart = platform.getStorageSync(app.globalData.cartKey) || []
        return Promise.all([
          syncAndGetMenu(localMenu),
          syncAndGetCart(localCart),
          syncAndListOrders(localOrders)
        ])
      })
      .then(([cloudMenu, cloudCart, cloudOrders]) => {
        saveCategories(cloudMenu)
        platform.setStorageSync(app.globalData.cartKey, cloudCart)
        platform.setStorageSync(app.globalData.orderKey, cloudOrders)
        this.refreshStats(cloudOrders)
        app.updateCartBadge()
      })
      .catch((error) => {
        console.error('我们页面云数据同步失败，继续使用本地缓存', error)
        this.setData({ coupleLoading: false })
      })
  },

  refreshStats(orders) {
    const cart = platform.getStorageSync(app.globalData.cartKey) || []
    const menu = getCategories()
    this.setData({
      cartCount: cart.reduce((total, item) => total + item.quantity, 0),
      orderCount: orders.length,
      readyCount: orders.filter((order) => order.statusIndex === 3).length,
      dishCount: menu.reduce((total, category) => total + category.dishes.length, 0)
    })
  },

  updateInviteInput(event) {
    this.setData({ inviteInput: event.detail.value.toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 6) })
  },

  copyInviteCode() {
    const couple = this.data.couple
    if (!couple || !couple.inviteCode) return
    platform.setClipboardData({
      data: couple.inviteCode,
      success: () => platform.showToast({ title: '邀请码已复制', icon: 'success' })
    })
  },

  openProfileEditor() {
    const couple = this.data.couple
    if (!couple) return
    this.setData({
      profileVisible: true,
      profileForm: {
        spaceName: couple.spaceName || '我们的厨房',
        nickname: couple.myNickname || ''
      }
    })
  },

  closeProfileEditor() {
    if (this.data.profileSaving) return
    this.setData({ profileVisible: false })
  },

  updateProfileField(event) {
    const field = event.currentTarget.dataset.field
    this.setData({ [`profileForm.${field}`]: event.detail.value })
  },

  saveProfile() {
    if (this.data.profileSaving) return
    const spaceName = this.data.profileForm.spaceName.trim()
    const nickname = this.data.profileForm.nickname.trim()
    if (!spaceName || !nickname) {
      platform.showToast({ title: '请填写空间名称和昵称', icon: 'none' })
      return
    }
    this.setData({ profileSaving: true })
    updateCoupleProfile(spaceName, nickname)
      .then((couple) => {
        this.setData({ couple, profileVisible: false, profileSaving: false })
        platform.showToast({ title: '资料已更新', icon: 'success' })
      })
      .catch((error) => {
        this.setData({ profileSaving: false })
        platform.showToast({ title: error.message || '保存失败', icon: 'none' })
      })
  },

  stopPropagation() {},

  regenerateInvite() {
    const couple = this.data.couple
    if (!couple || couple.role !== 'owner' || this.data.relationSaving) return
    platform.showModal({
      title: '重新生成邀请码',
      content: '原邀请码会立即失效，确定生成一个新邀请码吗？',
      confirmText: '重新生成',
      success: (result) => {
        if (!result.confirm) return
        this.setData({ relationSaving: true })
        regenerateInviteCode()
          .then((nextCouple) => {
            this.setData({ couple: nextCouple, relationSaving: false })
            platform.showToast({ title: '邀请码已更新', icon: 'success' })
          })
          .catch((error) => {
            this.setData({ relationSaving: false })
            platform.showToast({ title: error.message || '生成失败', icon: 'none' })
          })
      }
    })
  },

  manageRelationship() {
    const couple = this.data.couple
    if (!couple || couple.memberCount < 2 || this.data.relationSaving) return
    const isOwner = couple.role === 'owner'
    platform.showModal({
      title: isOwner ? '解除情侣关系' : '退出情侣空间',
      content: isOwner
        ? '解除后，对方将不能再查看这个空间的菜单、购物车和订单。当前空间数据会为你保留。'
        : '退出后，你将进入一个新的独立空间，不能再查看当前空间的数据。',
      confirmText: isOwner ? '确认解除' : '确认退出',
      confirmColor: '#b55248',
      success: (result) => {
        if (!result.confirm) return
        this.setData({ relationSaving: true })
        platform.showLoading({ title: isOwner ? '正在解除' : '正在退出', mask: true })
        disconnectCouple()
          .then((nextCouple) => {
            resetMenuCloudState()
            resetCartCloudState()
            markOrdersPendingMigration()
            this.setData({ couple: nextCouple, inviteInput: '', relationSaving: false })
            platform.hideLoading()
            platform.showToast({ title: isOwner ? '已解除绑定' : '已退出空间', icon: 'success' })
            return this.syncCloudData()
          })
          .catch((error) => {
            platform.hideLoading()
            this.setData({ relationSaving: false })
            platform.showModal({ title: '操作失败', content: error.message || '请稍后重试', showCancel: false })
          })
      }
    })
  },

  confirmJoin() {
    const inviteCode = this.data.inviteInput.trim()
    if (this.data.joining) return
    if (inviteCode.length !== 6) {
      platform.showToast({ title: '请输入 6 位邀请码', icon: 'none' })
      return
    }

    this.setData({ joining: true })
    platform.showLoading({ title: '正在绑定', mask: true })
    joinCouple(inviteCode)
      .then((couple) => {
        resetMenuCloudState()
        resetCartCloudState()
        markOrdersPendingMigration()
        this.setData({ couple, inviteInput: '' })
        platform.hideLoading()
        platform.showToast({ title: '绑定成功', icon: 'success' })
        this.syncCloudData()
        this.setData({ joining: false })
      })
      .catch((error) => {
        platform.hideLoading()
        platform.showModal({
          title: '绑定失败',
          content: error.message || '请稍后重试',
          showCancel: false
        })
        this.setData({ joining: false })
      })
  },

  goMenu() {
    platform.switchTab({ url: '/pages/index/index' })
  },

  goOrders() {
    platform.switchTab({ url: '/pages/orders/orders' })
  },

  goSettings() {
    platform.navigateTo({
      url: '/pages/menu-manager/menu-manager',
      fail: (error) => {
        console.error('打开菜品设置失败', error)
        platform.showModal({
          title: '打开失败',
          content: '菜品设置页面加载失败，请在开发者工具中重新编译后再试。',
          showCancel: false
        })
      }
    })
  },

  goAdmin() {
    platform.navigateTo({
      url: '/pages/admin/admin',
      fail: (error) => {
        console.error('打开管理总览失败', error)
        platform.showToast({ title: '管理页面打开失败', icon: 'none' })
      }
    })
  }
})
