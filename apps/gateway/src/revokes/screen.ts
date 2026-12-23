import {Array, Option, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {countOf} from '@deslop/components/format'
import {deletionsOf, offeredUndo, rowsRead, shownRows, undoLeft} from '@deslop/components/undo'
import {SessionId} from '@deslop/runtime/shared/auth'

import {RevokeFailure, readValue} from '#reads'

import {Revocable, SignedBrowser} from './shared.ts'

import {AiKeyId, PROVIDERS} from '#ai-proxy/contract.ts'
import type {AiProvider} from '#ai-proxy/contract.ts'
import type {Model} from '#home/screen.ts'

// What is revoked and may still come back, and what the server refused, with the messages that fill them.
export const revokeFields = {
	deletions: deletionsOf(Revocable),
	// Every revoke or Undo that failed, oldest first, each shown until dismissed.
	refused: Schema.Array(Schema.Struct({text: Schema.String, title: Schema.String}))
}
const answer = {attempt: Schema.Int, failure: Schema.Option(RevokeFailure)}
export const revokeMessages = {
	OpenSettled: {},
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

// Every key and browser as the server last listed them.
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
	if (Array.some(model.deletions.items, item => item.row.id === row.id && item.stage === 'restoring')) return false
	return Revocable.match(row, {
		Key: () => AsyncResult.isSuccess(model.keys),
		Session: found => !found.session.current && AsyncResult.isSuccess(model.sessions)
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

// Whether a read brought another list, not the same one over again, nor lost it, such as at a sign-out.
function isNew<A>(before: AsyncResult.AsyncResult<A, unknown>, after: AsyncResult.AsyncResult<A, unknown>) {
	return Option.exists(readValue(after), list => Option.getOrUndefined(readValue(before)) !== list)
}

// The reads moved on: what they already say is no longer held. A read tells only of its own rows.
export function settled(before: Model, model: Model) {
	return {
		...model,
		deletions: rowsRead(model.deletions, listed(model), row =>
			Revocable.match(row, {
				Key: () => isNew(before.keys, model.keys),
				Session: () => isNew(before.sessions, model.sessions)
			})
		)
	}
}

// A key saved in a revoked one's place ends its Undo, which would not bring it back over the new one.
export function replaced(model: Model, provider: AiProvider) {
	return pipe(
		offeredUndo(model.deletions),
		Option.flatMap(offer =>
			Array.findFirst(offer.items, item => Revocable.isAnyOf(['Key'])(item.row) && item.row.key.provider === provider)
		),
		Option.match({onNone: () => model.deletions, onSome: item => undoLeft(model.deletions, item.attempt)})
	)
}

// The deletes without one that failed: its row is the list's again, and it is no longer offered back.
export function withoutFailed(deletions: Model['deletions'], attempt: number) {
	return {
		...deletions,
		items: Array.filter(deletions.items, item => item.attempt !== attempt),
		offered: Array.filter(deletions.offered, offered => offered !== attempt)
	}
}

// What Undo stands beside: `Signed out Safari on Mac`, `Revoked Anthropic key`, or of several how many, as `Revoked 2 keys, signed out 1 browser`.
export function revokedText(rows: Array.NonEmptyReadonlyArray<Revocable>) {
	if (rows.length === 1) {
		return Revocable.match(Array.headNonEmpty(rows), {
			Key: found => `Revoked ${PROVIDERS[found.key.provider].name} key`,
			Session: found => `Signed out ${found.session.title}`
		})
	}
	const keys = Array.countBy(rows, Revocable.isAnyOf(['Key']))
	const browsers = rows.length - keys
	return pipe(
		Array.getSomes([
			Option.liftPredicate(`revoked ${countOf(keys, 'key', 'keys')}`, () => keys > 0),
			Option.liftPredicate(`signed out ${countOf(browsers, 'browser', 'browsers')}`, () => browsers > 0)
		]),
		Array.join(', '),
		String.capitalize
	)
}

// Refused, unsent or never answered: whatever the reason, nobody should take it for gone.
export function refusedTitle(row: Revocable) {
	return Revocable.match(row, {
		Key: found => `The ${PROVIDERS[found.key.provider].name} key may still work`,
		Session: found => `${found.session.title} may still be signed in`
	})
}
