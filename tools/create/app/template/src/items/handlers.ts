import {Effect} from 'effect'

import {CurrentAdmin} from '@deslop/runtime/shared/auth'

import {RpcContracts} from '#contracts'

import {Items} from './server.ts'

export const itemsHandlers = RpcContracts.toLayer(
	Effect.map(Items, items =>
		RpcContracts.of({
			'items.create': input => Effect.andThen(CurrentAdmin, items.create(input)),
			'items.watch': () => items.watch
		})
	)
)
