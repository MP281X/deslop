import {Schema} from 'effect'

import {Model} from 'effect/schema'

import {UserId} from '@deslop/runtime/shared/auth'

// One time the owner's device was somebody else in every app: as whom, a guest where nobody is named, and when it began and ended. Kept after it ended, as what was seen is theirs.
export class Impersonation extends Model.Class<Impersonation>('Impersonation')({
	// The first mark the device was known by.
	device: Schema.NonEmptyString,
	endedAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	expiresAt: Schema.DateTimeUtcFromMillis,
	id: Model.GeneratedByDb(Schema.Int),
	person: Model.FieldOption(UserId),
	startedAt: Schema.DateTimeUtcFromMillis
}) {
	static readonly table = 'impersonations'
}

// Something only one device of the owner's has: the cookie its browser keeps, which its iPhone apps were signed in through, or its name in the tailnet.
export class DeviceMark extends Schema.Class<DeviceMark, {readonly brand: unique symbol}>('gateway/DeviceMark')({
	device: Schema.NonEmptyString,
	mark: Schema.NonEmptyString
}) {
	static readonly table = 'device_marks'
}

// The mark of a browser, by the name in its cookie.
export function browserMark(name: string) {
	return `browser:${name}`
}

// Who a device is in every app now.
export class SeenAs extends Schema.Class<SeenAs, {readonly brand: unique symbol}>('gateway/SeenAs')({
	expiresAt: Schema.DateTimeUtcFromMillis,
	// A guest has none.
	name: Schema.String,
	person: Schema.OptionFromNullOr(UserId)
}) {}
