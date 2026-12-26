import type { ShoppingItem } from '@/types/database'

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const WEEK_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const MAX_ITEMS = 2000

const isUuid = (x: unknown): x is string => typeof x === 'string' && UUID_PATTERN.test(x)
const isNumber = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const isTextOrNull = (x: unknown): x is string | null => x === null || typeof x === 'string'

function parseItem(raw: unknown, listId: string): ShoppingItem | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { id, name, quantity, unit, category, is_checked, sort_order, source_recipe_ids } = raw as Record<string, unknown>
  if (!isUuid(id) || typeof name !== 'string' || !name.trim()) return null
  if (quantity !== null && !isNumber(quantity)) return null
  if (!isTextOrNull(unit) || !isTextOrNull(category)) return null
  if (typeof is_checked !== 'boolean' || !isNumber(sort_order)) return null
  if (!Array.isArray(source_recipe_ids) || !source_recipe_ids.every(isUuid)) return null
  return { id, shopping_list_id: listId, name, quantity, unit, category, is_checked, sort_order, source_recipe_ids }
}

/** Validates the body of an undo. All or nothing: null when any part of it is malformed. */
export function parseRestoreBody(raw: unknown, listId: string): { items: ShoppingItem[]; weeks: string[] } | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { items: rawItems, generated_weeks: weeks = [] } = raw as Record<string, unknown>
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > MAX_ITEMS) return null
  if (!Array.isArray(weeks) || !weeks.every((w) => typeof w === 'string' && WEEK_PATTERN.test(w))) return null
  const items = rawItems.map((item) => parseItem(item, listId)).filter((item) => item !== null)
  return items.length === rawItems.length ? { items, weeks } : null
}
