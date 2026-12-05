import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PhotoImport } from './PhotoImport'
import { mockTranslate } from '@/test/mockMessages'
import type { TranslationValues } from 'use-intl'

vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string, values?: TranslationValues) =>
    mockTranslate(namespace, key, values),
}))

const readImageSize = vi.fn()
vi.mock('@/lib/recipes/prepare-recipe-photos', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/recipes/prepare-recipe-photos')>()),
  readImageSize: (file: File) => readImageSize(file),
}))

let objectUrls = 0
beforeEach(() => {
  readImageSize.mockReset()
  readImageSize.mockResolvedValue({ width: 1179, height: 1500 })
  URL.createObjectURL = vi.fn(() => `blob:${++objectUrls}`)
  URL.revokeObjectURL = vi.fn()
})

const shot = (name: string) => new File(['x'], name, { type: 'image/png' })

describe('PhotoImport', () => {
  it('shows picked photos and imports them in order', async () => {
    const onImport = vi.fn()
    render(<PhotoImport onImport={onImport} />)

    const files = [shot('a.png'), shot('b.png')]
    await userEvent.upload(screen.getByTestId('photo-import-input'), files)

    expect(screen.getAllByRole('img')).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: 'Import 2 photos' }))
    expect(onImport).toHaveBeenCalledWith(files)
  })

  it('removes a photo', async () => {
    render(<PhotoImport onImport={vi.fn()} />)
    await userEvent.upload(screen.getByTestId('photo-import-input'), [shot('a.png'), shot('b.png')])

    await userEvent.click(screen.getByRole('button', { name: 'Remove photo 1' }))

    expect(screen.getAllByRole('img')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Import 1 photo' })).toBeInTheDocument()
  })

  it('refuses pictures past what one import reads, counting tall screenshots as several', async () => {
    readImageSize.mockResolvedValue({ width: 1100, height: 9000 }) // 7 tiles each
    render(<PhotoImport onImport={vi.fn()} />)

    await userEvent.upload(screen.getByTestId('photo-import-input'), [shot('a.png'), shot('b.png')])

    expect(screen.getAllByRole('img')).toHaveLength(1)
    expect(screen.getByText(/up to 12 screens/)).toBeInTheDocument()
  })

  it('exposes a way to open the picker from elsewhere on the page', () => {
    const ref = { current: null as (() => void) | null }
    render(<PhotoImport onImport={vi.fn()} openPickerRef={ref} />)
    const click = vi.spyOn(screen.getByTestId('photo-import-input'), 'click')

    ref.current?.()

    expect(click).toHaveBeenCalled()
  })
})
