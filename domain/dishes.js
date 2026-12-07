export function createHandler(db, config, adapters) {
  const COUPLES_COLLECTION = 'couples'
  const DISHES_COLLECTION = 'dishes'
  const AUDITS_COLLECTION = 'image_audits'
  const INVITE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const MAX_SECURITY_IMAGE_SIZE = 1024 * 1024

  function text(value, maxLength = 100) {
    return String(value || '').trim().slice(0, maxLength)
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
      const result = await db.collection(COUPLES_COLLECTION).where({ inviteCode }).limit(1).get()
      if (result.data.length === 0) return inviteCode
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
    return { _id: result._id, inviteCode, ownerOpenid: openid, partnerOpenid: '' }
  }

  async function resolveMenuCoupleId(couple) {
    const menuSourceCoupleId = text(couple.menuSourceCoupleId, 100)
    if (!menuSourceCoupleId || menuSourceCoupleId === couple._id) return couple._id
    try {
      const sourceResult = await db.collection(COUPLES_COLLECTION).doc(menuSourceCoupleId).get()
      if (sourceResult.data && sourceResult.data._id) return menuSourceCoupleId
    } catch (error) {
      console.error('共享菜单源读取失败', error)
    }
    throw new Error('共享菜单源不存在，请联系管理员重新绑定')
  }

  function normalizeDish(dish = {}) {
    return {
      id: text(dish.id, 60),
      name: text(dish.name, 40),
      description: text(dish.description, 80),
      tastes: Array.isArray(dish.tastes)
        ? dish.tastes.map((taste) => text(taste, 20)).filter(Boolean).slice(0, 4)
        : [],
      image: text(dish.image, 200)
    }
  }

  function normalizeCategories(categories) {
    return (Array.isArray(categories) ? categories : []).slice(0, 10).map((category) => ({
      id: text(category.id, 30),
      title: text(category.title, 30),
      icon: text(category.icon, 10),
      dishes: (Array.isArray(category.dishes) ? category.dishes : []).slice(0, 100).map(normalizeDish)
    })).filter((category) => category.id && category.title)
  }

  function isCloudImage(image) {
    return typeof image === 'string' && image.indexOf('/dish-images/') === 0
  }

  function imageContentType(fileID) {
    const extension = String(fileID).split('.').pop().toLowerCase()
    if (extension === 'png') return 'image/png'
    if (extension === 'gif') return 'image/gif'
    return 'image/jpeg'
  }

  function cloudImages(categories) {
    const images = []
    for (const category of categories) {
      for (const dish of category.dishes || []) {
        if (isCloudImage(dish.image)) images.push(dish.image)
      }
    }
    return [...new Set(images)]
  }

  async function getApprovedImages(coupleId) {
    const approved = new Set()
    let offset = 0
    while (true) {
      const result = await db.collection(AUDITS_COLLECTION)
        .where({ coupleId })
        .skip(offset)
        .limit(100)
        .get()
      result.data.filter((audit) => audit.status === 'pass').forEach((audit) => approved.add(audit.fileID))
      if (result.data.length < 100) return approved
      offset += 100
    }
  }

  async function checkImage(coupleId, openid, rawFileID) {
    const fileID = text(rawFileID, 300)
    if (!isCloudImage(fileID) || fileID.indexOf('/dish-images/') < 0) {
      throw new Error('图片文件来源不正确')
    }
    const existing = await db.collection(AUDITS_COLLECTION)
      .where({ fileID })
      .limit(10)
      .get()
    if (existing.data.some((audit) => audit.coupleId === coupleId && audit.status === 'pass')) {
      return { fileID, passed: true }
    }

    try {
      await adapters.reviewImage(fileID, openid)
      await db.collection(AUDITS_COLLECTION).add({
        data: {
          coupleId,
          fileID,
          status: 'pass',
          checkedBy: openid,
          createdAt: db.serverDate()
        }
      })
      return { fileID, passed: true }
    } catch (error) {
      if (error.message === '图片压缩后需小于 1MB') throw error
      if (Number(error.errCode) === 87014) throw new Error('图片内容未通过安全检测')
      console.error('微信图片安全检测失败', error)
      throw new Error(error.message || '图片检查失败')
    }
  }

  async function findMenu(coupleId) {
    const result = await db.collection(DISHES_COLLECTION).where({ coupleId }).limit(1).get()
    return result.data[0] || null
  }

  // The API serializes kitchen requests through the SQLite commit.
  async function changeMenu(coupleId, change) {
    const menu = await findMenu(coupleId)
    if (!menu) throw Error('请刷新菜单后重试')
    const categories = menu.categories
    const conflict = () => ({ok:false, message:'菜单已被搭档修改，请重新核对', latest:menu.categories})
    // Work on a copy so a rejected multi-list reorder returns the original menu.
    const draft = structuredClone(categories)
    if (change.kind === 'sort') {
      for (const group of change.groups) {
        const category = draft.find(c => c.id === group.category)
        const list = group.category === null ? draft : category?.dishes
        if (!list || JSON.stringify(list.map(x => x.id)) !== JSON.stringify(group.before)) return conflict()
        const byId = new Map(list.map(x => [x.id,x]))
        if (group.after.length !== list.length || new Set(group.after).size !== list.length ||
            !group.after.every(id => byId.has(id))) throw Error('排序项目无效')
        list.splice(0,list.length,...group.after.map(id => byId.get(id)))
      }
    } else {
      const id = change.id
      if (!id || text(id,60) !== id) throw Error('菜品编号无效')
      const source = draft.find(c => c.dishes.some(d => d.id === id))
      const position = source?.dishes.findIndex(d => d.id === id)
      if (change.kind === 'add') {
        if (source) return conflict()
      } else {
        if (!source || source.id !== change.from || !change.before ||
            JSON.stringify(normalizeDish(source.dishes[position])) !== JSON.stringify(normalizeDish(change.before))) return conflict()
      }
      if (change.kind === 'delete') source.dishes.splice(position,1)
      else {
        if (!['add','edit'].includes(change.kind) || change.dish?.id !== id) throw Error('菜品操作无效')
        const dest = draft.find(c => c.id === change.to)
        if (!dest) return conflict()
        const dish = normalizeDish(change.dish)
        if (!dish.name) throw Error('请输入菜品名称')
        if (dest === source) dest.dishes[position] = {...dest.dishes[position],...dish}
        else {
          if (dest.dishes.length >= 100) throw Error('该分类最多容纳 100 道菜')
          const previous = source ? source.dishes.splice(position,1)[0] : {}
          dest.dishes.push({...previous,...dish})
        }
      }
    }
    return {ok:true,data:await saveMenu(coupleId,draft,true)}
  }

  async function saveMenu(coupleId, categories, merged = false) {
    const normalizedCategories = merged ? categories : normalizeCategories(categories)
    if (normalizedCategories.length === 0) throw new Error('菜单内容不能为空')

    const existing = await findMenu(coupleId)
    const existingImages = new Set(cloudImages(existing ? existing.categories || [] : []))
    const newImages = cloudImages(normalizedCategories).filter((image) => !existingImages.has(image))
    if (newImages.length > 0) {
      const approvedImages = await getApprovedImages(coupleId)
      if (newImages.some((image) => !approvedImages.has(image))) {
        throw new Error('存在未通过安全检测的菜品图片')
      }
    }
    if (existing) {
      await db.collection(DISHES_COLLECTION).doc(existing._id).update({
        data: { categories: normalizedCategories, updatedAt: db.serverDate() }
      })
    } else {
      await db.collection(DISHES_COLLECTION).add({
        data: {
          coupleId,
          categories: normalizedCategories,
          createdAt: db.serverDate(),
          updatedAt: db.serverDate()
        }
      })
    }
    return normalizedCategories
  }

  return async function handle(event, userId) {
    const OPENID = userId

    try {
      const couple = await ensureCouple(OPENID)
      const menuCoupleId = await resolveMenuCoupleId(couple)
      switch (event.action) {
        case 'get': {
          const menu = await findMenu(menuCoupleId)
          return { ok: true, data: menu ? menu.categories : null }
        }
        case 'migrate': {
          const menu = await findMenu(menuCoupleId)
          return {
            ok: true,
            data: menu ? menu.categories : await saveMenu(menuCoupleId, event.categories)
          }
        }
        case 'change': return await changeMenu(menuCoupleId,event.change)
        case 'save': return {ok:false,message:'请升级 App 后重新打开菜品管理，再保存菜单'}
        case 'checkImage':
          return { ok: true, data: await checkImage(menuCoupleId, OPENID, event.fileID) }
        default:
          return { ok: false, message: '不支持的菜单操作' }
      }
    } catch (error) {
      console.error('菜单云函数执行失败', error)
      return { ok: false, message: error.message || '菜单服务暂时不可用' }
    }
  }
}
