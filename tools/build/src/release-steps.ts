import {
	Array,
	Config,
	Console,
	DateTime,
	Duration,
	Effect,
	Exit,
	FileSystem,
	Function,
	Match,
	Number,
	Option,
	Order,
	Path,
	Predicate,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'
import type {PlatformError} from 'effect'

import {Digest} from 'effect/crypto'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'

// Release steps read the registry and the repository's artifacts; the workflow keeps permissions, locks and signing.

export class ReleaseError extends Schema.TaggedError<ReleaseError, {readonly brand: unique symbol}>()('ReleaseError', {
	message: Schema.String
}) {}

// Receipts outlast their runs' retention and keep them; the job token's budget caps the deletions.
const RUN_RETENTION_DAYS = 14

// The standard macOS runners an account runs at once. A release takes as long as its busiest Mac.
export const MAC_RUNNERS = 5

export const repositoryRoot = Path.Path.useSync(path => path.resolve(import.meta.dirname, '../../..'))

function text(stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>) {
	return Stream.mkString(Stream.decodeText(stream))
}

// Both streams captured: the caller decides what reaches the log.
export const capture = Effect.fn('ReleaseSteps.capture')(function* (command: string, args: string[], cwd: string) {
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
const run = Effect.fnUntraced(function* (command: string, args: string[], cwd: string) {
	const code = yield* ChildProcessSpawner.ChildProcessSpawner.use(spawner =>
		spawner.exitCode(
			ChildProcess.make(command, args, {cwd, forceKillAfter: '5 seconds', stderr: 'inherit', stdout: 'ignore'})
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

export type Manifest = typeof Manifest.Type
// npm

export const Manifest = Schema.fromJsonString(Schema.Struct({name: Schema.String}))

// Some npm versions print a lone version as a string rather than a list. A package's first publish by hand has no fingerprint.
export type RegistryMetadata = typeof RegistryMetadata.Type
export const RegistryMetadata = Schema.fromJsonString(
	Schema.Struct({
		fingerprint: Schema.OptionFromOptionalNullOr(Schema.String),
		versions: Schema.Union([Schema.String, Schema.NonEmptyArray(Schema.String)])
	})
)

export type RegistryState = typeof RegistryState.Type
export const RegistryState = Schema.TaggedUnion({
	Published: {},
	Superseded: {},
	Unpublished: {fingerprint: Schema.Option(Schema.String)}
})

// A rerun keeps its run's number: a newer release wins, and the same version is already out.
export function registryState(metadata: RegistryMetadata, release: number) {
	const versions = Array.ensure(metadata.versions)
	if (
		Array.some(versions, version =>
			pipe(
				String.match(version, /^0\.1\.(?<build>\d+)$/u),
				Option.flatMapNullishOr(match => match.groups?.['build']),
				Option.flatMap(Number.parse),
				Option.exists(build => build > release)
			)
		)
	) {
		return RegistryState.cases.Superseded.make({})
	}
	if (Array.contains(versions, `0.1.${release}`)) return RegistryState.cases.Published.make({})
	return RegistryState.cases.Unpublished.make({fingerprint: metadata.fingerprint})
}

// npm's E404 means the name was never published and needs a first publish by hand; anything else is the registry.
export function missingPackage(result: {readonly stderr: string; readonly stdout: string}) {
	return String.includes(result.stderr, 'E404') || String.includes(result.stdout, 'E404')
}

export const readRegistry = Effect.fn('ReleaseSteps.readRegistry')(function* (
	root: string,
	folder: string,
	release: number
) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const contents = yield* fs.readFileString(path.join(root, folder, 'package.json'))
	const name = (yield* Schema.decodeEffect(Manifest)(contents)).name
	// With one field to show, npm prints its bare value. Every package has a name and versions, so asking for both always gets an object.
	const view = yield* capture('npm', ['view', name, 'name', 'versions', 'fingerprint', '--json'], root)
	if (view.code !== 0) {
		yield* Console.error(view.stderr)
		return yield* ReleaseError.make({
			message: missingPackage(view)
				? `${name} has never been published. Publish it once by hand as .github/releasing.md describes.`
				: `The registry did not answer for ${name}; nothing was published.`
		})
	}
	return {folder, name, state: registryState(yield* Schema.decodeEffect(RegistryMetadata)(view.stdout), release)}
})

// One tarball into a fresh folder, named by the SHA-256 of its bytes.
const pack = Effect.fnUntraced(function* (folder: string) {
	const fs = yield* FileSystem.FileSystem
	const destination = yield* fs.makeTempDirectoryScoped()
	yield* run('vp', ['pm', 'pack', '--pack-destination', destination], folder)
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

const publishChanged = Effect.fnUntraced(function* (
	root: string,
	registry: {readonly folder: string; readonly name: string},
	fingerprint: Option.Option<string>,
	version: string
) {
	const directory = (yield* Path.Path).join(root, registry.folder)
	// An app ships its bundled server alone.
	if (String.startsWith(registry.folder, 'apps/')) {
		yield* run('npm', ['pkg', 'delete', 'dependencies', 'devDependencies', 'scripts', 'main'], directory)
	}
	const packed = yield* pack(directory)
	if (Option.contains(fingerprint, packed.fingerprint)) {
		return yield* appendTo('GITHUB_STEP_SUMMARY', `- ${registry.name} unchanged`)
	}
	yield* run('npm', ['pkg', 'set', `version=${version}`, `fingerprint=${packed.fingerprint}`], directory)
	// The lint CLI embeds its version.
	if (String.startsWith(registry.folder, 'tools/')) yield* run('vp', ['run', 'build'], directory)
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
		folder => readRegistry(root, folder, release),
		{concurrency: 1}
	)

	const version = `0.1.${release}`
	yield* Effect.forEach(
		packages,
		registry =>
			Match.valueTags(registry.state, {
				Published: () => appendTo('GITHUB_STEP_SUMMARY', `- ${registry.name} ${version} already published`),
				Superseded: () =>
					appendTo('GITHUB_STEP_SUMMARY', `- ${registry.name} has a newer release; skipping ${version}`),
				Unpublished: state => publishChanged(root, registry, state.fingerprint, version)
			}),
		{concurrency: 1, discard: true}
	)
})

// GitHub artifacts

export class Artifact extends Schema.Class<Artifact, {readonly brand: unique symbol}>('build/Artifact')({
	expired: Schema.Boolean,
	name: Schema.String,
	workflow_run: Schema.OptionFromNullOr(Schema.Struct({id: Schema.Int}))
}) {}

export class ArtifactList extends Schema.Class<ArtifactList, {readonly brand: unique symbol}>('build/ArtifactList')({
	artifacts: Schema.Array(Artifact)
}) {}

export class RunList extends Schema.Class<RunList, {readonly brand: unique symbol}>('build/RunList')({
	workflow_runs: Schema.Array(Schema.Struct({id: Schema.Int}))
}) {}

export class Build extends Schema.Class<Build, {readonly brand: unique symbol}>('build/Build')({
	app: Schema.String,
	artifact: Schema.String
}) {}

const gh = Effect.fnUntraced(function* (endpoint: string, options: string[]) {
	const result = yield* capture('gh', ['api', ...options, endpoint], yield* repositoryRoot)
	if (result.code !== 0) {
		yield* Console.error(result.stderr)
		return yield* ReleaseError.make({message: `gh api ${endpoint} exited with ${result.code}`})
	}
	return result.stdout
})

const liveArtifacts = Effect.fnUntraced(function* (repository: string) {
	return pipe(
		yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Array(ArtifactList)))(
			yield* gh(`repos/${repository}/actions/artifacts?per_page=100`, ['--paginate', '--slurp'])
		),
		Array.flatMap(Struct.get('artifacts')),
		Array.filter(artifact => !artifact.expired)
	)
})

// The receipt the Receipts job uploads once Apple accepts a build.
export function testflightArtifact(app: string, fingerprint: string) {
	return `${app}-testflight-${fingerprint}`
}

// What TestFlight holds for an app: the upload of the newest run, since run ids rise. A change taken back uploads again.
function newestReceipt(artifacts: readonly Artifact[], app: string) {
	return pipe(
		artifacts,
		Array.filter(receipt => String.startsWith(receipt.name, testflightArtifact(app, ''))),
		Array.map(receipt => Option.map(receipt.workflow_run, source => ({id: source.id, name: receipt.name}))),
		Array.getSomes,
		Array.sortWith(Struct.get('id'), Order.Number),
		Array.last
	)
}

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

// iPhone apps changed since their last upload, whose receipt is named by the app's fingerprint, and each Mac's share of them.
export const missingBuilds = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const root = yield* repositoryRoot
	const receipts = yield* liveArtifacts(yield* Config.String('GITHUB_REPOSITORY'))
	const apps = yield* Effect.filter(yield* releaseApps(root), app =>
		fs.exists(path.join(root, 'apps', app, 'src/iphone'))
	)
	const missing = Array.getSomes(
		yield* Effect.forEach(
			apps,
			Effect.fnUntraced(function* (app) {
				const fingerprint = String.trimEnd(
					yield* fs.readFileString(path.join(root, 'apps', app, '.expo/iphone-fingerprint'))
				)
				if (Option.isNone(String.match(fingerprint, /^[0-9a-f]{64}$/u))) {
					return yield* ReleaseError.make({message: `Invalid ${app} fingerprint`})
				}
				const artifact = testflightArtifact(app, fingerprint)
				return Option.exists(newestReceipt(receipts, app), receipt => receipt.name === artifact)
					? Option.none<Build>()
					: Option.some(Build.make({app, artifact}))
			}),
			{concurrency: 1}
		)
	)
	const shares = shareBuilds(missing, MAC_RUNNERS)
	yield* appendTo(
		'GITHUB_OUTPUT',
		`builds=${yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Build)))(missing)}`
	)
	yield* appendTo(
		'GITHUB_OUTPUT',
		`shares=${yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Share)))(Array.map(shares, builds => Share.make({builds})))}`
	)
	// Expressions cannot count: setup and the last upload, plus each archive's bound in mac-batch.ts, for the busiest Mac.
	yield* appendTo(
		'GITHUB_OUTPUT',
		`minutes=${35 + 25 * pipe(Array.head(shares), Option.map(Array.length), Option.getOrElse(Function.constant(0)))}`
	)
})

// Every receipt in the repository, listed once per Mac: the TestFlight lock keeps other runs from uploading meanwhile.
// A failed listing is read again for the next app.
export function liveReceipts(repository: string) {
	return Effect.cachedWithTTL(liveArtifacts(repository), exit =>
		Exit.isSuccess(exit) ? Duration.infinity : Duration.zero
	)
}

// The TestFlight workflow waits on its lock, so another run may have uploaded this build or a newer one meanwhile.
export const receiptBlocker = Effect.fn('ReleaseSteps.receiptBlocker')(function* (
	repository: string,
	artifacts: readonly Artifact[],
	build: Build,
	release: number
) {
	const newest = Option.getOrUndefined(newestReceipt(artifacts, build.app))
	if (Predicate.isUndefined(newest)) return Option.none<string>()
	if (newest.name === build.artifact) return Option.some('already has this build in TestFlight')
	// Every receipt comes from a Release run, whose run numbers rise with their ids: the newest run answers for all.
	const workflow = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Struct({run_number: Schema.Int})))(
		yield* gh(`repos/${repository}/actions/runs/${newest.id}`, [])
	)
	if (workflow.run_number >= release) return Option.some(`has a TestFlight receipt for ${workflow.run_number}`)
	return Option.none<string>()
})

// Completed runs past retention that hold no live artifact, oldest first, within the deletion budget.
export function staleRuns(runs: readonly number[], kept: readonly number[]) {
	return pipe(Array.dedupe(runs), Array.difference(kept), Array.sort(Order.Number), Array.take(300))
}

// Keeps unexpired builds and receipts.
export const pruneRuns = Effect.gen(function* () {
	const repository = yield* Config.String('GITHUB_REPOSITORY')
	const cutoff = pipe(
		yield* DateTime.now,
		DateTime.subtract({days: RUN_RETENTION_DAYS}),
		DateTime.formatIso,
		String.replace(/\.\d+Z$/u, 'Z')
	)
	const old = staleRuns(
		Array.flatMap(
			yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Array(RunList)))(
				yield* gh(`repos/${repository}/actions/runs?created=%3C${cutoff}&status=completed&per_page=100`, [
					'--paginate',
					'--slurp'
				])
			),
			page => Array.map(page.workflow_runs, Struct.get('id'))
		),
		pipe(
			yield* liveArtifacts(repository),
			Array.map(artifact => Option.map(artifact.workflow_run, Struct.get('id'))),
			Array.getSomes
		)
	)
	// Each deletion runs even when another fails.
	const failed = Array.countBy(
		yield* Effect.forEach(
			old,
			id => Effect.exit(gh(`repos/${repository}/actions/runs/${id}`, ['--method', 'DELETE', '--silent'])),
			{concurrency: 8}
		),
		Exit.isFailure
	)
	if (failed > 0) {
		return yield* ReleaseError.make({message: `Could not delete ${failed} of ${old.length} workflow runs`})
	}
	yield* appendTo('GITHUB_STEP_SUMMARY', `- Deleted ${old.length} workflow runs from before ${cutoff}`)
})
