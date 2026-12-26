// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/auth/household', async () => ({
  getCurrentHouseholdId: (await import('@/test/householdMock')).householdIdMock,
}))

import { createClient } from '@/lib/supabase/server'
import { DELETE, POST } from './route'
import { authMock } from '@/test/authMock'
import { householdIdMock } from '@/test/householdMock'

const listUpdateEq = vi.fn().mockResolvedValue({ error: null })
const itemsUpsert = vi.fn().mockResolvedValue({ error: null })
const listUpdate = vi.fn().mockReturnValue({ eq: listUpdateEq })

function makeSupabase(
  user: { id: string } | null = { id: 'user-1' },
  list: { id: string; generated_weeks?: string[] } | null = { id: 'list-1' }
) {
  const fromMap: Record<string, unknown> = {
    profiles: {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: user ? { household_id: 'hh-1' } : null }),
    },
    shopping_lists: {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: list }),
      update: listUpdate,
    },
    shopping_items: {
      delete: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }),
      upsert: itemsUpsert,
    },
  }
  return {
    auth: authMock(user),
    from: vi.fn((table: string) => fromMap[table]),
  }
}

function req() {
  return new NextRequest('http://localhost/api/shopping/list/list-1/items', { method: 'DELETE' })
}

beforeEach(() => {
  vi.clearAllMocks()
  householdIdMock.mockResolvedValue('hh-1')
  vi.mocked(createClient).mockResolvedValue(makeSupabase() as unknown as Awaited<ReturnType<typeof createClient>>)
})

describe('DELETE /api/shopping/list/[listId]/items', () => {
  it('returns 401 when unauthenticated', async () => {
    vi.mocked(createClient).mockResolvedValue(makeSupabase(null) as unknown as Awaited<ReturnType<typeof createClient>>)
    const res = await DELETE(req(), { params: Promise.resolve({ listId: 'list-1' }) })
    expect(res.status).toBe(401)
  })

  it('returns 404 when list does not belong to household', async () => {
    vi.mocked(createClient).mockResolvedValue(makeSupabase({ id: 'user-1' }, null) as unknown as Awaited<ReturnType<typeof createClient>>)
    const res = await DELETE(req(), { params: Promise.resolve({ listId: 'list-1' }) })
    expect(res.status).toBe(404)
  })

  it('deletes all items for the list and returns 204', async () => {
    const res = await DELETE(req(), { params: Promise.resolve({ listId: 'list-1' }) })
    expect(res.status).toBe(204)
  })

  it('forgets which weeks were added, so the next add does not ask', async () => {
    await DELETE(req(), { params: Promise.resolve({ listId: 'list-1' }) })
    expect(listUpdate).toHaveBeenCalledWith({ generated_weeks: [] })
    expect(listUpdateEq).toHaveBeenCalledWith('id', 'list-1')
  })

  it('still returns 204 when resetting the weeks fails', async () => {
    listUpdateEq.mockResolvedValueOnce({ error: { message: 'column does not exist' } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await DELETE(req(), { params: Promise.resolve({ listId: 'list-1' }) })
    expect(res.status).toBe(204)
  })
})

describe('POST /api/shopping/list/[listId]/items', () => {
  const item = {
    id: '11111111-1111-4111-8111-111111111111',
    shopping_list_id: 'someone-elses-list',
    name: 'Milk',
    quantity: 1.5,
    unit: 'l',
    category: 'Dairy',
    is_checked: true,
    sort_order: 0.5,
    source_recipe_ids: ['22222222-2222-4222-8222-222222222222'],
  }

  function restore(body: unknown) {
    const request = new NextRequest('http://localhost/api/shopping/list/list-1/items', {
      method: 'POST',
      body: JSON.stringify(body),
    })
    return POST(request, { params: Promise.resolve({ listId: 'list-1' }) })
  }

  it('returns 401 when unauthenticated', async () => {
    vi.mocked(createClient).mockResolvedValue(makeSupabase(null) as unknown as Awaited<ReturnType<typeof createClient>>)
    expect((await restore({ items: [item] })).status).toBe(401)
  })

  it('returns 404 when list does not belong to household', async () => {
    vi.mocked(createClient).mockResolvedValue(makeSupabase({ id: 'user-1' }, null) as unknown as Awaited<ReturnType<typeof createClient>>)
    expect((await restore({ items: [item] })).status).toBe(404)
    expect(itemsUpsert).not.toHaveBeenCalled()
  })

  it('restores items unchanged, but only ever into the list from the URL', async () => {
    expect((await restore({ items: [item] })).status).toBe(204)
    expect(itemsUpsert).toHaveBeenCalledWith(
      [{ ...item, shopping_list_id: 'list-1' }],
      { onConflict: 'id', ignoreDuplicates: true },
    )
    expect(listUpdate).not.toHaveBeenCalled()
  })

  it('remembers the restored weeks next to ones added since', async () => {
    vi.mocked(createClient).mockResolvedValue(
      makeSupabase({ id: 'user-1' }, { id: 'list-1', generated_weeks: ['2026-06-15'] }) as unknown as Awaited<ReturnType<typeof createClient>>,
    )
    await restore({ items: [item], generated_weeks: ['2026-06-08', '2026-06-15'] })
    expect(listUpdate).toHaveBeenCalledWith({ generated_weeks: ['2026-06-15', '2026-06-08'] })
  })

  it.each([
    ['no items', { items: [] }],
    ['a bad id', { items: [item, { ...item, id: 'nope' }] }],
    ['a blank name', { items: [{ ...item, name: ' ' }] }],
    ['a bad week', { items: [item], generated_weeks: ['soon'] }],
    ['a non-object body', null],
  ])('rejects %s without restoring anything', async (_case, body) => {
    expect((await restore(body)).status).toBe(400)
    expect(itemsUpsert).not.toHaveBeenCalled()
  })

  it('returns 500 when the insert fails', async () => {
    itemsUpsert.mockResolvedValueOnce({ error: { message: 'nope' } })
    expect((await restore({ items: [item] })).status).toBe(500)
  })
})
