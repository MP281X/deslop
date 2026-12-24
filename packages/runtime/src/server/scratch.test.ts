import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Effect, FileSystem, Option, Path} from 'effect'

import {Reactivity} from 'effect/reactivity'

import {isInstalled, refuseLive, scratchPort} from './scratch.ts'

// An account's home with the installed Deploy's data beside a scratch folder.
const homes = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const account = yield* fs.makeTempDirectoryScoped()
	const live = path.join(account, '.deslop', 'deploy')
	yield* fs.makeDirectory(live, {recursive: true})
	return {account, live, scratch: yield* fs.makeTempDirectoryScoped()}
})

// Why a test server does not start there, or that it does.
function verdict(port: number, directory: string, account: string) {
	return refuseLive(port, directory, account).pipe(
		Effect.as('starts'),
		Effect.catchTag('AppError', error => Effect.succeed(error.message))
	)
}

const write = Effect.fnUntraced(
	function* (filename: string, statement: string) {
		yield* (yield* SqliteClient.make({filename})).unsafe(statement)
	},
	Effect.scoped,
	Effect.provideServiceEffect(Reactivity.Reactivity, Reactivity.make)
)

it.layer(NodeServices.layer)(test => {
	test.effect(
		'only what the unit links to under the account’s own home, away from the test ports, is the installed app',
		Effect.fnUntraced(function* () {
			assert.isTrue(
				yield* isInstalled('deploy', Option.none(), '/home/a/.deslop/deploy/current/dist/server.js', '/home/a')
			)
			assert.isFalse(
				yield* isInstalled('deploy', Option.none(), '/tmp/x/.deslop/deploy/current/dist/server.js', '/home/a')
			)
			assert.isFalse(
				yield* isInstalled('deploy', Option.none(), '/home/a/.deslop/scope/current/dist/server.js', '/home/a')
			)
			assert.isFalse(
				yield* isInstalled('deploy', Option.none(), '/home/a/deslop/apps/deploy/dist/server.js', '/home/a')
			)
			const entry = '/home/a/.deslop/deploy/current/dist/server.js'
			assert.isTrue(yield* isInstalled('deploy', Option.some(30_000), entry, '/home/a'))
			assert.isFalse(yield* isInstalled('deploy', Option.some(20_000), entry, '/home/a'))
			assert.isFalse(yield* isInstalled('deploy', Option.some(29_999), entry, '/home/a'))
			assert.strictEqual(scratchPort(5102), 25_102)
			assert.strictEqual(scratchPort(30_001), 20_001)
		})
	)

	test.effect(
		'a test server takes no installed port and not the live Caddy’s',
		Effect.fnUntraced(function* () {
			const home = yield* homes
			assert.include(yield* verdict(5102, home.scratch, home.account), 'port 5102')
			assert.include(yield* verdict(30_000, home.scratch, home.account), 'port 30000')
			assert.include(yield* verdict(20_219, home.scratch, home.account), 'port 20219')
			assert.strictEqual(yield* verdict(20_000, home.scratch, home.account), 'starts')
		})
	)

	test.effect(
		'a test server opens no live data, not even through a link or a second name',
		Effect.fnUntraced(function* () {
			const fs = yield* FileSystem.FileSystem
			const path = yield* Path.Path
			const home = yield* homes
			assert.include(yield* verdict(25_102, home.live, home.account), 'its data')
			const linked = path.join(home.scratch, 'linked')
			yield* fs.symlink(home.live, linked)
			assert.include(yield* verdict(25_102, linked, home.account), 'its data')
			assert.include(yield* verdict(25_102, path.join(linked, 'missing'), home.account), 'its data')
			assert.include(yield* verdict(25_102, path.dirname(home.live), home.account), 'its data')
			const live = path.join(home.live, 'data.sqlite')
			const scratch = path.join(home.scratch, 'data.sqlite')
			yield* fs.symlink(live, scratch)
			assert.include(yield* verdict(25_102, home.scratch, home.account), 'its data')
			yield* fs.writeFileString(live, '')
			assert.include(yield* verdict(25_102, home.scratch, home.account), 'its data')
			yield* fs.remove(scratch)
			yield* fs.link(live, scratch)
			assert.include(yield* verdict(25_102, home.scratch, home.account), 'its data')
		})
	)

	test.effect(
		'a copied database starts only without the live addresses',
		Effect.fnUntraced(function* () {
			const home = yield* homes
			const filename = (yield* Path.Path).join(home.scratch, 'data.sqlite')
			yield* write(filename, 'CREATE TABLE samples (time INTEGER)')
			assert.strictEqual(yield* verdict(25_102, home.scratch, home.account), 'starts')
			yield* write(filename, 'CREATE TABLE exposures (name TEXT)')
			assert.strictEqual(yield* verdict(25_102, home.scratch, home.account), 'starts')
			yield* write(filename, "INSERT INTO exposures VALUES ('scope')")
			assert.include(yield* verdict(25_102, home.scratch, home.account), 'live addresses')
		})
	)
})
