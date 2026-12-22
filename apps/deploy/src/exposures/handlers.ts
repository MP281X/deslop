import {Effect, Schema} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {requireAdmin} from '@deslop/runtime/server/auth'
import {AuthError, CurrentUser} from '@deslop/runtime/shared/auth'

import {ExposeInput} from './contract.ts'

import {ExposureName} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'
import {Machine} from '#machine/server.ts'

export const exposuresTools = Toolkit.make(
	Tool.make('create_exposure', {
		dependencies: [CurrentUser],
		description:
			'Publish a Deslop app that listens on a local port at its own name on its domain, open to the internet. The name must be the app’s own; an app without a domain, any other listener and Caddy’s admin port are refused. Returns the URL, adds no authentication and starts no application; list_apps shows owned exposures.',
		failure: Schema.Union([AuthError, DeployError]),
		parameters: ExposeInput,
		success: Schema.Struct({url: Schema.String})
	})
		.annotate(Tool.Destructive, true)
		.annotate(Tool.Strict, true),
	Tool.make('remove_exposure', {
		dependencies: [CurrentUser],
		description:
			'Remove an HTTPS exposure Deploy owns by name from list_apps, not its backend. An accepted removal is saved first, finishes on its own when this call fails and is never undone.',
		failure: Schema.Union([AuthError, DeployError]),
		parameters: Schema.Struct({name: ExposureName.check(Schema.isNonEmpty())}),
		success: Schema.Struct({name: ExposureName})
	})
		.annotate(Tool.Destructive, true)
		.annotate(Tool.Strict, true)
)

export const exposuresToolHandlers = exposuresTools.toLayer(
	Effect.gen(function* () {
		const machine = yield* Machine
		return exposuresTools.of({
			create_exposure: Effect.fnUntraced(function* (input) {
				return {
					url: yield* machine.expose(
						input,
						yield* requireAdmin(yield* CurrentUser, 'Only an admin can create exposures')
					)
				}
			}),
			remove_exposure: Effect.fnUntraced(function* (input) {
				yield* machine.hide(input.name, yield* requireAdmin(yield* CurrentUser, 'Only an admin can remove exposures'))
				return input
			})
		})
	})
)
