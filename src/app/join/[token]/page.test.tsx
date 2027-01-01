import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import JoinPage, { generateMetadata } from './page'
import { mockTranslate } from '@/test/mockMessages'

vi.mock('next-intl/server', () => ({
  getLocale: async () => 'en',
  getTranslations: async (arg: string | { namespace: string }) => {
    const namespace = typeof arg === 'string' ? arg : arg.namespace
    return (key: string, values?: Record<string, string>) => mockTranslate(namespace, key, values)
  },
}))

vi.mock('@/lib/auth/actions', () => ({
  signInWithGoogleForJoin: vi.fn(),
  acceptInvite: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT:${url}`) }),
}))

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}))

const rpcMock = vi.fn()
const profileMock = vi.fn()
const currentHouseholdName = vi.fn()

vi.mock('@/lib/auth/current-user', () => ({
  getCurrentProfile: () => profileMock(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    rpc: (...args: unknown[]) => rpcMock(...args),
    from: () => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: { name: currentHouseholdName() } }) }) }),
    }),
  }),
}))

beforeEach(() => {
  vi.clearAllMocks()
  profileMock.mockResolvedValue(null)
})

describe('JoinPage', () => {
  it('shows the household name and a sign-in button when the invite is valid', async () => {
    rpcMock.mockResolvedValueOnce({
      data: [{ name: 'The Jurcos', members: [] }],
    })

    render(await JoinPage({ params: Promise.resolve({ token: 'token-1' }) }))

    expect(screen.getByText('The Jurcos')).toBeInTheDocument()
    const heading = screen.getByRole('heading', { level: 1 })
    expect(heading).toHaveTextContent('Join dapcook')
    expect(heading).toHaveClass('font-fraunces')
    expect(heading.querySelector('span')).toHaveClass('text-emerald-700')
    expect(screen.getByRole('button', { name: /sign in with google to accept/i })).toBeInTheDocument()
  })

  it('names the household in link previews', async () => {
    rpcMock.mockResolvedValueOnce({ data: [{ name: 'The Jurcos', members: [] }] })

    const metadata = await generateMetadata({ params: Promise.resolve({ token: 'token-1' }) })

    expect(metadata.title).toEqual({ absolute: 'Join The Jurcos on dapcook' })
    expect(metadata.openGraph).toMatchObject({ title: 'Join The Jurcos on dapcook' })
  })

  it('shows the expired error when the invite is invalid', async () => {
    rpcMock.mockResolvedValueOnce({ data: null })

    render(await JoinPage({ params: Promise.resolve({ token: 'bad-token' }) }))

    expect(screen.getByText(/invite link is invalid or has expired/i)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('lets a signed-in user without a household accept without signing in again', async () => {
    rpcMock.mockResolvedValueOnce({ data: [{ id: 'hh-1', name: 'The Jurcos', members: [] }] })
    profileMock.mockResolvedValue({ id: 'u-1', household_id: null })

    render(await JoinPage({ params: Promise.resolve({ token: 'token-1' }) }))

    expect(screen.getByRole('button', { name: 'Accept invite' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /sign in with google/i })).not.toBeInTheDocument()
  })

  it('asks a member of another household whether to switch', async () => {
    rpcMock.mockResolvedValueOnce({ data: [{ id: 'hh-1', name: 'The Jurcos', members: [] }] })
    profileMock.mockResolvedValue({ id: 'u-1', household_id: 'hh-2' })
    currentHouseholdName.mockReturnValue('Mom & Dad')

    render(await JoinPage({ params: Promise.resolve({ token: 'token-1' }) }))

    expect(screen.getByText(/currently in the household Mom & Dad/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Switch to The Jurcos' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Stay in Mom & Dad' })).toHaveAttribute('href', '/recipes')
  })

  it('sends a member of the invited household straight into the app', async () => {
    rpcMock.mockResolvedValueOnce({ data: [{ id: 'hh-1', name: 'The Jurcos', members: [] }] })
    profileMock.mockResolvedValue({ id: 'u-1', household_id: 'hh-1' })

    await expect(JoinPage({ params: Promise.resolve({ token: 'token-1' }) })).rejects.toThrow('REDIRECT:/recipes')
  })
})
