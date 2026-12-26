import {
	Array,
	Config,
	Console,
	DateTime,
	Effect,
	FileSystem,
	Function,
	Number,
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

import {Digest} from 'effect/crypto'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'

// Release steps read the registry and the repository's deployments; the workflow keeps permissions, locks and signing.

export class ReleaseError extends Schema.TaggedError<ReleaseError, {readonly brand: unique symbol}>()('ReleaseError', {
	message: Schema.String
}) {}

// GitHub gives an account five Macs at once. Nobody waits for an upload, so it leaves three to a run of simulator.yaml.
export const MAC_RUNNERS = 2

export const repositoryRoot = Path.Path.useSync(path => path.resolve(import.meta.dirname, '../../..'))

function text(stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>) {
	return Stream.mkString(Stream.decodeText(stream))
}

// Both streams captured: the caller decides what reaches the log.
const capture = Effect.fnUntraced(function* (command: string, args: string[], cwd: string) {
	const process = yield* ChildProcess.make(command, args, {
		cwd,
		forceKillAfter: '5 seconds',
		stderr: 'pipe',
		stdout: 'pipe'
	})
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

// npm

export const Manifest = Schema.fromJsonString(
	Schema.Struct({
		name: Schema.String,
		private: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)))
	})
)

// The newest version on npm. A package's first publish by hand has no fingerprint.
export type RegistryMetadata = typeof RegistryMetadata.Type
export const RegistryMetadata = Schema.fromJsonString(
	Schema.Struct({fingerprint: Schema.OptionFromOptionalNullOr(Schema.String), version: Schema.String})
)

// Every version ends in the number of the run that released it. A rerun keeps its run's number, so this release or a newer one may already be out.
export function released(metadata: RegistryMetadata, release: number) {
	return pipe(
		String.split(metadata.version, '.'),
		Array.last,
		Option.flatMap(Number.parse),
		Option.exists(build => build >= release)
	)
}

// npm's E404 means the name was never published and needs a first publish by hand; anything else is the registry.
export function missingPackage(result: {readonly stderr: string; readonly stdout: string}) {
	return String.includes(result.stderr, 'E404') || String.includes(result.stdout, 'E404')
}

export const readRegistry = Effect.fn('ReleaseSteps.readRegistry')(function* (root: string, folder: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const contents = yield* fs.readFileString(path.join(root, folder, 'package.json'))
	const manifest = yield* Schema.decodeEffect(Manifest)(contents)
	if (manifest.private) return {folder, latest: Option.none(), name: manifest.name}
	// With one field to show, npm prints its bare value. Every package has a name and a version, so asking for both always gets an object.
	const view = yield* capture('npm', ['view', manifest.name, 'name', 'version', 'fingerprint', '--json'], root)
	if (view.code !== 0) {
		yield* Console.error(view.stderr)
		return yield* ReleaseError.make({
			message: missingPackage(view)
				? `${manifest.name} has never been published. Publish it once by hand as .github/releasing.md describes.`
				: `The registry did not answer for ${manifest.name}; nothing was published.`
		})
	}
	return {folder, latest: Option.some(yield* Schema.decodeEffect(RegistryMetadata)(view.stdout)), name: manifest.name}
})

// One tarball into a fresh folder, named by the SHA-256 of its bytes.
const pack = Effect.fnUntraced(function* (folder: string) {
	const fs = yield* FileSystem.FileSystem
	const destination = yield* fs.makeTempDirectoryScoped()
	yield* run('vp', ['pm', 'pack', '--pack-destination', destination], {cwd: folder})
	const tarballs = Array.filter(yield* fs.readDirectory(destination), file => String.endsWith(file, '.tgz'))
	if (!Array.isArrayNonEmpty(tarballs) || tarballs.length > 1) {
		return yield* ReleaseError.make({message: `Packing ${folder} wrote ${tarballs.length} tarballs`})
	}
	const tarball = (yield* Path.Path).join(destination, Array.headNonEmpty(tarballs))
	const digest = yield* Digest.Digest
	const bytes = yield* fs.readFile(tarball)
	return {fingerprint: yield* digest.digestHex(Digest.sha256, bytes), tarball}
})

