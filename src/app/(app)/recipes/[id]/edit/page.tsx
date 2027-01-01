import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { ChevronLeft } from 'lucide-react'
import { getRecipe } from '@/lib/recipes/get-recipe'
import { RecipeForm } from '@/components/recipe/RecipeForm'

interface Props {
  params: Promise<{ id: string }>
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { id } = await props.params
  const recipe = await getRecipe(id)
  const t = await getTranslations('recipes')
  const heading = t('editPage.heading')
  return { title: recipe ? `${heading}: ${recipe.title}` : heading }
}

export default async function EditRecipePage(props: Props) {
  const params = await props.params;
  const t = await getTranslations('recipes')
  const recipe = await getRecipe(params.id)
  if (!recipe) notFound()

  return (
    <div className="p-6 lg:p-8">
      <div className="mb-8">
        <Link
          href={`/recipes/${params.id}`}
          className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700 transition-colors mb-3"
        >
          <ChevronLeft size={16} />
          {t('editPage.backToRecipe')}
        </Link>
        <h1 className="text-2xl font-bold text-gray-900">{t('editPage.heading')}</h1>
      </div>
      <RecipeForm recipe={recipe} />
    </div>
  )
}
