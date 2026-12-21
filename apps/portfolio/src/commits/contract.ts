import {Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {RpcPublic} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

// The apps whose work the page shows, by their public names.
export type CommitApp = typeof CommitApp.Type
export const CommitApp = Schema.Literals(['Deploy', 'OPM', 'Scope', 'Stash', 'Trips'])

// When an app last changed, and nothing else of the commit: its message, author and hash stay on GitHub.
export class Commit extends Schema.Class<Commit, {readonly brand: unique symbol}>('portfolio/Commit')({
	app: CommitApp,
	at: DateTimeUtcFromFiniteMillis
}) {}

// Every page reads the same public list, at once and after each read of GitHub.
export const CommitRpcs = RpcGroup.make(
	Rpc.make('commits.watch', {stream: true, success: Schema.Array(Commit)}).middleware(RpcPublic)
)
