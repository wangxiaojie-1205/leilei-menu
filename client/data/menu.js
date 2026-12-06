import { MENU_KEY, normalizeDishPresentation, buildDishes, buildMenuCategories, getDefaultCategories, withoutPrices } from '../../domain/menu.js'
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
