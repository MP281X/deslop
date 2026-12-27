// The same running scene drawn by another hand: only the text of its programs changes. Nothing of a style is compiled before
// somebody picks it, and the old one stays on the screen until every program of the new one is ready.
import {Array, MutableHashMap, Number, Predicate, Schema} from 'effect'

import {
	ClampToEdgeWrapping,
	ImageBitmapLoader,
	InstancedMesh,
	LinearFilter,
	Mesh,
	MirroredRepeatWrapping,
	RawShaderMaterial,
	RedFormat,
	Scene,
	ShaderMaterial,
	Texture
} from 'three'
import type {IUniform, Object3D, WebGLRenderer} from 'three'

import {airFragment} from './air.ts'
import {COMIC} from './comic.ts'
import {INK} from './ink.ts'
import sweepUrl from './look-ink.webp?url'
import {overdraw} from './overdraw.ts'
import type {FoundryMaterials} from './scenery.ts'
import {skyFragment} from './sky.ts'
import {stoneFragment} from './stone.ts'
import comicUrl from './style-comic.webp?url'
import foundryUrl from './style-foundry.webp?url'
import inkUrl from './style-ink.webp?url'

import type {Stage, Style} from '#stage/drawing.ts'
import {dotText} from '#stage/raw.ts'

const TEXTS = {comic: COMIC, ink: INK}
// Asks the chip whether it has finished a program, without waiting for it.
const COMPLETION_STATUS = 0x91_b1

type StyleId = typeof StyleId.Type
const StyleId = Schema.Literals(['comic', 'foundry', 'ink'])

export const STYLES: readonly Style[] = [
	{id: 'foundry', picture: foundryUrl},
	{id: 'comic', picture: comicUrl},
	{id: 'ink', picture: inkUrl}
]

function rawMaterials(root: Object3D) {
	const found = {used: Array.empty<{readonly material: ShaderMaterial; readonly mesh: Mesh}>()}
	root.traverse(node => {
		if (!(node instanceof Mesh)) return
		const materials: unknown = node.material
		for (const material of Array.ensure(materials)) {
			if (material instanceof ShaderMaterial && Predicate.hasProperty(material, 'isRawShaderMaterial')) {
				found.used = Array.append(found.used, {material, mesh: node})
			}
		}
	})
	return found.used
}

export class Styles {
	// Every program of a style that has been shown, kept so that it comes back at once.
	private readonly made = MutableHashMap.empty<StyleId, Scene>()
	private now: StyleId = 'foundry'
	private readonly own: FoundryMaterials
	private readonly plain = new WeakMap<ShaderMaterial, string>()
	private readonly stage: Stage
	private readonly uniforms: {readonly uDot: IUniform; readonly uHero: IUniform; readonly uSweep: IUniform}
	private wanted: StyleId = 'foundry'

	constructor(stage: Stage, own: FoundryMaterials, uniforms: Styles['uniforms']) {
		this.stage = stage
		this.own = own
		this.uniforms = uniforms
	}

	want(id: string) {
		if (!Schema.is(StyleId)(id)) return
		this.wanted = id
		if (id === 'ink' && Predicate.isNull(this.uniforms.uSweep.value)) this.loadSweep()
	}

	// Before each picture: changes the hand once every program of the new one is linked.
	advance() {
		const id: StyleId = this.wanted
		if (id === this.now || (id === 'ink' && !(this.uniforms.uSweep.value instanceof Texture))) return
		if (!MutableHashMap.has(this.made, id)) {
			this.prepare(id)
		} else if (this.isLinked()) {
			this.uniforms.uDot.value = Number.max(5, this.stage.renderer.domElement.height / 150)
			this.now = id
			this.dress(this.stage.scene)
		}
	}

	// Somebody who has just come is drawn like everybody else.
	dress(root: Object3D) {
		for (const used of rawMaterials(root)) {
			const text = this.textOf(used.material, this.now)
			used.material.uniforms = this.withOwn(used.material)
			if (used.material.fragmentShader !== text) {
				used.material.fragmentShader = text
				used.material.needsUpdate = true
			}
		}
	}

	dispose() {
		for (const room of MutableHashMap.values(this.made)) {
			for (const used of rawMaterials(room)) used.material.dispose()
		}
	}

	private isLinked() {
		const renderer: WebGLRenderer = this.stage.renderer
		if (!renderer.extensions.has('KHR_parallel_shader_compile')) return true
		return Array.every(renderer.info.programs ?? [], one => {
			if (!(one.program instanceof WebGLProgram)) return true
			return renderer.getContext().getProgramParameter(one.program, COMPLETION_STATUS) === true
		})
	}

	private loadSweep() {
		this.uniforms.uSweep.value = undefined
		new ImageBitmapLoader()
			.setOptions({colorSpaceConversion: 'none', premultiplyAlpha: 'none'})
			.load(sweepUrl, picture => {
				const texture = new Texture(picture)
				texture.flipY = false
				texture.format = RedFormat
				texture.generateMipmaps = false
				texture.minFilter = LinearFilter
				texture.wrapS = MirroredRepeatWrapping
				texture.wrapT = ClampToEdgeWrapping
				texture.needsUpdate = true
				this.stage.renderer.initTexture(texture)
				this.uniforms.uSweep.value = texture
			})
	}

	// Sends every program of a style off to be linked, each worn by a copy of whatever wears it now.
	private prepare(id: StyleId) {
		const room = new Scene()
		const used = Array.dedupeWith(
			rawMaterials(this.stage.scene),
			(one, other) =>
				one.material.vertexShader === other.material.vertexShader &&
				this.plainOf(one.material) === this.plainOf(other.material)
		)
		for (const one of used) {
			const material = new RawShaderMaterial({
				blending: one.material.blending,
				fragmentShader: this.textOf(one.material, id),
				glslVersion: one.material.glslVersion,
				side: one.material.side,
				transparent: one.material.transparent,
				uniforms: this.withOwn(one.material),
				vertexShader: one.material.vertexShader
			})
			const mesh =
				one.mesh instanceof InstancedMesh
					? new InstancedMesh(one.mesh.geometry, material, 1)
					: new Mesh(one.mesh.geometry, material)
			mesh.frustumCulled = false
			room.add(mesh)
		}
		this.stage.renderer.compile(room, this.stage.camera)
		MutableHashMap.set(this.made, id, room)
	}

	// What a style reads besides the material's own.
	private withOwn(material: ShaderMaterial) {
		return {uDot: this.uniforms.uDot, uHero: this.uniforms.uHero, uSweep: this.uniforms.uSweep, ...material.uniforms}
	}

	private plainOf(material: ShaderMaterial) {
		return this.plain.get(material) ?? material.fragmentShader
	}

	private textOf(material: ShaderMaterial, id: StyleId) {
		const plain = this.plainOf(material)
		this.plain.set(material, plain)
		if (id === 'foundry') return plain
		const texts = TEXTS[id]
		if (material === this.own.stone) return dotText(stoneFragment(texts.stone), {isCasting: false})
		if (material === this.own.sky) return dotText(skyFragment(texts.words, texts.sky), {isCasting: false})
		if (material === this.own.air) return dotText(airFragment(texts.words, texts.air), {isCasting: false})
		return overdraw(plain, texts)
	}
}
