import {Schema, pipe} from 'effect'

// One revoke, named by the screen it was made on, so an Undo brings back only what that very revoke took.
export type RevokeId = typeof RevokeId.Type
export const RevokeId = pipe(Schema.NonEmptyString.check(Schema.isMaxLength(64)), Schema.brand('RevokeId'))
