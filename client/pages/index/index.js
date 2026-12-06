import {post} from '../../account-session.js'
import { getCategories, saveCategories, buildMenuCategories } from '../../data/menu.js'
import { ensureCouple } from '../../services/cloud-couple.js'
import { syncAndGetMenu } from '../../services/cloud-menu.js'
import {
  syncAndGetCart,
  addCloudCartItem
} from '../../services/cloud-cart.js'

const app = platform.app
const initialCategories = buildMenuCategories(getCategories())
const initialActiveCategory = initialCategories[0] || { id: 'all', dishes: [] }
const SPICE_OPTIONS = [
  { id: 'default', label: '默认' },
  { id: 'none', label: '不辣' },
  { id: 'mild', label: '微辣' },
  { id: 'hot', label: '重辣' },
  { id: 'extra', label: '特辣' }
]
const AVOID_OPTIONS = [
  { id: 'default', label: '默认', selected: true },
  { id: 'onion', label: '不要葱', selected: false },
  { id: 'ginger', label: '不要姜', selected: false },
  { id: 'garlic', label: '不要蒜', selected: false }
]
const OPTIONAL_PREFERENCE_CATEGORIES = ['staple', 'soup']

function createAvoidOptions() {
  return AVOID_OPTIONS.map((option) => ({ ...option }))
}

function buildPreferenceText(spiceLabel, avoidLabels) {
  const avoidText = avoidLabels.length ? avoidLabels.join('、') : '默认'
  return `辣度：${spiceLabel} · 忌口：${avoidText}`
}

function hashText(value) {
  let hash = 0
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) - hash + value.charCodeAt(index)) | 0
  }
  return Math.abs(hash).toString(36)
}

function getStatusBarHeight() {
  try {
    return platform.getWindowInfo ? platform.getWindowInfo().statusBarHeight : platform.getSystemInfoSync().statusBarHeight
  } catch (error) {
    return 20
  }
}

