// Stretch building and streaming contract shared between worker, loader and renderer (lab/light/stretch.md).
import {Array, Function, Option, Predicate} from 'effect'

import type {FigurePack} from '#figure/packs.ts'
import type {FigureMesh} from '#figure/unpack.ts'
import type {BlockDrawing, BlockDrip, BlockLayer, BlockModel, MotionRow} from '#render/pack.ts'
import type {StretchLight} from '#render/palette.ts'
import {isBlockLayer} from '#render/streams.ts'
import type {StretchRenderBody, TerrainLayer} from '#render/streams.ts'
import type {Vec3} from '#rules/math.ts'

export const PIECE_BYTES = 163_840
export const AHEAD_STRETCHES = 2

export type StretchSpec = {
	readonly builder: string
	readonly from: number
	readonly id: string
	readonly recipe: Readonly<Record<string, number | string>>
	readonly to: number
}

export type StretchExtra = {readonly line: readonly Vec3[]}

export type StretchBuildResult = {readonly body: StretchRenderBody; readonly extra: StretchExtra}

export type StretchLightEncoded = {
	readonly blow: number | undefined
	readonly cover: number | undefined
	readonly dry: Vec3 | undefined
	readonly wet: number | undefined
}

export type DrawCallEncoded = {
	readonly balls: Float32Array
	readonly c: Vec3 | undefined
	readonly count: number
	readonly far: boolean
	readonly first: number
	readonly from: number
	readonly owner: number
	readonly r: number
	readonly ring: number
	readonly to: number
	visible: boolean
}

export type TerrainLayerEncoded = {
	readonly draws: readonly DrawCallEncoded[]
	readonly index: ArrayBuffer | ArrayBufferView | undefined
	readonly kind: string
	readonly vertex: ArrayBuffer | ArrayBufferView
}

export type BlockLayerEncoded = {
	readonly actors: readonly MotionRow[] | undefined
	readonly chunks: ArrayBuffer
	readonly drawing: BlockDrawing | undefined
	readonly drips: readonly BlockDrip[] | undefined
	readonly inland: Uint8Array<ArrayBuffer>
	readonly instances: Float32Array<ArrayBuffer>
	readonly kind: 'block'
	readonly lamps: Float32Array<ArrayBuffer> | undefined
	readonly poses: Float32Array<ArrayBuffer> | undefined
}

export type StretchRenderBodyEncoded = {
	readonly layers: readonly (BlockLayerEncoded | TerrainLayerEncoded)[]
	readonly light: StretchLightEncoded | undefined
	readonly mid: Vec3
	readonly origin: Vec3
	readonly seaLevel: number
	readonly sheets: readonly string[]
	readonly wind: readonly [number, number]
}

export type StretchBuildResultEncoded = {readonly body: StretchRenderBodyEncoded; readonly extra: StretchExtra}

export function encodeStretchForWorker(built: StretchBuildResult): StretchBuildResultEncoded {
	const light = Option.match(built.body.light, {
		onNone: Function.constUndefined,
		onSome: value => ({
			...value,
			blow: Option.getOrUndefined(value.blow),
			cover: Option.getOrUndefined(value.cover),
			dry: Option.getOrUndefined(value.dry),
			wet: Option.getOrUndefined(value.wet)
		})
	})
	return {
		...built,
		body: {
			...built.body,
			layers: Array.map(built.body.layers, layer =>
				isBlockLayer(layer)
					? ({
							...layer,
							actors: Option.getOrUndefined(layer.actors),
							drawing: Option.getOrUndefined(layer.drawing),
							drips: Option.getOrUndefined(layer.drips),
							lamps: Option.getOrUndefined(layer.lamps),
							poses: Option.getOrUndefined(layer.poses)
						} satisfies BlockLayerEncoded)
					: ({
							...layer,
							draws: Array.map(layer.draws, draw => ({...draw, c: Option.getOrUndefined(draw.c)})),
							index: Option.getOrUndefined(layer.index)
						} satisfies TerrainLayerEncoded)
			),
			light
		}
	}
}

export function decodeStretchFromWorker(wire: StretchBuildResultEncoded): StretchBuildResult {
	const light: Option.Option<StretchLight> = Predicate.isUndefined(wire.body.light)
		? Option.none()
		: Option.some({
				...wire.body.light,
				blow: Option.fromUndefinedOr(wire.body.light.blow),
				cover: Option.fromUndefinedOr(wire.body.light.cover),
				dry: Option.fromUndefinedOr(wire.body.light.dry),
				wet: Option.fromUndefinedOr(wire.body.light.wet)
			})
	return {
		...wire,
		body: {
			...wire.body,
			layers: Array.map(wire.body.layers, layer =>
				Predicate.hasProperty(layer, 'chunks')
					? ({
							...layer,
							actors: Option.fromUndefinedOr(layer.actors),
							drawing: Option.fromUndefinedOr(layer.drawing),
							drips: Option.fromUndefinedOr(layer.drips),
							lamps: Option.fromUndefinedOr(layer.lamps),
							poses: Option.fromUndefinedOr(layer.poses)
						} satisfies BlockLayer)
					: ({
							...layer,
							draws: Array.map(layer.draws, draw => ({...draw, c: Option.fromUndefinedOr(draw.c)})),
							index: Option.fromUndefinedOr(layer.index)
						} satisfies TerrainLayer)
			),
			light
		}
	}
}

export type StretchUploadTarget = {
	readonly drop: (key: string) => void
	readonly init: (key: string, body: StretchRenderBody) => number
	readonly next: (key: string, limit: number) => boolean
}

export const WorkerKind = {Failed: 1, Figure: 2, Land: 0, Press: 3} as const

export type PressRequestEncoded = {readonly id: number; readonly kind: number; readonly wasmBytes: ArrayBuffer}

export type FigureRequestEncoded = {
	readonly bytes: ArrayBuffer
	readonly id: number
	readonly kind: number
	readonly pack: FigurePack
}

export type LandRequestEncoded = {
	readonly bytes: ArrayBuffer
	readonly country: boolean
	readonly id: number
	readonly kind: number
	readonly models: readonly BlockModel[]
}

export type StretchWorkerRequest = FigureRequestEncoded | LandRequestEncoded | PressRequestEncoded

export type StretchWorkerResponseEncoded = {
	readonly bad: string | undefined
	readonly figure: FigureMesh | undefined
	readonly id: number
	readonly kind: number
	readonly land: StretchBuildResultEncoded | undefined
	readonly ms: number
}