export const publishTarball = Effect.fn('ReleaseSteps.publishTarball')(function* (
	target: {readonly directory: string; readonly name: string; readonly version: string},
	tarball: string
) {
	// A refused transparency entry can still leave the version on npm. Check before repeating.
	const attempts = 3
	for (const attempt of Array.range(1, attempts)) {
		const result = yield* capture('npm', ['publish', '--loglevel=warn', tarball], target.directory)
		yield* Console.log(String.trimEnd(result.stdout))
		yield* Console.error(String.trimEnd(result.stderr))
		if (result.code === 0) return
		if (!String.includes(result.stderr, 'TLOG_CREATE_ENTRY_ERROR') || attempt === attempts) break
		yield* Effect.sleep('5 seconds')
		const published = yield* capture('npm', ['view', `${target.name}@${target.version}`, 'version'], target.directory)
		if (published.code === 0 && String.trim(published.stdout) === target.version) return
	}
	return yield* ReleaseError.make({message: `npm could not publish ${target.name} ${target.version}.`})
})

// An app ships its bundled server alone, with what npm and its page there need to know.
const shipServer = Effect.fnUntraced(function* (root: string, folder: string) {
	const path = yield* Path.Path
	const directory = path.join(root, folder)
	yield* run('npm', ['pkg', 'delete', 'dependencies', 'devDependencies', 'imports', 'main', 'scripts'], {
		cwd: directory
	})
	yield* run(
		'npm',
		[
			'pkg',
			'set',
			`bin.${path.basename(folder)}=dist/server.js`,
			'engines.node=>=26',
			'files[]=dist',
			// The programs Deploy and Stash unpack.
			'files[]=bin',
			'publishConfig.access=public',
			'repository.type=git',
			'repository.url=git+https://github.com/MP281X/deslop.git',
			`repository.directory=${folder}`
		],
		{cwd: directory}
	)
})

// The tarball of an app's first publish by hand, exactly as a release packs it. The checkout's manifest stays as it is.
export const packApp = Effect.fn('ReleaseSteps.packApp')(function* (app: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const root = yield* repositoryRoot
	const directory = path.join(root, 'apps', app)
	const file = path.join(directory, 'package.json')
	const manifest = yield* fs.readFileString(file)
	yield* run('vp', ['run', 'build'], {cwd: directory})
	const destination = yield* fs.makeTempDirectory()
	yield* shipServer(root, `apps/${app}`).pipe(
		Effect.andThen(run('vp', ['pm', 'pack', '--pack-destination', destination], {cwd: directory})),
		Effect.onExit(() => fs.writeFileString(file, manifest))
	)
	yield* Console.log(path.join(destination, Array.join(yield* fs.readDirectory(destination), '')))
})

