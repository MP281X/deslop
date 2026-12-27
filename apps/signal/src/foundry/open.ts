import {Effect, Number, Predicate} from 'effect'

import {DataTexture, LinearFilter, Vector3} from 'three'

import {bridge, furnace} from './bridge.ts'
import {cels} from './cels.ts'
import sceneUrl from './ironworks.bin?url'
import probeUrl from './irradiance.webp?url'
import {AIR} from './light.ts'
import {valley} from './view.ts'

import {Causeway} from '#places/foundry.ts'
import type {Body} from '#rules/body.ts'
import type {Drawing, Stage} from '#stage/drawing.ts'
import {fetchPicture, fetchUnpacked} from '#worlds/files.ts'
import {lightOf, newUniforms} from '#worlds/light.ts'
import {openPictures, vellumSheet} from '#worlds/pictures.ts'
import {Shore, drawShore} from '#worlds/shore.ts'

// The same broad shafts on the road, knights and ink.
export const openFoundry = Effect.fn('Foundry.openFoundry')(function* (stage: Stage) {
	const uniforms = newUniforms(new Vector3(-0.72, 0.56, -0.41).normalize())
	const [file, image] = yield* Effect.all([fetchUnpacked(sceneUrl), fetchPicture(probeUrl)], {concurrency: 'unbounded'})
	const canvas = document.createElement('canvas')
	canvas.width = 128
	canvas.height = 512
	const pen = canvas.getContext('2d')
	if (Predicate.isNull(pen) || !(stage.place.ground instanceof Causeway)) {
		return yield* Effect.die('Missing foundry ground or light field')
	}
	pen.drawImage(image, 0, 0)
	const bytes = new Uint8Array(pen.getImageData(0, 0, 128, 512).data)
	const probe = new DataTexture(bytes, 128, 512)
	probe.magFilter = LinearFilter
	probe.minFilter = LinearFilter
	probe.needsUpdate = true
	uniforms.uProbe.value = probe
	uniforms.uProbeAt.value.set(-14, -80, 1 / 32, 1 / 128)
	const set = bridge(uniforms, file, stage.place.ground)
	const smoke = cels(uniforms)
	const fields = valley(stage, stage.place.ground, set.material, smoke.material)
	set.material.addEventListener('dispose', () => {
		probe.dispose()
	})
	const shore = new Shore(stage, uniforms, [set.material, smoke.material, fields.material], [])
	const pictures = yield* openPictures(stage, [vellumSheet(texture => shore.showVellum(texture))], {isPressed: false})
	const light = lightOf({air: AIR, lit: 'vec3(.87,.86,.92)', shaded: 'vec3(.26,.205,.28)'}, uniforms)
	const drawing = yield* drawShore(shore, {
		light: {
			...light,
			prelude: `\n#define BRIDGE\nuniform vec3 uFurnace;\n${light.prelude}`,
			uniforms: {...light.uniforms, uFurnace: {value: furnace}}
		},
		opened: shore.build({meshes: [...set.meshes, smoke], solids: set.solids}),
		paint: set.material,
		pictures,
		sharpened: pictures.sharpen(),
		sharpness: (w, h) => Number.min(devicePixelRatio, Math.sqrt(352_000 / (w * h))),
		uniforms
	})
	return {
		...drawing,
		render: (dt: number, me: Body) => {
			set.show(me.z)
			fields.show(me)
			drawing.render(dt, me)
		}
	} satisfies Drawing
})
