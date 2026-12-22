import {Array, Option, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {NO_DELETIONS, deletionsOf, offeredUndo, rowsRead, shownRows, undoExpired} from '@deslop/components/undo'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'
import type {ListedPerson} from '@deslop/runtime/shared/identity'

import {RevokeFailure, readValue} from '#reads'

import {Revocable, SignedBrowser} from './shared.ts'

import {AiKeyId, PROVIDERS} from '#ai-proxy/contract.ts'
import type {AiProvider} from '#ai-proxy/contract.ts'
import type {Model} from '#identity/screen.ts'

// What is revoked and may still come back, and what the server refused, with the messages that fill them.
export const revokeFields = {
	deletions: deletionsOf(Revocable),
	// Every revoke or Undo that failed, oldest first, each shown until dismissed.
	refused: Schema.Array(Schema.Struct({text: Schema.String, title: Schema.String}))
}
const answer = {attempt: Schema.Int, failure: Schema.Option(RevokeFailure), viewer: UserId}
export const revokeMessages = {
	Restored: answer,
	Revoke: {id: SessionId},
	// The very key its dialog showed: one saved since stays.
	RevokeKey: {id: AiKeyId},
	// With its row, so a failure is told whatever became of the row meanwhile.
	Revoked: {...answer, row: Revocable},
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
			Array.map(key => Revocable.cases.Key.make({id: key.id, key}))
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

// Whether a read brought another list, not the same one over again.
function isNew<A>(before: AsyncResult.AsyncResult<A, unknown>, after: AsyncResult.AsyncResult<A, unknown>) {
	return Option.getOrUndefined(readValue(before)) !== Option.getOrUndefined(readValue(after))
}

// The reads moved on: what they already say is no longer held. A read tells only of its own rows.
export function settled(before: Model, model: Model) {
	const viewer = Option.flatten(readValue(model.account))
	return {
		...model,
		deletions: rowsRead(model.deletions, listed(model), row =>
			Revocable.match(row, {
				Key: () => isNew(before.keys, model.keys),
				Session: found =>
					Option.exists(viewer, own => own.id === found.session.person)
						? isNew(before.sessions, model.sessions)
						: isNew(before.others, model.others)
			})
		)
	}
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

// The deletes without one that failed: its row is the list's again, and it is no longer offered back.
export function withoutFailed(deletions: Model['deletions'], attempt: number) {
	return {
		...deletions,
		items: Array.filter(deletions.items, item => item.attempt !== attempt),
		offered: Option.filter(deletions.offered, offered => offered !== attempt)
	}
}

// What Undo stands beside: `Signed out Safari, lena-k`, `Revoked Anthropic key`.
export function revokedText(row: Revocable, nameOf: (person: UserId) => Option.Option<string>) {
	return Revocable.match(row, {
		Key: found => `Revoked ${PROVIDERS[found.key.provider].name} key`,
		Session: found =>
			`Signed out ${pipe([Option.some(found.session.title), nameOf(found.session.person)], Array.getSomes, Array.join(', '))}`
	})
}

// Refused, unsent or never answered: whatever the reason, nobody should take it for gone. Someone else's browser is told by whose it is.
export function refusedTitle(model: Model, row: Revocable) {
	const own = Option.map(Option.flatten(readValue(model.account)), Struct.get('id'))
	return Revocable.match(row, {
		Key: found => `The ${PROVIDERS[found.key.provider].name} key may still work`,
		Session: found =>
			`${pipe(
				readValue(model.people),
				Option.getOrElse(Array.empty<ListedPerson>),
				Array.findFirst(person => person.id === found.session.person),
				Option.filter(person => !Option.contains(own, person.id)),
				Option.match({onNone: () => found.session.title, onSome: person => `${person.name}’s ${found.session.title}`})
			)} may still be signed in`
	})
}
