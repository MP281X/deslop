import {Array, Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {DELETE, SIGN_OUT} from '@deslop/components/components'
import type {QuestionOptions, QuestionPresses} from '@deslop/components/model'
import {SessionId} from '@deslop/runtime/shared/auth'

import {readValue} from '#reads'

import {Revocable, SignedBrowser} from './shared.ts'

import {AiKeyId, PROVIDERS} from '#ai-proxy/contract.ts'
import type {Model} from '#home/screen.ts'

// What is asked about before it goes, and what the server refused, with the messages that fill them.
export const revokeFields = {
	asking: Schema.Option(Revocable),
	// Every one that failed, oldest first, each shown until dismissed.
	refused: Schema.Array(Schema.Struct({text: Schema.String, title: Schema.String}))
}
export const revokeMessages = {
	AskRevoke: {id: Schema.Union([AiKeyId, SessionId])},
	DismissQuestion: {},
	Revoke: {},
	RevokeFailed: {row: Revocable, text: Schema.String},
	Revoked: {}
}

// Every key and browser, as the server last listed them.
export function listed(model: Model): readonly Revocable[] {
	return [
		...pipe(
			readValue(model.keys),
			Option.getOrElse(Array.empty),
			Array.map(key => Revocable.cases.Key.make({id: key.id, key}))
		),
		...pipe(
			readValue(model.sessions),
			Option.getOrElse(Array.empty),
			Array.map(row => Revocable.cases.Session.make({id: row.id, session: SignedBrowser.of(row)}))
		)
	]
}

// Whether the server's own list, not a saved copy, says this can go; the browser in use signs out from the account instead.
export function canRevoke(model: Model, row: Revocable) {
	return Revocable.match(row, {
		Key: () => AsyncResult.isSuccess(model.keys),
		Session: found => !found.session.current && AsyncResult.isSuccess(model.sessions)
	})
}

// The key the open dialog is about, while it can be deleted.
export function replacedKey(model: Model) {
	return Option.flatMap(model.replacing, provider =>
		pipe(
			listed(model),
			Array.filter(Revocable.isAnyOf(['Key'])),
			Array.findFirst(row => row.key.provider === provider && canRevoke(model, row))
		)
	)
}

// What is asked before it goes: `Delete Anthropic key?`, or `Sign out Safari on Mac?`.
export function revokeQuestion(row: Revocable, presses: QuestionPresses) {
	return Revocable.match(row, {
		Key: found => ({...presses, act: DELETE, title: `Delete ${PROVIDERS[found.key.provider].name} key?`}),
		Session: found => ({...presses, act: SIGN_OUT, title: `Sign out ${found.session.title}?`})
	}) satisfies QuestionOptions
}

// What is asked about, while its list still holds it.
export function asked(model: Model) {
	return Option.filter(model.asking, row => Array.some(listed(model), found => found.id === row.id))
}

export function refusedTitle(row: Revocable) {
	return Revocable.match(row, {
		Key: found => `Couldn’t delete the ${PROVIDERS[found.key.provider].name} key`,
		Session: found => `Couldn’t sign out ${found.session.title}`
	})
}