export default ({
  data: {
    statusBarHeight: getStatusBarHeight(),
    banners: [
      {
        image: '/images/banners/banner-1.png',
        title: '今天也要好好吃饭',
        copy: '两个人的饭，慢慢选才有意思'
      },
      {
        image: '/images/banners/banner-2.png',
        title: '今晚想吃什么？',
        copy: '肉、海鲜和蔬菜，统统安排'
      },
      {
        image: '/images/banners/banner-3.png',
        title: '蕾蕾的专属小厨房',
        copy: '每一道菜都带着偏爱上桌'
      }
    ],
    categories: initialCategories,
    activeCategory: initialActiveCategory.id,
    activeCategoryData: initialActiveCategory,
    recipes:[],recipeId:'',configVisible: false,
    selectedDish: null,
    selectedSpiceId: 'default',
    preferenceOptional: false,
    spiceOptions: SPICE_OPTIONS,
    avoidOptions: createAvoidOptions(),
    remark: ''
  },

  onShow() {
    this.showCategories(getCategories())
    app.updateCartBadge()

    ensureCouple()
      .then(() => {
        const localMenu = getCategories()
        const localCart = platform.getStorageSync(app.globalData.cartKey) || []
        return Promise.all([
          syncAndGetMenu(localMenu),
          syncAndGetCart(localCart)
        ])
      })
      .then(([cloudMenu, cloudCart]) => {
        const categories = saveCategories(cloudMenu)
        platform.setStorageSync(app.globalData.cartKey, cloudCart)
        this.showCategories(categories)
        app.updateCartBadge()
      })
      .catch((error) => {
        console.error('首页云数据同步失败，继续使用本地缓存', error)
      })
    this.startMenuPolling()
  },

  onHide() {
    this.stopMenuPolling()
  },

  onUnload() {
    this.stopMenuPolling()
  },

  startMenuPolling() {
    this.stopMenuPolling()
    this.menuPollingTimer = setInterval(() => this.refreshSharedMenu(), 12000)
  },

  stopMenuPolling() {
    if (!this.menuPollingTimer) return
    clearInterval(this.menuPollingTimer)
    this.menuPollingTimer = null
  },

  refreshSharedMenu() {
    if (this.menuRefreshBusy || this.data.configVisible) return
    this.menuRefreshBusy = true
    ensureCouple()
      .then(() => syncAndGetMenu(getCategories()))
      .then((cloudMenu) => {
        const categories = saveCategories(cloudMenu)
        this.showCategories(categories)
      })
      .catch((error) => console.error('共享菜单自动刷新失败', error))
      .then(() => {
        this.menuRefreshBusy = false
      })
  },

  showCategories(sourceCategories) {
    const categories = buildMenuCategories(sourceCategories)
    const activeCategory = categories.some((category) => category.id === this.data.activeCategory)
      ? this.data.activeCategory
      : 'all'
    const activeCategoryData = categories.find((category) => category.id === activeCategory) || categories[0]
    this.setData({ categories, activeCategory, activeCategoryData })
  },

  chooseCategory(event) {
    const id = event.currentTarget.dataset.id
    const activeCategoryData = this.data.categories.find((category) => category.id === id)
    this.setData({ activeCategory: id, activeCategoryData })
  },

  openDishConfig(event) {
    const dish = event.currentTarget.dataset.dish
    const currentCategory = this.data.categories.find((category) => category.id === this.data.activeCategory)
    const preferenceOptional = OPTIONAL_PREFERENCE_CATEGORIES.includes(dish.categoryId)
    this.setData({
      recipes:[],recipeId:'',configVisible: true,
      selectedDish: {
        ...dish,
        category: dish.category || (currentCategory ? currentCategory.title : '')
      },
      selectedSpiceId: 'default',
      preferenceOptional,
      avoidOptions: createAvoidOptions(),
      remark: ''
    })
    post('recipes',{action:'get',dish:dish.id}).then(r=>{
      if(this.data.selectedDish?.id===dish.id)this.setData({recipes:r.versions})
    }).catch(e=>platform.showToast({title:e.message}))
  },

  chooseRecipe(e){this.setData({recipeId:e.detail.value})},
  closeDishConfig() {
    this.setData({ configVisible: false, selectedDish: null })
  },

  stopPropagation() {},

  chooseSpice(event) {
    this.setData({ selectedSpiceId: event.currentTarget.dataset.id })
  },

  changeAvoids(event) {
    let selectedIds = event.detail.value
    const defaultWasSelected = this.data.avoidOptions.find((option) => option.id === 'default').selected
    const defaultIsSelected = selectedIds.includes('default')

    if (defaultIsSelected && !defaultWasSelected) {
      selectedIds = ['default']
    } else if (defaultWasSelected && selectedIds.some((id) => id !== 'default')) {
      selectedIds = selectedIds.filter((id) => id !== 'default')
    } else if (selectedIds.length === 0) {
      selectedIds = ['default']
    }

    const avoidOptions = this.data.avoidOptions.map((option) => ({
      ...option,
      selected: selectedIds.includes(option.id)
    }))
    this.setData({ avoidOptions })
  },

  updateRemark(event) {
    this.setData({ remark: event.detail.value })
  },

  confirmAddToCart() {
    const dish = this.data.selectedDish
    const spice = SPICE_OPTIONS.find((option) => option.id === this.data.selectedSpiceId)
    if (!dish || (!spice && !this.data.preferenceOptional)) {
      platform.showToast({ title: '请选择辣度', icon: 'none' })
      return
    }

    const selectedSpice = spice || SPICE_OPTIONS[0]
    const selectedAvoids = this.data.avoidOptions.filter((option) => option.selected)
    const avoidIds = selectedAvoids.map((option) => option.id).sort()
    const avoidLabels = selectedAvoids.map((option) => option.label)
    const remark = this.data.remark.trim()
    const remarkSuffix = remark ? `_r${hashText(remark)}` : ''
    const recipe=this.data.recipes.find(v=>v.id===this.data.recipeId)
    const cartItemId = (recipe?recipe.id+"|":"")+`${dish.id}_${selectedSpice.id}_${avoidIds.join('_') || 'default'}${remarkSuffix}`
    const cart = platform.getStorageSync(app.globalData.cartKey) || []
    const itemIndex = cart.findIndex((item) => item.id === cartItemId)

    let cartItem
    if (itemIndex >= 0) {
      cart[itemIndex].quantity += 1
      cartItem = { ...cart[itemIndex], quantity: 1 }
    } else {
      cartItem = {
        ...dish,
        id: cartItemId,recipeId:recipe?.id||"",recipeName:recipe?.name||"",
        dishId: dish.id,
        spiceId: selectedSpice.id,
        spiceLabel: selectedSpice.label,
        avoidIds,
        avoidLabels,
        remark,
        preferenceText: buildPreferenceText(selectedSpice.label, avoidLabels),
        quantity: 1
      }
      cart.push(cartItem)
    }

    if(this.adding)return
    this.adding=true
    ensureCouple()
      .then(() => addCloudCartItem(cartItem))
      .then((cloudCart) => {
        platform.setStorageSync(app.globalData.cartKey, cloudCart)
        app.updateCartBadge()
        this.closeDishConfig()
        platform.showToast({title:'已加入购物车'})
      })
      .catch((error) => {
        platform.showToast({title:error.message || '加购失败'})
      }).finally(()=>{this.adding=false})
  }
})
