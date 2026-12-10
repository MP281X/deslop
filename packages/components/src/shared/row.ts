import {Schema} from 'effect'

export type RowData = typeof RowData.Type
const RowData = Schema.Struct({
	id: Schema.String,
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
