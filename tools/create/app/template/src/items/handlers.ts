import {Effect} from 'effect'

import {RpcContracts} from '#contracts'

import {Items} from './server.ts'

export const itemsHandlers = RpcContracts.toLayer(
	Effect.map(Items, items => RpcContracts.of({'items.create': items.create, 'items.watch': () => items.watch}))
)
