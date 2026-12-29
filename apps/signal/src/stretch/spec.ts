import type {FigurePack} from '#figure/packs.ts'
import type {FigureMesh} from '#figure/unpack.ts'

export const WorkerKind = {Failed: 1, Figure: 2, Press: 3} as const

export type PressRequestEncoded = {readonly id: number; readonly kind: number; readonly wasmBytes: ArrayBuffer}

export type FigureRequestEncoded = {
	readonly astc: boolean
	readonly bytes: ArrayBuffer
	readonly id: number
	readonly kind: number
	readonly pack: FigurePack
}

export type StretchWorkerRequest = FigureRequestEncoded | PressRequestEncoded

export type StretchWorkerResponseEncoded = {
	readonly bad: string | undefined
	readonly figure: FigureMesh | undefined
	readonly id: number
	readonly kind: number
}
