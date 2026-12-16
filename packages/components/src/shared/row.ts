import {Schema} from 'effect'

export type RowFields = typeof RowFields.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- each app writes its rows as literals keyed by its own id type; only the type is read
export const RowFields = Schema.Struct({
	line: Schema.String,
	overline: Schema.OptionFromOptional(
		Schema.Struct({text: Schema.String, time: Schema.OptionFromOptional(Schema.String)})
	),
	problem: Schema.OptionFromOptional(
		Schema.Struct({reason: Schema.String, status: Schema.Literals(['error', 'warning'])})
	),
	summary: Schema.OptionFromOptional(Schema.String),
	title: Schema.String,
	trailing: Schema.OptionFromOptional(Schema.String)
})
