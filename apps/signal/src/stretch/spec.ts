// Stretch building and streaming contract shared between worker, loader and renderer (lab/light/stretch.md).
import {Array, Function, Option, Predicate} from 'effect'

import type {BlockDrip, BlockLayer, BlockRegions} from '#render/pack.ts'
import type {LightPalette, StretchLight} from '#render/palette.ts'
import {isBlockLayer} from '#render/streams.ts'
import type {StretchRenderBody, TerrainLayer} from '#render/streams.ts'
import type {Solid} from '#rules/land.ts'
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

export type StretchExtra = {readonly line: readonly Vec3[]; readonly solids: readonly Solid[]}

export type StretchBuildResult = {readonly body: StretchRenderBody; readonly extra: StretchExtra}

export type StretchLightEncoded = Readonly<Partial<LightPalette>> & {
	readonly blow: number | undefined
	readonly cover: number | undefined
	readonly dry: Vec3 | undefined
	readonly sun: Vec3 | undefined
	readonly wet: number | undefined
}

export type DrawCallEncoded = {
	readonly c: Vec3 | undefined
	readonly count: number
	readonly far: boolean
	readonly first: number
	readonly r: number
	readonly ring: number
}

export type TerrainLayerEncoded = {
	readonly draws: readonly DrawCallEncoded[]
	readonly index: ArrayBuffer | ArrayBufferView | undefined
	readonly kind: string
	readonly vertex: ArrayBuffer | ArrayBufferView
}

export type BlockLayerEncoded = {
	readonly actors: readonly unknown[] | undefined
	readonly chunks: ArrayBuffer
	readonly drips: readonly BlockDrip[] | undefined
	readonly indices: Uint32Array<ArrayBuffer> | undefined
	readonly instances: Float32Array<ArrayBuffer>
	readonly kind: 'block'
	readonly lamps: Float32Array<ArrayBuffer> | undefined
	readonly marks: Float32Array<ArrayBuffer> | undefined
	readonly poses: Float32Array<ArrayBuffer> | undefined
	readonly regions: BlockRegions | undefined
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
			sun: Option.getOrUndefined(value.sun),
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
							drips: Option.getOrUndefined(layer.drips),
							indices: Option.getOrUndefined(layer.indices),
							lamps: Option.getOrUndefined(layer.lamps),
							marks: Option.getOrUndefined(layer.marks),
							poses: Option.getOrUndefined(layer.poses),
							regions: Option.getOrUndefined(layer.regions)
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
				sun: Option.fromUndefinedOr(wire.body.light.sun),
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
							drips: Option.fromUndefinedOr(layer.drips),
							indices: Option.fromUndefinedOr(layer.indices),
							lamps: Option.fromUndefinedOr(layer.lamps),
							marks: Option.fromUndefinedOr(layer.marks),
							poses: Option.fromUndefinedOr(layer.poses),
							regions: Option.fromUndefinedOr(layer.regions)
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

export type SheetMipResult = {readonly h: number; readonly mips: readonly Uint8Array<ArrayBuffer>[]; readonly w: number}

export type StretchUploadTarget = {
	readonly drop: (key: string) => void
	readonly init: (key: string, body: StretchRenderBody) => number
	readonly next: (key: string, limit: number) => boolean
	readonly sheet: (name: string) => number
	readonly sheetPiece: (name: string, mip: number, y: number, rows: number, bytes: Uint8Array) => boolean
}

export const WorkerKind = {Failed: 2, Land: 0, Sheet: 1} as const

export type SheetRequestEncoded = {
	readonly id: number
	readonly kind: number
	readonly name: string
	readonly wasmBytes: ArrayBuffer | undefined
}

export type LandRequestEncoded = {
	readonly builder: string
	readonly id: number
	readonly kind: number
	readonly recipe: Readonly<Record<string, number | string>>
}

export type StretchWorkerRequest = LandRequestEncoded | SheetRequestEncoded

export type StretchWorkerResponseEncoded = {
	readonly bad: string | undefined
	readonly id: number
	readonly kind: number
	readonly land: StretchBuildResultEncoded | undefined
	readonly ms: number
	readonly sheet: SheetMipResult | undefined
}
