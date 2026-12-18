import {Option, Schema, pipe} from 'effect'

import {HttpBody} from 'effect/http'
import {Model} from 'effect/schema'

import {LocalCause} from '#shared/cause.ts'

export type ApnsToken = typeof ApnsToken.Type
export const ApnsToken = pipe(Schema.String.check(Schema.isPattern(/^[0-9a-f]{32,512}$/iu)), Schema.brand('ApnsToken'))

// A token addresses one device and kind; the bundle selects Apple's production or sandbox transport.
export class Device extends Model.Class<Device>('Device')({
	bundle: Schema.String,
	kind: Schema.Literals(['alert', 'start']),
	token: Model.Sensitive(Schema.RedactedFromValue(ApnsToken))
}) {
	static readonly table = 'devices'
}

export type ApnsPushType = typeof ApnsPushType.Type
// `background` is a silent push the app handles itself, such as withdrawing a notification it shows.
export const ApnsPushType = Schema.Literals(['alert', 'background', 'liveactivity'])
export type ApnsPriority = typeof ApnsPriority.Type
export const ApnsPriority = Schema.Literals([5, 10])

// What Apple reads beside a device push's body; a later alert with the same collapse id replaces the one on the phone.
export function deviceHeaders(
	bundle: string,
	type: ApnsPushType,
	priority: ApnsPriority,
	collapseId: Option.Option<string>
): Record<string, string> {
	return {
		'apns-priority': `${priority}`,
		'apns-push-type': type,
		'apns-topic': type === 'liveactivity' ? `${bundle}.push-type.liveactivity` : bundle,
		...Option.match(collapseId, {onNone: () => ({}), onSome: id => ({'apns-collapse-id': id})})
	}
}

const answerFields = {channel: Schema.Option(Schema.String), reason: Schema.Option(Schema.String), status: Schema.Int}
// `TooLarge` is the payload's fault, never the token's: no device or channel is retired for it. `ChannelGone` is Apple saying a broadcast channel no longer exists: nothing more is owed for it, and nothing more is sent to it.
export type ApnsAnswer = typeof ApnsAnswer.Type
export const ApnsAnswer = Schema.TaggedUnion({
	Accepted: answerFields,
	ChannelGone: answerFields,
	DeadToken: answerFields,
	Refused: answerFields,
	Retry: answerFields,
	TooLarge: answerFields
})

// Apple's word that it took a push, the evidence a delivery is recorded on: a receipt written from a failure or a guess has none to pass.
export type Delivered = typeof ApnsAnswer.cases.Accepted.Type

// The cause names the kind of failure only, never a key, bearer or device token, and stays in the process that raised it.
export class ApnsError extends Schema.TaggedError<ApnsError, {readonly brand: unique symbol}>()('ApnsError', {
	cause: LocalCause,
	message: Schema.String
}) {}

// HttpClientRequest.bodyJson uses the same JSON and UTF-8 encoding to set Content-Length.
export function apnsSize(payload: object) {
	return HttpBody.jsonUnsafe(payload).contentLength
}

// Apple's notification body limit is 4096 bytes; a larger one is answered without asking Apple.
export function tooLargeAnswer(bytes: number) {
	return pipe(
		bytes,
		Option.liftPredicate(size => size > 4096),
		Option.map(() =>
			ApnsAnswer.cases.TooLarge.make({channel: Option.none(), reason: Option.some('PayloadTooLarge'), status: 413})
		)
	)
}

export function apnsAnswer(answer: {channel: Option.Option<string>; reason: Option.Option<string>; status: number}) {
	if (answer.status >= 200 && answer.status < 300) return ApnsAnswer.cases.Accepted.make(answer)
	if (answer.status === 413 || Option.contains(answer.reason, 'PayloadTooLarge')) {
		return ApnsAnswer.cases.TooLarge.make(answer)
	}
	if (Option.contains(answer.reason, 'ChannelNotRegistered')) return ApnsAnswer.cases.ChannelGone.make(answer)
	// An expired provider token is our signature's fault: the token is renewed and the device kept.
	if (Option.contains(answer.reason, 'ExpiredProviderToken')) return ApnsAnswer.cases.Retry.make(answer)
	if (
		answer.status === 410 ||
		Option.exists(answer.reason, reason => reason === 'BadDeviceToken' || reason === 'Unregistered')
	) {
		return ApnsAnswer.cases.DeadToken.make(answer)
	}
	if (answer.status === 429 || answer.status >= 500) return ApnsAnswer.cases.Retry.make(answer)
	return ApnsAnswer.cases.Refused.make(answer)
}