const publishChanged = Effect.fnUntraced(function* (
	root: string,
	registry: {readonly folder: string; readonly name: string},
	fingerprint: Option.Option<string>,
	version: string
) {
	const directory = (yield* Path.Path).join(root, registry.folder)
	if (String.startsWith(registry.folder, 'apps/')) yield* shipServer(root, registry.folder)
	const packed = yield* pack(directory)
	if (Option.contains(fingerprint, packed.fingerprint)) {
		return yield* appendTo('GITHUB_STEP_SUMMARY', `- ${registry.name} unchanged`)
	}
	yield* run('npm', ['pkg', 'set', `version=${version}`, `fingerprint=${packed.fingerprint}`], {cwd: directory})
	// The lint CLI embeds its version.
	if (String.startsWith(registry.folder, 'tools/')) yield* run('vp', ['run', 'build'], {cwd: directory})
	const stamped = yield* pack(directory)
	yield* publishTarball({directory, name: registry.name, version}, stamped.tarball)
	yield* appendTo('GITHUB_STEP_SUMMARY', `- ${registry.name} ${version}`)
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

// Every registry state is read before any publish, so an unreachable registry publishes nothing.
export const publish = Effect.gen(function* () {
	const root = yield* repositoryRoot
	const release = yield* Config.Int('RELEASE_NUMBER')
	const apps = yield* releaseApps(root)
	const packages = yield* Effect.forEach(
		['tools/lint', ...Array.map(apps, app => `apps/${app}`)],
		folder => readRegistry(root, folder),
		{concurrency: 1}
	)

	const version = `0.1.${release}`
	yield* Effect.forEach(
		packages,
		registry =>
			Option.match(registry.latest, {
				onNone: () => appendTo('GITHUB_STEP_SUMMARY', `- ${registry.name} private`),
				onSome: latest =>
					released(latest, release)
						? appendTo('GITHUB_STEP_SUMMARY', `- ${registry.name} already has ${latest.version}`)
						: publishChanged(root, registry, latest.fingerprint, version)
			}),
		{concurrency: 1, discard: true}
	)
})

// TestFlight

export class Build extends Schema.Class<Build, {readonly brand: unique symbol}>('build/Build')({
	app: Schema.String,
	fingerprint: Schema.String
}) {}

// The upload TestFlight holds for an app, as the newest GitHub deployment of `testflight-<app>` records it.
export const Uploads = Schema.fromJsonString(
	Schema.Array(
		Schema.Struct({
			created_at: Schema.DateTimeUtcFromString,
			payload: Schema.Struct({fingerprint: Schema.String, release: Schema.Int})
		})
	)
)

const deployments = Effect.fnUntraced(function* (options: string[]) {
	const endpoint = `repos/${yield* Config.String('GITHUB_REPOSITORY')}/deployments`
	const result = yield* capture('gh', ['api', endpoint, ...options], yield* repositoryRoot)
	if (result.code !== 0) {
		yield* Console.error(result.stderr)
		return yield* ReleaseError.make({message: `gh api ${endpoint} exited with ${result.code}`})
	}
	return result.stdout
})

// A TestFlight build expires after 90 days, so its record counts for 85 and the next merge renews an unchanged app.
// A change taken back uploads again: only the newest upload counts. A rerun of an older run never replaces a newer one's.
export const inTestFlight = Effect.fn('ReleaseSteps.inTestFlight')(function* (build: Build) {
	const release = yield* Config.Int('RELEASE_NUMBER')
	const since = DateTime.subtract(yield* DateTime.now, {days: 85})
	const held = Array.findFirst(
		yield* Schema.decodeEffect(Uploads)(
			yield* deployments(['--method', 'GET', '-f', `environment=testflight-${build.app}`, '-f', 'per_page=1'])
		),
		upload =>
			upload.payload.release >= release ||
			(upload.payload.fingerprint === build.fingerprint && DateTime.isGreaterThan(upload.created_at, since))
	)
	if (Option.isNone(held)) return false
	yield* appendTo(
		'GITHUB_STEP_SUMMARY',
		held.value.payload.fingerprint === build.fingerprint
			? `- ${build.app} already in TestFlight`
			: `- ${build.app} skipped: run ${held.value.payload.release} uploaded another build`
	)
	return true
})

// Written the moment Apple accepts a build, so a cancelled job still keeps it.
export const recordUpload = Effect.fn('ReleaseSteps.recordUpload')(function* (build: Build) {
	yield* Effect.retry(
		deployments([
			'--silent',
			'-f',
			`ref=${yield* Config.String('COMMIT')}`,
			'-f',
			`environment=testflight-${build.app}`,
			// By default GitHub first merges the default branch into the commit and waits for its checks.
			'-F',
			'auto_merge=false',
			'-F',
			'required_contexts[]',
			'-f',
			`payload[fingerprint]=${build.fingerprint}`,
			'-F',
			`payload[release]=${yield* Config.Int('RELEASE_NUMBER')}`
		]),
		{schedule: Schedule.spaced('5 seconds'), times: 2, while: Predicate.isTagged('ReleaseError')}
	)
})

// Round-robin, so no Mac archives more than one app beyond another.
export function shareBuilds<B>(builds: readonly B[], runners: number) {
	if (!Array.isReadonlyArrayNonEmpty(builds)) return Array.empty<B[]>()
	const macs = Number.min(runners, builds.length)
	return Array.makeBy(macs, mac => Array.filter(builds, (_, index) => index % macs === mac))
}

// One Mac's apps, as the TestFlight workflow's matrix reads them.
export class Share extends Schema.Class<Share, {readonly brand: unique symbol}>('build/Share')({
	builds: Schema.Array(Build)
}) {}

// iPhone apps changed since their last upload, and each Mac's share of them.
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
				if (native.code !== 0) return yield* ReleaseError.make({message: native.stderr})
				const build = Build.make({app, fingerprint: String.trim(native.stdout)})
				return (yield* inTestFlight(build)) ? Option.none() : Option.some(build)
			},
			(effect, app) => Effect.mapError(effect, error => `${app}: ${error.message}`)
		),
		{concurrency: 1}
	)

	const shares = shareBuilds(Array.getSomes(builds), MAC_RUNNERS)
	yield* appendTo(
		'GITHUB_OUTPUT',
		`shares=${yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Share)))(Array.map(shares, share => Share.make({builds: share})))}`
	)
	// Expressions cannot count: setup and the last upload, plus each archive's bound in mac-batch.ts, for the busiest Mac.
	yield* appendTo(
		'GITHUB_OUTPUT',
		`minutes=${35 + 25 * pipe(Array.head(shares), Option.map(Array.length), Option.getOrElse(Function.constant(0)))}`
	)
	// The other apps still have their matrix, even if one fingerprint or deployment lookup failed.
	if (Array.isArrayNonEmpty(failed)) {
		return yield* ReleaseError.make({message: Array.join(failed, '\n')})
	}
})
