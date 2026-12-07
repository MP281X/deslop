import {Schema} from 'effect'

export class DeployError extends Schema.TaggedError<DeployError>()('DeployError', {
	cause: Schema.OptionFromOptional(Schema.Defect()),
	message: Schema.String
}) {}
