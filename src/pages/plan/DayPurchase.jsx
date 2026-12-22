import { useEffect, useMemo, useRef, useState } from 'react'
import { X, Printer, ShoppingBasket, RotateCcw, Undo2, Check } from 'lucide-react'
import { writePaths } from '../../plan/planStore'
import { dayTitle } from '../../plan/calc'
import { computeDayPurchase, withEdits, mergeIntoPlanned, recipeKey, toNumber } from '../../plan/dayPurchase'
import { printReport } from '../../utils/printReport'
import { shoppingPrintItem, formatQtyForDisplay, formatReferenceQty } from '../../utils/unitDisplay'
import { uid } from '../../utils/id'
import { DraftInput } from './shared'
import { useEscape } from '../../plan/ui'

const fmtTime = (ms) => new Date(ms).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

// The day's purchase: everything the day's dishes need (recipes × guests / 10),
// editable, printable and sendable to the main «Закупка». Edits are kept on the
// day (see plan/dayPurchase.js), so they are there next time and on every device.
export default function DayPurchase({ plan, date, day, coll, bridge, onClose }) {
  useEscape(onClose)
  const [confirmExport, setConfirmExport] = useState(false)
  const [note, setNote] = useState(null)
  // the send button answers the tap: it turns green with a tick for a moment
  const [justSent, setJustSent] = useState(false)
  const timers = useRef([])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])
  const later = (fn, ms) => { timers.current.push(setTimeout(fn, ms)) }

  const recipeByKey = useMemo(() => new Map((bridge.recipes || []).map((r) => [recipeKey(r.id), r])), [bridge.recipes])
  const productById = useMemo(() => new Map((bridge.recountCatalog || []).map((p) => [String(p.id), p])), [bridge.recountCatalog])
  const purchase = day?.purchase || {}
  const { rows, meals, missing, noPersons } = useMemo(() => computeDayPurchase(day, recipeByKey), [day, recipeByKey])
  const list = useMemo(() => {
    const name = (r) => productById.get(String(r.productId))?.name || '?'
    return withEdits(rows, purchase).sort((a, b) => name(a).localeCompare(name(b), 'ru'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, purchase, productById])
  const active = list.filter((r) => !r.off)
  const removed = list.filter((r) => r.off)
  const hasEdits = !!(purchase.qty || purchase.off || purchase.skip)

  const meta = (label) => ({ action: 'update', entity: 'закупка дня', id: date, label: `${dayTitle(date)}: закупка — ${label}` })
  const productName = (pid) => productById.get(String(pid))?.name || '?'

  function setQty(r, value) {
    const v = String(value || '').trim()
    const n = toNumber(v)
    // empty, or back to the computed figure: drop the hand edit
    const keep = v && n !== null && n !== r.computed
    writePaths(coll, { [`${date}/purchase/qty/${r.productId}`]: keep ? v : null }, meta(`${productName(r.productId)} ${keep ? v : 'по расчёту'}`))
  }
  const setOff = (r, off) => writePaths(coll, { [`${date}/purchase/off/${r.productId}`]: off ? true : null }, meta(`${productName(r.productId)} ${off ? 'убран' : 'возвращён'}`))
  const setSkip = (d, skip) => writePaths(coll, { [`${date}/purchase/skip/${d.id}`]: skip ? true : null }, meta(`${d.label} ${skip ? 'не считать' : 'считать'}`))
  function reset() {
    writePaths(coll, { [`${date}/purchase/qty`]: null, [`${date}/purchase/off`]: null, [`${date}/purchase/skip`]: null }, meta('пересчитана заново'))
    setNote('Пересчитано заново по рецептам.')
  }

  function exportNow() {
    if (justSent) return
    if (purchase.exportedAt && !confirmExport) {
      setConfirmExport(true)
      // no second tap → the button goes back by itself
      later(() => setConfirmExport(false), 5000)
      return
    }
    // the message is worked out on the list as it is now; the write itself
    // goes through the updater so it adds to whatever is there at that moment
    const preview = mergeIntoPlanned(bridge.plannedPurchases || [], active, () => 'x')
    bridge.setPlannedPurchases((prev) => mergeIntoPlanned(prev || [], active, uid).next)
    writePaths(coll, { [`${date}/purchase/exportedAt`]: Date.now() }, meta('отправлена в «Закупку»'))
    setConfirmExport(false)
    setJustSent(true)
    later(() => setJustSent(false), 2200)
    try { navigator.vibrate?.(30) } catch { /* not on every device */ }
    setNote(`Отправлено в «Закупку»: новых позиций ${preview.added}${preview.summed ? `, прибавлено к уже имевшимся ${preview.summed}` : ''}.`)
  }

  function print() {
    printReport({
      type: 'shopping-list',
      title: ['Закупка', dayTitle(date), plan.title].filter(Boolean).join(' — '),
      items: active.map((r) => shoppingPrintItem({ productId: r.productId, qty: String(r.qty), dishes: r.dishes }, productById.get(String(r.productId)), false)),
    })
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div className="w-full sm:max-w-2xl max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-800" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2">
          <div className="min-w-0">
            <h3 className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2"><ShoppingBasket size={18} className="text-orange-500" /> Закупка на {dayTitle(date)}</h3>
            <p className="text-xs text-slate-500 truncate">{plan.title} · рецепты на 10 порций × гости / 10</p>
          </div>
          <button onClick={onClose} className="shrink-0 w-9 h-9 flex items-center justify-center rounded-full bg-slate-100 dark:bg-slate-700 text-slate-500" aria-label="Закрыть"><X size={18} /></button>
        </div>

        <div className="overflow-y-auto px-4 pb-3">
          {/* what is counted */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-900/50 p-2.5 mb-3 text-sm">
            {meals.length === 0 && <p className="text-slate-400">В этом дне нет приёмов с блюдами.</p>}
            {meals.map((m) => (
              <div key={m.id} className="mb-1.5 last:mb-0">
                <p className="font-semibold text-slate-700 dark:text-slate-200">
                  {m.time ? `${m.time} ` : ''}{m.name || '—'}
                  <span className="font-normal text-slate-500"> · {m.persons ? `${m.persons} чел. (×${Math.round(m.coef * 100) / 100})` : 'гости не указаны — на 10 порций'}</span>
                </p>
                {m.dishes.map((d) => (
                  <label key={d.id} className={`flex items-center gap-2 pl-1 min-h-[30px] ${d.skipped ? 'text-slate-400 line-through' : 'text-slate-600 dark:text-slate-300'}`}>
                    <input type="checkbox" className="w-4 h-4 accent-orange-500" checked={!d.skipped} onChange={(e) => setSkip(d, !e.target.checked)} />
                    <span className="min-w-0">{d.label || '—'}{!d.recipe && <span className="ml-1 text-xs text-red-600 no-underline">нет рецепта</span>}</span>
                  </label>
                ))}
              </div>
            ))}
          </div>
          {(missing.length > 0 || noPersons.length > 0) && (
            <div className="mb-3 text-xs rounded-lg border border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/30 p-2 text-slate-700 dark:text-slate-200">
              {missing.length > 0 && <p>Не посчитано (нет рецепта с ингредиентами): {missing.join(', ')}</p>}
              {noPersons.length > 0 && <p>Не указано число гостей: {noPersons.join(', ')} — посчитано на 10 порций.</p>}
            </div>
          )}

          {/* the list */}
          {active.length === 0 && removed.length === 0 && meals.length > 0 && (
            <p className="text-sm text-slate-400 mb-2">Нечего закупать: у блюд нет рецептов с ингредиентами.</p>
          )}
          <div className="divide-y divide-slate-100 dark:divide-slate-700">
            {active.map((r) => {
              const p = productById.get(String(r.productId))
              const unit = p?.unit || ''
              const big = formatQtyForDisplay(r.qty, unit)
              const ref = p ? formatReferenceQty(r.qty, p) : null
              return (
                <div key={r.productId} className="flex items-center gap-2 py-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{p?.name || '?'}</p>
                    <p className="text-xs text-slate-400 truncate">{r.dishes.join(', ')}</p>
                    {r.edited && <p className="text-xs text-orange-600">изменено, по расчёту {r.computed} {unit}</p>}
                  </div>
                  <div className="shrink-0 w-28">
                    <div className="flex items-center gap-1">
                      <DraftInput value={r.qty} inputMode="decimal" onCommit={(v) => setQty(r, v)} className="text-right" />
                      <span className="text-xs text-slate-500 w-6">{unit}</span>
                    </div>
                    {(big !== `${r.qty} ${unit}`.trim() || ref) && (
                      <p className="text-[11px] text-slate-500 text-right pr-7">{ref || big}</p>
                    )}
                  </div>
                  <button onClick={() => setOff(r, true)} className="shrink-0 w-9 h-9 flex items-center justify-center rounded-full text-slate-400 active:bg-slate-100 dark:active:bg-slate-700" title="Убрать из закупки" aria-label="Убрать из закупки"><X size={17} /></button>
                </div>
              )
            })}
          </div>
          {removed.length > 0 && (
            <div className="mt-2 text-xs text-slate-500">
              Убрано: {removed.map((r, i) => (
                <span key={r.productId}>
                  {i > 0 && ', '}
                  <button onClick={() => setOff(r, false)} className="underline inline-flex items-center gap-0.5" title="Вернуть в список"><Undo2 size={11} />{productName(r.productId)}</button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="border-t border-slate-100 dark:border-slate-700 p-3">
        {note
          ? <p key={note} className="mb-2 text-sm font-semibold text-green-700 dark:text-green-400 animate-pop-in">{note}</p>
          : purchase.exportedAt && <p className="mb-2 text-xs text-slate-500">Уже отправлялась в «Закупку» {fmtTime(purchase.exportedAt)}.</p>}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <button
            onClick={exportNow}
            disabled={active.length === 0}
            className={`col-span-2 sm:col-span-1 min-h-[48px] rounded-xl text-white text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40 active:scale-95 ${
              justSent ? 'bg-green-600 scale-[1.03] shadow-lg shadow-green-600/30' : confirmExport ? 'bg-red-600' : 'bg-orange-500 active:bg-orange-600'
            }`}
          >
            {justSent
              ? <><Check size={18} strokeWidth={3} /> Отправлено</>
              : <><ShoppingBasket size={16} /> {confirmExport ? 'Уже отправляли — ещё раз?' : `В «Закупку» (${active.length})`}</>}
          </button>
          <button onClick={print} disabled={active.length === 0} className="min-h-[48px] rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40">
            <Printer size={16} /> Печать
          </button>
          <button onClick={reset} disabled={!hasEdits} className="min-h-[48px] rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40" title="Убрать все ручные правки и посчитать по рецептам">
            <RotateCcw size={16} /> Пересчитать
          </button>
        </div>
        </div>
      </div>
    </div>
  )
}
