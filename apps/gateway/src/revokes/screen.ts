import {Array, DateTime, Option, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {
	NO_DELETIONS,
	deletionsOf,
	offeredUndo,
	rowsRead,
	shownRows,
	undoDelete,
	undoExpired
} from '@deslop/components/undo'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'

import {RevokeFailure, readValue} from '#reads'

import {Revocable, RevocableKeyId, SignedBrowser} from './shared.ts'

import {PROVIDERS} from '#ai-proxy/contract.ts'
import type {AiProvider} from '#ai-proxy/contract.ts'
import type {Model} from '#identity/screen.ts'

// What is revoked and may still come back, and what the server refused, with the messages that fill them.
export const revokeFields = {
	deletions: deletionsOf(Revocable),
	refused: Schema.OptionFromOptional(Schema.Struct({text: Schema.String, title: Schema.String}))
}
const answer = {attempt: Schema.Int, failure: Schema.Option(RevokeFailure), viewer: UserId}
export const revokeMessages = {
	Restored: answer,
	Revoke: {id: SessionId},
	// The very key its dialog showed: one saved since stays.
	RevokeKey: {id: RevocableKeyId},
	Revoked: answer,
	// The very revoke its offer was drawn for.
	Undo: {attempt: Schema.Int},
	UndoExpired: {attempt: Schema.Int}
}

function sessionRow(session: SignedBrowser) {
	return Revocable.cases.Session.make({id: session.id, session})
}

// Every key and browser as the server last listed them.
export function listed(model: Model): readonly Revocable[] {
	const viewer = Option.flatten(readValue(model.account))
	return [
		...pipe(
			readValue(model.keys),
			Option.getOrElse(Array.empty),
			Array.map(key =>
				// A key is known by when it was saved, so the one saved in its place is another.
				Revocable.cases.Key.make({
					id: RevocableKeyId.make(`${key.provider}:${DateTime.toEpochMillis(key.addedAt)}`),
					key
				})
			)
		),
		...Option.match(viewer, {
			onNone: () => [],
			onSome: found =>
				pipe(
					readValue(model.sessions),
					Option.getOrElse(Array.empty),
					Array.map(row => sessionRow(SignedBrowser.own(row, found.id)))
				)
		}),
		...pipe(
			readValue(model.others),
			Option.getOrElse(Array.empty),
			Array.map(row => sessionRow(SignedBrowser.other(row)))
		)
	]
}

// What the screen draws: without the revoked, and with one brought back in its place before the server lists it again.
export function shown(model: Model) {
	const rows = shownRows(model.deletions, listed(model))
	return {
		keys: pipe(rows, Array.filter(Revocable.isAnyOf(['Key'])), Array.map(Struct.get('key'))),
		rows,
		sessions: pipe(rows, Array.filter(Revocable.isAnyOf(['Session'])), Array.map(Struct.get('session')))
	}
}

// Whether the server's own list, not a saved copy, says this can go, once no Undo of it is still on its way; the browser in use signs out from the account instead.
export function canRevoke(model: Model, row: Revocable) {
	if (!AsyncResult.isSuccess(model.account)) return false
	if (Array.some(model.deletions.items, item => item.row.id === row.id && item.stage === 'restoring')) return false
	const viewer = model.account.value
	return Revocable.match(row, {
		Key: () => AsyncResult.isSuccess(model.keys),
		Session: found =>
			!found.session.current &&
			(Option.exists(viewer, own => own.id === found.session.person)
				? AsyncResult.isSuccess(model.sessions)
				: AsyncResult.isSuccess(model.others))
	})
}

// The key the open dialog is about, while it can be revoked.
export function replacedKey(model: Model) {
	return Option.flatMap(model.replacing, provider =>
		pipe(
			shown(model).rows,
			Array.filter(Revocable.isAnyOf(['Key'])),
			Array.findFirst(row => row.key.provider === provider && canRevoke(model, row))
		)
	)
}

// Undo of the revoke it was offered for; pressed after a newer one took the offer, it does nothing rather than bring that one back.
export function undone(model: Pick<Model, 'deletions'>, attempt: number) {
	return pipe(
		offeredUndo(model.deletions),
		Option.filter(item => item.attempt === attempt),
		Option.flatMap(() => undoDelete(model.deletions))
	)
}

// The reads moved on: what they already say is no longer held.
export function settled(model: Model) {
	return {...model, deletions: rowsRead(model.deletions, listed(model))}
}

// Nothing of the last person's stays, and a late answer to one of theirs finds no revoke of the next person's.
export function forgotten(model: Model) {
	return {...NO_DELETIONS, attempts: model.deletions.attempts}
}

// A key saved in a revoked one's place ends its Undo, which would not bring it back over the new one.
export function replaced(model: Model, provider: AiProvider) {
	return pipe(
		offeredUndo(model.deletions),
		Option.filter(item => Revocable.isAnyOf(['Key'])(item.row) && item.row.key.provider === provider),
		Option.match({onNone: () => model.deletions, onSome: item => undoExpired(model.deletions, item.attempt)})
	)
}

// What Undo stands beside: `Signed out Safari, lena-k`, `Revoked Anthropic key`.
export function revokedText(row: Revocable, nameOf: (person: UserId) => Option.Option<string>) {
	return Revocable.match(row, {
		Key: found => `Revoked ${PROVIDERS[found.key.provider].name} key`,
		Session: found =>
			`Signed out ${pipe([Option.some(found.session.title), nameOf(found.session.person)], Array.getSomes, Array.join(', '))}`
	})
}

export function refusedTitle(row: Revocable) {
	return Revocable.match(row, {
		Key: found => `Couldn’t revoke the ${PROVIDERS[found.key.provider].name} key`,
		Session: found => `Couldn’t sign out ${found.session.title}`
	})
}
