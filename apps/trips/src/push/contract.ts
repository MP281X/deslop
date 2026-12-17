import {Schema, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {ApnsToken, Device as ApnsDevice} from '@deslop/runtime/shared/apns'
import {RpcMember, SessionId} from '@deslop/runtime/shared/auth'
import {bundleIds} from '@deslop/runtime/shared/bundle-id'
import {LocalCause} from '@deslop/runtime/shared/cause'

import {FlightId} from '#flights/contract.ts'

export class PushError extends Schema.TaggedError<PushError, {readonly brand: unique symbol}>()('PushError', {
	cause: LocalCause,
	message: Schema.String
}) {}

export type PushBundle = typeof PushBundle.Type
// The release app, on Apple's production push service, and the Simulator build, on its sandbox; the server pushes to no other app.
export const PushBundle = Schema.Literals([bundleIds('trips').release, bundleIds('trips').dev])

export type PhoneId = typeof PhoneId.Type
// The iPhone a token belongs to, as iOS names it for this developer's apps: a Live Activity tells its changes only to the phone it runs on.
export const PhoneId = pipe(Schema.NonEmptyString, Schema.brand('PhoneId'))

// An alert or push-to-start token of one iPhone's app.
export class Device extends Model.Class<Device>('Device')({...Model.fields(ApnsDevice), phone: PhoneId}) {}

// Only the server records when a token was registered and which Gateway session owned it.
export class RegisteredDevice extends Model.Class<RegisteredDevice>('RegisteredDevice')({
	...Model.fields(Device),
	registeredAt: Model.FieldOption(Schema.Int),
	sessionId: Model.FieldOption(SessionId)
}) {
	static readonly table = 'devices'
}

// One row of `sent_alerts`: an alert sent for a flight, so each is sent once; the latest of a category tells a change back from a repeat.
export type AlertCategory = typeof AlertCategory.Type
export const AlertCategory = Schema.Literals(['cancelled', 'diverted', 'boarding', 'gate', 'delay', 'connection'])

export class SentAlert extends Model.Class<SentAlert>('SentAlert')({
	category: AlertCategory,
	disposition: Schema.Literals(['legacy', 'accepted']),
	flightId: FlightId,
	sentAt: Schema.DateTimeUtcFromMillis,
	value: Model.FieldOption(Schema.String)
}) {
	static readonly table = 'sent_alerts'
}

// Accepted device answers and historical receipts, including partial rounds; kept until the flight leaves.
export class AlertDelivery extends Model.Class<AlertDelivery>('Delivery')({
	...Model.fields(SentAlert),
	token: Model.Sensitive(Schema.RedactedFromValue(ApnsToken))
}) {
	static readonly table = 'deliveries'
}

// A permanently rejected payload for one flight, alert category and device, not a delivery receipt.
export class AbandonedAlert extends Model.Class<AbandonedAlert>('AbandonedAlert')({
	category: AlertCategory,
	flightId: FlightId,
	payload: Schema.String,
	token: Model.Sensitive(Schema.RedactedFromValue(ApnsToken))
}) {
	static readonly table = 'abandoned_alerts'
}

export const PushRpcs = RpcGroup.make(
	Rpc.make('push.register', {
		error: PushError,
		payload: Device.insert.mapFields(fields => ({...fields, bundle: PushBundle}))
	})
).middleware(RpcMember)
