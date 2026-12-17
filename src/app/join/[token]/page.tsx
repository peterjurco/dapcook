import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { acceptInvite, signInWithGoogleForJoin } from '@/lib/auth/actions'
import { getCurrentProfile } from '@/lib/auth/current-user'
import { createClient } from '@/lib/supabase/server'
import { getInviteDetails } from '@/lib/households/invite-details'
import { inviteMetadata } from '@/lib/og/metadata'
import { getTranslations } from 'next-intl/server'

export async function generateMetadata(props: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const params = await props.params;
  return inviteMetadata(await getInviteDetails(params.token))
}

export default async function JoinPage(props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const { token } = params
  const t = await getTranslations('auth')

  const [household, profile] = await Promise.all([getInviteDetails(token), getCurrentProfile()])

  // Signed in already: accept without another Google round-trip, and never
  // move someone out of their household without asking.
  if (household && profile?.household_id && profile.household_id === household.id) redirect('/recipes')

  let currentHouseholdName: string | null = null
  if (household && profile?.household_id) {
    const { data } = await (await createClient())
      .from('households')
      .select('name')
      .eq('id', profile.household_id)
      .single()
    currentHouseholdName = data?.name ?? ''
  }

  const buttonClass =
    'w-full flex items-center justify-center gap-3 px-4 py-3 border border-gray-300 rounded-lg bg-white text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors'

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <div className="max-w-sm w-full space-y-8 p-8 text-center">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900 font-fraunces">
            <span className="text-emerald-700">{t('join.headingJ')}</span>
            {t('join.headingRest')}
          </h1>

          {household ? (
            <div className="mt-4 space-y-3">
              <p className="text-sm text-gray-600">
                {t('join.invitedBy')}
              </p>
              <p className="text-lg font-semibold text-gray-900">{household.name}</p>

              {household.members.length > 0 && (
                <div className="flex items-center justify-center gap-2 pt-1">
                  {household.members.map((member, i) => (
                    <div key={i} className="flex items-center gap-1.5">
                      {member.avatar_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={member.avatar_url}
                          alt={member.display_name ?? t('join.memberFallbackAlt')}
                          className="w-6 h-6 rounded-full"
                        />
                      ) : (
                        <div className="w-6 h-6 rounded-full bg-gray-200 flex items-center justify-center text-xs font-medium text-gray-500">
                          {(member.display_name ?? 'U')[0].toUpperCase()}
                        </div>
                      )}
                      <span className="text-sm text-gray-600">{member.display_name}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="mt-2 text-sm text-gray-600">
              {t('join.noHouseholdBody')}
            </p>
          )}
        </div>

        {!household ? (
          <p className="text-sm text-red-600">{t('join.expiredError')}</p>
        ) : currentHouseholdName !== null ? (
          <div className="space-y-3">
            <p className="text-sm text-gray-600">
              {t('join.switchBody', { current: currentHouseholdName })}
            </p>
            <form action={acceptInvite.bind(null, token)}>
              <button type="submit" className={buttonClass}>
                {t('join.switchAccept', { target: household.name })}
              </button>
            </form>
            <Link href="/recipes" className="block text-sm text-gray-700 underline">
              {t('join.stay', { current: currentHouseholdName })}
            </Link>
          </div>
        ) : profile ? (
          <form action={acceptInvite.bind(null, token)}>
            <button type="submit" className={buttonClass}>
              {t('join.accept')}
            </button>
          </form>
        ) : (
          <form action={signInWithGoogleForJoin.bind(null, token)}>
            <button type="submit" className={buttonClass}>
              {t('join.signInAccept')}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
