import {Array, DateTime, Effect, Option, Schema, Stream, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'
import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {requireAdmin, route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {McpFragment, appOnly, appView, renderMcp} from '@deslop/runtime/server/mcp-app'
import {AuthError, AuthReason, CurrentAdmin, CurrentUser, UserId} from '@deslop/runtime/shared/auth'
import {APPROVALS_PATH, ApprovalKeys, AdmitParams, PeopleReadError, PeopleRpcs} from '@deslop/runtime/shared/identity'

import {PEOPLE, PEOPLE_SUMMARY, peopleSummary, peopleView, personCalls} from './mcp-app.ts'
import {peopleRows} from './screen.ts'
import {pendingApprovals, People} from './server.ts'

import {authResponse} from '#identity/handlers.ts'
import {machineCaller} from '#tailnet/server.ts'

// A read only the people page makes, drawn with the web's primitives; it proves an admin like every people tool.
function pageRead<const Name extends string, Parameters extends Schema.Top>(
	name: Name,
	description: string,
	parameters: Parameters
) {
	return Tool.make(name, {
		dependencies: [CurrentUser],
		description,
		failure: Schema.Union([AuthError, PeopleReadError]),
		parameters,
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Destructive, false)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(PEOPLE))
}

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
	// The people page's first view: list_people's counts and the tap that opens the rows.
	pageRead(PEOPLE_SUMMARY, 'The people page’s counts, for the people page.', Tool.EmptyParams),
	// The people page's rows, drawn with the web's primitives; an admin's like list_people.
	pageRead(
		'people_rows',
		'The people page’s rows, for the people page.',
		Schema.Struct({
			remove: Schema.OptionFromOptionalKey(
				UserId.annotate({description: 'The member whose removal is being confirmed.'})
			)
		})
	),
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
		const counts = pipe(
			peopleAdmin,
			Effect.flatMap(people.list),
			Effect.map(listed => ({
				people: listed.length,
				waiting: Array.countBy(listed, person => person.role === 'Waiting')
			}))
		)
		const rows = Effect.fnUntraced(function* (asking: Option.Option<UserId>) {
			const shown = peopleRows(yield* Effect.flatMap(peopleAdmin, people.list), yield* DateTime.now)
			// Each button's arguments, as the JSON the page sends back.
			const calls = yield* pipe(
				shown,
				Effect.forEach(person => personCalls(person.id), {concurrency: 1}),
				Effect.mapError(cause =>
					AuthError.make({
						cause: Option.some(cause),
						message: 'Cannot draw the people page',
						reason: AuthReason.cases.Failed.make({})
					})
				)
			)
			return yield* renderMcp(h => peopleView(h, Array.zip(shown, calls), {asking}))
		})
		return {
			admit_person: Effect.fnUntraced(function* (input) {
				yield* people.admit(input, yield* peopleAdmin)
				return yield* rows(Option.none())
			}),
			// Identity and activity are only read by the private view.
			list_people: () => counts,
			[PEOPLE_SUMMARY]: () => Effect.flatMap(counts, found => renderMcp(h => peopleSummary(h, found))),
			people_rows: input => rows(input.remove),
			remove_person: Effect.fnUntraced(function* (input) {
				yield* people.remove(input.id, yield* peopleAdmin)
				return yield* rows(Option.none())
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

// Gateway owns the device registrations. It only needs a stable key per pending request.
export const approvalsHttp = layerHttp([
	route.public(
		'GET',
		APPROVALS_PATH,
		authResponse(
			Effect.gen(function* () {
				yield* machineCaller(
					(yield* HttpServerRequest.HttpServerRequest).headers,
					'Only this machine may check approval notifications'
				)
				const keys = yield* pendingApprovals
				return yield* HttpServerResponse.schemaJson(ApprovalKeys)(keys)
			})
		)
	)
])
