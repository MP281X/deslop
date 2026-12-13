import {Effect, Schema, Stream} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {requireAdmin} from '@deslop/runtime/server/auth'
import {appOnly, appView} from '@deslop/runtime/server/mcp-app'
import {AuthError, CurrentAdmin, CurrentUser, UserId} from '@deslop/runtime/shared/auth'

import {AdmitParams, PeopleReadError, Person, PeopleRpcs} from './contract.ts'
import {PEOPLE} from './mcp-app.ts'
import {People} from './server.ts'

export const peopleTools = Toolkit.make(
	Tool.make('list_people', {
		dependencies: [CurrentUser],
		description: 'List people and access requests. Only admins may list people.',
		failure: Schema.Union([AuthError, PeopleReadError]),
		parameters: Tool.EmptyParams,
		success: Schema.Struct({people: Schema.Array(Person)})
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Destructive, false)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appView(PEOPLE)),
	// Only the people page offers it, after the user's own tap; hiding it from the model is no permission, so it proves an admin like every people tool.
	Tool.make('admit_person', {
		dependencies: [CurrentUser],
		description: 'Allow or decline one waiting access request, for the people page.',
		failure: AuthError,
		parameters: AdmitParams,
		success: Person
	})
		.annotate(Tool.Destructive, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(PEOPLE)),
	Tool.make('remove_person', {
		dependencies: [CurrentUser],
		description:
			'Remove a person and their browser sessions by id. Admins cannot be removed. Tailnet people return on their next request.',
		failure: AuthError,
		parameters: Schema.Struct({id: UserId}),
		success: Person
	})
		.annotate(Tool.Destructive, true)
		.annotate(Tool.Strict, true)
)

export const peopleToolHandlers = peopleTools.toLayer(
	Effect.map(People, people => ({
		admit_person: Effect.fnUntraced(function* (input) {
			return yield* people.admit(input, yield* requireAdmin(yield* CurrentUser, 'Only an admin can manage people'))
		}),
		list_people: Effect.fnUntraced(function* () {
			return {people: yield* people.list(yield* requireAdmin(yield* CurrentUser, 'Only an admin can manage people'))}
		}),
		remove_person: Effect.fnUntraced(function* (input) {
			return yield* people.remove(input.id, yield* requireAdmin(yield* CurrentUser, 'Only an admin can manage people'))
		})
	}))
)

export const peopleHandlers = PeopleRpcs.toLayer(
	Effect.gen(function* () {
		const people = yield* People
		return {
			'people.admit': Effect.fnUntraced(function* (input) {
				return yield* people.admit(input, yield* CurrentAdmin)
			}),
			'people.watch': () => Stream.unwrap(Effect.map(CurrentAdmin, people.watch))
		}
	})
)
