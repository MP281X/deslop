// The ink harbour: piers, wrecks and boats in one paint, the tide under them, and the far shore painted on the sky.
import {Array, Effect, MutableRef, Number, Schema, pipe} from 'effect'

import {
	BackSide,
	DataTexture,
	DoubleSide,
	GLSL3,
	Mesh,
	PlaneGeometry,
	ShaderMaterial,
	SphereGeometry,
	Vector3
} from 'three'
import type {Side, Texture} from 'three'

import handUrl from './hand.webp?url'
import harbourUrl from './harbour.bin?url'
import horizonUrl from './horizon.webp?url'
import leeUrl from './lee.webp?url'
import {PIER_FRAGMENT, PIER_VERTEX} from './pier.ts'
import pierUrl from './pier.webp?url'
import {buildQuay, readQuay} from './quay.ts'
import {SEA_FRAGMENT, SEA_VERTEX} from './sea.ts'
import {SKY_FRAGMENT, SKY_VERTEX} from './sky.ts'
import storesUrl from './stores.webp?url'
import strokeUrl from './stroke.webp?url'
import tideUrl from './tide.webp?url'
import {showTiles} from './tiles.ts'

import place from '#places/harbour.json' with {type: 'json'}
import type {Stage, Uniforms} from '#stage/drawing.ts'
import {raw} from '#stage/raw.ts'
import {fetchUnpacked} from '#worlds/files.ts'
import {awaited, lightOf, newUniforms} from '#worlds/light.ts'
import {openPictures, vellumSheet} from '#worlds/pictures.ts'
import {Shore, drawShore} from '#worlds/shore.ts'

// In the order of the small tiles.
const SHEETS = [
	{height: 1254, name: 'pier', url: pierUrl, width: 1254},
	{height: 1254, name: 'stores', url: storesUrl, width: 1254},
	{height: 1254, name: 'tide', url: tideUrl, width: 1254},
	{height: 724, name: 'stroke', url: strokeUrl, width: 2172},
	{height: 724, name: 'horizon', url: horizonUrl, width: 2172},
	{height: 1254, name: 'hand', url: handUrl, width: 1254},
	{height: 724, name: 'lee', url: leeUrl, width: 2172}
] as const
// oxlint-disable-next-line effecttsgo/schema-sync -- This file is part of the code.
const SCENERY = Schema.decodeUnknownSync(
	Schema.Struct({
		lamps: Schema.Array(Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite])),
		parts: Schema.Array(Schema.Tuple([Schema.Finite, Schema.Finite]))
	})
)(place)

type Paint = {readonly fragment: string; readonly name: string; readonly side: Side; readonly vertex: string}

function paintOf(uniforms: Uniforms, paint: Paint) {
	return raw(
		new ShaderMaterial({
			fragmentShader: paint.fragment,
			glslVersion: GLSL3,
			name: paint.name,
			side: paint.side,
			uniforms,
			vertexShader: paint.vertex
		})
	)
}

export const openHarbour = Effect.fn('Harbour.openHarbour')(function* (stage: Stage) {
	const uniforms = {
		...newUniforms(new Vector3(0.5015, 0.6018, -0.6219)),
		hand: awaited(),
		horizon: awaited(),
		lee: awaited(),
		pier: awaited(),
		stores: awaited(),
		stroke: awaited(),
		tide: awaited()
	}
	// The same light everywhere: the harbour has no picture of where the sun reaches.
	const probe = new DataTexture(new Uint8Array([221, 171, 45, 255]), 1, 1)
	probe.needsUpdate = true
	uniforms.uProbe.value = probe
	const pier = paintOf(uniforms, {fragment: PIER_FRAGMENT, name: 'Pier', side: DoubleSide, vertex: PIER_VERTEX})
	const sky = paintOf(uniforms, {fragment: SKY_FRAGMENT, name: 'Sky', side: BackSide, vertex: SKY_VERTEX})
	const sea = paintOf(uniforms, {fragment: SEA_FRAGMENT, name: 'Sea', side: DoubleSide, vertex: SEA_VERTEX})
	sea.transparent = true
	sea.forceSinglePass = true
	const shore = new Shore(stage, uniforms, [pier, sky, sea], SCENERY.lamps)
	const pictures = yield* openPictures(
		stage,
		[
			vellumSheet(texture => {
				shore.showVellum(texture)
			}),
			...Array.map(SHEETS, sheet => ({
				anisotropy: 4,
				height: sheet.height,
				kind: 'air' as const,
				show: (texture: Texture) => {
					uniforms[sheet.name].value = texture
				},
				tiles: [],
				urls: [sheet.url],
				width: sheet.width,
				wrap: 'MIRRORED_REPEAT' as const
			}))
		],
		{isPressed: false}
	)
	const small = MutableRef.make<readonly Texture[]>([])
	return yield* drawShore(shore, {
		hand: 'harbour',
		light: lightOf(
			{
				air: 'vec4 air(vec3 p,vec3 eye){return vec4(.97,.84,.69,.76*smoothstep(7.,44.,distance(p,eye)));}',
				lit: 'vec3(1.02, .70, .50)',
				shaded: 'vec3(.170, .098, .185)'
			},
			uniforms
		),
		opened: Effect.all(
			[
				Effect.map(
					showTiles(SHEETS.length, (tile, texture) => {
						for (const sheet of Array.fromOption(Array.get(SHEETS, tile))) uniforms[sheet.name].value = texture
					}),
					tiles => {
						MutableRef.set(small, tiles)
					}
				),
				pipe(
					fetchUnpacked(harbourUrl),
					Effect.flatMap(readQuay),
					Effect.flatMap(quay => {
						const bowl = new Mesh(new SphereGeometry(12, 24, 16), sky)
						bowl.frustumCulled = false
						bowl.renderOrder = 9
						const water = new Mesh(new PlaneGeometry(840, 840).rotateX(-Math.PI / 2).translate(0, -2.61, -22), sea)
						water.renderOrder = -18
						return shore.build({
							meshes: [bowl, water, ...buildQuay(quay, SCENERY.parts, pier)],
							solids: {index: quay.solid, position: quay.position}
						})
					})
				)
			],
			{concurrency: 'unbounded', discard: true}
		),
		paint: pier,
		pictures,
		// Every sheet is shown at once and a frame has passed: the tiles are free.
		sharpened: Effect.map(pictures.sharpen(), () => {
			for (const texture of small.current) texture.dispose()
		}),
		sharpness: () => Number.min(devicePixelRatio, 3),
		uniforms
	})
})
