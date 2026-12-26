// The garden over the city: terraces, trees and glass in one paint, light and spray over them, and one painted vault.
import {Array, Effect, Number} from 'effect'

import {BackSide, DoubleSide, GLSL3, Mesh, ShaderMaterial, SphereGeometry, Vector3} from 'three'

import bitsUrl from './bits.webp?url'
import courtUrl from './court.webp?url'
import duelUrl from './duel.webp?url'
import gardenUrl from './garden.bin?url'
import greenUrl from './green.webp?url'
import hallUrl from './hall.webp?url'
import lemonUrl from './lemon.webp?url'
import lightUrl from './light.webp?url'
import {ORCHARD_FRAGMENT, ORCHARD_VERTEX} from './orchard.ts'
import redUrl from './red.webp?url'
import {buildTerrace, readTerrace} from './terrace.ts'
import tilesUrl from './tiles.webp?url'
import {VAULT_FRAGMENT, VAULT_VERTEX} from './vault.ts'
import vaultUrl from './vault.webp?url'
import woodUrl from './wood.webp?url'

import type {Stage, Uniforms} from '#stage/drawing.ts'
import {raw} from '#stage/raw.ts'
import {fetchUnpacked} from '#worlds/files.ts'
import {awaited, lightOf, newUniforms} from '#worlds/light.ts'
import {openPictures, vellumSheet} from '#worlds/pictures.ts'
import {Shore, drawShore} from '#worlds/shore.ts'

// No more pixels than this: beyond it a phone cannot keep up.
const MOST_PIXELS = 5.8e6
const TONES = {
	air: `vec4 air(vec3 p, vec3 eye) {
		float d = distance(p, eye), h = smoothstep(-17., -3., p.y), k = 1. - exp(-(max(d - 38., 0.) * .017 + max(d - 10., 0.) * mix(.030, .0010, h))), up = smoothstep(4., 34., p.y - (p.z + 42.) * .16);
		return vec4(mix(vec3(.42, .085, .022), mix(vec3(.050, .034, .088), vec3(.120, .108, .220), up), h), min(k, mix(.86, .80, h)));
	}`,
	lit: 'vec3(1.34,1.13,.91)',
	shaded: 'vec3(.30,.39,.61)'
}

function surface(uniforms: Uniforms, options: {readonly isAir: boolean}) {
	return raw(
		new ShaderMaterial({
			depthWrite: !options.isAir,
			forceSinglePass: true,
			fragmentShader: ORCHARD_FRAGMENT,
			glslVersion: GLSL3,
			name: options.isAir ? 'air' : 'stone',
			side: DoubleSide,
			transparent: options.isAir,
			uniforms,
			vertexShader: ORCHARD_VERTEX
		})
	)
}

export const openGarden = Effect.fn('Garden.openGarden')(function* (stage: Stage) {
	const uniforms = {...newUniforms(new Vector3(-0.56, 0.749, -0.351)), uSkin: awaited(), uVault: awaited()}
	const stone = surface(uniforms, {isAir: false})
	const air = surface(uniforms, {isAir: true})
	const vault = raw(
		new ShaderMaterial({
			depthWrite: false,
			fragmentShader: VAULT_FRAGMENT,
			glslVersion: GLSL3,
			name: 'sky',
			side: BackSide,
			uniforms,
			vertexShader: VAULT_VERTEX
		})
	)
	const shore = new Shore(stage, uniforms, [stone, air, vault], [])
	const pictures = yield* openPictures(
		stage,
		[
			vellumSheet(texture => {
				shore.showVellum(texture)
			}),
			{
				anisotropy: 1,
				height: 1024,
				kind: 'sky',
				show: texture => {
					uniforms.uVault.value = texture
				},
				tiles: [9],
				urls: [vaultUrl],
				width: 1536,
				wrap: 'MIRRORED_REPEAT'
			},
			{
				anisotropy: 8,
				height: 1254,
				kind: 'colour',
				show: texture => {
					uniforms.uSkin.value = texture
				},
				tiles: Array.range(0, 8),
				urls: [woodUrl, redUrl, bitsUrl, lemonUrl, greenUrl, lightUrl, hallUrl, duelUrl, courtUrl],
				width: 1254,
				wrap: 'CLAMP_TO_EDGE'
			}
		],
		{isPressed: false}
	)
	return yield* drawShore(shore, {
		hand: 'garden',
		light: lightOf(TONES, uniforms),
		opened: Effect.all(
			[
				pictures.tint(tilesUrl),
				Effect.flatMap(fetchUnpacked(gardenUrl), file => {
					const terrace = readTerrace(file)
					const sky = new Mesh(new SphereGeometry(12, 40, 22), vault)
					sky.frustumCulled = false
					sky.renderOrder = 10
					return shore.build({
						meshes: [...buildTerrace(terrace, stone, air), sky],
						solids: {index: terrace.solid, position: terrace.position}
					})
				})
			],
			{concurrency: 'unbounded', discard: true}
		),
		paint: stone,
		pictures,
		sharpened: pictures.sharpen(),
		sharpness: (width, height) => Number.min(devicePixelRatio, Math.sqrt(MOST_PIXELS / (width * height))),
		uniforms
	})
})
