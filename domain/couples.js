export function createHandler(db, config, adapters) {
  const COLLECTION_NAME = 'couples'
  const INVITE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const ADMIN_OPENIDS = new Set(
    String(config.adminIds || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  )
  const SHARED_MENU_INVITE = text(config.sharedMenuInvite || '', 12).toUpperCase()

  function text(value, maxLength = 100) {
    return String(value || '').trim().slice(0, maxLength)
  }

  async function findCoupleByMember(openid) {
    const owned = await db.collection(COLLECTION_NAME).where({ ownerOpenid: openid }).limit(1).get()
    if (owned.data[0]) return owned.data[0]
    const joined = await db.collection(COLLECTION_NAME).where({ partnerOpenid: openid }).limit(1).get()
    return joined.data[0] || null
  }

  async function createInviteCode() {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      let inviteCode = ''
      for (let index = 0; index < 6; index += 1) {
        inviteCode += INVITE_CHARS[Math.floor((crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296) * INVITE_CHARS.length)]
      }
      const existing = await db.collection(COLLECTION_NAME).where({ inviteCode }).limit(1).get()
      if (existing.data.length === 0) return inviteCode
    }
    throw new Error('邀请码生成失败，请稍后重试')
  }

  function serializeCouple(couple, openid) {
    const role = couple.ownerOpenid === openid ? 'owner' : 'partner'
    const ownerNickname = text(couple.ownerNickname, 12) || '我'
    const partnerNickname = couple.partnerOpenid ? (text(couple.partnerNickname, 12) || '另一半') : ''
    const ownerKitchenRole = couple.ownerKitchenRole === 'diner' ? 'diner' : 'chef'
    const partnerKitchenRole = couple.partnerKitchenRole === 'chef' ? 'chef' : 'diner'
    const myKitchenRole = role === 'owner' ? ownerKitchenRole : partnerKitchenRole
    const menuSourceCoupleId = text(couple.menuSourceCoupleId, 100) || couple._id
    return {
      coupleId: couple._id,
      inviteCode: couple.inviteCode,
      spaceName: text(couple.spaceName, 20) || '我们的厨房',
      ownerNickname,
      partnerNickname,
      myNickname: role === 'owner' ? ownerNickname : partnerNickname,
      memberNames: partnerNickname ? `${ownerNickname} · ${partnerNickname}` : ownerNickname,
      ownerKitchenRole,
      partnerKitchenRole,
      myKitchenRole,
      myKitchenRoleLabel: myKitchenRole === 'chef' ? '我要做饭' : '我要吃饭',
      canManageOrders: myKitchenRole === 'chef',
      menuSourceCoupleId,
      menuShareEnabled: Boolean(couple.menuShareRole || menuSourceCoupleId !== couple._id),
      menuShareRole: text(couple.menuShareRole, 20),
      memberCount: couple.partnerOpenid ? 2 : 1,
      role
    }
  }

  async function ensureConfiguredMenuShare(couple, openid) {
    if (!SHARED_MENU_INVITE || !ADMIN_OPENIDS.has(openid)) return couple
    const currentSourceId = text(couple.menuSourceCoupleId, 100)
    if (currentSourceId && currentSourceId !== couple._id) {
      try {
        const currentSource = await db.collection(COLLECTION_NAME).doc(currentSourceId).get()
        if (currentSource.data && currentSource.data._id) return couple
      } catch (error) {
        console.warn('原共享菜单源不存在，尝试按邀请码重新绑定', error)
      }
    }

    const targetResult = await db.collection(COLLECTION_NAME)
      .where({ inviteCode: SHARED_MENU_INVITE })
      .limit(1)
      .get()
    const target = targetResult.data[0]
    if (!target) throw new Error(`没有找到邀请码 ${SHARED_MENU_INVITE} 对应的情侣空间`)
    if (target._id === couple._id) throw new Error('共享菜单目标不能是管理员自己的情侣空间')

    await db.runTransaction(async (transaction) => {
      const latestTargetResult = await transaction.collection(COLLECTION_NAME).doc(target._id).get()
      const latestTarget = latestTargetResult.data
      if (!latestTarget || latestTarget.inviteCode !== SHARED_MENU_INVITE) {
        throw new Error('目标情侣空间的邀请码已经变化，请重新配置')
      }
      await transaction.collection(COLLECTION_NAME).doc(target._id).update({
        data: {
          menuSourceCoupleId: target._id,
          menuShareRole: 'source',
          menuShareUpdatedAt: db.serverDate(),
          updatedAt: db.serverDate()
        }
      })
      await transaction.collection(COLLECTION_NAME).doc(couple._id).update({
        data: {
          menuSourceCoupleId: target._id,
          menuShareRole: 'member',
          menuShareUpdatedAt: db.serverDate(),
          updatedAt: db.serverDate()
        }
      })
    })
    couple.menuSourceCoupleId = target._id
    couple.menuShareRole = 'member'
    return couple
  }

  async function createCouple(openid) {
    const existing = await findCoupleByMember(openid)
    if (existing) return serializeCouple(existing, openid)
    const inviteCode = await createInviteCode()
    const result = await db.collection(COLLECTION_NAME).add({
      data: {
        inviteCode,
        ownerOpenid: openid,
        partnerOpenid: '',
        spaceName: '我们的厨房',
        ownerNickname: '我',
        partnerNickname: '',
        ownerKitchenRole: 'chef',
        partnerKitchenRole: 'diner',
        createdAt: db.serverDate(),
        updatedAt: db.serverDate()
      }
    })
    return serializeCouple({
      _id: result._id,
      inviteCode,
      ownerOpenid: openid,
      partnerOpenid: '',
      spaceName: '我们的厨房',
      ownerNickname: '我',
      partnerNickname: '',
      ownerKitchenRole: 'chef',
      partnerKitchenRole: 'diner'
    }, openid)
  }

  async function updateProfile(openid, event) {
    const couple = await findCoupleByMember(openid)
    if (!couple) throw new Error('没有找到当前情侣空间')
    const spaceName = text(event.spaceName, 20)
    const nickname = text(event.nickname, 12)
    if (!spaceName) throw new Error('请输入空间名称')
    if (!nickname) throw new Error('请输入你的昵称')
    const nicknameField = couple.ownerOpenid === openid ? 'ownerNickname' : 'partnerNickname'
    await db.collection(COLLECTION_NAME).doc(couple._id).update({
      data: { spaceName, [nicknameField]: nickname, updatedAt: db.serverDate() }
    })
    couple.spaceName = spaceName
    couple[nicknameField] = nickname
    return serializeCouple(couple, openid)
  }

  async function setKitchenRole(openid, rawKitchenRole) {
    const kitchenRole = rawKitchenRole === 'chef' ? 'chef' : (rawKitchenRole === 'diner' ? 'diner' : '')
    if (!kitchenRole) throw new Error('请选择本次进入方式')
    let couple = await findCoupleByMember(openid)
    if (!couple) {
      await createCouple(openid)
      couple = await findCoupleByMember(openid)
    }
    if (!couple) throw new Error('情侣空间初始化失败，请稍后重试')
    couple = await ensureConfiguredMenuShare(couple, openid)
    const kitchenRoleField = couple.ownerOpenid === openid ? 'ownerKitchenRole' : 'partnerKitchenRole'
    const partnerKitchenRoleField = kitchenRoleField === 'ownerKitchenRole' ? 'partnerKitchenRole' : 'ownerKitchenRole'
    const oppositeRole = kitchenRole === 'chef' ? 'diner' : 'chef'
    const roleUpdate = { [kitchenRoleField]: kitchenRole, updatedAt: db.serverDate() }
    if (couple.partnerOpenid) roleUpdate[partnerKitchenRoleField] = oppositeRole
    await db.collection(COLLECTION_NAME).doc(couple._id).update({
      data: roleUpdate
    })
    couple[kitchenRoleField] = kitchenRole
    if (couple.partnerOpenid) couple[partnerKitchenRoleField] = oppositeRole
    return serializeCouple(couple, openid)
  }

  async function regenerateInvite(openid) {
    const couple = await findCoupleByMember(openid)
    if (!couple) throw new Error('没有找到当前情侣空间')
    if (couple.ownerOpenid !== openid) throw new Error('只有空间创建者可以重新生成邀请码')
    const inviteCode = await createInviteCode()
    await db.collection(COLLECTION_NAME).doc(couple._id).update({
      data: { inviteCode, updatedAt: db.serverDate() }
    })
    couple.inviteCode = inviteCode
    return serializeCouple(couple, openid)
  }

  async function disconnectCouple(openid) {
    const couple = await findCoupleByMember(openid)
    if (!couple || !couple.partnerOpenid) throw new Error('当前还没有绑定另一半')
    const inviteCode = await createInviteCode()

    if (couple.ownerOpenid === openid) {
      await db.collection(COLLECTION_NAME).doc(couple._id).update({
        data: {
          inviteCode,
          partnerOpenid: '',
          partnerNickname: '',
          partnerKitchenRole: 'diner',
          updatedAt: db.serverDate()
        }
      })
      couple.inviteCode = inviteCode
      couple.partnerOpenid = ''
      couple.partnerNickname = ''
      couple.partnerKitchenRole = 'diner'
      return serializeCouple(couple, openid)
    }

    await db.runTransaction(async (transaction) => {
      const latestResult = await transaction.collection(COLLECTION_NAME).doc(couple._id).get()
      if (!latestResult.data || latestResult.data.partnerOpenid !== openid) {
        throw new Error('情侣关系已经发生变化，请刷新后重试')
      }
      await transaction.collection(COLLECTION_NAME).doc(couple._id).update({
        data: {
          inviteCode,
          partnerOpenid: '',
          partnerNickname: '',
          partnerKitchenRole: 'diner',
          updatedAt: db.serverDate()
        }
      })
    })
    return createCouple(openid)
  }

  async function migrateSoloSpace(current, target, openid) {
    if (!current || current._id === target._id) return
    const currentMenu = await db.collection('dishes').where({ coupleId: current._id }).limit(1).get()
    const targetMenu = await db.collection('dishes').where({ coupleId: target._id }).limit(1).get()
    if (currentMenu.data[0]) {
      if (targetMenu.data[0]) await db.collection('dishes').doc(currentMenu.data[0]._id).remove()
      else await db.collection('dishes').doc(currentMenu.data[0]._id).update({
        data: { coupleId: target._id, updatedAt: db.serverDate() }
      })
    }

    const currentCart = await db.collection('cart_items').where({ coupleId: current._id }).limit(1).get()
    const targetCart = await db.collection('cart_items').where({ coupleId: target._id }).limit(1).get()
    if (currentCart.data[0]) {
      if (targetCart.data[0]) {
        const merged = (targetCart.data[0].items || []).map((item) => ({ ...item }))
        for (const item of currentCart.data[0].items || []) {
          const existing = merged.find((candidate) => candidate.id === item.id)
          if (existing) existing.quantity = Math.min(99, Number(existing.quantity || 0) + Number(item.quantity || 1))
          else merged.push(item)
        }
        await db.collection('cart_items').doc(targetCart.data[0]._id).update({
          data: { items: merged.slice(0, 100), updatedAt: db.serverDate() }
        })
        await db.collection('cart_items').doc(currentCart.data[0]._id).remove()
      } else {
        await db.collection('cart_items').doc(currentCart.data[0]._id).update({
          data: { coupleId: target._id, updatedAt: db.serverDate() }
        })
      }
    }

    await db.collection('orders').where({ coupleId: current._id }).update({
      data: { coupleId: target._id, updatedAt: db.serverDate() }
    })
    await db.collection('orders').where({ spaceId: 'leilei-menu', createdBy: openid }).update({
      data: { coupleId: target._id, updatedAt: db.serverDate() }
    })
    await db.collection(COLLECTION_NAME).doc(current._id).remove()
  }

  async function joinCouple(openid, rawInviteCode) {
    const inviteCode = String(rawInviteCode || '').trim().toUpperCase()
    if (!/^[A-Z2-9]{6}$/.test(inviteCode)) throw new Error('请输入正确的 6 位邀请码')
    const targetResult = await db.collection(COLLECTION_NAME).where({ inviteCode }).limit(1).get()
    const target = targetResult.data[0]
    if (!target) throw new Error('没有找到这个邀请码')
    if (target.ownerOpenid === openid) return serializeCouple(target, openid)
    if (target.partnerOpenid && target.partnerOpenid !== openid) throw new Error('这个情侣空间已经绑定两个人')
    const current = await findCoupleByMember(openid)
    if (current && current._id !== target._id && current.partnerOpenid) throw new Error('当前账号已经绑定了情侣空间')

    if (target.partnerOpenid !== openid) {
      await db.runTransaction(async (transaction) => {
        const latestResult = await transaction.collection(COLLECTION_NAME).doc(target._id).get()
        const latest = latestResult.data
        if (latest.partnerOpenid && latest.partnerOpenid !== openid) {
          throw new Error('这个情侣空间已经绑定两个人')
        }
        await transaction.collection(COLLECTION_NAME).doc(target._id).update({
          data: { partnerOpenid: openid, updatedAt: db.serverDate() }
        })
      })
    }
    await migrateSoloSpace(current, target, openid)
    target.partnerOpenid = openid
    return serializeCouple(target, openid)
  }

  return async function handle(event, userId) {
    const OPENID = userId
    try {
      switch (event.action) {
        case 'get': {
          const couple = await findCoupleByMember(OPENID)
          return { ok: true, data: couple ? serializeCouple(couple, OPENID) : null }
        }
        case 'create':
          return { ok: true, data: await createCouple(OPENID) }
        case 'join':
          return { ok: true, data: await joinCouple(OPENID, event.inviteCode) }
        case 'updateProfile':
          return { ok: true, data: await updateProfile(OPENID, event) }
        case 'setKitchenRole':
          return { ok: true, data: await setKitchenRole(OPENID, event.kitchenRole) }
        case 'regenerateInvite':
          return { ok: true, data: await regenerateInvite(OPENID) }
        case 'disconnect':
          return { ok: true, data: await disconnectCouple(OPENID) }
        default:
          return { ok: false, message: '不支持的情侣空间操作' }
      }
    } catch (error) {
      console.error('情侣空间云函数执行失败', error)
      return { ok: false, message: error.message || '情侣空间服务暂时不可用' }
    }
  }
}
