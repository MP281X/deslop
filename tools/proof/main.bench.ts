// oxlint-disable-next-line effecttsgo/node-builtin-import -- Hash the same OTA bytes and encoding as the release manifest.
import {createHash} from 'node:crypto'
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Read emitted artifacts and append to the runner-owned summary without adding a platform package.
import {readFileSync, readdirSync, appendFileSync} from 'node:fs'
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Resolve local paths in the already-built output directories.
import {join, resolve} from 'node:path'
import {arch, argv, env, platform, versions} from 'node:process'
import {gzipSync} from 'node:zlib'

import {Array, Boolean, Console, Effect, Function, MutableHashSet, Number, Option, Schema, String, pipe} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {parseSync, version} from 'vite'

// oxlint-disable-next-line import/no-relative-parent-imports -- Decode the same OTA manifest the built server reads, without adding a workspace dependency.
import {IPhoneExport} from '../../packages/runtime/src/config/iphone-export.ts'

import {measureScope} from './scope.fixture.ts'

const COUNT = 30
const ORIGIN = 'http://verify.invalid'
const REFERENCE: Readonly<Partial<Record<string, readonly [number, number]>>> = {
	auth: [259_227, 3_310_098],
	deploy: [294_304, 3_482_569],
	gateway: [266_724, 3_326_521],
	opm: [269_785, 3_466_239],
	portfolio: [174_298, 1_017_984],
	scope: [264_672, 3_306_977],
	stash: [306_049, 3_440_887],
	trips: [280_909, 3_720_089]
}
const referenceMatches =
	platform === 'linux' &&
	arch === 'x64' &&
	versions.node === '26.14.0' &&
	versions.zlib === '1.3.2.1-motley-9f9f52c' &&
	version === '8.3.8'
const operations = pipe(
	argv,
	Array.contains('--large'),
	Boolean.match({onFalse: Function.constant(12), onTrue: Function.constant(24)})
)
type Updates = typeof Updates.Type
const Updates = Schema.Struct({updates: Schema.Struct({url: Schema.String})})

class MeasureError extends Schema.TaggedError<MeasureError>()('MeasureError', {message: Schema.String}) {}

function attribute(tag: string, name: string) {
	return pipe(
		tag,
		String.match(new RegExp(`\\s${name}=["']([^"']*)["']`, 'u')),
		Option.flatMap(match => Option.fromUndefinedOr(match[1]))
	)
}

function entryRoots(html: string) {
	return Array.getSomes(
		Array.map(Array.fromIterable(String.matchAll(html, /<(?:link|script)\b[^>]*>/gu)), match => {
			const tag = match[0]
			if (String.startsWith(tag, '<script') && Option.contains(attribute(tag, 'type'), 'module')) {
				return attribute(tag, 'src')
			}
			if (
				String.startsWith(tag, '<link') &&
				Option.exists(attribute(tag, 'rel'), rel => rel === 'stylesheet' || rel === 'modulepreload')
			) {
				return attribute(tag, 'href')
			}
			return Option.none()
		})
	)
}

function localAsset(specifier: string, from = '/') {
	const url = new URL(specifier, ORIGIN + from)
	if (url.origin !== ORIGIN) throw MeasureError.make({message: `External entry dependency: ${specifier}`})
	return decodeURIComponent(url.pathname)
}

