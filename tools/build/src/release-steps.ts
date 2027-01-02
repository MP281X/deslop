import {
	Array,
	Config,
	Console,
	Effect,
	FileSystem,
	Option,
	Path,
	Predicate,
	Schedule,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'
import type {PlatformError} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'

// Release steps read and record the repository's deployments; the workflow keeps permissions, locks and signing.

export class ReleaseError extends Schema.TaggedError<ReleaseError, {readonly brand: unique symbol}>()('ReleaseError', {
	message: Schema.String
}) {}

export const repositoryRoot = Path.Path.useSync(path => path.resolve(import.meta.dirname, '../../..'))

function text(stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>) {
	return Stream.mkString(Stream.decodeText(stream))
}

// Both streams captured: the caller decides what reaches the log.
const capture = Effect.fnUntraced(function* (command: string, args: string[], cwd: string) {
	const process = yield* ChildProcess.make(command, args, {cwd, forceKillAfter: '5 seconds'})
	return yield* Effect.all(
		{code: process.exitCode, stderr: text(process.stderr), stdout: text(process.stdout)},
		{concurrency: 'unbounded'}
	)
}, Effect.scoped)

// Builds and packs write their progress to the job log; a pack's file list is noise.
export const run = Effect.fn('ReleaseSteps.run')(function* (
	command: string,
	args: string[],
	options: ChildProcess.CommandOptions
) {
	const code = yield* ChildProcessSpawner.ChildProcessSpawner.use(spawner =>
		spawner.exitCode(
			ChildProcess.make(command, args, {forceKillAfter: '5 seconds', stderr: 'inherit', stdout: 'ignore', ...options})
		)
	)
	if (code !== 0) {
		return yield* ReleaseError.make({message: `${command} ${Array.join(args, ' ')} exited with ${code}`})
	}
})

// Files the runner reads after the step.
export type GitHubFile = typeof GitHubFile.Type
export const GitHubFile = Schema.Literals(['GITHUB_OUTPUT', 'GITHUB_STEP_SUMMARY'])

export const appendTo = Effect.fn('ReleaseSteps.appendTo')(function* (variable: GitHubFile, line: string) {
	const fs = yield* FileSystem.FileSystem
	const file = yield* Config.String(variable)
	yield* fs.writeFileString(file, `${line}\n`, {flag: 'a'})
})

// What npm and TestFlight hold: the newest GitHub deployment of `npm-<app>` and `testflight-<app>`, with the contents it carried.
// npm's registry cannot say, as its copies name an older version for minutes after a release.

export const Deployments = Schema.fromJsonString(
	Schema.Array(
		Schema.Struct({id: Schema.Int, payload: Schema.Struct({fingerprint: Schema.String, release: Schema.Int})})
	)
)
export const Statuses = Schema.fromJsonString(Schema.Array(Schema.Struct({state: Schema.String})))

const github = Effect.fnUntraced(function* (resource: string, options: string[]) {
	const endpoint = `repos/${yield* Config.String('GITHUB_REPOSITORY')}/deployments${resource}`
	const result = yield* capture('gh', ['api', endpoint, ...options], yield* repositoryRoot)
	if (result.code !== 0) {
		yield* Console.error(result.stderr)
		return yield* ReleaseError.make({message: `gh api ${endpoint} exited with ${result.code}`})
	}
	return result.stdout
})

const succeeded = Effect.fnUntraced(function* (deployment: number) {
	const statuses = yield* github(`/${deployment}/statuses`, ['--method', 'GET', '-f', 'per_page=1'])
	return Array.some(yield* Schema.decodeEffect(Statuses)(statuses), status => status.state === 'success')
})

// Only the newest deployment counts, and only once it succeeded: a change taken back is released again, and so is one cut short.
export const holds = Effect.fn('ReleaseSteps.holds')(function* (environment: string, fingerprint: string) {
	const release = yield* Config.Int('RELEASE_NUMBER')
	const held = yield* Schema.decodeEffect(Deployments)(
		yield* github('', ['--method', 'GET', '-f', `environment=${environment}`])
	)
	// A rerun of an older run never replaces what a newer one released.
	const newer = yield* pipe(
		held,
		Array.filter(deployment => deployment.payload.release > release),
		Effect.findFirst(deployment => succeeded(deployment.id))
	)
	if (Option.isSome(newer)) {
		yield* appendTo('GITHUB_STEP_SUMMARY', `- ${environment} skipped: run ${newer.value.payload.release} is newer`)
		return true
	}
	const newest = Array.head(held)
	if (Option.isNone(newest) || newest.value.payload.fingerprint !== fingerprint) return false
	if (!(yield* succeeded(newest.value.id))) return false
	yield* appendTo('GITHUB_STEP_SUMMARY', `- ${environment} unchanged since run ${newest.value.payload.release}`)
	return true
})

// A release is worth a second try at writing it down.
function record(resource: string, options: string[]) {
	return Effect.retry(github(resource, options), {
		schedule: Schedule.spaced('5 seconds'),
		times: 2,
		while: Predicate.isTagged('ReleaseError')
	})
}

// Recorded before anything leaves, so a release cut short at any point is seen as unfinished.
export const beginRelease = Effect.fn('ReleaseSteps.beginRelease')(function* (
	environment: string,
	fingerprint: string
) {
	return String.trim(
		yield* record('', [
			'--jq',
			'.id',
			'-f',
			`ref=${yield* Config.String('GITHUB_SHA')}`,
			'-f',
			`environment=${environment}`,
			// By default GitHub first merges the default branch into the commit and waits for its checks.
			'-F',
			'auto_merge=false',
			'-F',
			'required_contexts[]',
			'-f',
			`payload[fingerprint]=${fingerprint}`,
			'-F',
			`payload[release]=${yield* Config.Int('RELEASE_NUMBER')}`
		])
	)
})

export const finishRelease = Effect.fn('ReleaseSteps.finishRelease')(function* (deployment: string) {
	yield* record(`/${deployment}/statuses`, ['--silent', '-f', 'state=success'])
})

// npm

export const Manifest = Schema.fromJsonString(
	Schema.Struct({
		name: Schema.String,
		private: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)))
	})
)

