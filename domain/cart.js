export function createHandler(db, config, adapters) {
  const COUPLES_COLLECTION = 'couples'
  const CART_COLLECTION = 'cart_items'
  const INVITE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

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

  function list(value, maxLength = 10) {
    return Array.isArray(value)
      ? value.map((item) => text(item, 30)).filter(Boolean).slice(0, maxLength)
      : []
  }

  function normalizeItem(item = {}) {
    const quantity = Number(item.quantity)
    return {
      id: text(item.id, 100),
      dishId: text(item.dishId || item.id, 60),
      name: text(item.name, 40),
      description: text(item.description, 80),
      tastes: list(item.tastes, 4),
      categoryId: text(item.categoryId, 30),
      category: text(item.category, 30),
      image: text(item.image, 200),
      recipeId:text(item.recipeId,60),recipeName:text(item.recipeName,60),
      spiceId: text(item.spiceId || 'default', 20),
      spiceLabel: text(item.spiceLabel || '默认', 20),
      avoidIds: list(item.avoidIds),
      avoidLabels: list(item.avoidLabels),
      remark: text(item.remark, 120),
      preferenceText: text(item.preferenceText, 100),
      quantity: Number.isFinite(quantity) ? Math.max(1, Math.min(99, quantity)) : 1
    }
  }

  function normalizeItems(items) {
    return (Array.isArray(items) ? items : []).slice(0, 100).map(normalizeItem)
  }

  async function findCart(coupleId) {
    const result = await db.collection(CART_COLLECTION).where({ coupleId }).limit(1).get()
    return result.data[0] || null
  }

  async function saveCart(coupleId, items) {
    const normalizedItems = normalizeItems(items)
    return db.runTransaction(async (transaction) => {
      const result = await transaction.collection(CART_COLLECTION).where({ coupleId }).limit(1).get()
      const existing = result.data[0]
      if (existing) {
        await transaction.collection(CART_COLLECTION).doc(existing._id).update({
          data: { items: normalizedItems, updatedAt: db.serverDate() }
        })
      } else {
        await transaction.collection(CART_COLLECTION).add({
          data: { coupleId, items: normalizedItems, createdAt: db.serverDate(), updatedAt: db.serverDate() }
        })
      }
      return normalizedItems
    })
  }

  async function mutateCart(coupleId, mutator) {
    return db.runTransaction(async (transaction) => {
      const result = await transaction.collection(CART_COLLECTION).where({ coupleId }).limit(1).get()
      const existing = result.data[0]
      const currentItems = existing ? normalizeItems(existing.items) : []
      const nextItems = normalizeItems(mutator(currentItems.map((item) => ({ ...item }))))
      if (existing) {
        await transaction.collection(CART_COLLECTION).doc(existing._id).update({
          data: { items: nextItems, updatedAt: db.serverDate() }
        })
      } else {
        await transaction.collection(CART_COLLECTION).add({
          data: { coupleId, items: nextItems, createdAt: db.serverDate(), updatedAt: db.serverDate() }
        })
      }
      return nextItems
    })
  }

  async function addCartItem(coupleId, item) {
    const nextItem = normalizeItem(item)
    if (!nextItem.id || !nextItem.name) throw new Error('菜品内容不完整')
    return mutateCart(coupleId, (items) => {
      const itemIndex = items.findIndex((candidate) => candidate.id === nextItem.id)
      if (itemIndex >= 0) items[itemIndex].quantity = Math.min(99, items[itemIndex].quantity + nextItem.quantity)
      else items.push(nextItem)
      return items
    })
  }

  async function removeCartItems(coupleId, itemIds) {
    const ids = Array.isArray(itemIds) ? itemIds.map((item) => text(item, 100)).filter(Boolean) : []
    if (ids.length === 0) {
      const existing = await findCart(coupleId)
      return existing ? normalizeItems(existing.items) : []
    }
    return mutateCart(coupleId, (items) => items.filter((item) => !ids.includes(item.id)))
  }

  async function changeCartQuantity(coupleId, itemId, rawDelta) {
    const id = text(itemId, 100)
    const delta = Math.max(-10, Math.min(10, Number(rawDelta) || 0))
    if (!id || delta === 0) throw new Error('购物车数量修改无效')
    return mutateCart(coupleId, (items) => {
      const itemIndex = items.findIndex((item) => item.id === id)
      if (itemIndex < 0) return items
      const quantity = items[itemIndex].quantity + delta
      if (quantity <= 0) items.splice(itemIndex, 1)
      else items[itemIndex].quantity = Math.min(99, quantity)
      return items
    })
  }

  async function syncDish(coupleId, dish) {
    const normalizedDish = normalizeItem({ ...dish, quantity: 1 })
    if (!normalizedDish.dishId) throw new Error('菜品内容不完整')
    return mutateCart(coupleId, (items) => items.map((item) => {
      if (item.dishId !== normalizedDish.dishId) return item
      return {
        ...item,
        name: normalizedDish.name,
        description: normalizedDish.description,
        tastes: normalizedDish.tastes,
        categoryId: normalizedDish.categoryId,
        category: normalizedDish.category,
        image: normalizedDish.image
      }
    }))
  }

  async function removeDish(coupleId, dishId) {
    const id = text(dishId, 60)
    return mutateCart(coupleId, (items) => items.filter((item) => item.dishId !== id))
  }

  return async function handle(event, userId) {
    const OPENID = userId

    try {
      const couple = await ensureCouple(OPENID)
      switch (event.action) {
        case 'get': {
          const cart = await findCart(couple._id)
          return { ok: true, data: cart ? cart.items : null }
        }
        case 'migrate': {
          const cart = await findCart(couple._id)
          return { ok: true, data: cart ? cart.items : await saveCart(couple._id, event.items) }
        }
        case 'save':
          return { ok: true, data: await saveCart(couple._id, event.items) }
        case 'add':
          return { ok: true, data: await addCartItem(couple._id, event.item) }
        case 'remove':
          return { ok: true, data: await removeCartItems(couple._id, event.itemIds) }
        case 'changeQuantity':
          return { ok: true, data: await changeCartQuantity(couple._id, event.itemId, event.delta) }
        case 'syncDish':
          return { ok: true, data: await syncDish(couple._id, event.dish) }
        case 'removeDish':
          return { ok: true, data: await removeDish(couple._id, event.dishId) }
        default:
          return { ok: false, message: '不支持的购物车操作' }
      }
    } catch (error) {
      console.error('购物车云函数执行失败', error)
      return { ok: false, message: error.message || '购物车服务暂时不可用' }
    }
  }
}
