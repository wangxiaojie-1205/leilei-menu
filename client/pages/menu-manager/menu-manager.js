const app = platform.app
import {
  getCategories,
  saveCategories,
  buildDishes
} from '../../data/menu.js'
import { ensureCouple } from '../../services/cloud-couple.js'
import {
  syncAndGetMenu,
  saveCloudMenu,
  checkCloudDishImage,
  markMenuPendingSync
} from '../../services/cloud-menu.js'
import {
  syncCloudCartDish,
  removeCloudCartDish,
  markCartPendingSync
} from '../../services/cloud-cart.js'

const IMAGE_OPTIONS = [
  { label: '肉类图片 1', value: '/images/dishes/meat-1.png' },
  { label: '肉类图片 2', value: '/images/dishes/meat-2.png' },
  { label: '海鲜图片 1', value: '/images/dishes/seafood-1.png' },
  { label: '海鲜图片 2', value: '/images/dishes/seafood-2.png' },
  { label: '蔬菜图片 1', value: '/images/dishes/veggie-1.png' },
  { label: '蔬菜图片 2', value: '/images/dishes/veggie-2.png' },
  { label: '主食图片 1', value: '/images/dishes/staple-1.png' },
  { label: '主食图片 2', value: '/images/dishes/staple-2.png' },
  { label: '汤类图片 1', value: '/images/dishes/soup-1.png' },
  { label: '汤类图片 2', value: '/images/dishes/soup-2.png' },
  { label: '麻婆豆腐', value: '/images/dishes/mapo-tofu.jpg' },
  { label: '糖醋排骨', value: '/images/dishes/sweet-sour-ribs.jpg' },
  { label: '鱼香肉丝', value: '/images/dishes/fish-flavored-pork.jpg' },
  { label: '芹菜炒豆干', value: '/images/dishes/celery-tofu.jpg' }
]
const CATEGORY_SORT_ROW_RPX = 88
const DISH_SORT_ROW_RPX = 116

function getRpxScale() {
  try {
    const info = platform.getWindowInfo ? platform.getWindowInfo() : platform.getSystemInfoSync()
    return Number(info.windowWidth || 375) / 750
  } catch (error) {
    return 0.5
  }
}

function moveItem(items, fromIndex, toIndex) {
  const nextItems = items.slice()
  const moved = nextItems.splice(fromIndex, 1)[0]
  nextItems.splice(toIndex, 0, moved)
  return nextItems
}

function emptyForm(categoryId, image) {
  return {
    id: '',
    name: '',
    description: '',
    tasteText: '',
    categoryId,
    image
  }
}

function isCloudImage(image) {
  return typeof image === 'string' && image.indexOf('/dish-images/') === 0
}

function getImageExtension(filePath) {
  const matched = String(filePath || '').match(/\.([a-zA-Z0-9]+)(?:\?|$)/)
  const extension = matched ? matched[1].toLowerCase() : 'jpg'
  return ['jpg', 'jpeg', 'png', 'webp'].includes(extension) ? extension : 'jpg'
}

function createInitialState() {
  const categories = getCategories()
  const categoryOptions = categories.map((category) => ({
    id: category.id,
    title: category.title
  }))
  const visibleDishes = buildDishes(categories)
  const firstCategory = categoryOptions[0] || { id: 'meat', title: '肉' }

  return {
    categories,
    categoryOptions,
    visibleDishes,
    totalCount: visibleDishes.length,
    firstCategory
  }
}

const initialState = createInitialState()

