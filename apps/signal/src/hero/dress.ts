// What all knights of one world wear alike: the shapes, the recorded moves and the painted sheet, once on the graphics chip however many come.
import {Effect, Number, Option} from 'effect'

import {BufferGeometry, Texture} from 'three'
import type {IUniform} from 'three'

import {castingsOf} from './castings.ts'
import type {Castings} from './castings.ts'
import knightUrl from './knight.bin?url'
import {mantleGeometry} from './mantle.ts'
import motionUrl from './motion.bin?url'
import {Motion} from './row.ts'
import {spiritGeometry} from './spirit.ts'
import veilUrl from './veil.webp?url'

import type {Drawing} from '#stage/drawing.ts'
import {fetchFile, fetchPicture} from '#worlds/files.ts'

type Parts = {readonly castings: Castings; readonly motion: Motion}

export class Dress {
	readonly empty = new BufferGeometry()
	readonly mantle = mantleGeometry()
	readonly spirit = spiritGeometry()
	// oxlint-disable-next-line unicorn/no-null -- three.js knows an absent texture only as null.
	readonly vellum: IUniform = {value: null}
	// The shapes and moves are fetched once; whoever comes second finds them here.
	readonly parts
	private readonly drawing: Drawing
	private held = Option.none<Parts>()
	private isSharp = false
	private users = 0
	private veil = Option.none<Texture>()

	constructor(drawing: Drawing) {
		this.drawing = drawing
		this.parts = Effect.suspend(() =>
			Option.match(this.held, {onNone: () => this.fetchParts(), onSome: parts => Effect.succeed(parts)})
		)
	}

	private fetchParts() {
		return Effect.map(
			Effect.all(
				{castings: fetchFile(knightUrl), motion: fetchFile(motionUrl), veil: this.fetchVeil()},
				{concurrency: 'unbounded'}
			),
			files => {
				const parts = Option.getOrElse(this.held, () => ({
					castings: castingsOf(files.castings),
					motion: new Motion(files.motion)
				}))
				this.held = Option.some(parts)
				return parts
			}
		)
	}

	// The small sheet, for as long as the sharp one is on its way.
	private fetchVeil() {
		return Effect.suspend(() => {
			if (this.sharpen()) return Effect.void
			return Effect.map(fetchPicture(veilUrl), picture => {
				const veil = new Texture(picture)
				veil.flipY = false
				veil.needsUpdate = true
				if (this.isSharp || Option.isSome(this.veil)) return
				this.veil = Option.some(veil)
				this.vellum.value = veil
			})
		})
	}

	sharpen() {
		if (this.isSharp) return true
		for (const sheet of Option.toArray(this.drawing.vellum.value)) {
			this.isSharp = true
			this.vellum.value = sheet
			this.dropVeil()
		}
		return this.isSharp
	}

	private dropVeil() {
		for (const veil of Option.toArray(this.veil)) veil.dispose()
		this.veil = Option.none()
	}

	arrive() {
		this.users = Number.increment(this.users)
	}

	// Says whether that was the last one.
	leave() {
		this.users = Number.decrement(this.users)
		if (this.users > 0) return false
		this.dropVeil()
		this.empty.dispose()
		this.mantle.dispose()
		this.spirit.dispose()
		for (const parts of Option.toArray(this.held)) {
			parts.castings.outline.dispose()
			parts.castings.stone.dispose()
		}
		return true
	}
}

const DRESSES = new WeakMap<Drawing, Dress>()

export function dressFor(drawing: Drawing) {
	const dress = DRESSES.get(drawing) ?? new Dress(drawing)
	DRESSES.set(drawing, dress)
	dress.arrive()
	return dress
}

export function undress(drawing: Drawing, dress: Dress) {
	if (dress.leave()) DRESSES.delete(drawing)
}
