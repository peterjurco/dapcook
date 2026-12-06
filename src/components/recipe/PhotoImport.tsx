'use client'

import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { useTranslations } from 'next-intl'
import { Images, ScanText, X } from 'lucide-react'
import { MAX_PHOTOS, planTiles, readImageSize } from '@/lib/recipes/prepare-recipe-photos'

interface PickedPhoto {
  file: File
  previewUrl: string
  /** Tiles this picture becomes once uploaded (a long screenshot is several). */
  tiles: number
}

interface PhotoImportProps {
  onImport: (files: File[]) => void
  /** Filled with a function that opens the file picker, for buttons elsewhere on the page. */
  openPickerRef?: MutableRefObject<(() => void) | null>
}

/** Picks screenshots or photos of a recipe and hands them to the importer. */
export function PhotoImport({ onImport, openPickerRef }: PhotoImportProps) {
  const t = useTranslations('recipes')
  const inputRef = useRef<HTMLInputElement>(null)
  const [photos, setPhotos] = useState<PickedPhoto[]>([])
  const [error, setError] = useState<string | null>(null)

  // Keep the latest list for the unmount cleanup below.
  const photosRef = useRef(photos)
  useEffect(() => {
    photosRef.current = photos
  }, [photos])
  useEffect(() => () => photosRef.current.forEach((p) => URL.revokeObjectURL(p.previewUrl)), [])

  useEffect(() => {
    if (!openPickerRef) return
    openPickerRef.current = () => inputRef.current?.click()
    return () => { openPickerRef.current = null }
  }, [openPickerRef])

  const totalTiles = photos.reduce((sum, p) => sum + p.tiles, 0)

  async function handleFiles(fileList: FileList | null) {
    setError(null)
    const files = Array.from(fileList ?? []).filter((f) => f.type.startsWith('image/'))
    if (inputRef.current) inputRef.current.value = ''

    let tiles = totalTiles
    const added: PickedPhoto[] = []
    for (const file of files) {
      const size = await readImageSize(file)
      const fileTiles = size ? Math.max(1, planTiles(size.width, size.height).length) : 1
      if (tiles + fileTiles > MAX_PHOTOS) {
        setError(t('import.photosTooMany', { max: MAX_PHOTOS }))
        break
      }
      tiles += fileTiles
      added.push({ file, previewUrl: URL.createObjectURL(file), tiles: fileTiles })
    }
    setPhotos((prev) => [...prev, ...added])
  }

  function remove(index: number) {
    setError(null)
    setPhotos((prev) => {
      URL.revokeObjectURL(prev[index].previewUrl)
      return prev.filter((_, i) => i !== index)
    })
  }

  return (
    <div className="space-y-3">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        data-testid="photo-import-input"
        onChange={(e) => void handleFiles(e.target.files)}
      />

      {photos.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {photos.map((photo, i) => (
            <li key={photo.previewUrl} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
              <img
                src={photo.previewUrl}
                alt={t('import.photoAlt', { number: i + 1 })}
                className="h-20 w-14 object-cover object-top rounded-md border border-gray-200"
              />
              <button
                type="button"
                onClick={() => remove(i)}
                aria-label={t('import.removePhoto', { number: i + 1 })}
                className="absolute -top-2 -right-2 p-0.5 rounded-full bg-white border border-gray-200 text-gray-500 hover:text-gray-900"
              >
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors"
        >
          <Images size={15} />
          {photos.length === 0 ? t('import.choosePhotos') : t('import.addMorePhotos')}
        </button>
        {photos.length > 0 && (
          <button
            type="button"
            onClick={() => onImport(photos.map((p) => p.file))}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-gray-900 rounded-lg hover:bg-gray-700 transition-colors"
          >
            <ScanText size={15} />
            {t('import.importPhotos', { count: photos.length })}
          </button>
        )}
      </div>

      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  )
}