function webBytes(directory: string) {
	const seen = MutableHashSet.empty<string>()
	function visit(specifier: string, from = '/'): number {
		const name = localAsset(specifier, from)
		if (MutableHashSet.has(seen, name)) return 0
		MutableHashSet.add(seen, name)
		const bytes = readFileSync(resolve(directory, `.${name}`))
		const gzip = gzipSync(bytes).length
		const source = bytes.toString()
		if (String.endsWith(name, '.css')) {
			return (
				gzip +
				Number.sumAll(
					Array.map(Array.fromIterable(String.matchAll(source, /@import\s+(?:url\(\s*)?["']?([^\s"');]+)/gu)), match =>
						visit(match[1], name)
					)
				)
			)
		}
		const parsed = parseSync(name, source)
		if (Array.isReadonlyArrayNonEmpty(parsed.errors)) {
			throw MeasureError.make({message: `Cannot parse built module: ${name}`})
		}
		const dependencies = [
			...Array.map(parsed.module.staticImports, item => item.moduleRequest.value),
			...Array.flatMap(parsed.module.staticExports, item =>
				Array.getSomes(Array.map(item.entries, entry => Option.fromNullishOr(entry.moduleRequest?.value)))
			)
		]
		return gzip + Number.sumAll(Array.map(dependencies, path => visit(path, name)))
	}
	const roots = entryRoots(readFileSync(join(directory, 'index.html'), 'utf8'))
	if (Array.isReadonlyArrayEmpty(roots)) throw MeasureError.make({message: `No web entry in ${directory}`})
	return Number.sumAll(Array.map(roots, path => visit(path)))
}

function delta(value: number, matches: boolean, baseline?: number) {
	if (!matches || baseline === undefined) {
		return '—'
	}
	const difference = value - baseline
	if (difference > 0) {
		return `${baseline} / +${difference}`
	}
	return `${baseline} / ${difference}`
}

function sizeRow(app: string) {
	const directory = `apps/${app}/dist`
	const web = webBytes(`${directory}/client`)
	const iphone = `${directory}/iphone`
	const manifest = Schema.decodeSync(IPhoneExport)(readFileSync(`${iphone}/update.json`, 'utf8'))
	function bytesOf(asset: typeof manifest.launchAsset) {
		const bytes = readFileSync(resolve(iphone, `.${localAsset(asset.path)}`))
		if (createHash('sha256').update(bytes).digest('base64url') !== asset.hash) {
			throw MeasureError.make({message: `Wrong OTA hash: ${app}/${asset.path}`})
		}
		return bytes.length
	}
	const launch = bytesOf(manifest.launchAsset)
	const seen = MutableHashSet.make(manifest.launchAsset.hash)
	const assets = Number.sumAll(
		Array.map(manifest.assets, asset => {
			const bytes = bytesOf(asset)
			if (MutableHashSet.has(seen, asset.hash)) {
				return 0
			}
			MutableHashSet.add(seen, asset.hash)
			return bytes
		})
	)
	const reference = REFERENCE[app]
	const otaMatches =
		referenceMatches &&
		Option.exists(
			Schema.decodeUnknownOption(Updates)(manifest.extra.expoClient),
			config => config.updates.url === `https://${app}.mp281x.xyz/api/iphone-update`
		)
	return `| ${app} | ${web} | ${delta(web, referenceMatches, reference?.[0])} | ${launch} | ${delta(launch, otaMatches, reference?.[1])} | ${assets} | ${delta(assets, otaMatches && reference !== undefined, 0)} | ${MutableHashSet.size(seen) - 1} | \`${manifest.runtimeVersion}\` |`
}

function percentiles(values: readonly number[]) {
	const ordered = Array.sort(values, Number.Order)
	return pipe(
		[0.5, 0.95],
		Array.map(p => (ordered[Math.ceil(p * ordered.length) - 1] ?? 0).toFixed(2)),
		Array.join(' | ')
	)
}

function report(lines: readonly string[]) {
	const markdown = `${Array.join(lines, '\n')}\n`
	if (env.GITHUB_STEP_SUMMARY !== undefined) {
		appendFileSync(env.GITHUB_STEP_SUMMARY, markdown)
	}
	return Console.log(markdown)
}

const main = Effect.gen(function* () {
	yield* report([
		'## Build measurements (informational)',
		'',
		`Build host: ${platform}/${arch}, Node ${versions.node}, zlib ${versions.zlib}, Vite ${version}. Reference: aa586ca6 (Linux x64, Node 26.14.0, same zlib/Vite; OTA origin mp281x.xyz). A dash means no matching reference.`,
		'',
		'| App | Static web entry gzip B | Web ref / Δ B | iPhone OTA launch B | Launch ref / Δ B | Additional OTA B | Assets ref / Δ B | Asset count | OTA runtime |',
		'| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
		...pipe(readdirSync('apps'), Array.sort(String.Order), Array.map(sizeRow)),
		''
	])
	const result = yield* pipe(
		measureScope(COUNT, operations),
		Effect.scoped,
		Effect.timeout('90 seconds'),
		Effect.tapError(() => report(['Scope timings unavailable; see the measurement step log.', '']))
	)
	yield* report([
		`Scope isolation: fresh process and socket per sample, migrated scratch DB seeded via OTLP with ${result.traces} spans and logs across ${operations} operations. Browser paint and device launch are measured separately.`,
		'',
		'| App | Phase | Samples | p50 ms | p95 ms |',
		'| --- | --- | ---: | ---: | ---: |',
		`| Scope | Cold server startup (spawn → listening) | ${COUNT} | ${percentiles(Array.map(result.measurements, item => item.startupMs))} |`,
		`| Scope | Cold first typed frame (new socket → decoded projection) | ${COUNT} | ${percentiles(Array.map(result.measurements, item => item.firstMs))} |`,
		`| Scope | Warm typed log read (same socket) | ${COUNT} | ${percentiles(Array.map(result.measurements, item => item.warmMs))} |`,
		''
	])
})

// oxlint-disable-next-line node/no-top-level-await, eslint/no-restricted-properties -- This standalone Node CLI awaits its one Effect lifetime without pulling in platform-node.
await Effect.runPromise(Effect.provide(main, FetchHttpClient.layer))
