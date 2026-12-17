import { createClient } from '@/lib/supabase/server'
import { NextResponse, type NextRequest } from 'next/server'
import { forgetHouseholdId } from '@/lib/auth/household'
import { safeNextPath } from '@/lib/auth/safe-next-path'

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')
  const next = safeNextPath(searchParams.get('next'), '/recipes')

  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=no_code`)
  }

  const supabase = await createClient()
  const { data, error } = await supabase.auth.exchangeCodeForSession(code)

  if (error || !data.user) {
    return NextResponse.redirect(`${origin}/login?error=exchange_failed`)
  }

  // Upsert profile
  await supabase.from('profiles').upsert(
    {
      id: data.user.id,
      display_name: data.user.user_metadata?.full_name ?? data.user.email ?? null,
      avatar_url: data.user.user_metadata?.avatar_url ?? null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id', ignoreDuplicates: false }
  )

  // Check if user has a household
  const { data: profile } = await supabase
    .from('profiles')
    .select('household_id')
    .eq('id', data.user.id)
    .single()

  if (profile?.household_id) {
    await supabase
      .from('households')
      .update({ last_sign_in_at: new Date().toISOString() })
      .eq('id', profile.household_id)
  }

  // Pending invite stored in a cookie before OAuth, to survive the round-trip.
  const pendingToken = request.cookies.get('pending_invite_token')?.value

  if (profile?.household_id && pendingToken) {
    // Already in a household: the invite page, now signed in, asks whether to
    // switch instead of silently dropping the invite.
    const response = NextResponse.redirect(`${origin}/join/${encodeURIComponent(pendingToken)}`)
    response.cookies.delete('pending_invite_token')
    return response
  }

  if (!profile?.household_id) {
    if (pendingToken) {
      const { data: householdRows } = await supabase.rpc('get_household_by_invite_token', {
        token: pendingToken,
      })
      const household = (householdRows as Array<{ id: string; name: string }> | null)?.[0] ?? null

      // A dead invite (regenerated or mistyped) must not drop the invitee into
      // onboarding, where they would unknowingly create a second household.
      const target = household ? '/onboarding?joined=1' : '/join-invalid'

      if (household) {
        await supabase
          .from('profiles')
          .update({ household_id: household.id })
          .eq('id', data.user.id)

        forgetHouseholdId(data.user.id)
      }

      const response = NextResponse.redirect(`${origin}${target}`)
      response.cookies.delete('pending_invite_token')
      return response
    }

    if (!next.startsWith('/join/')) {
      return NextResponse.redirect(`${origin}/onboarding`)
    }
  }

  return NextResponse.redirect(`${origin}${next}`)
}