const Packed = Schema.fromJsonString(Schema.Struct({integrity: Schema.String}))

// The tarball's own integrity, as npm records it. Packing leaves out every time and owner, so equal contents give an equal one.
const pack = Effect.fnUntraced(function* (directory: string, tarball: string) {
	const packed = yield* capture('vp', ['pm', 'pack', '--json', '--out', tarball], directory)
	if (packed.code !== 0) return yield* ReleaseError.make({message: `${directory} was not packed: ${packed.stderr}`})
	return (yield* Schema.decodeEffect(Packed)(packed.stdout)).integrity
})

export const publishTarball = Effect.fn('ReleaseSteps.publishTarball')(function* (
	target: {readonly directory: string; readonly name: string; readonly version: string},
	tarball: string
) {
	// A refused transparency entry can still leave the version on npm, and a rerun finds what its first try published.
	const attempts = 3
	for (const attempt of Array.range(1, attempts)) {
		const result = yield* capture('npm', ['publish', '--loglevel=warn', tarball], target.directory)
		yield* Console.log(String.trimEnd(result.stdout))
		yield* Console.error(String.trimEnd(result.stderr))
		if (result.code === 0) return
		yield* Effect.sleep('5 seconds')
		const published = yield* capture('npm', ['view', `${target.name}@${target.version}`, 'version'], target.directory)
		if (published.code === 0 && String.trim(published.stdout) === target.version) return
		if (!String.includes(result.stderr, 'TLOG_CREATE_ENTRY_ERROR') || attempt === attempts) break
	}
	return yield* ReleaseError.make({
		message: `npm could not publish ${target.name} ${target.version}. Publish a new package once by hand as agents/skills/deslop/references/releasing.md describes.`
	})
})

// An app ships its bundled server alone, with what npm needs to know. npm packs any README, and words about an app are no release of it.
const shipServer = Effect.fnUntraced(function* (directory: string) {
	const app = (yield* Path.Path).basename(directory)
	yield* (yield* FileSystem.FileSystem).remove(`${directory}/README.md`, {force: true})
	yield* run('npm', ['pkg', 'delete', 'dependencies', 'devDependencies', 'imports', 'main', 'scripts'], {
		cwd: directory
	})
	yield* run(
		'npm',
		[
			'pkg',
			'set',
			`bin.${app}=dist/server.js`,
			'engines.node=>=26',
			'files[]=dist',
			// Native tools, licenses and Signal’s maps.
			'files[]=src/bin',
			'publishConfig.access=public',
			'repository.type=git',
			'repository.url=git+https://github.com/MP281X/deslop.git',
			`repository.directory=apps/${app}`
		],
		{cwd: directory}
	)
})

// The tarball of an app's first publish by hand, exactly as a release packs it. The checkout stays as it is.
export const packApp = Effect.fn('ReleaseSteps.packApp')(function* (app: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const root = yield* repositoryRoot
	const directory = path.join(root, 'apps', app)
	const restore = yield* Effect.forEach(
		['package.json', 'README.md'],
		name => {
			const file = path.join(directory, name)
			return Effect.map(fs.readFileString(file), contents => fs.writeFileString(file, contents))
		},
		{concurrency: 1}
	)
	yield* run('vp', ['run', 'build'], {cwd: directory})
	const tarball = path.join(yield* fs.makeTempDirectory(), 'package.tgz')
	yield* shipServer(directory).pipe(
		Effect.andThen(pack(directory, tarball)),
		Effect.onExit(() => Effect.all(restore, {concurrency: 1}))
	)
	yield* Console.log(tarball)
})

