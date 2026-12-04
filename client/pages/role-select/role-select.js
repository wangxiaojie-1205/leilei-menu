const app = platform.app
import { ensureCouple, setKitchenRole } from '../../services/cloud-couple.js'
import { requestNewOrderSubscription } from '../../services/subscribe-messages.js'

export default ({
  data: {
    choosingRole: '',
    coupleLoading: true,
    couple: null,
    coupleError: ''
  },

  onLoad() {
    this.loadCouple()
  },

  loadCouple() {
    ensureCouple()
      .then((couple) => this.setData({ couple, coupleLoading: false, coupleError: '' }))
      .catch((error) => {
        console.error('情侣关系读取失败', error)
        this.setData({ coupleLoading: false, coupleError: '情侣关系暂时无法读取' })
      })
  },

  chooseRole(event) {
    if (this.data.choosingRole) return
    const kitchenRole = event.currentTarget.dataset.role
    if (!['chef', 'diner'].includes(kitchenRole)) return
    this.setData({ choosingRole: kitchenRole })

    const subscriptionRequest = requestNewOrderSubscription()

    subscriptionRequest
      .then((subscription) => this.showSubscriptionNotice(subscription, kitchenRole))
      .then(() => this.showRelationshipNotice())
      .then(() => {
        platform.showLoading({ title: '正在进入', mask: true })
        return setKitchenRole(kitchenRole)
      })
      .then(() => {
        app.globalData.entryRoleSelected = true
        platform.hideLoading()
        platform.switchTab({
          url: kitchenRole === 'chef' ? '/pages/orders/orders' : '/pages/index/index',
          fail: () => this.handleEnterError(new Error('页面打开失败，请重新选择'))
        })
      })
      .catch((error) => this.handleEnterError(error))
  },

  showRelationshipNotice() {
    const couple = this.data.couple
    if (!couple || couple.memberCount === 2 || platform.localOnly) return Promise.resolve()
    return new Promise((resolve) => {
      platform.showModal({
        title: '尚未绑定另一半',
        content: '当前情侣空间只有你一人，可以继续使用，但订单和开饭提醒暂时无法发送给另一方。请到“我们”页面使用邀请码完成绑定。',
        showCancel: false,
        complete: resolve
      })
    })
  },

  copyInviteCode() {
    const couple = this.data.couple
    if (!couple || !couple.inviteCode) return
    platform.setClipboardData({
      data: couple.inviteCode,
      success: () => platform.showToast({ title: '邀请码已复制', icon: 'success' })
    })
  },

  showSubscriptionNotice(subscription, kitchenRole) {
    if (subscription.accepted) return Promise.resolve()
    const roleHint = kitchenRole === 'chef'
      ? '新订单到达时不会收到应用提醒。'
      : '以后轮到你做饭且小程序未打开时，将无法收到新订单通知。'
    return new Promise((resolve) => {
      platform.showModal({
        title: '未开启新订单提醒',
        content: `${subscription.message || '本次订阅未获授权'}。${roleHint}`,
        showCancel: false,
        complete: resolve
      })
    })
  },

  handleEnterError(error) {
    platform.hideLoading()
    this.setData({ choosingRole: '' })
    platform.showModal({
      title: '进入失败',
      content: error.message || '请检查网络后重试',
      showCancel: false
    })
  }
})
