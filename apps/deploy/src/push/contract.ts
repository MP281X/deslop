import {Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {ApnsToken} from '@deslop/runtime/shared/apns'
import {bundleIds} from '@deslop/runtime/shared/bundle-id'

import {DeployError} from '#machine/contract.ts'

// The release app on a phone that asked for service alerts.
export class AlertDevice extends Schema.Class<AlertDevice, {readonly brand: unique symbol}>('deploy/AlertDevice')({
	bundle: Schema.Literal(bundleIds('deploy').release),
	token: Schema.RedactedFromValue(ApnsToken)
}) {}

export const PushRpcs = RpcGroup.make(Rpc.make('push.register', {error: DeployError, payload: AlertDevice}))