const publishPackage = Effect.fnUntraced(function* (root: string, folder: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const directory = path.join(root, folder)
	const manifest = yield* Schema.decodeEffect(Manifest)(yield* fs.readFileString(path.join(directory, 'package.json')))
	if (manifest.private) return yield* appendTo('GITHUB_STEP_SUMMARY', `- ${manifest.name} private`)
	if (String.startsWith(folder, 'apps/')) yield* shipServer(directory)
	const tarball = path.join(yield* fs.makeTempDirectoryScoped(), 'package.tgz')
	// Compared at the version the checkout carries: the release's number alone is no change.
	const fingerprint = yield* pack(directory, tarball)
	const environment = `npm-${path.basename(folder)}`
	if (yield* holds(environment, fingerprint)) return
	const version = `0.1.${yield* Config.Int('RELEASE_NUMBER')}`
	yield* run('npm', ['pkg', 'set', `version=${version}`], {cwd: directory})
	yield* pack(directory, tarball)
	const deployment = yield* beginRelease(environment, fingerprint)
	yield* publishTarball({directory, name: manifest.name, version}, tarball)
	yield* finishRelease(deployment)
	yield* appendTo('GITHUB_STEP_SUMMARY', `- ${manifest.name} ${version}`)
}, Effect.scoped)

// Publish and build from the commit, even if a generator left another folder under apps.
const releaseApps = Effect.fnUntraced(function* (root: string) {
	const listing = yield* capture('git', ['ls-tree', '-d', '--name-only', 'HEAD:apps'], root)
	const apps = pipe(listing.stdout, String.split('\n'), Array.filter(String.isNonEmpty))
	if (listing.code !== 0 || !Array.isArrayNonEmpty(apps)) {
		return yield* ReleaseError.make({message: 'HEAD lists no apps'})
	}
	return apps
})

// One that fails keeps none of the others back.
const reportFailed = Effect.fnUntraced(function* (failed: readonly string[]) {
	if (Array.isReadonlyArrayNonEmpty(failed)) {
		return yield* ReleaseError.make({message: Array.join(failed, '\n')})
	}
})

export const publish = Effect.gen(function* () {
	const root = yield* repositoryRoot
	const apps = yield* releaseApps(root)
	const [, failed] = yield* Effect.partition(
		['tools/lint', ...Array.map(apps, app => `apps/${app}`)],
		folder => Effect.mapError(publishPackage(root, folder), error => `${folder}: ${error.message}`),
		{concurrency: 1}
	)
	yield* reportFailed(failed)
})

// TestFlight

export class Build extends Schema.Class<Build, {readonly brand: unique symbol}>('build/Build')({
	app: Schema.String,
	fingerprint: Schema.String
}) {}

// The check before an upload. GitHub runs one matrix job per changed app, and a rerun of one may find its build already there.
export const claimUpload = Effect.gen(function* () {
	const environment = `testflight-${yield* Config.String('APP')}`
	const fingerprint = yield* Config.String('DESLOP_RUNTIME_VERSION')
	if (yield* holds(environment, fingerprint)) return
	yield* appendTo('GITHUB_OUTPUT', `deployment=${yield* beginRelease(environment, fingerprint)}`)
})

export const missingBuilds = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const root = yield* repositoryRoot
	const apps = yield* Effect.filter(yield* releaseApps(root), app =>
		fs.exists(path.join(root, 'apps', app, 'src/iphone'))
	)
	const [builds, failed] = yield* Effect.partition(
		apps,
		Effect.fnUntraced(
			function* (app) {
				const native = yield* capture('vp', ['exec', 'deslop-iphone', 'native'], path.join(root, 'apps', app))
				if (native.code !== 0) return yield* ReleaseError.make({message: `${native.stdout}${native.stderr}`})
				const build = Build.make({app, fingerprint: String.trim(native.stdout)})
				return (yield* holds(`testflight-${app}`, build.fingerprint)) ? Option.none() : Option.some(build)
			},
			(effect, app) => Effect.mapError(effect, error => `${app}: ${error.message}`)
		),
		{concurrency: 1}
	)

	yield* appendTo(
		'GITHUB_OUTPUT',
		`builds=${yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Build)))(Array.getSomes(builds))}`
	)
	yield* reportFailed(failed)
})
