import {Schema} from 'effect'

import {ApnsToken} from '#shared/apns.ts'

export const NOTIFICATIONS_PATH = '/api/notifications'

export class NotificationToken extends Schema.Class<NotificationToken, {readonly brand: unique symbol}>(
	'runtime/NotificationToken'
)({
	// The bundle whose Live Activities the token starts; none for one that takes alerts.
	starts: Schema.OptionFromOptionalKey(Schema.NonEmptyString),
	token: Schema.RedactedFromValue(ApnsToken.check(Schema.isLowercased()))
}) {}

// How a notice may interrupt: passive never sounds or lights the screen, time-sensitive breaks through Focus.
export type NoticeLevel = typeof NoticeLevel.Type
export const NoticeLevel = Schema.Literals(['passive', 'active', 'time-sensitive'])
