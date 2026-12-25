// Writes gzipped binary meshes into apps/ride/src/figures/<name>.bin.
import {Buffer} from 'node:buffer'
// oxlint-disable-next-line effecttsgo/node-builtin-import -- @effect/platform-node is not a dependency of @deslop/ride, so NodeFileSystem is unavailable here.
import fs from 'node:fs'
import process from 'node:process'
import zlib from 'node:zlib'

import {Array, ByteSize, Cause, Console, Effect, Option, Record, Schema, String, Struct, Tuple, pipe} from 'effect'

import {SculptError} from './clay.ts'
import {STEPS} from './lighter.ts'
import {SCULPTURES} from './list.ts'

import {CORNERS, TRIANGLES, packed} from '#rig/pack.ts'

const ContainerHeader = Schema.fromJsonString(
	Schema.Record(
		Schema.String,
		Schema.Struct({
			bones: Schema.OptionFromOptionalKey(Schema.Array(Schema.Finite)),
			centres: Schema.OptionFromOptionalKey(Schema.Array(Schema.Finite)),
			i: Schema.Finite,
			k: Schema.Finite,
			n: Schema.Finite,
			skin: Schema.Finite,
			steps: Schema.Array(Schema.Finite),
			v: Schema.Finite
		})
	)
)

function selectSculptures(names: readonly string[]) {
	if (Array.isReadonlyArrayEmpty(names)) return Effect.succeed(SCULPTURES)
	return Effect.forEach(
		names,
		name =>
			pipe(
				SCULPTURES,
				Array.findFirst(item => item.name === name),
				Effect.fromOption,
				Effect.mapError(() => SculptError.make({message: `Unknown sculpture: ${name}`}))
			),
		{concurrency: 1}
	)
}

// oxlint-disable-next-line eslint/no-restricted-properties -- @effect/platform-node is not a dependency of @deslop/ride, so NodeRuntime.runMain is unavailable here.
Effect.runSync(
	Effect.catchCause(
		Effect.gen(function* () {
			const selected = yield* selectSculptures(Array.drop(process.argv, 2))
			const outDir = new URL('../figures/', import.meta.url)
			for (const sculpture of selected) {
				const [, entries] = Array.mapAccum(
					yield* Effect.forEach(
						Record.toEntries(sculpture.shapes),
						entry =>
							Effect.gen(function* () {
								const shape = entry[1]()
								const bytes = yield* shape.bytes()
								yield* Console.log(
									`${String.padEnd(entry[0], 8, ' ')} ${bytes.v.length / 16} corners ${bytes.count / 3} triangles`
								)
								return {
									bones: shape.bones,
									centres: shape.centres,
									count: bytes.count,
									i: packed(bytes.i, TRIANGLES),
									k: bytes.k,
									name: entry[0],
									skin: bytes.skin,
									v: packed(bytes.v, CORNERS)
								}
							}),
						{concurrency: 1}
					),
					0,
					(cursor, item) => {
						const pad = Buffer.alloc((4 - ((item.v.length + item.i.length) % 4)) % 4)
						return [
							cursor + item.v.length + item.i.length + pad.length,
							{
								blobs: [item.v, item.i, pad],
								header: {
									bones: item.bones,
									centres: item.centres,
									i: cursor + item.v.length,
									k: item.k,
									n: item.count,
									skin: item.skin,
									steps: STEPS,
									v: cursor
								},
								name: item.name
							}
						]
					}
				)
				const json = yield* Schema.encodeEffect(ContainerHeader)(
					Record.fromIterableWith(entries, entry => Tuple.make(entry.name, entry.header))
				)
				const top = Buffer.from(json)
				const padTop = Buffer.alloc((4 - (top.length % 4)) % 4, ' ')
				const headLen = Buffer.alloc(4)
				headLen.writeUInt32LE(top.length + padTop.length)
				const raw = Buffer.concat([headLen, top, padTop, ...Array.flatMap(entries, Struct.get('blobs'))])
				const compressed = yield* Effect.try({
					catch: cause =>
						SculptError.make({cause: Option.some(cause), message: `Failed to compress ${sculpture.name}`}),
					try: () => zlib.gzipSync(raw, {level: 9})
				})
				const target = new URL(`${sculpture.name}.bin`, outDir)
				yield* Effect.try({
					catch: cause => SculptError.make({cause: Option.some(cause), message: `Failed to write ${target.pathname}`}),
					try: () => {
						fs.mkdirSync(outDir, {recursive: true})
						fs.writeFileSync(target, compressed)
					}
				})
				yield* Console.log(
					`${sculpture.name}.bin ${ByteSize.format(ByteSize.bytes(compressed.length))} gzip (${ByteSize.format(ByteSize.bytes(raw.length))} raw)`
				)
			}
		}),
		cause =>
			Effect.andThen(
				Effect.logError(Cause.pretty(cause)),
				Effect.sync(() => {
					process.exitCode = 1
				})
			)
	)
)
