import {Effect, Option, Schema, pipe} from 'effect'

import {Model} from 'effect/schema'

// These numbers form fixed-width hex trace and span identifiers.
export type WorkflowRunId = typeof WorkflowRunId.Type
export const WorkflowRunId = pipe(Schema.Natural, Schema.brand('WorkflowRunId'))

export type WorkflowJobId = typeof WorkflowJobId.Type
export const WorkflowJobId = pipe(
	Schema.Natural.check(Schema.isLessThanOrEqualTo(0xff_ff_ff_ff_ff_ff)),
	Schema.brand('WorkflowJobId')
)

export type RepositoryName = typeof RepositoryName.Type
export const RepositoryName = pipe(Schema.String, Schema.brand('GitHubRepositoryName'))

export type CommitSha = typeof CommitSha.Type
export const CommitSha = pipe(Schema.String, Schema.brand('GitCommitSha'))

export type WorkflowRunAttempt = typeof WorkflowRunAttempt.Type
export const WorkflowRunAttempt = pipe(
	Schema.Natural.check(Schema.isLessThanOrEqualTo(0xff_ff_ff_ff)),
	Schema.brand('WorkflowRunAttempt')
)

export type WorkflowStepNumber = typeof WorkflowStepNumber.Type
export const WorkflowStepNumber = pipe(
	Schema.Natural.check(Schema.isLessThanOrEqualTo(0x0f_ff)),
	Schema.brand('WorkflowStepNumber')
)

export type Repository = typeof Repository.Type
// The parts of GitHub's webhook payloads a trace needs; ISO times and nulls are decoded once here.
export const Repository = Schema.Struct({full_name: RepositoryName})

export type Step = typeof Step.Type
export const Step = Schema.Struct({
	completed_at: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
	conclusion: Schema.OptionFromNullOr(Schema.String),
	name: Schema.String,
	number: WorkflowStepNumber,
	started_at: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString)
})

export type WorkflowJob = typeof WorkflowJob.Type
export const WorkflowJob = Schema.Struct({
	action: Schema.String,
	repository: Repository,
	workflow_job: Schema.Struct({
		completed_at: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
		conclusion: Schema.OptionFromNullOr(Schema.String),
		created_at: Schema.DateTimeUtcFromString,
		html_url: Schema.String,
		id: WorkflowJobId,
		name: Schema.String,
		run_attempt: WorkflowRunAttempt,
		run_id: WorkflowRunId,
		runner_name: Schema.OptionFromNullOr(Schema.String),
		started_at: Schema.DateTimeUtcFromString,
		steps: Schema.Array(Step)
	})
})

export type WorkflowRun = typeof WorkflowRun.Type
export const WorkflowRun = Schema.Struct({
	action: Schema.String,
	repository: Repository,
	workflow_run: Schema.Struct({
		conclusion: Schema.OptionFromNullOr(Schema.String),
		display_title: Schema.String,
		event: Schema.String,
		head_branch: Schema.OptionFromNullOr(Schema.String),
		head_sha: CommitSha,
		html_url: Schema.String,
		id: WorkflowRunId,
		name: Schema.OptionFromNullOr(Schema.String),
		run_attempt: WorkflowRunAttempt,
		run_number: Schema.Int,
		run_started_at: Schema.DateTimeUtcFromString,
		updated_at: Schema.DateTimeUtcFromString
	})
})

class WorkflowEventError extends Schema.TaggedError<WorkflowEventError>()('WorkflowEventError', {
	cause: Schema.Unknown
}) {}

type WorkflowEvent = typeof WorkflowEvent.Type
export const WorkflowEvent = Schema.TaggedUnion({
	workflow_job: {value: WorkflowJob},
	workflow_run: {value: WorkflowRun}
})

export function decodeWorkflowEvent(text: string, event?: string) {
	return Effect.mapError(
		Effect.gen(function* () {
			if (event === 'workflow_run') {
				return Option.some<WorkflowEvent>(
					WorkflowEvent.cases.workflow_run.make({
						value: yield* Schema.decodeEffect(Schema.fromJsonString(WorkflowRun))(text)
					})
				)
			}
			if (event === 'workflow_job') {
				return Option.some<WorkflowEvent>(
					WorkflowEvent.cases.workflow_job.make({
						value: yield* Schema.decodeEffect(Schema.fromJsonString(WorkflowJob))(text)
					})
				)
			}
			// Other signed events, such as a new webhook's ping, need no body.
			return Option.none<WorkflowEvent>()
		}),
		cause => WorkflowEventError.make({cause})
	)
}

// A job whose log the webhook asked for: the delivery that asked, how many attempts already failed, when the next is due and when it was finished or given up on.
export class LogFetch extends Model.Class<LogFetch>('LogFetch')({
	attempts: Schema.Int,
	dueAt: Schema.DateTimeUtcFromMillis,
	event: Model.JsonFromString(WorkflowJob),
	finishedAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	job: WorkflowJobId,
	requestedAt: Schema.DateTimeUtcFromMillis
}) {
	static readonly table = 'ci_log_fetches'
}
