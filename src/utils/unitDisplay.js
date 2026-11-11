// After the г/мл unification, every product is tracked internally in
// grams/millilitres — exact for balance math, but reading "5000 г" is worse
// than "5 кг" for a human deciding what to buy. This is display-only: it
// never changes what's stored or entered, so Приход/Остатки/расчёты keep
// working in г/мл untouched everywhere except where this is explicitly used.
export function formatQtyForDisplay(qty, unit) {
  const n = Number(qty)
  const u = (unit || '').trim()
  if (!Number.isFinite(n) || (u !== 'г' && u !== 'мл')) {
    return `${qty ?? ''} ${u}`.trim()
  }
  if (Math.abs(n) < 1000) return `${qty} ${u}`
  const big = Math.round((n / 1000) * 100) / 100
  const bigUnit = u === 'г' ? 'кг' : 'л'
  return `${big} ${bigUnit}`
}

// Products that used to be count-based (шт/уп/банка/пучок/...) before the
// г/мл unification keep their original unit + average weight stamped as
// refUnit/refUnitWeight (see runCountBasedUnitConversion) — this converts
// the now-real gram/ml quantity back into that natural buying unit for
// display, e.g. "1890 г" → "≈ 30 шт" for eggs. Purely informational: no
// refUnit means the product was always weight/volume-native, so there's
// nothing useful to convert back to and this returns null (the plain кг/л
// folding above already covers that case).
export function formatReferenceQty(qty, product) {
  const ref = referenceQty(qty, product)
  return ref ? `≈ ${ref.count} ${ref.unit}` : null
}

// The same conversion as numbers — { count, unit } or null. Used by print so
// the printed list shows exactly the figure the screen shows.
export function referenceQty(qty, product) {
  const n = Number(qty)
  const perUnit = Number(product?.refUnitWeight)
  if (!Number.isFinite(n) || !product?.refUnit || !(perUnit > 0)) return null
  return { count: Math.round((n / perUnit) * 10) / 10, unit: product.refUnit }
}

// One planned purchase → one row of the printed shopping list. Quantities
// follow the screen: г/мл from 1000 up fold into кг/л, and products bought by
// the piece or bunch (eggs, greens…) print in that unit with the weight
// underneath as a reference.
export function shoppingPrintItem(p, product, showStore) {
  const unit = product?.unit || ''
  const big = ['г', 'мл'].includes(unit) && Math.abs(Number(p.qty)) >= 1000
  const ref = product ? referenceQty(p.qty, product) : null
  return {
    name: product?.name || '?',
    dishes: p.dishes?.length ? `(${p.dishes.join(', ')})` : '',
    unit: ref ? ref.unit : big ? (unit === 'г' ? 'кг' : 'л') : unit,
    qty: ref ? `≈ ${ref.count}` : big ? formatQtyForDisplay(p.qty, unit).split(' ')[0] : p.qty,
    qtyNote: ref ? formatQtyForDisplay(p.qty, unit) : '',
    comment: p.comment || '',
    store: showStore ? (p.store || '') : '',
    flagged: !!p.flagged,
  }
}
