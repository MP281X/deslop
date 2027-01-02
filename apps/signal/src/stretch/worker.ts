// Fetches nothing itself: what it needs is sent to it, so no HTTP client enters the worker bundle.
import {Array, Deferred, Effect, Struct} from 'effect'

import {openPress} from './press.ts'
import type {Press} from './press.ts'
import {serve} from './workers.ts'
import type {Work} from './workers.ts'

import {carving} from '#figure/carving.ts'
import type {FigurePack} from '#figure/packs.ts'
import {sewn} from '#figure/sewn.ts'
import {Unpacker} from '#figure/unpack.ts'
import type {FigureMesh} from '#figure/unpack.ts'

// The press comes first, then one figure after the other.
export type FigureWork = Work<
	ArrayBuffer | {readonly astc: boolean; readonly bytes: ArrayBuffer; readonly pack: FigurePack},
	FigureMesh
>

const MAKERS = {
	carved: (press, sent) => carving(press, sent.pack, sent.bytes, sent),
	packed: (press, sent) => new Unpacker(press, sent.pack, new Uint8Array(sent.bytes)).unpack(sent),
	sewn: (press, sent) => sewn(press, sent.pack, sent.bytes, sent)
} satisfies Record<FigurePack['made'], (press: Press, sent: Exclude<FigureWork['message'], ArrayBuffer>) => FigureMesh>

const opened = Deferred.makeUnsafe<Press>()

// oxlint-disable-next-line repository/no-import-side-effects -- A worker is an entry of its own: loading it starts it.
serve<FigureWork>((message, answer) =>
	message instanceof ArrayBuffer
		? Effect.flatMap(openPress(message), press => Deferred.succeed(opened, press))
		: Effect.map(Deferred.await(opened), press => {
				const figure = MAKERS[message.pack.made](press, message)
				answer(
					figure,
					Array.map([figure.flat, figure.index, figure.strokes, figure.verts, ...figure.art], Struct.get('buffer'))
				)
			})
)
