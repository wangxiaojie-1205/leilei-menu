const categories = [
  {
    id: 'meat',
    title: '肉',
    icon: '🥩',
    dishes: [
      { id: 'm01', name: '可乐鸡翅', tastes: ['甜香', '软嫩'], image: '/images/dishes/meat-1.png' },
      { id: 'm02', name: '糖醋排骨', tastes: ['酸甜', '酥香'], image: '/images/dishes/sweet-sour-ribs.jpg' },
      { id: 'm03', name: '红烧肉', tastes: ['浓香', '软糯'], image: '/images/dishes/meat-1.png' },
      { id: 'm04', name: '黑椒牛肉粒', tastes: ['椒香', '鲜嫩'], image: '/images/dishes/meat-2.png' },
      { id: 'm05', name: '蒜香鸡腿', tastes: ['蒜香', '多汁'], image: '/images/dishes/meat-1.png' },
      { id: 'm06', name: '小炒黄牛肉', tastes: ['香辣', '鲜嫩'], image: '/images/dishes/meat-2.png' },
      { id: 'm07', name: '京酱肉丝', tastes: ['酱香', '咸甜'], image: '/images/dishes/meat-1.png' },
      { id: 'm08', name: '土豆炖牛腩', tastes: ['醇厚', '软烂'], image: '/images/dishes/meat-2.png' },
      { id: 'm09', name: '蜜汁叉烧', tastes: ['蜜甜', '焦香'], image: '/images/dishes/meat-1.png' },
      { id: 'm10', name: '椒盐小酥肉', tastes: ['酥脆', '椒香'], image: '/images/dishes/meat-2.png' }
    ]
  },
  {
    id: 'seafood',
    title: '海鲜',
    icon: '🦐',
    dishes: [
      { id: 's01', name: '蒜蓉粉丝虾', tastes: ['蒜香', '鲜甜'], image: '/images/dishes/seafood-1.png' },
      { id: 's02', name: '清蒸鲈鱼', tastes: ['清鲜', '细嫩'], image: '/images/dishes/seafood-2.png' },
      { id: 's03', name: '香辣花甲', tastes: ['香辣', '弹嫩'], image: '/images/dishes/seafood-1.png' },
      { id: 's04', name: '葱油蛏子', tastes: ['葱香', '鲜嫩'], image: '/images/dishes/seafood-2.png' },
      { id: 's05', name: '椒盐鱿鱼', tastes: ['椒香', '弹牙'], image: '/images/dishes/seafood-1.png' },
      { id: 's06', name: '番茄龙利鱼', tastes: ['酸甜', '滑嫩'], image: '/images/dishes/seafood-2.png' },
      { id: 's07', name: '油焖大虾', tastes: ['浓香', '鲜甜'], image: '/images/dishes/seafood-1.png' },
      { id: 's08', name: '麻辣小龙虾', tastes: ['麻辣', '入味'], image: '/images/dishes/seafood-2.png' },
      { id: 's09', name: '香煎三文鱼', tastes: ['焦香', '丰腴'], image: '/images/dishes/seafood-1.png' },
      { id: 's10', name: '紫菜虾滑汤', tastes: ['清鲜', '弹滑'], image: '/images/dishes/seafood-2.png' }
    ]
  },
  {
    id: 'vegetable',
    title: '蔬菜',
    icon: '🥦',
    dishes: [
      { id: 'v01', name: '蒜蓉西兰花', tastes: ['蒜香', '爽脆'], image: '/images/dishes/veggie-1.png' },
      { id: 'v02', name: '干煸四季豆', tastes: ['干香', '微辣'], image: '/images/dishes/veggie-2.png' },
      { id: 'v03', name: '酸辣土豆丝', tastes: ['酸辣', '爽脆'], image: '/images/dishes/veggie-1.png' },
      { id: 'v04', name: '蚝油生菜', tastes: ['咸鲜', '清脆'], image: '/images/dishes/veggie-2.png' },
      { id: 'v05', name: '地三鲜', tastes: ['酱香', '软糯'], image: '/images/dishes/veggie-1.png' },
      { id: 'v06', name: '番茄炒鸡蛋', tastes: ['酸甜', '滑嫩'], image: '/images/dishes/veggie-2.png' },
      { id: 'v07', name: '荷塘小炒', tastes: ['清淡', '爽脆'], image: '/images/dishes/veggie-1.png' },
      { id: 'v08', name: '手撕包菜', tastes: ['微辣', '脆嫩'], image: '/images/dishes/veggie-2.png' },
      { id: 'v09', name: '香菇油菜', tastes: ['菌香', '鲜嫩'], image: '/images/dishes/veggie-1.png' },
      { id: 'v10', name: '松仁玉米', tastes: ['清甜', '软糯'], image: '/images/dishes/veggie-2.png' }
    ]
  },
  {
    id: 'staple',
    title: '主食',
    icon: '🍚',
    dishes: [
      { id: 'f01', name: '扬州炒饭', tastes: ['咸香', '粒粒分明'], image: '/images/dishes/staple-1.png' },
      { id: 'f02', name: '番茄鸡蛋面', tastes: ['酸甜', '爽滑'], image: '/images/dishes/staple-2.png' },
      { id: 'f03', name: '葱油拌面', tastes: ['葱香', '筋道'], image: '/images/dishes/staple-2.png' },
      { id: 'f04', name: '腊味煲仔饭', tastes: ['酱香', '焦脆'], image: '/images/dishes/staple-1.png' },
      { id: 'f05', name: '牛肉炒河粉', tastes: ['锅气', '滑嫩'], image: '/images/dishes/staple-2.png' },
      { id: 'f06', name: '香菇卤肉饭', tastes: ['卤香', '软糯'], image: '/images/dishes/staple-1.png' },
      { id: 'f07', name: '海鲜乌冬面', tastes: ['鲜香', '弹滑'], image: '/images/dishes/staple-2.png' },
      { id: 'f08', name: '黄金馒头片', tastes: ['酥脆', '奶香'], image: '/images/dishes/staple-1.png' },
      { id: 'f09', name: '鲜肉小馄饨', tastes: ['清鲜', '皮薄'], image: '/images/dishes/staple-2.png' },
      { id: 'f10', name: '红糖糍粑', tastes: ['香甜', '软糯'], image: '/images/dishes/staple-1.png' }
    ]
  },
  {
    id: 'soup',
    title: '汤汤',
    icon: '🥣',
    dishes: [
      { id: 't01', name: '番茄蛋花汤', tastes: ['酸甜', '嫩滑'], image: '/images/dishes/soup-1.png' },
      { id: 't02', name: '冬瓜排骨汤', tastes: ['清鲜', '软嫩'], image: '/images/dishes/soup-2.png' },
      { id: 't03', name: '玉米排骨汤', tastes: ['清甜', '浓香'], image: '/images/dishes/soup-2.png' },
      { id: 't04', name: '紫菜蛋花汤', tastes: ['鲜香', '嫩滑'], image: '/images/dishes/soup-1.png' },
      { id: 't05', name: '鲫鱼豆腐汤', tastes: ['奶白', '鲜嫩'], image: '/images/dishes/soup-2.png' },
      { id: 't06', name: '菌菇鲜汤', tastes: ['菌香', '清鲜'], image: '/images/dishes/soup-1.png' }
    ]
  }
]

