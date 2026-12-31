// Fetches nothing itself: what it needs is sent to it, so no HTTP client enters the worker bundle.
import {Array, Deferred, Effect, Struct} from 'effect'

import {openPress} from './press.ts'
import type {Press} from './press.ts'
import {serve} from './workers.ts'
import type {Work} from './workers.ts'

import {carving} from '#figure/carving.ts'
import type {FigurePack} from '#figure/packs.ts'
import {Unpacker} from '#figure/unpack.ts'
import type {FigureMesh} from '#figure/unpack.ts'

// The press comes first, then one figure after the other.
export type FigureWork = Work<
	ArrayBuffer | {readonly astc: boolean; readonly bytes: ArrayBuffer; readonly pack: FigurePack},
	FigureMesh
>

const opened = Deferred.makeUnsafe<Press>()

// oxlint-disable-next-line repository/no-import-side-effects -- A worker is an entry of its own: loading it starts it.
serve<FigureWork>((message, answer) =>
	message instanceof ArrayBuffer
		? Effect.flatMap(openPress(message), press => Deferred.succeed(opened, press))
		: Effect.map(Deferred.await(opened), press => {
				const figure = Array.isReadonlyArrayEmpty(message.pack.cuts)
					? carving(press, message.pack, message.bytes, {astc: message.astc})
					: new Unpacker(press, message.pack, new Uint8Array(message.bytes)).unpack(message)
				answer(
					figure,
					Array.map([figure.flat, figure.index, figure.strokes, figure.verts, ...figure.art], Struct.get('buffer'))
				)
			})
)
