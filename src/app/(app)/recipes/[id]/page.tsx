import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { getLocale, getTranslations } from 'next-intl/server'
import { ChevronLeft, Pencil } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { AddToPlanButton } from '@/components/recipe/AddToPlanButton'
import { BackToRecipesLink } from '@/components/recipe/BackToRecipesLink'
import { RecipeView } from '@/components/recipe/RecipeView'
import { ShareRecipeButton } from '@/components/recipe/ShareRecipeButton'
import { getRecipe } from '@/lib/recipes/get-recipe'
import { buildTagMeta, type Taxonomy } from '@/lib/tags/taxonomy'

interface Props {
  params: Promise<{ id: string }>
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { id } = await props.params
  const recipe = await getRecipe(id)
  return recipe ? { title: recipe.title } : {}
}

export default async function RecipeDetailPage(props: Props) {
  const params = await props.params;
  const locale = await getLocale()
  const t = await getTranslations({ locale, namespace: 'recipes' })
  const supabase = await createClient()

  const [r, { data: tagsMeta }, { data: groups }] = await Promise.all([
    getRecipe(params.id),
    supabase.from('tags').select('name, color, group_id'),
    supabase.from('tag_groups').select('id, name, position').order('position'),
  ])

  if (!r) notFound()

  const taxonomy: Taxonomy = { groups: groups ?? [], tags: buildTagMeta(tagsMeta ?? []) }

  const toolbar = (
    <div className="flex items-center justify-between mb-6">
      <BackToRecipesLink
        ariaLabel={t('detailPage.allRecipesAria')}
        className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700 transition-colors"
      >
        <ChevronLeft size={16} />
        <span className="hidden sm:inline">{t('detailPage.allRecipes')}</span>
      </BackToRecipesLink>
      <div className="flex items-center gap-2">
        <AddToPlanButton recipeId={r.id} />
        <ShareRecipeButton recipeId={r.id} initialShareToken={r.share_token} />
        <Link
          href={`/recipes/${r.id}/edit`}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-gray-600 bg-white border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors"
        >
          <Pencil size={13} />
          {t('detailPage.edit')}
        </Link>
      </div>
    </div>
  )

  return <RecipeView recipe={r} toolbar={toolbar} taxonomy={taxonomy} locale={locale} t={t} />
}