export default ({
  data: {
    categories: initialState.categories,
    categoryOptions: initialState.categoryOptions,
    imageOptions: IMAGE_OPTIONS,
    activeFilter: 'all',
    visibleDishes: initialState.visibleDishes,
    totalCount: initialState.totalCount,
    menuReady: true,
    loadError: '',
    editorVisible: false,
    editorMode: 'add',
    editorTitle: '新增菜品',
    form: emptyForm(initialState.firstCategory.id, IMAGE_OPTIONS[0].value),
    formCategoryIndex: 0,
    formImageIndex: 0,
    selectedCategoryTitle: initialState.firstCategory.title,
    selectedImageLabel: IMAGE_OPTIONS[0].label,
    imageUploading: false,
    sortVisible: false,
    sortMode: 'categories',
    sortCategoryId: initialState.firstCategory.id,
    sortCategories: [],
    sortDishes: [],
    categorySortAreaHeight: CATEGORY_SORT_ROW_RPX,
    dishSortAreaHeight: DISH_SORT_ROW_RPX,
    sortDirty: false
  },

  onLoad() {
    this.loadMenu()
  },

  onShow() {
    this.loadMenu()
    app.updateCartBadge()
    ensureCouple()
      .then(() => syncAndGetMenu(getCategories()))
      .then((cloudMenu) => {
        if(this.data.editorVisible || this.data.sortVisible || this.menuSaveBusy)return
        saveCategories(cloudMenu)
        this.loadMenu(cloudMenu)
      })
      .catch((error) => {
        console.error('菜品管理云同步失败，继续使用本地菜单', error)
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
    if (this.menuRefreshBusy || this.menuSaveBusy || this.data.editorVisible || this.data.sortVisible || this.data.imageUploading) return
    this.menuRefreshBusy = true
    ensureCouple()
      .then(() => syncAndGetMenu(getCategories()))
      .then((cloudMenu) => {
        if(this.data.editorVisible || this.data.sortVisible || this.menuSaveBusy)return
        saveCategories(cloudMenu)
        this.loadMenu(cloudMenu)
      })
      .catch((error) => console.error('共享菜单自动刷新失败', error))
      .then(() => {
        this.menuRefreshBusy = false
      })
  },

  async persistMenu(change, successTitle, cleanupImages = [], afterSave) {
    if(this.menuSaveBusy)return
    this.menuSaveBusy=true
    try {
      await ensureCouple()
      const saved=await saveCloudMenu(change)
      saveCategories(saved)
      this.loadMenu(saved)
      afterSave?.()
      this.deleteCloudImages(cleanupImages)
      platform.showToast({title:successTitle,icon:'success'})
    } catch(error) {
      if(!error.latest){platform.showToast({title:error.message || '保存失败，请重试'});return}
      saveCategories(error.latest)
      this.loadMenu(error.latest)
      const group=error.latest.find(c=>c.dishes.some(d=>d.id===change.id))
      const latest=group?.dishes.find(d=>d.id===change.id)
      if(this.data.sortVisible){
        this.sortDraft=JSON.parse(JSON.stringify(error.latest))
        this.setData({sortDirty:false})
        this.refreshSortState(this.sortDraft,this.data.sortCategoryId)
      }
      const detail=latest ? [group.title,latest.name,latest.description,...latest.tastes,latest.image].filter(Boolean).join(' · ') : ''
      platform.showModal({title:'菜单已变化',content: change.kind==='sort'?'已显示最新顺序，请重新调整。':
        latest?'搭档保存的内容：'+detail+'。请核对后决定是否再次保存。':'该菜已删除。你填写的内容仍保留，可以关闭编辑器。',
        showCancel:false, success:()=>{if(change.kind==='edit' && latest){this.editBefore=latest;this.editFrom=group.id}}})
    } finally {this.menuSaveBusy=false}
  },

  loadMenu(categories) {
    try {
      if(!Array.isArray(categories))categories=getCategories()
      const categoryOptions = categories.map((category) => ({
        id: category.id,
        title: category.title
      }))
      const activeFilter = this.data.activeFilter === 'all' || categoryOptions.some((item) => item.id === this.data.activeFilter)
        ? this.data.activeFilter
        : 'all'
      const allDishes = buildDishes(categories)
      const visibleDishes = activeFilter === 'all'
        ? allDishes
        : allDishes.filter((dish) => dish.categoryId === activeFilter)
      this.setData({
        categories,
        categoryOptions,
        activeFilter,
        visibleDishes,
        totalCount: allDishes.length,
        menuReady: true,
        loadError: ''
      })
    } catch (error) {
      console.error('加载菜单失败', error)
      this.setData({
        menuReady: false,
        loadError: '菜单加载失败，请返回后重新进入'
      })
    }
  },

  refreshList() {
    const allDishes = buildDishes(this.data.categories)
    const visibleDishes = this.data.activeFilter === 'all'
      ? allDishes
      : allDishes.filter((dish) => dish.categoryId === this.data.activeFilter)
    this.setData({ visibleDishes, totalCount: allDishes.length })
  },

  chooseFilter(event) {
    this.setData({ activeFilter: event.currentTarget.dataset.id }, () => this.refreshList())
  },

  openSort() {
    if(this.menuSaveBusy)return
    const categories = this.data.categories
    this.sortDraft=JSON.parse(JSON.stringify(categories))
    const preferredCategoryId = this.data.activeFilter !== 'all' ? this.data.activeFilter : this.data.sortCategoryId
    const sortCategoryId = categories.some((category) => category.id === preferredCategoryId)
      ? preferredCategoryId
      : (categories[0] ? categories[0].id : '')
    this.setData({
      sortVisible: true,
      sortMode: 'categories',
      sortCategoryId,
      sortDirty: false
    })
    this.refreshSortState(categories, sortCategoryId)
  },

  chooseSortMode(event) {
    this.setData({ sortMode: event.currentTarget.dataset.mode })
  },

  chooseSortCategory(event) {
    const sortCategoryId = event.currentTarget.dataset.id
    this.setData({ sortCategoryId })
    this.refreshSortState(this.sortDraft, sortCategoryId)
  },

  refreshSortState(categories, preferredCategoryId) {
    const sourceCategories = Array.isArray(categories) ? categories : []
    const sortCategoryId = sourceCategories.some((category) => category.id === preferredCategoryId)
      ? preferredCategoryId
      : (sourceCategories[0] ? sourceCategories[0].id : '')
    const scale = getRpxScale()
    const category = sourceCategories.find((item) => item.id === sortCategoryId)
    const sortCategories = sourceCategories.map((item, index) => ({
      id: item.id,
      title: item.title,
      icon: item.icon,
      dishCount: (item.dishes || []).length,
      sortY: Math.round(index * CATEGORY_SORT_ROW_RPX * scale)
    }))
    const sortDishes = (category && Array.isArray(category.dishes) ? category.dishes : []).map((dish, index) => ({
      id: dish.id,
      name: dish.name,
      image: dish.image,
      sortY: Math.round(index * DISH_SORT_ROW_RPX * scale)
    }))
    this.setData({
      sortCategoryId,
      sortCategories,
      sortDishes,
      categorySortAreaHeight: Math.max(1, sortCategories.length) * CATEGORY_SORT_ROW_RPX,
      dishSortAreaHeight: Math.max(1, sortDishes.length) * DISH_SORT_ROW_RPX
    })
  },

  startSortMove(event) {
    this.sortMovingType = event.currentTarget.dataset.type
    this.sortMovingId = event.currentTarget.dataset.id
    this.sortStartIndex = Number(event.currentTarget.dataset.index)
    this.sortTargetIndex = this.sortStartIndex
  },

  trackSortMove(event) {
    if (event.detail.source !== 'touch') return
    const type = event.currentTarget.dataset.type
    const id = event.currentTarget.dataset.id
    if (type !== this.sortMovingType || id !== this.sortMovingId) return
    const rowRpx = type === 'category' ? CATEGORY_SORT_ROW_RPX : DISH_SORT_ROW_RPX
    const items = type === 'category' ? this.data.sortCategories : this.data.sortDishes
    const rowPx = rowRpx * getRpxScale()
    this.sortTargetIndex = Math.max(0, Math.min(items.length - 1, Math.round(Number(event.detail.y || 0) / rowPx)))
  },

  finishSortMove() {
    const type = this.sortMovingType
    const fromIndex = this.sortStartIndex
    const toIndex = this.sortTargetIndex
    this.sortMovingType = ''
    this.sortMovingId = ''
    if (!type || fromIndex === toIndex || fromIndex < 0 || toIndex < 0) {
      this.refreshSortState(this.sortDraft, this.data.sortCategoryId)
      return
    }

    let categories = this.sortDraft
    if (type === 'category') {
      categories = moveItem(categories, fromIndex, toIndex)
    } else {
      const category = categories.find((item) => item.id === this.data.sortCategoryId)
      if (!category || !category.dishes[fromIndex]) return
      category.dishes = moveItem(category.dishes, fromIndex, toIndex)
    }
    this.sortDraft = categories
    this.setData({ sortDirty: true })
    this.refreshSortState(categories, this.data.sortCategoryId)
  },

  closeSort() {
    if(this.menuSaveBusy)return
    const groups=[]
    const compare=(category,left,right)=>{
      const before=left.map(x=>x.id),after=right.map(x=>x.id)
      if(JSON.stringify(before)!==JSON.stringify(after))groups.push({category,before,after})
    }
    compare(null,this.data.categories,this.sortDraft)
    for(const c of this.data.categories)compare(c.id,c.dishes,this.sortDraft.find(d=>d.id===c.id).dishes)
    const close=()=>this.setData({sortVisible:false,sortDirty:false})
    if(groups.length)this.persistMenu({kind:'sort',groups},'顺序已更新',[],close)
    else close()
  },

  openAdd() {
    if(this.menuSaveBusy)return
    if (this.data.categoryOptions.length === 0) {
      this.loadMenu()
      platform.showToast({ title: '菜单加载中，请稍后再试', icon: 'none' })
      return
    }

    const categoryIndex = Math.max(
      0,
      this.data.categoryOptions.findIndex((category) => category.id === this.data.activeFilter)
    )
    const categoryId = this.data.categoryOptions[categoryIndex].id
    this.setData({
      editorVisible: true,
      editorMode: 'add',
      editorTitle: '新增菜品',
      formCategoryIndex: categoryIndex,
      formImageIndex: 0,
      selectedCategoryTitle: this.data.categoryOptions[categoryIndex].title,
      selectedImageLabel: IMAGE_OPTIONS[0].label,
      imageUploading: false,
      form: emptyForm(categoryId, IMAGE_OPTIONS[0].value)
    })
  },

  openEdit(event) {
    if(this.menuSaveBusy)return
    const id = event.currentTarget.dataset.id
    const dish = buildDishes(this.data.categories).find((item) => item.id === id)
    if (!dish) return

    const categoryIndex = this.data.categoryOptions.findIndex((category) => category.id === dish.categoryId)
    this.editFrom=dish.categoryId
    this.editBefore=this.data.categories[categoryIndex].dishes.find(d=>d.id===id)
    const imageIndex = IMAGE_OPTIONS.findIndex((option) => option.value === dish.image)
    this.setData({
      editorVisible: true,
      editorMode: 'edit',
      editorTitle: '编辑菜品',
      formCategoryIndex: categoryIndex,
      formImageIndex: Math.max(0, imageIndex),
      selectedCategoryTitle: this.data.categoryOptions[categoryIndex].title,
      selectedImageLabel: imageIndex >= 0 ? IMAGE_OPTIONS[imageIndex].label : '相册图片',
      imageUploading: false,
      form: {
        id: dish.id,
        name: dish.name,
        description: dish.description || '',
        tasteText: dish.tastes.join('、'),
        categoryId: dish.categoryId,
        image: dish.image
      }
    })
  },

  closeEditor() {
    if(this.menuSaveBusy)return
    if (this.data.imageUploading) {
      platform.showToast({ title: '图片上传中，请稍候', icon: 'none' })
      return
    }
    this.setData({ editorVisible: false })
  },

  stopPropagation() {},

  updateField(event) {
    const field = event.currentTarget.dataset.field
    this.setData({ [`form.${field}`]: event.detail.value })
  },

  changeCategory(event) {
    const formCategoryIndex = Number(event.detail.value)
    this.setData({
      formCategoryIndex,
      selectedCategoryTitle: this.data.categoryOptions[formCategoryIndex].title,
      'form.categoryId': this.data.categoryOptions[formCategoryIndex].id
    })
  },

  changeImage(event) {
    const formImageIndex = Number(event.detail.value)
    this.setData({
      formImageIndex,
      selectedImageLabel: IMAGE_OPTIONS[formImageIndex].label,
      'form.image': IMAGE_OPTIONS[formImageIndex].value
    })
  },

  chooseDishImage() {
    if (this.data.imageUploading) return
    app.globalData.suppressEntryPromptUntil = Date.now() + 10 * 60 * 1000

    const handleResult = (result) => {
      app.globalData.suppressEntryPromptUntil = Date.now() + 1500
      const file = result.tempFiles && result.tempFiles[0]
      const filePath = file && (file.tempFilePath || file.path)
      const fileSize = Number(file && file.size) || 0
      if (!filePath) return
      if (fileSize > 10 * 1024 * 1024) {
        platform.showToast({ title: '图片不能超过 10MB', icon: 'none' })
        return
      }
      this.uploadDishImage(filePath, fileSize)
    }
    const handleFail = (error) => {
      app.globalData.suppressEntryPromptUntil = Date.now() + 1500
      if (error && error.errMsg && error.errMsg.indexOf('cancel') >= 0) return
      platform.showToast({ title: '选择图片失败，请重试', icon: 'none' })
    }

    if (platform.chooseMedia) {
      platform.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sourceType: ['album'],
        sizeType: ['compressed'],
        success: handleResult,
        fail: handleFail
      })
    } else {
      platform.chooseImage({
        count: 1,
        sourceType: ['album'],
        sizeType: ['compressed'],
        success: handleResult,
        fail: handleFail
      })
    }
  },

  uploadDishImage(filePath, fileSize) {
    if (!platform.cloud || !platform.cloud.uploadFile) {
      platform.showToast({ title: '请先连接服务', icon: 'none' })
      return
    }

    this.setData({ imageUploading: true })
    platform.showLoading({ title: '上传图片中', mask: true })
    const compressImage = () => new Promise((resolve) => {
      const sourceExtension = getImageExtension(filePath)
      if (!platform.compressImage || (fileSize > 0 && fileSize <= 800 * 1024 && sourceExtension !== 'webp')) {
        resolve(filePath)
        return
      }
      platform.compressImage({
        src: filePath,
        quality: 68,
        compressedWidth: 1280,
        compressedHeight: 1280,
        success: (result) => resolve(result.tempFilePath || filePath),
        fail: () => resolve(filePath)
      })
    })
    const getFileSize = (path) => new Promise((resolve) => {
      if (!platform.getFileInfo) {
        resolve(fileSize)
        return
      }
      platform.getFileInfo({
        filePath: path,
        success: (result) => resolve(Number(result.size) || 0),
        fail: () => resolve(fileSize)
      })
    })
    let uploadedFileID = ''
    compressImage()
      .then((compressedPath) => getFileSize(compressedPath).then((size) => {
        if (size > 1024 * 1024) throw new Error('图片压缩后仍超过 1MB，请换一张图片')
        const extension = getImageExtension(compressedPath)
        const cloudPath = `dish-images/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`
        return platform.cloud.uploadFile({ cloudPath, filePath: compressedPath })
      }))
      .then((result) => {
        uploadedFileID = result.fileID
        return checkCloudDishImage(result.fileID)
      })
      .then((result) => {
        this.setData({
          'form.image': result.fileID || uploadedFileID,
          selectedImageLabel: '相册图片'
        })
        platform.showToast({ title: '图片审核通过', icon: 'success' })
      })
      .catch((error) => {
        console.error('菜品图片上传失败', error)
        if (uploadedFileID && platform.cloud.deleteFile) platform.cloud.deleteFile({ fileList: [uploadedFileID] }).catch(() => {})
        platform.showToast({ title: error.message || '图片上传失败，请重试', icon: 'none' })
      })
      .then(() => {
        platform.hideLoading()
        this.setData({ imageUploading: false })
      })
  },

  saveDish() {
    if (this.data.imageUploading) {
      platform.showToast({ title: '图片上传中，请稍候', icon: 'none' })
      return
    }
    const form = this.data.form
    const editorMode = this.data.editorMode
    const previousDish = editorMode === 'edit'
      ? buildDishes(this.data.categories).find((item) => item.id === form.id)
      : null
    const name = form.name.trim()
    const description = (form.description || '').trim()
    const tastes = form.tasteText
      .split(/[、,，\s]+/)
      .map((taste) => taste.trim())
      .filter(Boolean)
      .slice(0, 2)

    if (!name) {
      platform.showToast({ title: '请输入菜品名称', icon: 'none' })
      return
    }
    if (tastes.length === 0) {
      platform.showToast({ title: '请填写口感标签', icon: 'none' })
      return
    }

    const dish = {
      id: form.id || crypto.randomUUID(),
      name,
      description,
      tastes,
      image: form.image
    }

    const cleanup=previousDish && previousDish.image!==dish.image ? [previousDish.image] : []
    this.persistMenu({kind:editorMode,id:dish.id,dish,to:form.categoryId,from:this.editFrom,before:this.editBefore},
      editorMode==='add'?'添加成功':'修改成功',cleanup,()=>{
        this.syncCart(dish,form.id)
        this.setData({editorVisible:false})
      })
  },

  deleteDish(event) {
    const id = event.currentTarget.dataset.id
    const dish = buildDishes(this.data.categories).find((item) => item.id === id)
    if (!dish) return

    const before=this.data.categories.find(c=>c.id===dish.categoryId).dishes.find(d=>d.id===id)
    platform.showModal({
      title: '删除菜品',
      content: `确定删除“${dish.name}”吗？`,
      confirmText: '删除',
      confirmColor: '#e65f4f',
      success: (result) => {
        if (!result.confirm) return
        this.persistMenu({kind:'delete',id,from:dish.categoryId,before},'已删除',[dish.image],()=>this.removeFromCart(id))
      }
    })
  },

  syncCart(dish, id) {
    const cart = platform.getStorageSync(app.globalData.cartKey) || []
    const category = this.data.categoryOptions.find((item) => item.id === this.data.form.categoryId)
    const nextCart = cart.map((item) => {
      const dishId = item.dishId || item.id
      if (dishId !== id) return item
      return {
        ...item,
        ...dish,
        id: item.id,
        dishId: dish.id,
        category: category ? category.title : item.category
      }
    })
    platform.setStorageSync(app.globalData.cartKey, nextCart)
    app.updateCartBadge()
    ensureCouple()
      .then(() => syncCloudCartDish({
        ...dish,
        categoryId: this.data.form.categoryId,
        category: category ? category.title : ''
      }))
      .catch((error) => {
        console.error('购物车菜品信息云同步失败', error)
        markCartPendingSync()
      })
  },

  removeFromCart(id) {
    const cart = platform.getStorageSync(app.globalData.cartKey) || []
    const nextCart = cart.filter((item) => (item.dishId || item.id) !== id)
    platform.setStorageSync(app.globalData.cartKey, nextCart)
    ensureCouple()
      .then(() => removeCloudCartDish(id))
      .catch((error) => {
        console.error('购物车删除菜品云同步失败', error)
        markCartPendingSync()
      })
  },

  deleteCloudImages(images) {
    const fileList = [...new Set((Array.isArray(images) ? images : []).filter(isCloudImage))]
    if (fileList.length === 0 || !platform.cloud || !platform.cloud.deleteFile) return
    platform.cloud.deleteFile({ fileList }).catch((error) => {
      console.warn('旧菜品图片清理失败', error)
    })
  }
})
