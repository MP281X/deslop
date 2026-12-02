import {Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {ApnsToken} from '@deslop/runtime/shared/apns'
import {AuthError, RpcAdmin, RpcAuth, UserId} from '@deslop/runtime/shared/auth'

export const AlertsRpcs = RpcGroup.make(
	Rpc.make('alerts.register', {error: AuthError, payload: {token: Schema.RedactedFromValue(ApnsToken)}}).middleware(
		RpcAdmin
	)
).middleware(RpcAuth)

export class RequestDevice extends Model.Class<RequestDevice>('RequestDevice')({
	owner: Model.Sensitive(UserId),
	session: Model.FieldOption(Schema.String),
	token: Model.Sensitive(Schema.RedactedFromValue(ApnsToken))
}) {
	static readonly table = 'request_devices'
}
