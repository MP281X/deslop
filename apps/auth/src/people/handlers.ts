import {Array, DateTime, Effect, Schema, Stream} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {requireAdmin} from '@deslop/runtime/server/auth'
import {McpFragment, appOnly, appView, renderMcp} from '@deslop/runtime/server/mcp-app'
import {AuthError, CurrentAdmin, CurrentUser, UserId} from '@deslop/runtime/shared/auth'

import {AdmitParams, PeopleReadError, PeopleRpcs} from './contract.ts'
import {PEOPLE, peopleView} from './mcp-app.ts'
import {peopleRows} from './screen.ts'
import {People} from './server.ts'

export const peopleTools = Toolkit.make(
	Tool.make('list_people', {
		dependencies: [CurrentUser],
		description: 'Count people and waiting access requests. Only admins may open the private directory.',
		failure: Schema.Union([AuthError, PeopleReadError]),
		parameters: Tool.EmptyParams,
		success: Schema.Struct({people: Schema.Natural, waiting: Schema.Natural})
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Destructive, false)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appView(PEOPLE)),
	// Only the people page offers it, after the user's own tap; hiding it from the model is no permission, so it proves an admin like every people tool.
	Tool.make('admit_person', {
		dependencies: [CurrentUser],
		description: 'Allow or decline one waiting access request, for the people page.',
		failure: Schema.Union([AuthError, PeopleReadError]),
		parameters: AdmitParams,
		success: McpFragment
	})
		.annotate(Tool.Destructive, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(PEOPLE)),
	// The people page's rows, drawn as the web app draws them; an admin's like list_people.
	Tool.make('people_rows', {
		dependencies: [CurrentUser],
		description: 'The people page’s rows, for the people page.',
		failure: Schema.Union([AuthError, PeopleReadError]),
		parameters: Tool.EmptyParams,
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Destructive, false)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(PEOPLE)),
	Tool.make('remove_person', {
		dependencies: [CurrentUser],
		description:
			'Remove a person and their browser sessions by id. Admins cannot be removed. Tailnet people return on their next request.',
		failure: Schema.Union([AuthError, PeopleReadError]),
		parameters: Schema.Struct({id: UserId}),
		success: McpFragment
	})
		.annotate(Tool.Destructive, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(PEOPLE))
)

// Read per call from the request's CurrentUser, so each tool proves an admin anew.
const peopleAdmin = CurrentUser.use(user => requireAdmin(user, 'Only an admin can manage people'))

export const peopleToolHandlers = peopleTools.toLayer(
	Effect.gen(function* () {
		const people = yield* People
		const rows = Effect.gen(function* () {
			const listed = yield* Effect.flatMap(peopleAdmin, people.list)
			const now = yield* DateTime.now
			return yield* renderMcp(h => peopleView(h, peopleRows(listed, now)))
		})
		return {
			admit_person: Effect.fnUntraced(function* (input) {
				yield* people.admit(input, yield* peopleAdmin)
				return yield* rows
			}),
			list_people: () =>
				peopleAdmin.pipe(
					Effect.flatMap(people.list),
					// Identity and activity are only read by the private view.
					Effect.map(listed => ({
						people: listed.length,
						waiting: Array.countBy(listed, person => person.role === 'Waiting')
					}))
				),
			people_rows: () => rows,
			remove_person: Effect.fnUntraced(function* (input) {
				yield* people.remove(input.id, yield* peopleAdmin)
				return yield* rows
			})
		}
	})
)

export const peopleHandlers = PeopleRpcs.toLayer(
	Effect.gen(function* () {
		const people = yield* People
		return {
			'people.admit': Effect.fnUntraced(function* (input) {
				return yield* people.admit(input, yield* CurrentAdmin)
			}),
			'people.remove': Effect.fnUntraced(function* (input) {
				return yield* people.remove(input.id, yield* CurrentAdmin)
			}),
			'people.watch': () => Stream.unwrap(Effect.map(CurrentAdmin, people.watch))
		}
	})
)
