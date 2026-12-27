// The one material of everything the brush draws: the sheet with its drawings, where each lies on it, and the colours.
import {Array, Schema} from 'effect'

import {
	AddEquation,
	CustomBlending,
	DataArrayTexture,
	DataTexture,
	DoubleSide,
	FloatType,
	GLSL3,
	LinearFilter,
	LinearMipmapLinearFilter,
	OneFactor,
	OneMinusSrcAlphaFactor,
	RGBAFormat,
	RedFormat,
	RepeatWrapping,
	ShaderMaterial,
	UnsignedByteType,
	Vector3
} from 'three'
import type {IUniform, Texture} from 'three'

import {brushGrain, paletteOf} from './colours.ts'
import foundryFrames from './foundry.json' with {type: 'json'}
import foundryUrl from './foundry.webp?url'
import gardenFrames from './garden.json' with {type: 'json'}
import gardenUrl from './garden.webp?url'
import harbourFrames from './harbour.json' with {type: 'json'}
import harbourUrl from './harbour.webp?url'
import {VERTEX, fragmentOf} from './shaders.ts'

import type {Vec3} from '#rules/math.ts'
import type {Drawing} from '#stage/drawing.ts'
import {raw} from '#stage/raw.ts'
import type {Sheet} from '#worlds/sheet.ts'

// Pixels along a side of the sheet.
const SHEET = 2048
const HANDS = {
	foundry: {frames: foundryFrames, url: foundryUrl},
	garden: {frames: gardenFrames, url: gardenUrl},
	harbour: {frames: harbourFrames, url: harbourUrl}
}
// Of every drawing: where its middle lies, its pixels to a metre, and the box around it.
const Frames = Schema.Array(Schema.Array(Schema.Finite))

type Pixels = {readonly height: number; readonly pixels: Uint8Array<ArrayBuffer>; readonly width: number}

function numbers(picture: Pixels) {
	const texture = new DataTexture(picture.pixels, picture.width, picture.height, RGBAFormat, UnsignedByteType)
	texture.needsUpdate = true
	return texture
}

export class Ink {
	readonly cards: ShaderMaterial
	readonly strip: ShaderMaterial
	private readonly art: IUniform<Texture>
	// Three empty layers: nothing shows until the sheet is there.
	private readonly blank = new DataArrayTexture(new Uint8Array(3), 1, 1, 3)
	private readonly hand: Drawing['hand']
	private readonly uniforms

	constructor(hand: Drawing['hand'], wind: Vec3) {
		this.hand = hand
		this.blank.format = RedFormat
		this.blank.needsUpdate = true
		this.art = {value: this.blank}
		// oxlint-disable-next-line effecttsgo/schema-sync -- This file is part of the code, not something that arrives.
		const rows = Schema.decodeSync(Frames)(HANDS[hand].frames)
		// Two rows: the place on the sheet above, the box below.
		const cells = Float32Array.from([
			...Array.flatMap(rows, row => [...Array.take(row, 3), 0]),
			...Array.flatMap(rows, row => Array.drop(row, 3))
		])
		const frames = new DataTexture(cells, rows.length, 2, RGBAFormat, FloatType)
		frames.needsUpdate = true
		const grain = numbers(brushGrain())
		grain.generateMipmaps = true
		grain.magFilter = LinearFilter
		grain.minFilter = LinearMipmapLinearFilter
		grain.wrapS = RepeatWrapping
		grain.wrapT = RepeatWrapping
		this.uniforms = {
			uArt: this.art,
			uFrames: {value: frames},
			uGrain: {value: grain},
			uNow: {value: 0},
			uPal: {value: numbers(paletteOf(hand))},
			uSheet: {value: SHEET},
			uWind: {value: new Vector3(...wind)}
		}
		this.cards = this.layer({isStrip: false})
		this.strip = this.layer({isStrip: true})
	}

	private layer(options: {readonly isStrip: boolean}) {
		return raw(
			new ShaderMaterial({
				blendDst: OneMinusSrcAlphaFactor,
				blendEquation: AddEquation,
				blendSrc: OneFactor,
				blending: CustomBlending,
				depthWrite: false,
				forceSinglePass: true,
				fragmentShader: fragmentOf(this.hand),
				glslVersion: GLSL3,
				side: DoubleSide,
				transparent: true,
				uniforms: {...this.uniforms, uStrip: {value: options.isStrip}},
				vertexShader: VERTEX
			})
		)
	}

	// Its file, for whoever fetches and sends it.
	sheet() {
		return {
			anisotropy: 1,
			height: SHEET,
			kind: 'brush',
			show: texture => {
				this.art.value = texture
			},
			tiles: [],
			urls: [HANDS[this.hand].url],
			width: SHEET,
			wrap: 'CLAMP_TO_EDGE'
		} satisfies Sheet
	}

	turn(now: number) {
		this.uniforms.uNow.value = now
	}

	dispose() {
		for (const texture of [
			this.blank,
			this.uniforms.uFrames.value,
			this.uniforms.uGrain.value,
			this.uniforms.uPal.value
		]) {
			texture.dispose()
		}
		this.cards.dispose()
		this.strip.dispose()
	}
}
