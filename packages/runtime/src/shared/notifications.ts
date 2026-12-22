import {Schema} from 'effect'

import {ApnsToken} from '#shared/apns.ts'
import {SessionId, UserId} from '#shared/auth.ts'

export const NOTIFICATIONS_PATH = '/api/notifications'
export const RECIPIENTS_PATH = '/api/notifications/recipients'
export const NOTIFICATION_ACTIONS_PATH = '/api/notifications/actions'

export class NotificationToken extends Schema.Class<NotificationToken, {readonly brand: unique symbol}>(
	'runtime/NotificationToken'
)({token: Schema.RedactedFromValue(ApnsToken.check(Schema.isLowercased()))}) {}

// Only the hash of a browser session travels to Gateway. No token, cookie or notification content.
export class Recipient extends Schema.Class<Recipient, {readonly brand: unique symbol}>('runtime/Recipient')({
	owner: UserId,
	session: Schema.OptionFromNullOr(SessionId)
}) {}

export type Recipients = typeof Recipients.Type
export const Recipients = Schema.Array(Recipient)
export type RecipientRoles = typeof RecipientRoles.Type
// Whether each device is still its owner's: `admin` is, in the word releases from before one person also read. Such a release may still answer `member`, which opens nothing here.
export const RecipientRoles = Schema.Array(Schema.Literals(['admin', 'denied', 'member']))

// How a notice may interrupt: passive never sounds or lights the screen, time-sensitive breaks through Focus.
export type NoticeLevel = typeof NoticeLevel.Type
export const NoticeLevel = Schema.Literals(['passive', 'active', 'time-sensitive'])

// The button sets the phone registers. Each names a notification category, `deslop.<set>`, whose buttons are listed in NotificationDevice.swift.
export type NoticeButtons = typeof NoticeButtons.Type
export const NoticeButtons = Schema.Literals(['mute', 'crash', 'session', 'retry'])

// What a button asks the server to do. `open` buttons never reach the server: the phone opens the notice's link itself.
export type NoticeAction = typeof NoticeAction.Type
export const NoticeAction = Schema.Literals(['mute', 'retry', 'sign-out'])

export const BUTTON_ACTIONS: Record<NoticeButtons, readonly NoticeAction[]> = {
	crash: ['mute'],
	mute: ['mute'],
	retry: ['retry'],
	session: ['sign-out']
}

// A button pressed on the phone, possibly while the app is not running. The phone's push token is the credential: only Apple and this server know it, and the server checks its registration with Gateway before acting.
export class NoticeActionRequest extends Schema.Class<NoticeActionRequest, {readonly brand: unique symbol}>(
	'runtime/NoticeActionRequest'
)({action: NoticeAction, notice: Schema.NonEmptyString, token: NotificationToken.fields.token}) {}
