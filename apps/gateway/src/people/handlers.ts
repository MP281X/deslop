import {Array, DateTime, Effect, Schema, Stream} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {requireAdmin} from '@deslop/runtime/server/auth'
import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'
import {Origins} from '@deslop/runtime/server/origins'
import {AuthError, CurrentAdmin, CurrentUser} from '@deslop/runtime/shared/auth'
import {PeopleReadError, PeopleRpcs} from '@deslop/runtime/shared/identity'

import {PEOPLE} from './mcp-app.ts'
import {peopleGroups, peopleRows} from './screen.ts'
import {People} from './server.ts'
import {peopleAnswer} from './web.ts'

const listPeople = Tool.make('list_people', {
	dependencies: [CurrentUser],
	description: 'Count people and waiting access requests. Only admins may open the private directory.',
	failure: Schema.Union([AuthError, PeopleReadError]),
	parameters: Tool.EmptyParams,
	success: Schema.Struct({people: Schema.Natural, waiting: Schema.Natural})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Destructive, false)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(PEOPLE))

export const peopleTools = Toolkit.make(
	listPeople,
	// The People page's rows for list_people's counts: who each person is is read here, for an admin, and reaches only the view.
	resultView(listPeople, PEOPLE, {dependencies: [CurrentUser]})
)

// Read per call from the request's CurrentUser, so each tool proves an admin anew.
const peopleAdmin = CurrentUser.use(user => requireAdmin(user, 'Only an admin can manage people'))

export const peopleToolHandlers = peopleTools.toLayer(
	Effect.gen(function* () {
		const listed = Effect.flatMap(peopleAdmin, (yield* People).list)
		const origins = yield* Origins
		return {
			// Identity and activity are only read by the view. Both count everyone but the admin reading, as the view lists them.
			list_people: Effect.fnUntraced(function* () {
				const viewer = yield* CurrentUser
				const found = Array.filter(yield* listed, person => person.id !== viewer.id)
				return {people: found.length, waiting: Array.countBy(found, person => person.role === 'Waiting')}
			}),
			// The admin reading it is the header's, not a row, as on the People page.
			list_people_view: Effect.fnUntraced(function* () {
				const viewer = yield* CurrentUser
				const people = Array.filter(yield* listed, person => person.id !== viewer.id)
				const groups = peopleGroups(peopleRows(people, yield* DateTime.now))
				return yield* renderMcp(h => peopleAnswer(h, groups, origins.app))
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
