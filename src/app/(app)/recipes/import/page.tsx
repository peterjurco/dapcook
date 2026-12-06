'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Import, Loader2, AlertCircle, RefreshCw, CheckCircle2, Images } from 'lucide-react'
import { RecipeForm } from '@/components/recipe/RecipeForm'
import { PhotoImport } from '@/components/recipe/PhotoImport'
import { prepareRecipePhotos } from '@/lib/recipes/prepare-recipe-photos'
import type { RecipeDraft } from '@/types/recipe'
import type { TranslationError } from '@/lib/ai/translation-error'
import type { ImportEvent } from '@/app/api/recipes/import/route'

type PageState = 'idle' | 'importing' | 'translation_error' | 'review'

interface Step {
  key: string
  message: string
}

export default function ImportRecipePage() {
  const t = useTranslations('recipes')
  const TRANSLATION_ERROR_TITLES: Record<TranslationError['type'], string> = {
    rate_limit: t('import.rateLimitTitle'),
    billing: t('import.unavailableTitle'),
    timeout: t('import.timedOutTitle'),
    unknown: t('import.failedTitle'),
  }
  const [url, setUrl] = useState('')
  const [pageState, setPageState] = useState<PageState>('idle')
  const [steps, setSteps] = useState<Step[]>([])
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<RecipeDraft | null>(null)
  const [translationError, setTranslationError] = useState<TranslationError | null>(null)
  const [retrying, setRetrying] = useState(false)
  /** Whether the last error came from a link import, which photos can stand in for. */
  const [urlImportFailed, setUrlImportFailed] = useState(false)
  const openPhotoPicker = useRef<(() => void) | null>(null)

  async function handleImport(e: React.FormEvent) {
    e.preventDefault()
    setPageState('importing')
    setSteps([])
    setError(null)
    const failed = await runImport({
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    })
    setUrlImportFailed(failed)
  }

  async function handlePhotoImport(files: File[]) {
    setPageState('importing')
    setSteps([])
    setError(null)
    setUrlImportFailed(false)
    const form = new FormData()
    for (const tile of await prepareRecipePhotos(files)) form.append('photos', tile)
    // A link that couldn't be fetched still names where the recipe came from.
    if (url.trim()) form.append('source_url', url.trim())
    await runImport({ body: form })
  }

  /** Streams an import; resolves true when it ended in an error. */
  async function runImport(init: Pick<RequestInit, 'headers' | 'body'>): Promise<boolean> {
    try {
      const res = await fetch('/api/recipes/import', { method: 'POST', ...init })

      if (!res.ok) {
        const data = await res.json() as { error?: string }
        setError(data.error ?? t('import.couldNotImport'))
        setPageState('idle')
        return true
      }

      const reader = res.body!.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const parts = buffer.split('\n\n')
        buffer = parts.pop() ?? ''

        for (const part of parts) {
          if (!part.startsWith('data: ')) continue
          const event = JSON.parse(part.slice(6)) as ImportEvent

          if (event.type === 'step') {
            setSteps(prev => [...prev, { key: event.key, message: event.message }])
          } else if (event.type === 'error') {
            setError(event.error)
            setPageState('idle')
            return true
          } else if (event.type === 'done') {
            if (event.translationError) {
              setDraft(event.draft)
              setTranslationError(event.translationError as TranslationError)
              setPageState('translation_error')
            } else {
              setDraft(event.draft)
              setPageState('review')
            }
            return false
          }
        }
      }
      setError(t('import.genericError'))
      setPageState('idle')
      return true
    } catch {
      setError(t('import.genericError'))
      setPageState('idle')
      return true
    }
  }

  async function handleRetryTranslation() {
    if (!draft) return
    setRetrying(true)
    try {
      const res = await fetch('/api/recipes/translate-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: {
            title: draft.title,
            description: draft.description ?? null,
            ingredients: draft.ingredients,
            steps: draft.steps,
            notes: null,
          },
        }),
      })
      const data = await res.json() as { content?: RecipeDraft; translationError?: TranslationError }

      if (data.translationError) {
        setTranslationError(data.translationError)
        return
      }
      if (data.content) {
        setDraft({ ...draft, ...data.content })
        setTranslationError(null)
        setPageState('review')
      }
    } catch {
      setTranslationError({ type: 'unknown', message: t('import.genericError') })
    } finally {
      setRetrying(false)
    }
  }

  function handleKeepUntranslated() {
    setPageState('review')
    setTranslationError(null)
  }

  function handleCancel() {
    setPageState('idle')
    setDraft(null)
    setTranslationError(null)
    setSteps([])
  }

  if (pageState === 'review' && draft) {
    return (
      <div className="p-6 lg:p-8">
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-gray-900">{t('import.reviewHeading')}</h1>
          <p className="text-sm text-gray-500 mt-1">{t('import.reviewSubtitle')}</p>
        </div>
        <RecipeForm draft={draft} />
      </div>
    )
  }

  if (pageState === 'translation_error' && translationError) {
    return (
      <div className="p-6 lg:p-8">
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-gray-900">{t('import.translationErrorHeading')}</h1>
        </div>
        <div className="max-w-xl space-y-4">
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl space-y-3">
            <div className="flex gap-2">
              <AlertCircle size={16} className="flex-shrink-0 mt-0.5 text-amber-600" />
              <div>
                <p className="text-sm font-medium text-amber-900">{TRANSLATION_ERROR_TITLES[translationError.type]}</p>
                <p className="text-xs text-amber-700 mt-0.5">{translationError.message}</p>
              </div>
            </div>
            <p className="text-xs text-amber-700">
              {t('import.translationErrorBody')}
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void handleRetryTranslation()}
              disabled={retrying}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-gray-900 rounded-lg hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {retrying ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              {t('import.retryTranslation')}
            </button>
            <button
              type="button"
              onClick={handleKeepUntranslated}
              className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors"
            >
              {t('import.keepAsIs')}
            </button>
            <button
              type="button"
              onClick={handleCancel}
              className="px-4 py-2 text-sm text-gray-500 hover:text-gray-700 transition-colors"
            >
              {t('import.cancel')}
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (pageState === 'importing') {
    return (
      <div className="p-6 lg:p-8">
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-gray-900">{t('import.importingHeading')}</h1>
        </div>
        <div className="max-w-xl space-y-3">
          {steps.length === 0 ? (
            <div className="flex items-center gap-3">
              <Loader2 size={15} className="animate-spin text-gray-500 flex-shrink-0" />
              <span className="text-sm text-gray-500">{t('import.starting')}</span>
            </div>
          ) : (
            steps.map((step, i) => {
              const isActive = i === steps.length - 1
              return (
                <div key={step.key} className="flex items-center gap-3">
                  {isActive
                    ? <Loader2 size={15} className="animate-spin text-gray-700 flex-shrink-0" />
                    : <CheckCircle2 size={15} className="text-gray-500 flex-shrink-0" />
                  }
                  <span className={`text-sm ${isActive ? 'text-gray-900 font-medium' : 'text-gray-500'}`}>
                    {step.message}
                  </span>
                </div>
              )
            })
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="p-6 lg:p-8">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-gray-900">{t('import.importingHeading')}</h1>
        <p className="text-sm text-gray-500 mt-1">{t('import.idleSubtitle')}</p>
      </div>

      <div className="max-w-xl">
        <form onSubmit={(e) => void handleImport(e)} className="flex gap-3">
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={t('import.urlPlaceholder')}
            required
            className="flex-1 px-4 py-2.5 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-gray-300"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-gray-900 rounded-lg hover:bg-gray-700 transition-colors"
          >
            <Import size={15} />
            {t('import.importButton')}
          </button>
        </form>

        {error && (
          <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
            <div className="flex gap-2">
              <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />
              {error}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              {urlImportFailed && (
                <button
                  type="button"
                  onClick={() => openPhotoPicker.current?.()}
                  className="inline-flex items-center gap-1.5 font-medium underline hover:no-underline"
                >
                  <Images size={14} />
                  {t('import.tryScreenshots')}
                </button>
              )}
              <Link href="/recipes/new" className="inline-block font-medium underline hover:no-underline">
                {t('import.addManually')}
              </Link>
            </div>
          </div>
        )}

        <div className="mt-8 pt-6 border-t border-gray-100 space-y-1">
          <h2 className="text-sm font-semibold text-gray-900">{t('import.photosHeading')}</h2>
          <p className="text-sm text-gray-500">{t('import.photosSubtitle')}</p>
          <div className="pt-2">
            <PhotoImport onImport={(files) => void handlePhotoImport(files)} openPickerRef={openPhotoPicker} />
          </div>
        </div>

        <div className="mt-8 space-y-2">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">{t('import.worksWellWith')}</p>
          <ul className="text-sm text-gray-500 space-y-1">
            <li>bbcgoodfood.com</li>
            <li>bbc.co.uk/food</li>
            <li>kuchynalidla.sk</li>
            <li>gymbeam.sk</li>
            <li>themediterraneandish.com</li>
            <li>{t('import.worksWellWithOther')}</li>
          </ul>
        </div>
      </div>
    </div>
  )
}
