import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getCurrentUser } from '@/lib/auth/current-user'
import { getCurrentHouseholdId } from '@/lib/auth/household'
import { parseRestoreBody } from '@/lib/shopping/restore-items'

export async function DELETE(_request: NextRequest, props: { params: Promise<{ listId: string }> }) {
  const params = await props.params;
  const supabase = await createClient()
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const householdId = await getCurrentHouseholdId()
  if (!householdId) return NextResponse.json({ error: 'No household' }, { status: 403 })

  const { data: list } = await supabase
    .from('shopping_lists')
    .select('id')
    .eq('id', params.listId)
    .eq('household_id', householdId)
    .maybeSingle()

  if (!list) return NextResponse.json({ error: 'List not found' }, { status: 404 })

  await supabase.from('shopping_items').delete().eq('shopping_list_id', params.listId)
  // An empty list has no week on it any more, so the next add need not ask.
  const { error: weeksError } = await supabase
    .from('shopping_lists')
    .update({ generated_weeks: [] })
    .eq('id', params.listId)
  if (weeksError) console.error('[shopping/list/items] Failed to reset generated weeks:', weeksError)

  return new NextResponse(null, { status: 204 })
}

/** Undo of a delete or a clear: puts the given items back exactly as they were. */
export async function POST(request: NextRequest, props: { params: Promise<{ listId: string }> }) {
  const params = await props.params;
  const supabase = await createClient()
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const householdId = await getCurrentHouseholdId()
  if (!householdId) return NextResponse.json({ error: 'No household' }, { status: 403 })

  const { data: list } = await supabase
    .from('shopping_lists')
    .select('*')
    .eq('id', params.listId)
    .eq('household_id', householdId)
    .maybeSingle()

  if (!list) return NextResponse.json({ error: 'List not found' }, { status: 404 })

  const body = parseRestoreBody(await request.json().catch(() => null), list.id)
  if (!body) return NextResponse.json({ error: 'Invalid items' }, { status: 400 })

  // Ignoring duplicates makes a retry safe when the first response got lost.
  const { error } = await supabase
    .from('shopping_items')
    .upsert(body.items, { onConflict: 'id', ignoreDuplicates: true })
  if (error) return NextResponse.json({ error: 'Failed to restore items' }, { status: 500 })

  if (body.weeks.length > 0) {
    const { error: weeksError } = await supabase
      .from('shopping_lists')
      .update({ generated_weeks: Array.from(new Set([...(list.generated_weeks ?? []), ...body.weeks])) })
      .eq('id', list.id)
    // The items are back; losing only the reminder is not worth failing the request.
    if (weeksError) console.error('[shopping/list/items] Failed to restore generated weeks:', weeksError)
  }

  return new NextResponse(null, { status: 204 })
}
