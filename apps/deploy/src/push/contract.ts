import {Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {ApnsToken} from '@deslop/runtime/shared/apns'

import {DeployError} from '#machine/contract.ts'

export type AlertDevice = typeof AlertDevice.Type
export const AlertDevice = Schema.Struct({
	bundle: Schema.Literal('xyz.mp281x.deploy'),
	token: Schema.RedactedFromValue(ApnsToken)
})
export const PushRpcs = RpcGroup.make(Rpc.make('push.register', {error: DeployError, payload: AlertDevice}))
