import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'

// The page itself is a client component, which can't export metadata.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('recipes')
  return { title: t('import.importingHeading') }
}

export default function ImportRecipeLayout({ children }: { children: React.ReactNode }) {
  return children
}
