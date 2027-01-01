import { cache } from 'react'
import { createClient } from '@/lib/supabase/server'
import type { Recipe } from '@/types/database'

/** One recipe by id, or `null`. Cached per request so a page and its `generateMetadata` share the query. */
export const getRecipe = cache(async (id: string): Promise<Recipe | null> => {
  const supabase = await createClient()
  const { data, error } = await supabase.from('recipes').select('*').eq('id', id).single()
  return error ? null : (data as Recipe | null)
})
