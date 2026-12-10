import {Schema} from 'effect'

import {LocalCause} from '@deslop/runtime/shared/cause'

export class DeployError extends Schema.TaggedError<DeployError>()('DeployError', {
	cause: LocalCause,
	message: Schema.String
}) {}
