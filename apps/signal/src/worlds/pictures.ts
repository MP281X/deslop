// The painted sheets of a world, all three worlds alike. A world lists its sheets once, in the order they should come:
//   const pictures = yield* openPictures(stage, [{kind: 'colour', tiles: [0, 1], urls: [...], show: texture => {...}, ...}])
// Their memory is taken up at once, while the rest of the world is still on its way. `pictures.tint(tilesUrl)` then shows
// each sheet as small tiles cut from one file, for the first picture; `pictures.sharpen` fetches, decodes and sends all
// real sheets, a few rows a frame, and shows them all at once.
import {Array, Effect, Option, Pool, pipe} from 'effect'

import {
	ClampToEdgeWrapping,
	DataArrayTexture,
	DataTexture,
	LinearFilter,
	MirroredRepeatWrapping,
	RepeatWrapping,
	SRGBColorSpace
} from 'three'
import type {Texture} from 'three'

import {fetchFile, fetchPicture} from './files.ts'
import {LANES, decodeIn, openLanes} from './lanes.ts'
import {SheetMemory} from './sheet.ts'
import type {Sheet} from './sheet.ts'
import {Uploads} from './uploads.ts'
import vellumUrl from './vellum.webp?url'

import {forRange} from '#rules/math.ts'
import type {Stage} from '#stage/drawing.ts'

// The side of a small tile, and how many make a row of their file.
const EDGE = 160
const ROW = 8

const WRAPPING = {
	CLAMP_TO_EDGE: ClampToEdgeWrapping,
	MIRRORED_REPEAT: MirroredRepeatWrapping,
	REPEAT: RepeatWrapping
} as const

// The sheet every knight is painted from.
export function vellumSheet(show: Sheet['show']) {
	return {
		anisotropy: 2,
		height: 2048,
		kind: 'book',
		show,
		tiles: [],
		urls: [vellumUrl],
		width: 2048,
		wrap: 'CLAMP_TO_EDGE'
	} satisfies Sheet
}

function cutTiles(page: ImageData, sheet: Sheet) {
	const size = EDGE * EDGE * 4
	const pixels = new Uint8Array(sheet.tiles.length * size)
	Array.forEach(sheet.tiles, (tile, index) => {
		const from = (Math.floor(tile / ROW) * EDGE * page.width + (tile % ROW) * EDGE) * 4
		forRange(0, EDGE, y => {
			const start = from + y * page.width * 4
			pixels.set(page.data.subarray(start, start + EDGE * 4), index * size + y * EDGE * 4)
		})
	})
	const isStack = sheet.kind === 'colour'
	const texture = isStack
		? new DataArrayTexture(pixels, EDGE, EDGE, sheet.tiles.length)
		: new DataTexture(pixels, EDGE, EDGE)
	texture.minFilter = LinearFilter
	texture.magFilter = LinearFilter
	texture.wrapS = WRAPPING[sheet.wrap]
	texture.wrapT = WRAPPING[sheet.wrap]
	if (isStack) texture.colorSpace = SRGBColorSpace
	texture.needsUpdate = true
	return texture
}

// Once whatever is on its way to the screen has left.
const afterFrame = Effect.andThen(
	Effect.callback<void>(resume => {
		requestAnimationFrame(() => {
			resume(Effect.void)
		})
	}),
	Effect.sleep('1 millis')
)

export class Pictures {
	private readonly memories: readonly SheetMemory[]
	private small: readonly Texture[] = []
	private readonly uploads = new Uploads()

	constructor(memories: readonly SheetMemory[]) {
		this.memories = memories
	}

	dispose() {
		this.uploads.stop()
		this.dropSmall()
		for (const memory of this.memories) memory.dispose()
	}

	// Fetches, decodes and sends every sheet, then shows them all. No shader changes with it, only the texels.
	sharpen() {
		const files = Array.flatMap(this.memories, memory =>
			Array.map(memory.sheet.urls, (url, layer) => ({layer, memory, url}))
		)
		return pipe(
			afterFrame,
			Effect.andThen(openLanes),
			Effect.flatMap(lanes =>
				Effect.forEach(
					files,
					file =>
						Pool.get(lanes).pipe(
							Effect.flatMap(lane => this.bring(lane, file)),
							Effect.scoped
						),
					{concurrency: LANES, discard: true}
				)
			),
			Effect.scoped,
			Effect.andThen(
				Effect.sync(() => {
					for (const memory of this.memories) memory.sheet.show(memory.texture)
				})
			),
			Effect.andThen(afterFrame),
			Effect.andThen(
				Effect.sync(() => {
					this.dropSmall()
				})
			)
		)
	}

	// Shows every sheet as small tiles from this one file.
	tint(url: string) {
		return pipe(
			fetchPicture(url),
			Effect.map(picture =>
				pipe(
					new OffscreenCanvas(picture.width, picture.height).getContext('2d', {willReadFrequently: true}),
					Option.fromNullOr,
					Option.map(context => {
						context.drawImage(picture, 0, 0)
						return context.getImageData(0, 0, picture.width, picture.height)
					})
				)
			),
			Effect.flatMap(Effect.fromOption),
			Effect.map(page => {
				this.small = pipe(
					this.memories,
					Array.filter(memory => Array.isReadonlyArrayNonEmpty(memory.sheet.tiles)),
					Array.map(memory => {
						const texture = cutTiles(page, memory.sheet)
						memory.sheet.show(texture)
						return texture
					})
				)
			})
		)
	}

	private bring(lane: Worker, file: {readonly layer: number; readonly memory: SheetMemory; readonly url: string}) {
		return pipe(
			fetchFile(file.url),
			Effect.flatMap(bytes =>
				decodeIn(lane, {
					blob: new Blob([bytes]),
					height: file.memory.sheet.height,
					isPressed: file.memory.isPressed,
					kind: file.memory.sheet.kind,
					width: file.memory.sheet.width
				})
			),
			Effect.flatMap(layers =>
				this.uploads.send(Array.flatMap(layers, (sizes, index) => file.memory.jobs(sizes, file.layer + index)))
			)
		)
	}

	private dropSmall() {
		for (const texture of this.small) texture.dispose()
		this.small = []
	}
}

// Without the chip's help for pressed pictures (every iPhone has it) the sheets are kept as they are.
export const openPictures = Effect.fn('Pictures.openPictures')(function* (
	stage: Stage,
	sheets: readonly Sheet[],
	options: {readonly isPressed: boolean}
) {
	const gl = yield* Effect.fromOption(Option.fromNullOr(stage.canvas.getContext('webgl2')))
	const pictures = new Pictures(Array.map(sheets, sheet => new SheetMemory(stage.renderer, gl, sheet, options)))
	stage.renderer.state.unbindTexture()
	return pictures
})
