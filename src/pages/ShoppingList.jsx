import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Plus, ShoppingBasket, AlertTriangle, Upload, X, Calendar, MessageSquare, Store, Check, Printer, Flag, LayoutGrid, Archive, Undo2, ChevronDown, ChevronRight, Share2 } from 'lucide-react'
import { Section, inputClass, BigButton, PrintButton, ConfirmDeleteButton, ConfirmMarkButton } from '../components/UI'
import { formatRu, todayKey, parseLocalDate, addDays, monthKey, toKey } from '../utils/dateUtils'
import { printReport } from '../utils/printReport'
import { computeBalance } from '../utils/stockBalance'
import { sanitizeDecimal } from '../utils/number'
import { parsePlannedPurchaseImport } from '../utils/importParsers'
import { uid } from '../utils/id'
import { useLocalStorage } from '../hooks/useLocalStorage'
import { coursesForDay, extractQtyNumber } from '../utils/menuCourses'
import { computeDropdownRect } from '../utils/dropdownPosition'
import { formatQtyForDisplay, formatReferenceQty, shoppingPrintItem } from '../utils/unitDisplay'
import { PRODUCT_CATEGORIES } from '../utils/constants'

export default function ShoppingList({
  recountCatalog, setRecountCatalog, recounts, purchases, productions, catalogWaste, recipes,
  menuData, plannedPurchases, setPlannedPurchases, setPurchases,
  purchaseArchive = [], setPurchaseArchive = () => {},
}) {
  const [form, setForm] = useState({ productName: '', qty: '' })
  const [lowStockExpanded, setLowStockExpanded] = useState(false)
  // Which planned-purchase rows have been armed (tapped once, orange,
  // waiting for the confirming second tap) — persisted so it survives
  // leaving the tab or closing the app, not just component re-renders.
  const [armedPurchaseIds, setArmedPurchaseIds] = useLocalStorage('armedPurchaseIds', [])
  const [error, setError] = useState(null)
  const [showProductSuggestions, setShowProductSuggestions] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [importText, setImportText] = useState('')
  const [importResult, setImportResult] = useState(null)
  const [menuImportFrom, setMenuImportFrom] = useState(todayKey())
  const [menuImportTo, setMenuImportTo] = useState(todayKey())
  const [menuImportExcluded, setMenuImportExcluded] = useState(() => new Set())
  const [menuImportResult, setMenuImportResult] = useState(null)
  const [openPlannedComment, setOpenPlannedComment] = useState(null)
  const [openPlannedStore, setOpenPlannedStore] = useState(null)
  // 'all' shows everything; picking one filters both the on-screen list and
  // what gets printed — lets a run to a specific store print just its own
  // items instead of the whole plan.
  const [storeFilter, setStoreFilter] = useState('all')
  // Combines with the store filter rather than replacing it, so "отмеченные
  // в этом магазине" is reachable too.
  const [flaggedOnly, setFlaggedOnly] = useState(false)
  // Off by default — a planned-purchase list is often checked off over
  // several days, so baking today's date into it by default would be
  // misleading. The date is opt-in, for when printing for one specific trip.
  const [includeDate, setIncludeDate] = useState(false)
  const [printDate, setPrintDate] = useState(todayKey())
  // Checkbox mode for deleting several items at once — the per-row bin only
  // ever removes one, which is painful for clearing a finished list.
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [confirmingBulkDelete, setConfirmingBulkDelete] = useState(false)
  // Store to give to every ticked row at once (selection mode), and the
  // one-line confirmation shown after doing it.
  const [bulkStore, setBulkStore] = useState('')
  const [bulkNote, setBulkNote] = useState(null)
  // «В архив»: the dates the archived purchase was for, and an optional name
  const [archiveForm, setArchiveForm] = useState(null) // { from, to, title } while open
  const [openArchiveId, setOpenArchiveId] = useState(null)
  const [confirmDeleteArchiveId, setConfirmDeleteArchiveId] = useState(null)
  const [shareNote, setShareNote] = useState(null)
  // 'category' = grouped by отдел (the default, as before); 'store' = one
  // block per store, rows without a store last. Per device.
  const [sortMode, setSortMode] = useLocalStorage('shoppingSortMode', 'category', { localOnly: true })
  const now = new Date()

  const productSuggestions = useMemo(() => {
    const q = form.productName.trim().toLowerCase()
    if (q.length < 2) return []
    return recountCatalog.filter((p) => !p.archived && (p.name || '').toLowerCase().includes(q)).slice(0, 8)
  }, [form.productName, recountCatalog])

  // The "Продукт" field lives inside a Section card, which clips overflow
  // for its rounded corners — an absolutely-positioned dropdown nested
  // inside it gets cut off at the card edge instead of floating over the
  // page. Portal it to document.body instead, positioned from the input's
  // own screen rect, so it always renders on top uncropped.
  const productInputRef = useRef(null)
  const [dropdownRect, setDropdownRect] = useState(null)

  function updateDropdownRect() {
    const el = productInputRef.current
    if (!el) return
    setDropdownRect(computeDropdownRect(el))
  }

  // A rect computed once at open time goes stale on scroll or when the
  // on-screen keyboard opens/closes (mobile browsers resize the visual
  // viewport) — keep it locked to the field for as long as it's open.
  useEffect(() => {
    if (!showProductSuggestions) return
    updateDropdownRect()
    const onScrollOrResize = () => updateDropdownRect()
    window.addEventListener('scroll', onScrollOrResize, true)
    window.addEventListener('resize', onScrollOrResize)
    window.visualViewport?.addEventListener('resize', onScrollOrResize)
    window.visualViewport?.addEventListener('scroll', onScrollOrResize)
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true)
      window.removeEventListener('resize', onScrollOrResize)
      window.visualViewport?.removeEventListener('resize', onScrollOrResize)
      window.visualViewport?.removeEventListener('scroll', onScrollOrResize)
    }
  }, [showProductSuggestions])

  function findProductByName(name) {
    const key = (name || '').trim().toLowerCase()
    if (!key) return null
    return recountCatalog.find((p) => (p.name || '').trim().toLowerCase() === key) || null
  }

  function findPlannedByProduct(productId) {
    return plannedPurchases.find((p) => String(p.productId) === String(productId))
  }

  function findRecipeByName(name) {
    const key = (name || '').trim().toLowerCase()
    if (!key) return null
    return recipes.find((r) => (r.name || '').trim().toLowerCase() === key) || null
  }

  function setMenuImportRange(from, to) {
    setMenuImportFrom(from)
    setMenuImportTo(to)
    setMenuImportExcluded(new Set())
  }

  // Every dish scheduled in the menu across the chosen range, so the user can
  // uncheck specific ones instead of always importing the whole period —
  // same "list days/dishes, let them exclude some" pattern as MenuPlanner's
  // print-range picker.
  const menuImportDishes = useMemo(() => {
    if (!menuImportFrom || !menuImportTo) return []
    const from = parseLocalDate(menuImportFrom)
    const to = parseLocalDate(menuImportTo)
    if (to < from) return []
    const list = []
    let cursor = from
    let guard = 0
    while (cursor <= to && guard < 90) {
      const mk = monthKey(cursor)
      const dayData = menuData[mk]?.[cursor.getDate()]
      if (dayData) {
        coursesForDay(dayData).forEach((c) => {
          if (!c.dish) return
          list.push({
            key: `${toKey(cursor)}-${c.id}`,
            date: new Date(cursor),
            dish: c.dish,
            qty: c.qty,
            recipe: findRecipeByName(c.dish),
          })
        })
      }
      cursor = addDays(cursor, 1)
      guard += 1
    }
    return list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuImportFrom, menuImportTo, menuData, recipes])

  function toggleMenuImportDish(key) {
    setMenuImportExcluded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  // Sums every ingredient across every selected dish's recipe into one
  // planned-purchase entry per product — doesn't touch stock (no
  // purchase/production record created), just tells you what the menu is
  // going to need. Only fills in products not already on the list; if one's
  // already there you adjust its qty yourself, same as everywhere else in
  // this app that avoids silently overwriting a number you might have
  // already started editing.
  function importFromMenu() {
    const selected = menuImportDishes.filter((d) => !menuImportExcluded.has(d.key))
    const neededByProduct = new Map() // productId -> { qty, dishes: Set<string> }
    const missingDishes = new Set()
    selected.forEach((d) => {
      if (!d.recipe) {
        missingDishes.add(d.dish)
        return
      }
      const multiplier = Number(extractQtyNumber(d.qty)) || 1
      d.recipe.ingredients.forEach((ing) => {
        const need = (Number(ing.qty) || 0) * multiplier
        const entry = neededByProduct.get(ing.productId) || { qty: 0, dishes: new Set() }
        entry.qty += need
        entry.dishes.add(d.dish)
        neededByProduct.set(ing.productId, entry)
      })
    })

    let added = 0
    let alreadyPlanned = 0
    const toAdd = []
    neededByProduct.forEach((entry, productId) => {
      if (findPlannedByProduct(productId)) {
        alreadyPlanned += 1
        return
      }
      toAdd.push({ id: uid(), productId, qty: String(Math.round(entry.qty * 100) / 100), dishes: [...entry.dishes] })
      added += 1
    })
    if (toAdd.length) setPlannedPurchases((prev) => [...prev, ...toAdd])

    const parts = [`Добавлено в закупку: ${added}`]
    if (alreadyPlanned) parts.push(`уже в списке (не тронуто): ${alreadyPlanned}`)
    if (missingDishes.size) parts.push(`нет рецепта для: ${Array.from(missingDishes).join(', ')}`)
    setMenuImportResult(parts.join(', '))
  }

  // Deliberately just a marker, not a severity level: it means "look at
  // this one" — which may or may not be urgent — so it only colours its own
  // icon and never restyles the row.
  function toggleFlag(id) {
    setPlannedPurchases((prev) => prev.map((p) => (p.id === id ? { ...p, flagged: !p.flagged } : p)))
  }

  function setPlannedComment(id, value) {
    setPlannedPurchases((prev) => prev.map((p) => (p.id === id ? { ...p, comment: value } : p)))
  }

  // Live value as you type — deliberately does NOT touch the catalog's
  // stores list on every keystroke, otherwise typing "ALDI" one letter at a
  // time would save "A", "AL", "ALD" and "ALDI" as four separate stores.
  // commitPlannedStore (below, on blur) is what actually remembers it.
  function setPlannedStore(id, value) {
    setPlannedPurchases((prev) => prev.map((p) => (p.id === id ? { ...p, store: value } : p)))
  }

  // The store list lives on the catalog product itself (not the planned
  // purchase) — so once you've bought "Молоко" at "REWE" once, that store
  // shows up as a suggestion for "Молоко" from then on, on any future list.
  // Called once the user is done typing (blur), not on every keystroke.
  function commitPlannedStore(productId, value) {
    const trimmed = value.trim()
    if (!trimmed) return
    setRecountCatalog((prev) =>
      prev.map((item) => {
        if (String(item.id) !== String(productId)) return item
        const stores = item.stores || []
        if (stores.some((s) => s.toLowerCase() === trimmed.toLowerCase())) return item
        return { ...item, stores: [...stores, trimmed] }
      })
    )
  }

  function addManual() {
    const product = findProductByName(form.productName)
    if (!product) {
      setError('Товар не найден в каталоге — выберите вариант из подсказок.')
      return
    }
    if (!form.qty) {
      setError('Укажите количество.')
      return
    }
    if (findPlannedByProduct(product.id)) {
      setError('Этот товар уже в списке закупки — отредактируйте количество ниже.')
      return
    }
    setError(null)
    setPlannedPurchases((prev) => [...prev, { id: Date.now(), productId: product.id, qty: form.qty }])
    setForm({ productName: '', qty: '' })
  }

  function updateQty(id, qty) {
    setPlannedPurchases((prev) => prev.map((p) => (p.id === id ? { ...p, qty } : p)))
  }

  function remove(id) {
    setPlannedPurchases((prev) => prev.filter((p) => p.id !== id))
    setArmedPurchaseIds((prev) => prev.filter((armedId) => armedId !== id))
  }

  function toggleSelectionMode() {
    setSelectionMode((v) => !v)
    setSelectedIds(new Set())
    setConfirmingBulkDelete(false)
    setBulkNote(null)
    setBulkStore("")
    setArchiveForm(null)
    // Their toggle buttons are hidden in selection mode, so an editor left
    // open would be stuck open with no way to close it.
    setOpenPlannedStore(null)
    setOpenPlannedComment(null)
  }

  function toggleSelected(id) {
    setConfirmingBulkDelete(false)
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // "All" means all *visible* — with a store filter on, selecting things
  // you can't see would be a nasty surprise.
  function selectAllVisible() {
    setConfirmingBulkDelete(false)
    setSelectedIds(new Set(visiblePlannedPurchases.map((p) => p.id)))
  }

  function clearSelection() {
    setConfirmingBulkDelete(false)
    setSelectedIds(new Set())
  }

  // Gives (or, with an empty name, takes away) a store for every ticked row,
  // and remembers it on each product the same way the per-row field does.
  function assignStoreToSelected(value) {
    const name = (value || '').trim()
    if (selectedIds.size === 0) return
    const ids = new Set(selectedIds)
    const productIds = new Set(plannedPurchases.filter((p) => ids.has(p.id)).map((p) => String(p.productId)))
    setPlannedPurchases((prev) => prev.map((p) => (ids.has(p.id) ? { ...p, store: name } : p)))
    if (name) {
      setRecountCatalog((prev) =>
        prev.map((item) => {
          if (!productIds.has(String(item.id))) return item
          const stores = item.stores || []
          if (stores.some((s) => s.toLowerCase() === name.toLowerCase())) return item
          return { ...item, stores: [...stores, name] }
        })
      )
    }
    setBulkNote(name ? `Магазин «${name}» назначен: ${ids.size}` : `Магазин снят у позиций: ${ids.size}`)
    setBulkStore('')
    setSelectedIds(new Set())
    setConfirmingBulkDelete(false)
  }

  function deleteSelected() {
    if (selectedIds.size === 0) return
    setPlannedPurchases((prev) => prev.filter((p) => !selectedIds.has(p.id)))
    setArmedPurchaseIds((prev) => prev.filter((armedId) => !selectedIds.has(armedId)))
    setSelectedIds(new Set())
    setConfirmingBulkDelete(false)
  }

  // ---- archive -------------------------------------------------------------
  // Moves the ticked rows out of the planned list into one archive entry for
  // the given dates. Each row keeps everything it had, plus the product's name
  // and unit at that moment, so the entry still reads right if the catalog
  // changes later.
  function openArchiveForm() {
    setConfirmingBulkDelete(false)
    setArchiveForm({ from: menuImportFrom || todayKey(), to: menuImportTo || todayKey(), title: '' })
  }

  function archiveSelected() {
    if (!archiveForm || selectedIds.size === 0) return
    let { from, to } = archiveForm
    if (!from) from = to || todayKey()
    if (!to) to = from
    if (to < from) [from, to] = [to, from]
    const ids = new Set(selectedIds)
    const items = plannedPurchases
      .filter((p) => ids.has(p.id))
      .map((p) => {
        const product = recountCatalog.find((pr) => String(pr.id) === String(p.productId))
        return { ...p, productName: product?.name || p.productName || '?', unit: product?.unit || p.unit || '' }
      })
    if (!items.length) return
    setPurchaseArchive((prev) => [
      { id: uid(), from, to, title: (archiveForm.title || '').trim(), archivedAt: Date.now(), items },
      ...prev,
    ])
    setPlannedPurchases((prev) => prev.filter((p) => !ids.has(p.id)))
    setArmedPurchaseIds((prev) => prev.filter((armedId) => !ids.has(armedId)))
    setBulkNote(`В архив отправлено: ${items.length}`)
    setArchiveForm(null)
    setSelectedIds(new Set())
    setConfirmingBulkDelete(false)
  }

  const archivePeriod = (a) => (a.from === a.to
    ? formatRu(parseLocalDate(a.from))
    : `${formatRu(parseLocalDate(a.from))} – ${formatRu(parseLocalDate(a.to))}`)

  // Back into the planned list (new row ids, so nothing clashes with rows added since)
  function restoreArchive(entry) {
    setPlannedPurchases((prev) => [
      ...prev,
      ...entry.items.map(({ productName, unit, ...p }) => ({ ...p, id: uid() })), // eslint-disable-line no-unused-vars
    ])
    setPurchaseArchive((prev) => prev.filter((a) => a.id !== entry.id))
    setOpenArchiveId(null)
  }

  function deleteArchive(entry) {
    setPurchaseArchive((prev) => prev.filter((a) => a.id !== entry.id))
    setConfirmDeleteArchiveId(null)
    if (openArchiveId === entry.id) setOpenArchiveId(null)
  }

  const archiveProduct = (it) => recountCatalog.find((pr) => String(pr.id) === String(it.productId)) || { name: it.productName, unit: it.unit }

  function printArchive(entry) {
    printReport({
      type: 'shopping-list',
      title: ['Закупка', entry.title, archivePeriod(entry)].filter(Boolean).join(' — '),
      items: entry.items.map((it) => shoppingPrintItem(it, archiveProduct(it), true)),
    })
  }

  const sortedArchive = useMemo(
    () => [...purchaseArchive].sort((a, b) => (b.from || '').localeCompare(a.from || '') || (b.archivedAt || 0) - (a.archivedAt || 0)),
    [purchaseArchive]
  )

  // ---- send to Google Keep (or anywhere) --------------------------------------
  // One line per product: «Кабачки (Zucchini) — 1.3 кг», bought-by-the-piece
  // products as «≈ 1.1 пучок (112 г)» — the same figures as the screen and the
  // print (shoppingPrintItem). Android's share sheet hands the text to Keep,
  // which makes a note; «Показать флажки» there turns the lines into a list.
  // Without a share sheet the text goes to the clipboard.
  function keepLines(items, productOf) {
    return items.map((p) => {
      const it = shoppingPrintItem(p, productOf(p), false)
      const qty = [it.qty, it.unit].filter((x) => String(x ?? '').trim()).join(' ')
      return `${it.name}${qty ? ` — ${qty}` : ''}${it.qtyNote ? ` (${it.qtyNote})` : ''}`
    })
  }

  async function shareToKeep(title, items, productOf) {
    if (!items.length) return
    const text = keepLines(items, productOf).join('\n')
    if (navigator.share) {
      try {
        await navigator.share({ title, text })
        setShareNote(null)
        return
      } catch (e) {
        if (e && e.name === 'AbortError') return // closed the share sheet
      }
    }
    try {
      await navigator.clipboard.writeText(text)
      setShareNote(`Список скопирован (${items.length} поз.) — вставьте его в новую заметку Keep и включите «Показать флажки».`)
    } catch {
      setShareNote('Не удалось ни поделиться, ни скопировать список на этом устройстве.')
    }
  }

  const plannedProduct = (p) => recountCatalog.find((pr) => String(pr.id) === String(p.productId))

  function markPurchased(planned) {
    if (!planned.qty) return
    setPurchases((prev) => [
      { id: Date.now(), productId: planned.productId, qty: planned.qty, date: todayKey(), enteredAt: Date.now() },
      ...prev,
    ])
    remove(planned.id)
  }

  function importPlanned() {
    const { items: parsed, skipped } = parsePlannedPurchaseImport(importText)
    let added = 0
    let alreadyPlanned = 0
    let createdProducts = 0
    const toAddPlanned = []
    const toAddCatalog = []

    function findOrCreateProduct(row) {
      const existing =
        findProductByName(row.name) ||
        toAddCatalog.find((p) => p.name.trim().toLowerCase() === row.name.trim().toLowerCase())
      if (existing) return existing
      const created = { id: uid(), name: row.name, unit: row.unit || 'шт', zone: 'dry', category: 'other' }
      toAddCatalog.push(created)
      createdProducts += 1
      return created
    }

    parsed.forEach((row) => {
      const product = findOrCreateProduct(row)
      if (findPlannedByProduct(product.id) || toAddPlanned.some((p) => p.productId === product.id)) {
        alreadyPlanned += 1
        return
      }
      toAddPlanned.push({ id: uid(), productId: product.id, qty: row.qty })
      added += 1
    })

    if (toAddCatalog.length) setRecountCatalog((prev) => [...prev, ...toAddCatalog])
    if (toAddPlanned.length) setPlannedPurchases((prev) => [...prev, ...toAddPlanned])

    const parts = [`Добавлено в закупку: ${added}`]
    if (createdProducts) parts.push(`новых товаров создано в каталоге: ${createdProducts}`)
    if (alreadyPlanned) parts.push(`уже в списке: ${alreadyPlanned}`)
    if (skipped.length) parts.push(`не распознано строк: ${skipped.length}`)
    setImportResult(parts.join(', '))
    setImportText('')
  }

  function addFromLowStock(product) {
    if (findPlannedByProduct(product.id)) return
    setPlannedPurchases((prev) => [...prev, { id: Date.now(), productId: product.id, qty: product.minQty || '' }])
  }

  // Grouped by отдел (category) — овощи, мясо, бакалея и т.д. — so shopping
  // at an actual store follows the store's own layout instead of whatever
  // order items happened to get added in. Category order matches
  // PRODUCT_CATEGORIES (the same order Каталог already sorts by).
  const CATEGORY_ORDER = PRODUCT_CATEGORIES.map((c) => c.key)
  const sortedPlannedPurchases = useMemo(() => {
    return [...plannedPurchases].sort((a, b) => {
      // By store: each store's items together (А–Я), items with no store last.
      if (sortMode === 'store') {
        const sa = (a.store || '').trim()
        const sb = (b.store || '').trim()
        if (sa !== sb) {
          if (!sa) return 1
          if (!sb) return -1
          return sa.localeCompare(sb, 'ru')
        }
      }
      const pa = recountCatalog.find((pr) => String(pr.id) === String(a.productId))
      const pb = recountCatalog.find((pr) => String(pr.id) === String(b.productId))
      const ia = CATEGORY_ORDER.indexOf(pa?.category)
      const ib = CATEGORY_ORDER.indexOf(pb?.category)
      const oa = ia === -1 ? CATEGORY_ORDER.length : ia
      const ob = ib === -1 ? CATEGORY_ORDER.length : ib
      if (oa !== ob) return oa - ob
      return (pa?.name || '').localeCompare(pb?.name || '', 'ru')
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plannedPurchases, recountCatalog, sortMode])

  // Every store name currently assigned to at least one planned item, for
  // the filter control — not the union of every product's known stores,
  // since a store nobody's shopping list uses right now would just be dead
  // weight in that picker.
  const storesInUse = useMemo(() => {
    const set = new Set()
    plannedPurchases.forEach((p) => { if (p.store) set.add(p.store) })
    return [...set].sort((a, b) => a.localeCompare(b, 'ru'))
  }, [plannedPurchases])

  // Suggestions for the per-item store field: every store name known
  // anywhere — across the whole catalog and the current list — not just the
  // ones already used for that one product. You shop at a handful of stores
  // and any product can come from any of them, so a product being new
  // shouldn't mean an empty dropdown.
  const allKnownStores = useMemo(() => {
    const byLower = new Map()
    const add = (name) => {
      const trimmed = (name || '').trim()
      if (!trimmed) return
      const key = trimmed.toLowerCase()
      if (!byLower.has(key)) byLower.set(key, trimmed)
    }
    recountCatalog.forEach((item) => (item.stores || []).forEach(add))
    plannedPurchases.forEach((p) => add(p.store))
    return [...byLower.values()].sort((a, b) => a.localeCompare(b, 'ru'))
  }, [recountCatalog, plannedPurchases])

  const flaggedCount = useMemo(
    () => plannedPurchases.filter((p) => p.flagged).length,
    [plannedPurchases]
  )

  const visiblePlannedPurchases = useMemo(() => {
    let list = sortedPlannedPurchases
    if (storeFilter !== 'all') list = list.filter((p) => (p.store || '') === storeFilter)
    if (flaggedOnly) list = list.filter((p) => p.flagged)
    return list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortedPlannedPurchases, storeFilter, flaggedOnly])

  // Defaults to whatever the store filter is showing; selection mode passes
  // just the ticked rows so you can print an arbitrary subset too.
  function printList(itemsToPrint = visiblePlannedPurchases) {
    const titleParts = ['Запланированная закупка']
    if (storeFilter !== 'all') titleParts.push(storeFilter)
    if (flaggedOnly) titleParts.push('отмеченные')
    if (includeDate && printDate) titleParts.push(formatRu(parseLocalDate(printDate)))
    printReport({
      type: 'shopping-list',
      title: titleParts.join(' — '),
      items: itemsToPrint.map((p) => shoppingPrintItem(
        p,
        recountCatalog.find((pr) => String(pr.id) === String(p.productId)),
        // Only worth calling out the store when the printed list mixes
        // several of them — filtered to one store, every row would repeat
        // the same name for nothing.
        storeFilter === 'all',
      )),
    })
  }

  const lowStockNotPlanned = useMemo(() => {
    return recountCatalog
      .filter((product) => !product.archived)
      .map((product) => ({ product, ...computeBalance(product.id, { recounts, purchases, productions, recipes, waste: catalogWaste }, now) }))
      .filter((row) => {
        const min = Number(row.product.minQty)
        return min > 0 && row.balance !== null && row.balance <= min && !findPlannedByProduct(row.product.id)
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recountCatalog, recounts, purchases, productions, recipes, plannedPurchases, catalogWaste])

  return (
    <div className="pb-4">
      {lowStockNotPlanned.length > 0 && (
        <Section
          title={`Мало на складе — добавить в закупку? (${lowStockNotPlanned.length})`}
          icon={AlertTriangle}
          right={
            <button onClick={() => setLowStockExpanded((v) => !v)} className="text-xs font-semibold text-orange-600">
              {lowStockExpanded ? 'Свернуть' : 'Показать'}
            </button>
          }
        >
          {lowStockExpanded && (
            <div className="flex flex-col gap-2">
              {lowStockNotPlanned.map((row) => (
                <div
                  key={row.product.id}
                  className="flex items-center justify-between gap-2 rounded-xl border-2 border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-900/30 px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-200 truncate">{row.product.name}</p>
                    <p className="text-xs text-red-600 dark:text-red-400">
                      Остаток: {formatQtyForDisplay(row.balance, row.product.unit)}
                      {(() => {
                        const approx = formatReferenceQty(row.balance, row.product)
                        return approx && <span className="text-red-400"> ({approx})</span>
                      })()}
                    </p>
                  </div>
                  <button
                    onClick={() => addFromLowStock(row.product)}
                    className="shrink-0 min-h-[36px] px-3 flex items-center justify-center gap-1.5 rounded-lg bg-red-600 active:bg-red-700 text-white text-xs font-semibold"
                  >
                    <Plus size={14} /> В закупку
                  </button>
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      <Section title="Импорт из меню" icon={Calendar}>
        <p className="text-xs text-slate-500 mb-2">
          За выбранный период (можно один день) соберёт все ингредиенты по рецептам
          запланированных блюд в один список — со склада ничего не спишет, только
          подскажет, что понадобится. Товары, которые уже в закупке, не трогает.
        </p>
        <div className="flex gap-2 mb-2">
          <div className="flex-1 min-w-0">
            <input
              type="date"
              className={inputClass}
              value={menuImportFrom}
              onChange={(e) => setMenuImportRange(e.target.value, menuImportTo)}
            />
          </div>
          <div className="flex-1 min-w-0">
            <input
              type="date"
              className={inputClass}
              value={menuImportTo}
              onChange={(e) => setMenuImportRange(menuImportFrom, e.target.value)}
            />
          </div>
        </div>
        {menuImportDishes.length > 0 && (
          <div className="flex flex-col gap-1.5 mb-3">
            {menuImportDishes.map((d) => {
              const checked = !menuImportExcluded.has(d.key)
              return (
                <label
                  key={d.key}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${
                    checked ? 'border-slate-200 dark:border-slate-700' : 'border-slate-100 dark:border-slate-800 opacity-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleMenuImportDish(d.key)}
                    className="shrink-0 w-5 h-5 accent-orange-500"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-slate-700 dark:text-slate-200 truncate">
                      {d.dish}{d.qty ? ` — ${d.qty}` : ''}
                    </p>
                    <p className="text-xs text-slate-400">
                      {formatRu(d.date)}{!d.recipe && ' · нет рецепта'}
                    </p>
                  </div>
                </label>
              )
            })}
          </div>
        )}
        <BigButton onClick={importFromMenu} icon={Calendar} disabled={menuImportDishes.length === 0}>
          Импортировать из меню
        </BigButton>
        {menuImportResult && (
          <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 mt-2">
            {menuImportResult}
          </p>
        )}
      </Section>

      <Section
        title="Импорт из Google Таблиц"
        icon={Upload}
        right={
          <button onClick={() => setShowImport((v) => !v)} className="text-xs font-semibold text-orange-600">
            {showImport ? 'Скрыть' : 'Показать'}
          </button>
        }
      >
        {showImport && (
          <>
            <p className="text-xs text-slate-500 mb-2">
              Столбцы: <b>Продукт, Кол-во</b> (можно с единицей: «600 г», «4 шт.») — по одной
              позиции на строку. Выделите в Google Таблице → Ctrl+C → вставьте сюда. Товары,
              которых ещё нет в каталоге, будут созданы автоматически.
            </p>
            <textarea
              className={inputClass + ' h-28 py-2'}
              placeholder={'Куриное филе\t2\nМорковь\t3'}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
            />
            <div className="flex gap-2 mt-2">
              <BigButton onClick={importPlanned} icon={Upload} disabled={!importText.trim()}>
                Импортировать в закупку
              </BigButton>
              <button
                onClick={() => { setShowImport(false); setImportText(''); setImportResult(null) }}
                className="shrink-0 w-12 h-12 flex items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-500"
              >
                <X size={18} />
              </button>
            </div>
          </>
        )}
        {importResult && (
          <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 mt-2">
            {importResult}
          </p>
        )}
      </Section>

      <Section
        title={
          storeFilter === 'all'
            ? `Запланированная закупка (${plannedPurchases.length})`
            : `Запланированная закупка (${visiblePlannedPurchases.length} из ${plannedPurchases.length})`
        }
        icon={ShoppingBasket}
        right={
          selectionMode ? (
            <button onClick={toggleSelectionMode} className="text-xs font-semibold text-slate-500 whitespace-nowrap">
              Готово
            </button>
          ) : (
            <div className="flex items-center gap-3">
              {plannedPurchases.length > 0 && (
                <button onClick={toggleSelectionMode} className="text-xs font-semibold text-orange-600 whitespace-nowrap">
                  Выбрать
                </button>
              )}
              {/* Wrapped, not passed directly: the click event would land in
                  printList's itemsToPrint parameter and break its default. */}
              <button
                onClick={() => shareToKeep('Закупка', visiblePlannedPurchases, plannedProduct)}
                disabled={visiblePlannedPurchases.length === 0}
                className="text-xs font-semibold text-orange-600 whitespace-nowrap flex items-center gap-1 disabled:opacity-40"
                title="Отправить список в Google Keep (наименование — количество, единица)"
              >
                <Share2 size={14} /> В Keep
              </button>
              <PrintButton onClick={() => printList()} label="Печать" />
            </div>
          )
        }
      >
        <p className="text-xs text-slate-500 mb-3">
          {shareNote && (
            <span className="block mb-2 font-semibold text-green-700 dark:text-green-400">{shareNote}</span>
          )}
          Список того, что нужно купить — не по факту, а то, что запланировано. Когда товар
          реально куплен, нажмите ✓ дважды (кнопка станет оранжевой — второе нажатие
          подтверждает) — он попадёт в «Приход» (вкладка Склад → Остатки) и автоматически
          обновит остаток.
        </p>
        <div className="flex gap-2 mb-3">
          <div className="flex-1 min-w-0">
            <input
              ref={productInputRef}
              className={inputClass}
              placeholder="Продукт…"
              value={form.productName}
              onChange={(e) => { setForm((f) => ({ ...f, productName: e.target.value })); setShowProductSuggestions(true) }}
              onFocus={() => setShowProductSuggestions(true)}
              onBlur={() => setTimeout(() => setShowProductSuggestions(false), 150)}
            />
            {showProductSuggestions && productSuggestions.length > 0 && dropdownRect && createPortal(
              <div
                style={{
                  position: 'fixed',
                  top: dropdownRect.top,
                  left: dropdownRect.left,
                  width: dropdownRect.width,
                  maxHeight: dropdownRect.maxHeight,
                }}
                className="z-50 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg overflow-y-auto"
              >
                {productSuggestions.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => { setForm((f) => ({ ...f, productName: p.name })); setShowProductSuggestions(false) }}
                    className="w-full text-left px-3 py-2 text-sm text-slate-700 dark:text-slate-200 active:bg-slate-100 dark:active:bg-slate-700 border-b border-slate-100 dark:border-slate-700 last:border-0"
                  >
                    {p.name}
                  </button>
                ))}
              </div>,
              document.body
            )}
          </div>
          <div className="w-20 shrink-0">
            <input
              type="text"
              inputMode="decimal"
              className={inputClass}
              placeholder="Кол-во"
              value={form.qty}
              onChange={(e) => setForm((f) => ({ ...f, qty: sanitizeDecimal(e.target.value) }))}
            />
          </div>
          <button
            onClick={addManual}
            className="shrink-0 w-12 h-12 flex items-center justify-center rounded-xl bg-orange-500 active:bg-orange-600 text-white"
          >
            <Plus size={20} />
          </button>
        </div>
        {error && (
          <p className="text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-xl px-3 py-2 mb-3">
            {error}
          </p>
        )}

        {plannedPurchases.length > 0 && (
          <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-2 rounded-2xl bg-slate-50 dark:bg-slate-900/40 border border-slate-100 dark:border-slate-700 p-1.5">
            {/* how the list is ordered */}
            <div className="flex rounded-full bg-slate-200/70 dark:bg-slate-700 p-0.5 shadow-inner">
              {[['category', 'Рубрики', LayoutGrid], ['store', 'Магазины', Store]].map(([key, label, Icon]) => (
                <button
                  key={key}
                  onClick={() => setSortMode(key)}
                  className={`min-h-[30px] px-3 rounded-full text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 ${
                    sortMode === key
                      ? 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 shadow-sm'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Icon size={13} /> {label}
                </button>
              ))}
            </div>

            {/* show one store only */}
            {storesInUse.length > 0 && (
              <>
                <span className="hidden sm:block w-px h-5 bg-slate-200 dark:bg-slate-600" />
                <div className="flex gap-1 overflow-x-auto max-w-full">
                  {['all', ...storesInUse].map((s) => (
                    <button
                      key={s}
                      onClick={() => setStoreFilter(s)}
                      className={`shrink-0 min-h-[30px] px-3 rounded-full text-xs font-semibold whitespace-nowrap border ${
                        storeFilter === s
                          ? 'bg-orange-100 border-orange-300 text-orange-700 dark:bg-orange-900/40 dark:border-orange-700 dark:text-orange-300'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {s === 'all' ? 'Все' : s}
                    </button>
                  ))}
                </div>
              </>
            )}

            <div className="flex items-center gap-1 ml-auto">
              {flaggedCount > 0 && (
                <button
                  onClick={() => setFlaggedOnly((v) => !v)}
                  title="Только отмеченные флажком"
                  className={`min-h-[30px] px-2.5 rounded-full text-xs font-semibold whitespace-nowrap flex items-center gap-1 border ${
                    flaggedOnly
                      ? 'bg-amber-500 border-amber-500 text-white'
                      : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Flag size={12} fill="currentColor" /> {flaggedCount}
                </button>
              )}
              <button
                onClick={() => setIncludeDate((v) => !v)}
                title="Указать дату на печати"
                className={`min-h-[30px] px-2.5 rounded-full text-xs font-semibold whitespace-nowrap flex items-center gap-1 border ${
                  includeDate
                    ? 'bg-orange-100 border-orange-300 text-orange-700 dark:bg-orange-900/40 dark:border-orange-700 dark:text-orange-300'
                    : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Calendar size={12} /> Дата
              </button>
              {includeDate && (
                <input
                  type="date"
                  className={inputClass + ' h-[30px] min-h-0 py-0 px-2 text-xs w-auto rounded-full'}
                  value={printDate}
                  onChange={(e) => setPrintDate(e.target.value)}
                />
              )}
            </div>
          </div>
        )}

        {selectionMode && (
          <div className="rounded-xl border border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/30 p-2.5 mb-3">
            <div className="flex items-center justify-between gap-2 mb-2">
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Выбрано: {selectedIds.size}
              </p>
              <div className="flex items-center gap-3">
                <button onClick={selectAllVisible} className="text-xs font-semibold text-orange-600 whitespace-nowrap">
                  Выбрать все ({visiblePlannedPurchases.length})
                </button>
                {selectedIds.size > 0 && (
                  <button onClick={clearSelection} className="text-xs font-semibold text-slate-500 whitespace-nowrap">
                    Снять
                  </button>
                )}
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => printList(visiblePlannedPurchases.filter((p) => selectedIds.has(p.id)))}
                disabled={selectedIds.size === 0}
                className="flex-1 min-h-[44px] px-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                <Printer size={16} /> Печать ({selectedIds.size})
              </button>
              <button
                onClick={() => shareToKeep('Закупка', visiblePlannedPurchases.filter((p) => selectedIds.has(p.id)), plannedProduct)}
                disabled={selectedIds.size === 0}
                className="flex-1 min-h-[44px] px-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                <Share2 size={16} /> В Keep ({selectedIds.size})
              </button>
              <button
                onClick={() => (confirmingBulkDelete ? deleteSelected() : setConfirmingBulkDelete(true))}
                disabled={selectedIds.size === 0}
                className={`flex-1 min-h-[44px] px-3 rounded-xl text-white text-sm font-semibold disabled:opacity-40 ${
                  confirmingBulkDelete ? 'bg-red-700 active:bg-red-800' : 'bg-red-600 active:bg-red-700'
                }`}
              >
                {confirmingBulkDelete ? `Точно? (${selectedIds.size})` : `Удалить (${selectedIds.size})`}
              </button>
            </div>
            <button
              onClick={() => (archiveForm ? setArchiveForm(null) : openArchiveForm())}
              disabled={selectedIds.size === 0}
              className="mt-2 w-full min-h-[44px] px-3 rounded-xl bg-slate-700 active:bg-slate-800 dark:bg-slate-600 text-white text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
            >
              <Archive size={16} /> В архив ({selectedIds.size})
            </button>
            {archiveForm && selectedIds.size > 0 && (
              <div className="mt-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-2.5">
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">На какие даты эта закупка</p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs text-slate-500">
                    с
                    <input type="date" className={inputClass + ' mt-0.5'} value={archiveForm.from}
                      onChange={(e) => setArchiveForm((f) => ({ ...f, from: e.target.value }))} />
                  </label>
                  <label className="text-xs text-slate-500">
                    по
                    <input type="date" className={inputClass + ' mt-0.5'} value={archiveForm.to}
                      onChange={(e) => setArchiveForm((f) => ({ ...f, to: e.target.value }))} />
                  </label>
                </div>
                <input
                  className={inputClass + ' mt-2 text-sm'}
                  placeholder="Название (необязательно), например «Шаббат»"
                  value={archiveForm.title}
                  onChange={(e) => setArchiveForm((f) => ({ ...f, title: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter') archiveSelected() }}
                />
                <div className="grid grid-cols-2 gap-2 mt-2">
                  <button onClick={archiveSelected} className="min-h-[44px] rounded-xl bg-orange-500 active:bg-orange-600 text-white text-sm font-semibold">
                    Отправить ({selectedIds.size})
                  </button>
                  <button onClick={() => setArchiveForm(null)} className="min-h-[44px] rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-sm font-semibold">
                    Отмена
                  </button>
                </div>
              </div>
            )}
            <div className="mt-2.5 pt-2.5 border-t border-orange-200 dark:border-orange-800">
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                <Store size={13} /> Магазин для выбранных
              </p>
              <div className="flex gap-2">
                <input
                  list="all-known-stores"
                  className={inputClass + ' flex-1 min-w-0 text-sm'}
                  placeholder="Магазин…"
                  value={bulkStore}
                  onChange={(e) => { setBulkStore(e.target.value); setBulkNote(null) }}
                  onKeyDown={(e) => { if (e.key === 'Enter') assignStoreToSelected(bulkStore) }}
                />
                <button
                  onClick={() => assignStoreToSelected(bulkStore)}
                  disabled={selectedIds.size === 0 || !bulkStore.trim()}
                  className="shrink-0 min-h-[48px] px-4 rounded-xl bg-orange-500 active:bg-orange-600 text-white text-sm font-semibold disabled:opacity-40"
                >
                  Назначить
                </button>
              </div>
              {allKnownStores.length > 0 && (
                <div className="flex gap-1.5 flex-wrap mt-2">
                  {allKnownStores.map((s) => (
                    <button
                      key={s}
                      onClick={() => { setBulkStore(s); setBulkNote(null) }}
                      className={`min-h-[30px] px-3 rounded-full text-xs font-semibold ${
                        bulkStore.trim().toLowerCase() === s.toLowerCase()
                          ? 'bg-orange-500 text-white'
                          : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
              {selectedIds.size > 0 && (
                <button onClick={() => assignStoreToSelected('')} className="mt-2 text-xs font-semibold text-slate-500">
                  Снять магазин у выбранных
                </button>
              )}
              {bulkNote && <p className="mt-2 text-xs font-semibold text-green-700 dark:text-green-400">{bulkNote}</p>}
            </div>
          </div>
        )}

        {/* One shared list for every row's store field — see allKnownStores */}
        <datalist id="all-known-stores">
          {allKnownStores.map((s) => <option key={s} value={s} />)}
        </datalist>

        {plannedPurchases.length === 0 && (
          <p className="text-sm text-slate-400 text-center py-3">Список закупки пуст</p>
        )}
        {plannedPurchases.length > 0 && visiblePlannedPurchases.length === 0 && (
          <p className="text-sm text-slate-400 text-center py-3">
            {storeFilter === 'all' ? 'Нет отмеченных товаров' : `Нет товаров для «${storeFilter}»`}
          </p>
        )}
        <div className="flex flex-col gap-2">
          {visiblePlannedPurchases.map((p, idx) => {
            const storeName = (p.store || '').trim()
            const prevStore = idx > 0 ? (visiblePlannedPurchases[idx - 1].store || '').trim() : null
            const showStoreHeader = sortMode === 'store' && (idx === 0 || storeName !== prevStore)
            const storeGroupCount = showStoreHeader
              ? visiblePlannedPurchases.filter((x) => (x.store || '').trim() === storeName).length
              : 0
            const product = recountCatalog.find((pr) => String(pr.id) === String(p.productId))
            const { balance } = product
              ? computeBalance(product.id, { recounts, purchases, productions, recipes, waste: catalogWaste }, now)
              : { balance: null }
            const hasComment = !!p.comment
            const commentOpen = openPlannedComment === p.id
            const storeOpen = openPlannedStore === p.id
            const isSelected = selectedIds.has(p.id)
            return (
              <Fragment key={p.id}>
              {showStoreHeader && (
                <p className="flex items-center gap-1.5 mt-2 first:mt-0 text-xs font-bold uppercase tracking-wide text-orange-700 dark:text-orange-300">
                  <Store size={13} /> {storeName || 'Без магазина'} <span className="font-semibold text-slate-400">({storeGroupCount})</span>
                </p>
              )}
              <div
                className={`rounded-xl border px-3 py-2 ${
                  selectionMode && isSelected
                    ? 'border-orange-400 bg-orange-50 dark:border-orange-600 dark:bg-orange-950/30'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {selectionMode && (
                    <button
                      onClick={() => toggleSelected(p.id)}
                      className={`shrink-0 w-7 h-7 rounded-md border-2 flex items-center justify-center ${
                        isSelected ? 'bg-orange-500 border-orange-500' : 'border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      {isSelected && <Check size={16} strokeWidth={3} className="text-white" />}
                    </button>
                  )}
                  <div
                    className="flex-1 min-w-[9rem]"
                    onClick={selectionMode ? () => toggleSelected(p.id) : undefined}
                  >
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-200 truncate">
                      {product?.name || '?'}
                    </p>
                    <p className="text-xs text-slate-400">
                      {product?.unit}
                      {balance !== null && ` · остаток: ${formatQtyForDisplay(balance, product?.unit)}`}
                      {balance !== null && (() => {
                        const approx = product ? formatReferenceQty(balance, product) : null
                        return approx ? ` (${approx})` : ''
                      })()}
                    </p>
                    {p.dishes?.length > 0 && (
                      <p className="text-xs text-slate-400">{p.dishes.join(', ')}</p>
                    )}
                  </div>
                  <div className="w-20 shrink-0">
                    <input
                      type="text"
                      inputMode="decimal"
                      className={inputClass + ' text-center'}
                      value={p.qty}
                      onChange={(e) => updateQty(p.id, sanitizeDecimal(e.target.value))}
                    />
                    {['г', 'мл'].includes(product?.unit) && Math.abs(Number(p.qty)) >= 1000 && (
                      <p className="text-[10px] text-slate-400 text-center mt-0.5">
                        {formatQtyForDisplay(p.qty, product.unit)}
                      </p>
                    )}
                    {product && formatReferenceQty(p.qty, product) && (
                      <p className="text-[10px] text-slate-400 text-center mt-0.5">
                        {formatReferenceQty(p.qty, product)}
                      </p>
                    )}
                  </div>
                  {!selectionMode && (
                    <div className="flex items-center gap-0.5 ml-auto">
                      <button
                        onClick={() => toggleFlag(p.id)}
                        className={`shrink-0 w-9 h-9 flex items-center justify-center rounded-lg ${
                          p.flagged ? 'text-amber-500' : 'text-slate-300 dark:text-slate-600'
                        }`}
                        title={p.flagged ? 'Снять отметку' : 'Обратить внимание'}
                      >
                        <Flag size={17} fill={p.flagged ? 'currentColor' : 'none'} />
                      </button>
                      <button
                        onClick={() => setOpenPlannedStore(storeOpen ? null : p.id)}
                        className={`shrink-0 w-9 h-9 flex items-center justify-center rounded-lg ${
                          p.store ? 'text-orange-600' : 'text-slate-400 dark:text-slate-500'
                        }`}
                        title="Магазин"
                      >
                        <Store size={16} />
                      </button>
                      <button
                        onClick={() => setOpenPlannedComment(commentOpen ? null : p.id)}
                        className={`shrink-0 w-9 h-9 flex items-center justify-center rounded-lg ${
                          hasComment ? 'text-orange-600' : 'text-slate-400 dark:text-slate-500'
                        }`}
                        title="Комментарий"
                      >
                        <MessageSquare size={16} />
                      </button>
                      <ConfirmMarkButton
                        confirming={armedPurchaseIds.includes(p.id)}
                        onArm={() => setArmedPurchaseIds((prev) => [...prev, p.id])}
                        onConfirm={() => markPurchased(p)}
                      />
                      <ConfirmDeleteButton onConfirm={() => remove(p.id)} />
                    </div>
                  )}
                </div>
                {storeOpen && (
                  <input
                    list="all-known-stores"
                    className={inputClass + ' mt-2 text-sm'}
                    placeholder="Магазин — выберите или впишите новый"
                    value={p.store || ''}
                    onChange={(e) => setPlannedStore(p.id, e.target.value)}
                    onBlur={(e) => commitPlannedStore(p.productId, e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur() }}
                    autoFocus
                  />
                )}
                {!storeOpen && p.store && (
                  <p className="text-xs text-orange-600 mt-1.5">🏪 {p.store}</p>
                )}
                {commentOpen && (
                  <textarea
                    className={inputClass + ' mt-2 h-16 py-2 text-sm'}
                    placeholder="Комментарий"
                    value={p.comment || ''}
                    onChange={(e) => setPlannedComment(p.id, e.target.value)}
                    autoFocus
                  />
                )}
                {!commentOpen && hasComment && (
                  <p className="text-xs text-orange-600 mt-1.5">💬 {p.comment}</p>
                )}
              </div>
              </Fragment>
            )
          })}
        </div>
      </Section>

      <Section title={`Архив закупок (${purchaseArchive.length})`} icon={Archive} fold="shopping-archive">
        {sortedArchive.length === 0 && (
          <p className="text-sm text-slate-400">
            Пока пусто. Чтобы убрать закупку сюда: «Выбрать» → отметьте позиции → «В архив» и укажите даты.
          </p>
        )}
        {sortedArchive.map((a) => {
          const open = openArchiveId === a.id
          return (
            <div key={a.id} className="mb-2 rounded-xl border border-slate-200 dark:border-slate-700">
              <button
                onClick={() => setOpenArchiveId(open ? null : a.id)}
                className="w-full flex items-center gap-2 px-3 min-h-[52px] text-left"
              >
                {open ? <ChevronDown size={16} className="shrink-0 text-slate-400" /> : <ChevronRight size={16} className="shrink-0 text-slate-400" />}
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold text-slate-800 dark:text-slate-100">{archivePeriod(a)}</span>
                  <span className="block text-xs text-slate-500 truncate">
                    {a.title ? `${a.title} · ` : ''}{a.items.length} поз.
                  </span>
                </span>
              </button>
              {open && (
                <div className="px-3 pb-3">
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-900/50 divide-y divide-slate-200 dark:divide-slate-700 mb-2">
                    {a.items.map((it) => {
                      const product = archiveProduct(it)
                      const ref = formatReferenceQty(it.qty, product)
                      return (
                        <div key={it.id} className="flex items-start justify-between gap-2 px-2.5 py-1.5 text-sm">
                          <span className="min-w-0">
                            <span className="text-slate-800 dark:text-slate-100">{product.name || '?'}</span>
                            {(it.store || it.comment) && (
                              <span className="block text-xs text-orange-600">
                                {it.store ? `🏪 ${it.store}` : ''}{it.store && it.comment ? ' · ' : ''}{it.comment ? `💬 ${it.comment}` : ''}
                              </span>
                            )}
                          </span>
                          <span className="shrink-0 text-right font-semibold text-slate-700 dark:text-slate-200">
                            {formatQtyForDisplay(it.qty, product.unit || '')}
                            {ref && <span className="block text-xs font-normal text-slate-500">{ref}</span>}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <button
                      onClick={() => shareToKeep(['Закупка', a.title, archivePeriod(a)].filter(Boolean).join(' — '), a.items, archiveProduct)}
                      className="min-h-[44px] rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 text-sm font-semibold flex items-center justify-center gap-1.5"
                    >
                      <Share2 size={15} /> В Keep
                    </button>
                    <button onClick={() => printArchive(a)} className="min-h-[44px] rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 text-sm font-semibold flex items-center justify-center gap-1.5">
                      <Printer size={15} /> Печать
                    </button>
                    <button onClick={() => restoreArchive(a)} className="min-h-[44px] rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 text-sm font-semibold flex items-center justify-center gap-1.5" title="Вернуть все позиции в запланированную закупку">
                      <Undo2 size={15} /> Вернуть
                    </button>
                    <button
                      onClick={() => (confirmDeleteArchiveId === a.id ? deleteArchive(a) : setConfirmDeleteArchiveId(a.id))}
                      className={`min-h-[44px] rounded-xl text-white text-sm font-semibold ${confirmDeleteArchiveId === a.id ? 'bg-red-700' : 'bg-red-600'}`}
                    >
                      {confirmDeleteArchiveId === a.id ? 'Точно?' : 'Удалить'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </Section>
    </div>
  )
}
