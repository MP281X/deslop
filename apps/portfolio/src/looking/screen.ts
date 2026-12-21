import {Array, Cause, Option, Schema, Struct, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'

import {countFormat, listOf, noneOf} from '@deslop/components/format'
import {freshnessOf, headLine} from '@deslop/components/verdict'
import {isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import {AuthError} from '@deslop/runtime/shared/auth'

import {Looking} from '#presence/contract.ts'
import type {Looker} from '#presence/contract.ts'

// Nobody on the profile or the CV now, the owner aside.
const NOBODY = noneOf('visitors now')

// The owner's live read of who is looking. It lives in memory only: nothing of it is saved on the iPhone.
export type LookingRead = typeof LookingRead.Type
export const LookingRead = AsyncResult.Schema({
	error: Schema.Union([AuthError, RpcClientError.RpcClientError, Schema.declare(Cause.isNoSuchElementError)]),
	success: Looking
})

// Where a visitor is, in the words the row's names use.
function whereOf(person: Looker) {
	if (person.onCv && person.onProfile) return 'Profile and CV'
	return person.onCv ? 'CV' : 'Profile'
}

// Up to three names, then how many more.
function namesOf(people: readonly Looker[]) {
	const names = Array.map(people, Struct.get('name'))
	const rest = names.length - 3
	return rest > 0
		? `${pipe(names, Array.take(3), Array.join(', '))} and ${countFormat.format(rest)} more`
		: listOf(names)
}

// The figures the header and the section Menu read: how many look now, and how many of them have the CV open.
function factsOf(people: readonly Looker[]) {
	if (Array.isReadonlyArrayEmpty(people)) return [NOBODY]
	const onCv = Array.countBy(people, Struct.get('onCv'))
	return [
		`${countFormat.format(people.length)} looking now`,
		...(onCv > 0 ? [`${countFormat.format(onCv)} on CV`] : [])
	]
}

// What the owner's iPhone says of who is looking, and what a tap on its row does (opens the names, signs in, reads again, or nothing): the line under the title, the Menu's summary, and the row at the top of the page, which never leaves its place; only its words change.
export function lookingOf(read: LookingRead, updated: Option.Option<DateTime.Utc>) {
	const people = Option.match(AsyncResult.value(read), {
		onNone: () => Array.empty<Looker>(),
		onSome: found => found.visitors
	})
	const known = Option.isSome(AsyncResult.value(read))
	const facts = known ? factsOf(people) : []

	const base = {
		line: headLine(
			freshnessOf({live: AsyncResult.isSuccess(read), updated, waiting: AsyncResult.isInitial(read)}),
			facts
		),
		people: Array.map(people, person => ({id: person.id, name: person.name, where: whereOf(person)})),
		summary: pipe(
			facts,
			Array.join(' · '),
			Option.liftPredicate(() => known)
		)
	}
	if (AsyncResult.isFailure(read) && !known) {
		if (needsSignInCause(read.cause)) {
			return {
				...base,
				subtitle: 'Only you see visitors',
				tap: 'signIn' as const,
				title: 'Sign in to see who is looking'
			}
		}
		if (isDeniedCause(read.cause)) {
			return {...base, subtitle: '', tap: 'none' as const, title: 'Only the owner sees who is looking'}
		}
		return {...base, subtitle: 'Tap to try again', tap: 'retry' as const, title: 'Couldn’t reach Portfolio'}
	}
	if (!known) return {...base, subtitle: '', tap: 'none' as const, title: 'Who is looking'}
	if (Array.isReadonlyArrayEmpty(people)) {
		return {...base, subtitle: 'An alert comes when someone stays to read', tap: 'none' as const, title: NOBODY}
	}
	return {
		...base,
		subtitle: namesOf(people),
		tap: 'toggle' as const,
		title: `${countFormat.format(people.length)} looking now`
	}
}
