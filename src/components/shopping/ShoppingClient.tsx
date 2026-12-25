'use client'

import { useState, useEffect, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { formatQtyUnit } from '@/lib/shopping/format-quantity'
import { usePostHog } from 'posthog-js/react'
import { Copy, Check, Trash2, Plus, Undo2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import type { RealtimeChannel } from '@supabase/supabase-js'
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { trackMilestone } from '@/lib/analytics/milestones'
import { useTour } from '@/components/tour/TourProvider'
import { ShoppingItemRow } from './ShoppingItemRow'
import type { ShoppingList, ShoppingItem, ShoppingCategory } from '@/types/database'

interface Props {
  initialList: ShoppingList | null
  initialItems: ShoppingItem[]
  initialCategories: ShoppingCategory[]
  initialRecipeNames: Record<string, string>
}

/** How long the undo bar stays after the last undoable action. */
const UNDO_TIMEOUT_MS = 8000

type UndoAction =
  | { type: 'check' | 'delete'; item: ShoppingItem }
  | { type: 'clear'; items: ShoppingItem[]; generatedWeeks: string[] }

/** Groups items by category, in the household's category order; uncategorized items go last. */
function sortItems(items: ShoppingItem[], categories: ShoppingCategory[]): ShoppingItem[] {
  const catOrder = new Map(categories.map((c, i) => [c.name, i]))
  const rank = (item: ShoppingItem) => (item.category ? (catOrder.get(item.category) ?? 999) : 999)
  return [...items].sort((a, b) => rank(a) - rank(b) || a.sort_order - b.sort_order)
}

/** Whether the server accepted the request; being offline counts as a failure. */
async function send(url: string, method: string, body?: unknown): Promise<boolean> {
  try {
    const res = await fetch(url, body === undefined ? { method } : {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return res.ok
  } catch {
    return false
  }
}

interface SortableRowProps {
  item: ShoppingItem
  recipeNames: Record<string, string>
  onCheck: (id: string, checked: boolean) => void
  onUpdate: (id: string, changes: Partial<Pick<ShoppingItem, 'name' | 'quantity' | 'unit' | 'category'>>) => void
  onDelete: (id: string) => void
  isNewItem?: boolean
  onCreateBelow?: (id: string) => void
}

function SortableRow({ item, ...rowProps }: SortableRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id })
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : undefined,
    zIndex: isDragging ? 10 : undefined,
    position: isDragging ? 'relative' as const : undefined,
  }
  return (
    <div ref={setNodeRef} style={style}>
      <ShoppingItemRow
        item={item}
        dragHandleListeners={listeners}
        dragHandleAttributes={attributes as unknown as Record<string, unknown>}
        {...rowProps}
      />
    </div>
  )
}

export function ShoppingClient({ initialList, initialItems, initialCategories, initialRecipeNames }: Props) {
  const t = useTranslations('shopping')
  const tCommon = useTranslations('common')
  const [list] = useState<ShoppingList | null>(initialList)
  const [items, setItems] = useState<ShoppingItem[]>(() => sortItems(initialItems, initialCategories))
  const [pendingItemIds, setPendingItemIds] = useState<Set<string>>(() => new Set())
  const [categories] = useState<ShoppingCategory[]>(initialCategories)
  const [recipeNames] = useState<Record<string, string>>(initialRecipeNames)
  const [copied, setCopied] = useState(false)
  const [showClearConfirm, setShowClearConfirm] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  // Most recent last. Only holds changes the server has saved, so an undo can't overtake them.
  const [undoStack, setUndoStack] = useState<UndoAction[]>([])
  const generatedWeeksRef = useRef(initialList?.generated_weeks ?? [])

  const posthog = usePostHog()

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
  )

  useEffect(() => {
    posthog.capture('shopping_list_viewed')
  }, [posthog])

  useEffect(() => {
    if (undoStack.length === 0) return
    const timer = setTimeout(() => setUndoStack([]), UNDO_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [undoStack])

  useEffect(() => {
    if (!list) return
    const supabase = createClient()
    let channel: RealtimeChannel | null = null
    let cancelled = false
    void (async () => {
      // Join as the signed-in user. The client hands realtime the session only once its
      // INITIAL_SESSION event fires, after this effect — a channel joined before that is
      // anonymous, and RLS then filters out every change.
      await supabase.realtime.setAuth()
      if (cancelled) return
      channel = supabase
        .channel(`shopping-${list.id}`)
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'shopping_items', filter: `shopping_list_id=eq.${list.id}` },
          (payload) => {
            const updated = payload.new as ShoppingItem
            setItems((prev) => prev.map((item) => item.id === updated.id ? updated : item))
          }
        )
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'shopping_items', filter: `shopping_list_id=eq.${list.id}` },
          (payload) => {
            const newItem = payload.new as ShoppingItem
            setItems((prev) => {
              if (prev.some((item) => item.id === newItem.id)) return prev
              return sortItems([...prev, newItem], categories)
            })
          }
        )
        .on(
          'postgres_changes',
          { event: 'DELETE', schema: 'public', table: 'shopping_items' },
          (payload) => {
            const deletedId = (payload.old as { id: string }).id
            setItems((prev) => prev.filter((item) => item.id !== deletedId))
          }
        )
        .subscribe()
    })()
    return () => {
      cancelled = true
      if (channel) void supabase.removeChannel(channel)
    }
  }, [list])

  // Resolves to whether the server saved the change, so the row can undo its
  // check-off animation when it didn't.
  async function handleCheck(id: string, checked: boolean): Promise<boolean> {
    if (checked) trackMilestone(posthog, 'shopping_item_checked')
    const item = items.find((i) => i.id === id)
    setItems((prev) => prev.map((item) => item.id === id ? { ...item, is_checked: checked } : item))
    if (await send(`/api/shopping/items/${id}`, 'PATCH', { is_checked: checked })) {
      setSaveFailed(false)
      if (checked && item) pushUndo({ type: 'check', item })
      return true
    }
    // Revert, so the screen never shows an item as done that the server still lists.
    setItems((prev) => prev.map((item) => item.id === id ? { ...item, is_checked: !checked } : item))
    setSaveFailed(true)
    return false
  }

  function pushUndo(action: UndoAction) {
    setUndoStack((prev) => [...prev, action])
  }

  /** Puts items back on screen; ones still there (checked off, so hidden) are replaced. */
  function putBack(restored: ShoppingItem[]) {
    const ids = new Set(restored.map((i) => i.id))
    setItems((prev) => sortItems([...prev.filter((i) => !ids.has(i.id)), ...restored], categories))
  }

  async function handleUndo() {
    const action = undoStack[undoStack.length - 1]
    if (!action || !list) return
    setUndoStack((prev) => prev.filter((a) => a !== action))

    let saved: boolean
    if (action.type === 'check') {
      const { id } = action.item
      const setChecked = (checked: boolean) =>
        setItems((prev) => sortItems(prev.map((i) => i.id === id ? { ...i, is_checked: checked } : i), categories))
      setChecked(false)
      saved = await send(`/api/shopping/items/${id}`, 'PATCH', { is_checked: false })
      if (!saved) setChecked(true)
    } else {
      const restored = action.type === 'clear' ? action.items : [action.item]
      const generatedWeeks = action.type === 'clear' ? action.generatedWeeks : []
      putBack(restored)
      saved = await send(`/api/shopping/list/${list.id}/items`, 'POST', {
        items: restored,
        generated_weeks: generatedWeeks,
      })
      if (saved) {
        if (action.type === 'clear') generatedWeeksRef.current = generatedWeeks
      } else {
        const ids = new Set(restored.map((i) => i.id))
        setItems((prev) => prev.filter((i) => !ids.has(i.id)))
      }
    }
    setSaveFailed(!saved)
    // Offer it again, so a dropped connection doesn't lose the items for good.
    if (!saved) pushUndo(action)
  }

  async function handleUpdate(id: string, changes: Partial<Pick<ShoppingItem, 'name' | 'quantity' | 'unit' | 'category'>>) {
    if (pendingItemIds.has(id)) {
      // Pending item: POST to create for real, then PATCH sort_order to keep position
      if (!changes.name?.trim()) {
        setItems((prev) => prev.filter((item) => item.id !== id))
        return
      }
      const pendingItem = items.find((i) => i.id === id)
      if (!list || !pendingItem) return
      const res = await fetch('/api/shopping/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          list_id: list.id,
          name: changes.name.trim(),
          category: pendingItem.category,
          quantity: null,
          unit: null,
        }),
      })
      if (!res.ok) throw new Error('Failed to save item')
      const created = await res.json() as ShoppingItem
      const targetOrder = pendingItem.sort_order
      await fetch(`/api/shopping/items/${created.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sort_order: targetOrder }),
      })
      setItems((prev) => prev.map((item) =>
        item.id === id ? { ...created, sort_order: targetOrder } : item
      ))
      setPendingItemIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
      return
    }
    setItems((prev) => prev.map((item) => item.id === id ? { ...item, ...changes } : item))
    await fetch(`/api/shopping/items/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(changes),
    })
  }

  async function handleDelete(id: string) {
    const item = items.find((i) => i.id === id)
    setItems((prev) => prev.filter((item) => item.id !== id))
    const wasPending = pendingItemIds.has(id)
    if (wasPending) {
      setPendingItemIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    } else if (item) {
      const saved = await send(`/api/shopping/items/${id}`, 'DELETE')
      setSaveFailed(!saved)
      if (saved) pushUndo({ type: 'delete', item })
      else putBack([item])
    }
  }

  function handleCreateBelow(afterId: string) {
    const afterIndex = items.findIndex((i) => i.id === afterId)
    const afterItem = items[afterIndex]
    if (!afterItem) return
    // Halfway to the next item of the same category, so the new one lands
    // between them. Items are grouped by category, so a next item in another
    // category does not bound it.
    const next = items[afterIndex + 1]
    const sortOrder = next && next.category === afterItem.category
      ? (afterItem.sort_order + next.sort_order) / 2
      : afterItem.sort_order + 1
    const pendingItem: ShoppingItem = {
      id: crypto.randomUUID(),
      shopping_list_id: list?.id ?? '',
      name: '',
      quantity: null,
      unit: null,
      category: afterItem.category,
      is_checked: false,
      sort_order: sortOrder,
      source_recipe_ids: [],
    }
    setPendingItemIds((prev) => new Set(prev).add(pendingItem.id))
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.id === afterId)
      if (idx === -1) return [...prev, pendingItem]
      const next = [...prev]
      next.splice(idx + 1, 0, pendingItem)
      return next
    })
  }

  // Blank item at the end of the list, opened in edit mode. Enter chains more items below it.
  function handleAddItem() {
    const pendingItem: ShoppingItem = {
      id: crypto.randomUUID(),
      shopping_list_id: list?.id ?? '',
      name: '',
      quantity: null,
      unit: null,
      category: null,
      is_checked: false,
      sort_order: items.reduce((max, i) => Math.max(max, i.sort_order), -1) + 1,
      source_recipe_ids: [],
    }
    setPendingItemIds((prev) => new Set(prev).add(pendingItem.id))
    setItems((prev) => [...prev, pendingItem])
  }

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return

    const visibles = items.filter((item) => !item.is_checked)
    const hiddens = items.filter((item) => item.is_checked)
    const oldIndex = visibles.findIndex((item) => item.id === active.id)
    const newIndex = visibles.findIndex((item) => item.id === over.id)
    if (oldIndex === -1 || newIndex === -1) return

    const reordered = arrayMove(visibles, oldIndex, newIndex)
    const draggedId = String(active.id)

    // Infer new category: inherit from the item above the drop position,
    // or from the item below if dropped at the very top.
    const itemAbove = newIndex > 0 ? reordered[newIndex - 1] : null
    const newCategory = itemAbove
      ? itemAbove.category
      : (reordered[newIndex + 1]?.category ?? null)
    const categoryChanged = reordered[newIndex].category !== newCategory

    // Optimistic update
    setItems([
      ...reordered.map((item, i) => ({
        ...item,
        sort_order: i,
        ...(item.id === draggedId && categoryChanged ? { category: newCategory } : {}),
      })),
      ...hiddens,
    ])

    // Persist changed positions and/or category (skip unsaved pending items)
    await Promise.all(
      reordered.flatMap((item, i) => {
        if (pendingItemIds.has(item.id)) return []
        const patches: Record<string, unknown> = {}
        if (item.sort_order !== i) patches.sort_order = i
        if (item.id === draggedId && categoryChanged) patches.category = newCategory
        if (Object.keys(patches).length === 0) return []
        return [fetch(`/api/shopping/items/${item.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patches),
        })]
      })
    )
  }

  const visibleItems = items.filter((item) => !item.is_checked)
  useTour('shopping-list', visibleItems.length > 0 && !showClearConfirm && pendingItemIds.size === 0)
  const colorMap = new Map(categories.map((c) => [c.name, c.color]))
  const otherCategory = t('client.otherCategory')

  const distinctCats = new Set(visibleItems.map((i) => i.category ?? otherCategory))
  const showHeaders = distinctCats.size >= 1

  function getListLines() {
    return visibleItems.map((item) => {
      const qty = item.quantity != null ? formatQtyUnit(item.quantity, item.unit ?? '') : (item.unit ?? '')
      return qty ? `${qty} ${item.name}` : item.name
    })
  }

  async function handleClearList() {
    setShowClearConfirm(false)
    const snapshot = items
    setItems([])
    const saved = await send(`/api/shopping/list/${list!.id}/items`, 'DELETE')
    setSaveFailed(!saved)
    if (!saved) {
      putBack(snapshot)
      return
    }
    pushUndo({
      type: 'clear',
      // Rows still being typed were never saved, so there is nothing to restore.
      items: snapshot.filter((i) => !pendingItemIds.has(i.id)),
      generatedWeeks: generatedWeeksRef.current,
    })
    generatedWeeksRef.current = []
  }

  async function copyToClipboard() {
    const lines = getListLines()
    const text = lines.join('\n')
    const html = `<ul>${lines.map((l) => `<li>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</li>`).join('')}</ul>`
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': new Blob([text], { type: 'text/plain' }),
          'text/html': new Blob([html], { type: 'text/html' }),
        }),
      ])
    } catch {
      await navigator.clipboard.writeText(text)
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const lastAction = undoStack[undoStack.length - 1]
  const undoLabel = lastAction && (lastAction.type === 'clear'
    ? t('client.undoCleared')
    : t(lastAction.type === 'check' ? 'client.undoChecked' : 'client.undoDeleted', { name: lastAction.item.name }))

  return (
    <div className="max-w-xl mx-auto px-0 sm:px-6 pt-6 pb-10 overflow-x-hidden">
      {/* Header */}
      <div className="flex items-center justify-between mb-1 px-4 sm:px-0">
        <h1 className="text-xl font-semibold text-gray-900 font-fraunces">
          <span className="text-emerald-700">{t('client.headingS')}</span>{t('client.headingRest')}
        </h1>
        {visibleItems.length > 0 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyToClipboard}
              data-tour="shopping-copy"
              aria-label={copied ? t('client.copiedAria') : t('client.copyAria')}
              className="flex items-center gap-2 px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 text-sm font-medium rounded-lg transition-colors"
            >
              {copied ? <Check size={15} className="text-green-600" /> : <Copy size={15} />}
              {copied ? t('client.copied') : <>{t('client.copy')}<span className="hidden sm:inline">{t('client.copyListSuffix')}</span></>}
            </button>
            {list && (
              <button
                type="button"
                onClick={() => setShowClearConfirm(true)}
                aria-label={t('client.clearAria')}
                className="flex items-center gap-2 px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 text-sm font-medium rounded-lg transition-colors"
              >
                <Trash2 size={15} />
                {t('client.clear')}<span className="hidden sm:inline">{t('client.clearListSuffix')}</span>
              </button>
            )}
          </div>
        )}
      </div>
      <p className="text-xs text-gray-500 mb-4 px-4 sm:px-0">
        {t('client.itemCount', { count: visibleItems.length })}
      </p>
      {saveFailed && (
        <p role="alert" className="mx-4 sm:mx-0 mb-3 px-3 py-2 text-sm text-red-700 bg-red-50 rounded-lg">
          {t('client.checkFailed')}
        </p>
      )}

      {/* List card — full-width on mobile, rounded on sm+ */}
      <div className="sm:bg-white sm:border sm:border-gray-200 sm:rounded-xl divide-y divide-gray-50">
        {visibleItems.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
            <p className="text-sm text-gray-500">
              {t('client.empty')}
            </p>
            <button
              type="button"
              onClick={handleAddItem}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors"
            >
              <Plus size={15} />
              {t('client.addItem')}
            </button>
          </div>
        ) : (
          <>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={visibleItems.map((i) => i.id)} strategy={verticalListSortingStrategy}>
              <div className="px-3 pb-1">
                {visibleItems.map((item, index) => {
                  const prevItem = index > 0 ? visibleItems[index - 1] : null
                  const currentCat = item.category ?? otherCategory
                  const prevCat = prevItem ? (prevItem.category ?? otherCategory) : null
                  const showHeader = showHeaders && currentCat !== prevCat
                  return (
                    <div key={item.id}>
                      {showHeader && (
                        <div className={`${index > 0 ? 'pt-3' : 'pt-3'} pb-1 flex items-center gap-1.5`}>
                          {item.category && colorMap.get(item.category) && (
                            <span
                              className="w-2 h-2 rounded-full flex-shrink-0"
                              style={{ backgroundColor: colorMap.get(item.category)! }}
                            />
                          )}
                          <span className="text-sm font-medium text-gray-500 uppercase tracking-wide">
                            {currentCat}
                          </span>
                        </div>
                      )}
                      <SortableRow
                        item={item}
                        recipeNames={recipeNames}
                        onCheck={handleCheck}
                        onUpdate={handleUpdate}
                        onDelete={handleDelete}
                        isNewItem={pendingItemIds.has(item.id)}
                        onCreateBelow={handleCreateBelow}
                      />
                    </div>
                  )
                })}
              </div>
            </SortableContext>
          </DndContext>
          <button
            type="button"
            onClick={handleAddItem}
            data-tour="shopping-add"
            className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium text-gray-500 transition-colors hover:bg-gray-50 hover:text-gray-900"
          >
            <Plus size={16} />
            {t('client.addItem')}
          </button>
          </>
        )}
      </div>

      {/* Always mounted, so screen readers announce the text when it appears. Sits above the mobile tab bar. */}
      <div role="status" className="fixed inset-x-0 bottom-20 md:bottom-6 z-40 flex justify-center px-4 pointer-events-none">
        {undoLabel && (
          <div className="pointer-events-auto flex items-center gap-3 max-w-sm min-w-0 pl-4 pr-2 py-2 bg-gray-900 text-white text-sm rounded-lg shadow-lg">
            <span className="truncate">{undoLabel}</span>
            <button
              type="button"
              onClick={handleUndo}
              className="flex items-center gap-1.5 flex-shrink-0 px-2 py-1 font-medium rounded-md hover:bg-gray-700 transition-colors"
            >
              <Undo2 size={15} />
              {t('client.undo')}
            </button>
          </div>
        )}
      </div>

      {showClearConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
          onClick={() => setShowClearConfirm(false)}
        >
          <div
            className="bg-white rounded-xl p-6 shadow-xl max-w-sm mx-4 w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-gray-900 font-medium mb-5">{t('client.clearConfirm')}</p>
            <div className="flex gap-3 justify-end">
              <button
                type="button"
                onClick={() => setShowClearConfirm(false)}
                className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors"
              >
                {tCommon('actions.cancel')}
              </button>
              <button
                type="button"
                onClick={handleClearList}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors"
              >
                {t('client.clearConfirmLabel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
