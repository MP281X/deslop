import {Schema} from 'effect'

import {ApnsToken} from '#shared/apns.ts'
import {SessionId, UserId} from '#shared/auth.ts'

export const NOTIFICATIONS_PATH = '/api/notifications'
export const RECIPIENTS_PATH = '/api/notifications/recipients'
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
export const RecipientRoles = Schema.Array(Schema.Literals(['admin', 'member', 'denied']))
