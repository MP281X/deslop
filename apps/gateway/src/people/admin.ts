import {Effect} from 'effect'

import {noAccess} from '@deslop/runtime/shared/auth'
import type {Member} from '@deslop/runtime/shared/auth'

const Checked = Symbol('@deslop/gateway/people/admin/Admin')

// Proof that the owner asks, who alone is an admin in Gateway. Only `adminOf` makes one, so nobody else reads the people, decides about them or is seen as one.
export type Admin = {readonly [Checked]: true}

export function adminOf(member: Member) {
	return Effect.filterOrFail(
		Effect.succeed<Admin>({[Checked]: true}),
		() => member.kind === 'admin',
		() => noAccess
	)
}
