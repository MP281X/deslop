import {Effect, Schema, SchemaGetter} from 'effect'

// A failure's diagnostic stays in the process that raised it: encoding drops it, so a client decodes none, and a failure raised without one omits it.
export type LocalCause = typeof LocalCause.Type
export const LocalCause = Schema.decodeTo<
	Schema.OptionFromOptionalKey<Schema.Unknown>,
	Schema.OptionFromOptionalKey<Schema.Never>
>(Schema.OptionFromOptionalKey(Schema.Unknown), {decode: SchemaGetter.omit(), encode: SchemaGetter.omit()})(
	Schema.OptionFromOptionalKey(Schema.Never)
).pipe(Schema.withConstructorDefault(Effect.succeedNone))
