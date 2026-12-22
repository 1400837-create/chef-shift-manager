// Purchase for one plan day: every dish of every meal that day, through its
// recipe, scaled by the meal's guests. Recipes are written for 10 portions, so
// the coefficient is persons / 10 — the same rule the plan uses when it sends
// dishes to the Menu (exchange.js, buildMenuTransferFromParts).
//
// Hand edits live on the day, next to the meals, so they sync and survive:
//   day.purchase.qty[productId]  = '1500'  — quantity typed by hand
//   day.purchase.off[productId]  = true    — product taken off the list
//   day.purchase.skip[dishId]    = true    — dish not counted
//   day.purchase.exportedAt      = ms      — last time sent to «Закупка»
// The list itself is always computed from the current dishes, so a dish added
// later shows up, and hand edits stay on top of it.

import { blocksOf, dishesOf } from './exchange'

export const BASE_PORTIONS = 10

// Plan dishes point at a recipe by its id with Firebase-unsafe characters
// replaced (publishRecipesSlim) — build the same key for the real recipes.
export const recipeKey = (id) => String(id).replace(/[.#$/[\]]/g, '_')

// null for anything that is not a number — an empty field included (Number('')
// is 0, which would turn "not edited" into "edited to zero")
export const toNumber = (v) => {
  const s = String(v ?? '').replace(',', '.').trim()
  if (!s) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

const round2 = (n) => Math.round(n * 100) / 100

// → { rows: [{ productId, qty, dishes }], meals: [...], missing: [...], noPersons: [...] }
//   rows: computed need per product (before hand edits), qty a number
//   meals: [{ id, name, time, persons, coef, dishes: [{ id, label, recipe, skipped }] }]
export function computeDayPurchase(day, recipeByKey) {
  const skip = day?.purchase?.skip || {}
  const byProduct = new Map()
  const missing = []
  const noPersons = []
  const meals = blocksOf(day || {}).map((b) => {
    const persons = toNumber(b.persons)
    const coef = persons && persons > 0 ? persons / BASE_PORTIONS : 1
    if (!(persons && persons > 0)) noPersons.push(b.name || 'без названия')
    const dishes = dishesOf(b).map((d) => {
      const recipe = d.recipeId ? recipeByKey.get(recipeKey(d.recipeId)) : null
      const label = (recipe ? recipe.name : d.text || '').trim()
      const skipped = !!skip[d.id]
      if (!skipped) {
        if (!recipe) missing.push(label || '—')
        else if (!(recipe.ingredients || []).length) missing.push(`${label} (в рецепте нет ингредиентов)`)
        else {
          recipe.ingredients.forEach((ing) => {
            const q = toNumber(ing.qty)
            if (q === null || ing.productId === undefined || ing.productId === null) return
            const key = String(ing.productId)
            const e = byProduct.get(key) || { productId: ing.productId, qty: 0, dishes: [] }
            e.qty += q * coef
            if (!e.dishes.includes(label)) e.dishes.push(label)
            byProduct.set(key, e)
          })
        }
      }
      return { id: d.id, label, recipe: !!recipe, skipped }
    })
    return { id: b.id, name: b.name || '', time: b.time || '', persons, coef, dishes }
  })
  const rows = [...byProduct.values()].map((e) => ({ ...e, qty: round2(e.qty) }))
  return { rows, meals, missing, noPersons }
}

// Applies the hand edits. → [{ productId, qty, computed, edited, off, dishes }]
export function withEdits(rows, purchase) {
  const qty = purchase?.qty || {}
  const off = purchase?.off || {}
  return rows.map((r) => {
    const key = String(r.productId)
    const typed = toNumber(qty[key])
    return {
      ...r,
      computed: r.qty,
      qty: typed !== null ? typed : r.qty,
      edited: typed !== null && typed !== r.qty,
      off: !!off[key],
    }
  })
}

// Adds the day's list to the main planned purchases: a product already there
// gets the quantity added and the dishes merged, a new one gets its own row.
// → { next, added, summed }
export function mergeIntoPlanned(prev, rows, makeId) {
  const next = prev.map((p) => ({ ...p }))
  let added = 0
  let summed = 0
  rows.forEach((r) => {
    if (r.off || !(r.qty > 0)) return
    const hit = next.find((p) => String(p.productId) === String(r.productId))
    if (hit) {
      const base = toNumber(hit.qty) || 0
      hit.qty = String(round2(base + r.qty))
      hit.dishes = [...new Set([...(hit.dishes || []), ...(r.dishes || [])])]
      summed += 1
    } else {
      next.push({ id: makeId(), productId: r.productId, qty: String(r.qty), dishes: [...(r.dishes || [])] })
      added += 1
    }
  })
  return { next, added, summed }
}