const MENU_KEY = 'leilei_menu'
const CATEGORY_ICONS = {
  meat: '🥩',
  seafood: '🦐',
  vegetable: '🥦',
  staple: '🍚',
  soup: '🥣'
}
const CATEGORY_TITLES = {
  meat: '肉',
  seafood: '海鲜',
  vegetable: '蔬菜',
  staple: '主食',
  soup: '汤汤'
}
const DISH_IMAGES_BY_NAME = {
  麻婆豆腐: '/images/dishes/mapo-tofu.jpg',
  糖醋排骨: '/images/dishes/sweet-sour-ribs.jpg',
  鱼香肉丝: '/images/dishes/fish-flavored-pork.jpg',
  芹菜炒豆干: '/images/dishes/celery-tofu.jpg'
}
const DISH_DESCRIPTIONS_BY_NAME = {
  麻婆豆腐: '麻辣鲜香，豆腐滑嫩超下饭',
  糖醋排骨: '外酥里嫩，酸甜酱汁超开胃',
  鱼香肉丝: '酸甜微辣，肉丝嫩滑特别下饭',
  芹菜炒豆干: '芹香爽脆，豆干入味越嚼越香'
}
const DISH_DESCRIPTIONS = {
  m01: '可乐入味，鸡翅一抿脱骨',
  m02: '外酥里嫩，酸甜酱汁超开胃',
  m03: '肥而不腻，入口软糯化开',
  m04: '黑椒浓香，牛肉粒粒鲜嫩',
  m05: '蒜香扑鼻，鸡腿鲜嫩多汁',
  m06: '锅气十足，香辣嫩滑超下饭',
  m07: '酱香浓郁，卷饼一口满足',
  m08: '牛腩软烂，浓汤拌饭更香',
  m09: '蜜汁焦香，肉嫩甜而不腻',
  m10: '金黄酥脆，趁热吃满口香',
  s01: '蒜香渗入粉丝，虾肉鲜甜弹嫩',
  s02: '清蒸锁鲜，鱼肉细嫩如蒜瓣',
  s03: '香辣开胃，花甲鲜嫩又入味',
  s04: '葱油滚香，蛏肉肥嫩鲜甜',
  s05: '外酥里弹，椒盐香气十足',
  s06: '番茄汤浓，鱼片滑嫩无刺',
  s07: '酱汁浓亮，大虾鲜甜入味',
  s08: '麻辣过瘾，虾肉紧实越吃越香',
  s09: '表皮焦香，鱼肉丰腴多汁',
  s10: '汤鲜味美，虾滑弹嫩一口满足',
  v01: '蒜香清爽，西兰花脆嫩入味',
  v02: '干香微辣，豆角越嚼越香',
  v03: '酸辣爽脆，一口立刻开胃',
  v04: '清脆水嫩，蚝香裹满每一片',
  v05: '茄子绵软，土豆焦香超下饭',
  v06: '番茄浓汁裹着滑嫩鸡蛋',
  v07: '清甜爽脆，满口都是鲜',
  v08: '锅气十足，包菜脆嫩微辣',
  v09: '菇香浓郁，油菜鲜嫩清爽',
  v10: '松仁酥香，玉米清甜爆汁',
  f01: '米粒分明，蛋香火腿香扑鼻',
  f02: '番茄汤浓，面条爽滑又暖胃',
  f03: '葱油焦香，面条筋道越拌越香',
  f04: '锅巴焦脆，腊味油香层层渗入',
  f05: '镬气十足，河粉滑嫩牛肉鲜香',
  f06: '卤汁浓香，拌匀每一粒米饭',
  f07: '海味汤鲜，乌冬弹滑暖呼呼',
  f08: '外酥里软，奶香甜香刚刚好',
  f09: '皮薄馅鲜，一口一个热乎满足',
  f10: '外脆里糯，红糖香甜拉丝',
  t01: '番茄浓郁，蛋花嫩滑又开胃',
  t02: '冬瓜清甜，排骨软嫩汤鲜',
  t03: '玉米清甜，排骨汤浓暖胃',
  t04: '紫菜鲜香，蛋花轻盈入口',
  t05: '汤白味鲜，鱼嫩豆腐滑',
  t06: '菌香层层，清鲜暖胃不腻'
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function withoutPrices(sourceCategories) {
  const normalizedCategories = clone(sourceCategories).map((category) => {
    const { subtitle, ...categoryData } = category
    return {
      ...categoryData,
      title: CATEGORY_TITLES[category.id] || category.title,
      icon: CATEGORY_ICONS[category.id] || category.icon,
      dishes: (category.dishes || []).map(({ price, ...dish }) => normalizeDishPresentation(dish))
    }
  })
  if (!normalizedCategories.some((category) => category.id === 'soup')) {
    const soupCategory = categories.find((category) => category.id === 'soup')
    normalizedCategories.push(clone(soupCategory))
  }
  return normalizedCategories
}

function normalizeDishPresentation(dish) {
  const tastes = Array.isArray(dish.tastes) ? dish.tastes : []
  const savedDescription = typeof dish.description === 'string' ? dish.description.trim() : ''
  return {
    ...dish,
    tastes,
    image: dish.image?.startsWith('/dish-images/') ? dish.image : (DISH_IMAGES_BY_NAME[dish.name] || dish.image),
    description: savedDescription
      || DISH_DESCRIPTIONS[dish.id]
      || DISH_DESCRIPTIONS_BY_NAME[dish.name]
      || (tastes.length ? `香气扑鼻，${tastes.join('又')}` : '现点现做，热乎上桌')
  }
}

function normalizeDish(dish, category) {
  const normalizedDish = normalizeDishPresentation(dish)
  return {
    ...normalizedDish,
    categoryId: category.id,
    category: category.title
  }
}

function buildDishes(sourceCategories) {
  return sourceCategories.reduce((result, category) => {
    const items = (category.dishes || []).map((dish) => normalizeDish(dish, category))
    return result.concat(items)
  }, [])
}

function buildMenuCategories(sourceCategories) {
  const normalizedCategories = withoutPrices(sourceCategories).map((category) => ({
    ...category,
    dishes: category.dishes.map((dish) => normalizeDish(dish, category))
  }))
  const allDishes = buildDishes(normalizedCategories)
  return [
    {
      id: 'all',
      title: '全部',
      icon: '🍽',
      dishes: allDishes
    },
    ...normalizedCategories
  ]
}

function getDefaultCategories() {
  return withoutPrices(categories)
}

function getCategories() {
  const stored = platform.getStorageSync(MENU_KEY)
  if (!Array.isArray(stored) || stored.length === 0) return getDefaultCategories()

  const normalizedCategories = withoutPrices(stored)
  if (JSON.stringify(stored) !== JSON.stringify(normalizedCategories)) {
    platform.setStorageSync(MENU_KEY, normalizedCategories)
  }
  return normalizedCategories
}

function saveCategories(nextCategories) {
  const value = withoutPrices(nextCategories)
  platform.setStorageSync(MENU_KEY, value)
  return value
}

export {
  MENU_KEY,
  normalizeDishPresentation,
  buildDishes,
  buildMenuCategories,
  getDefaultCategories,
  getCategories,
  saveCategories
}
