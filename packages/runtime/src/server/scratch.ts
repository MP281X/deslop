import {userInfo} from 'node:os'
import {argv} from 'node:process'

import {SqliteClient} from '@effect/sql-sqlite-node'

import {Array, Context, Effect, FileSystem, Function, Number, Option, Path, Schema, String} from 'effect'
import type {PlatformError} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlSchema} from 'effect/sql'

import {AppError} from '#server/process.ts'

// The installed Deploy's Caddy takes its orders here, inside the scratch range.
const CADDY_ADMIN_PORT = 20_219

// Ports in this range are every server's that is not an installed app.
const SCRATCH_PORTS = {maximum: 29_999, minimum: 20_000}

// Whether this server is the installed app: only that one controls this machine and reaches phones.
export const Installed = Context.Reference<boolean>('@deslop/runtime/server/scratch/Installed', {
	defaultValue: Function.constFalse
})

// An installed app runs what its unit links to, under the account's own home; every other start is a test: a preview, a proof script, a copied build, or the installed one asked for a test port.
export const isInstalled = Effect.fn('Scratch.isInstalled')(function* (
	name: string,
	port: Option.Option<number>,
	entry = argv[1],
	home: string = userInfo().homedir
) {
	return (
		entry === (yield* Path.Path).join(home, '.deslop', name, 'current', 'dist', 'server.js') &&
		!Option.exists(port, Number.between(SCRATCH_PORTS))
	)
})

// A test server's own default, one per app and never an installed app's: 5102 becomes 25102.
export function scratchPort(port: number) {
	return SCRATCH_PORTS.minimum + (port % 10_000)
}

function refused(message: string) {
	return AppError.make({
		exitCode: Option.none(),
		message: `This is not the installed app, so it does not start: ${message}`
	})
}

// Deploy's saved addresses: in any other server's data they are a copy, and loading them would take over the live ones.
const copiedExposures = Effect.fnUntraced(
	function* (filename: string) {
		const sql = yield* SqliteClient.make({filename, readonly: true})
		if (
			Option.isNone(
				yield* SqlSchema.findOneOption({
					Request: Schema.Void,
					Result: Schema.Struct({name: Schema.String}),
					execute: () => sql`SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'exposures'`
				})()
			)
		) {
			return 0
		}
		return (yield* SqlSchema.findOne({
			Request: Schema.Void,
			Result: Schema.Struct({count: Schema.Int}),
			execute: () => sql`SELECT count(*) AS count FROM exposures`
		})()).count
	},
	Effect.scoped,
	Effect.provideServiceEffect(Reactivity.Reactivity, Reactivity.make)
)

// Where a place really is once every link on the way is followed, whether or not it exists yet.
const resolved = Effect.fnUntraced(function* (
	place: string
): Effect.fn.Return<string, PlatformError.PlatformError, FileSystem.FileSystem | Path.Path> {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	if ((yield* fs.exists(place)) || path.dirname(place) === place) return yield* fs.realPath(place)
	// A link to nothing yet is still a link: opening it would create what it names.
	const target = yield* Effect.option(fs.readLink(place))
	if (Option.isSome(target)) return yield* resolved(path.resolve(path.dirname(place), target.value))
	return path.join(yield* resolved(path.dirname(place)), path.basename(place))
})

// What a test server may never share with the installed apps: their ports, their data and the addresses they publish. It only reads, so a refused start leaves everything as it was.
export const refuseLive = Effect.fn('Scratch.refuseLive')(function* (
	port: number,
	directory: string,
	home: string = userInfo().homedir
) {
	if (!Number.between(port, SCRATCH_PORTS) || port === CADDY_ADMIN_PORT) {
		return yield* refused(
			`port ${port} is not a test port. Pick one from ${SCRATCH_PORTS.minimum} to ${SCRATCH_PORTS.maximum}, except ${CADDY_ADMIN_PORT}`
		)
	}
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const live = yield* resolved(path.join(home, '.deslop'))
	const filename = path.join(directory, 'data.sqlite')
	const places = [yield* resolved(directory), yield* resolved(filename)]
	const stored = yield* fs.exists(filename)
	if (
		Array.some(places, place => place === live || String.startsWith(place, `${live}${path.sep}`)) ||
		// A second hard link is the same file under another name, and only a copy is safe to open.
		(stored && Option.exists((yield* fs.stat(filename)).nlink, links => links > 1))
	) {
		return yield* refused(
			`its data in ${directory} is shared with the installed apps. Set HOME to a scratch folder and copy what it needs`
		)
	}
	if (!stored) return
	const count = yield* copiedExposures(filename)
	if (count > 0) {
		return yield* refused(
			`${filename} holds ${count} live addresses copied from the installed Deploy. Run DELETE FROM exposures on the copy first`
		)
	}
})
