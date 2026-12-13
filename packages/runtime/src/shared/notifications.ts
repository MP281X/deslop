import {Schema} from 'effect'

import {ApnsToken} from '#shared/apns.ts'
import {SessionId, UserId} from '#shared/auth.ts'

export const NOTIFICATIONS_PATH = '/api/notifications'
export const RECIPIENTS_PATH = '/api/notifications/recipients'
export type NotificationToken = typeof NotificationToken.Type
export const NotificationToken = Schema.Struct({
	token: Schema.RedactedFromValue(ApnsToken.check(Schema.isLowercased()))
})

// Only the hash of a browser session travels to Auth. No token, cookie or notification content.
export type Recipients = typeof Recipients.Type
export const Recipients = Schema.Array(Schema.Struct({owner: UserId, session: Schema.OptionFromNullOr(SessionId)}))
export type RecipientRoles = typeof RecipientRoles.Type
export const RecipientRoles = Schema.Array(Schema.Literals(['admin', 'member', 'denied']))
