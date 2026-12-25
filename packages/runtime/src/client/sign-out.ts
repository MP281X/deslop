import {Effect} from 'effect'

import type {HttpClientRequest} from 'effect/http'

import {Profile, SignedIn} from '@deslop/components/model'

import {AuthError, avatarOf, isSignOutConfirmed, outageUnlessRefused} from '#shared/auth.ts'
import type {UserId} from '#shared/auth.ts'
import {fetchDecoded} from '#shared/fetch.ts'

// A browser's session Gateway did not confirm as ended: its cookie may still open the app, so the page stays shut until someone signs in.
export const unconfirmed = AuthError.make({
	message: 'Gateway has not confirmed the sign-out. Sign out in Gateway too.',
	reason: 'SignIn'
})

// Gateway refuses this iPhone only for want of the tailnet that let it in, so what it saved stays readable.
export const outsideTailnet = AuthError.make({message: 'Turn on Tailscale or sign in.', reason: 'Unavailable'})

// Ends the session at Gateway, or fails with what the person reads.
export function endSession(request: HttpClientRequest.HttpClientRequest, notEnded: string) {
	return fetchDecoded(
		request,
		response =>
			isSignOutConfirmed(response.status)
				? Effect.void
				: Effect.fail(AuthError.make({message: notEnded, reason: 'Unavailable'})),
		'10 seconds'
	).pipe(outageUnlessRefused(notEnded))
}

// Who the account menu draws: the account read, with its picture, and Sign out where its session can end.
export function signedIn(account: {readonly id: UserId; readonly name: string; readonly signOut: boolean}) {
	return SignedIn.make({
		profile: Profile.make({avatar: avatarOf(account.id), name: account.name}),
		signOut: account.signOut
	})
}
