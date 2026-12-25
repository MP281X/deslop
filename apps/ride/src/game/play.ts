// The ride on this page: one thumb in, one picture after the other out.
import {Number, Option, Predicate} from 'effect'

import {Camera} from './camera.ts'
import {Pulse} from './pulse.ts'
import type {World} from './world.ts'

import {Easel} from '#looks/easel.ts'
import {Stage} from '#looks/stage.ts'
import type {Figures} from '#rig/figures.ts'
import type {Room} from '#room/client.ts'

export type Page = {readonly body: HTMLElement; readonly canvas: HTMLCanvasElement; readonly thumb: HTMLElement}

// The finger that rides, and where it came down.
type Thumb = {readonly id: number; readonly x: number; readonly y: number}

function inMenu(event: Event) {
	return event.target instanceof Element && Predicate.isNotNull(event.target.closest('#root'))
}

export class Play {
	public readonly camera = new Camera()

	private readonly room: Room
	private readonly page: Page
	private readonly easel: Easel
	private readonly pulse = new Pulse(devicePixelRatio)
	private thumb = Option.none<Thumb>()
	private isResized = true
	private last = 0
	private opened = 0

	public constructor(room: Room, page: Page, clay: Figures) {
		this.room = room
		this.page = page
		this.easel = new Easel(new Stage(page.canvas, clay))
	}

	private press(thumb: Thumb) {
		this.thumb = Option.some(thumb)
		this.room.world.press()
	}

	private lift() {
		this.thumb = Option.none()
		this.room.world.lift()
	}

	// Anywhere on the screen, by the first finger or the space bar. The menu's own buttons stay the menu's.
	public listen() {
		addEventListener('resize', () => {
			this.isResized = true
		})
		addEventListener('pointerdown', event => {
			if (inMenu(event) || (Option.isSome(this.thumb) && !event.isPrimary)) return
			this.press({id: event.pointerId, x: event.clientX, y: event.clientY})
		})
		addEventListener('pointermove', event => {
			Option.map(this.thumb, thumb => {
				if (thumb.id === event.pointerId) this.room.world.slide(event.clientX - thumb.x, event.clientY - thumb.y)
			})
		})
		for (const name of ['pointerup', 'pointercancel'] as const) {
			addEventListener(name, event => {
				if (Option.exists(this.thumb, thumb => thumb.id === event.pointerId)) this.lift()
			})
		}
		addEventListener('blur', () => {
			this.lift()
		})
		addEventListener('keydown', event => {
			if (event.code === 'Space' && !event.repeat && !inMenu(event)) this.press({id: 0, x: 0, y: 0})
		})
		addEventListener('keyup', event => {
			if (event.code === 'Space') this.lift()
		})
		document.addEventListener('visibilitychange', () => {
			if (document.hidden) this.lift()
		})
		// A held thumb on iPhone would otherwise scroll, zoom or open a menu.
		for (const name of ['contextmenu', 'dblclick', 'touchmove'] as const) {
			addEventListener(
				name,
				event => {
					if (!inMenu(event)) event.preventDefault()
				},
				{passive: false}
			)
		}
	}

	// A new size is taken just before the next picture, so nothing flashes.
	private resize() {
		this.isResized = false
		const width = Number.round(innerWidth * this.pulse.scale, 0)
		const height = Number.round(innerHeight * this.pulse.scale, 0)
		if (this.page.canvas.width !== width) this.page.canvas.width = width
		if (this.page.canvas.height !== height) this.page.canvas.height = height
		this.camera.resize(width, height, innerWidth / innerHeight)
	}

	// The picture of this moment. Says whether there is one yet.
	public draw(dt: number) {
		if (this.isResized) this.resize()
		this.camera.step(this.room.world, dt)
		this.room.world.show(this.camera.eye, this.camera.origin, dt)
		return this.easel.draw(this.room.world, this.camera)
	}

	// `wall` are seconds of the clock on the wall.
	private step(wall: number) {
		const world: World = this.room.world
		world.step(wall)
		if (this.draw(world.stop > 0 ? 0 : wall * Number.max(world.slow, 0.3)) && this.opened === 0) {
			this.opened = performance.now()
			this.page.body.classList.add('on')
		}
		this.page.body.classList.toggle('demo', world.isDemo)
		if (world.isDemo) this.page.thumb.classList.toggle('down', world.mine.rider.hold)
	}

	// `now` is when this frame began.
	private readonly frame = (now: number) => {
		requestAnimationFrame(this.frame)
		const wall = now - this.last
		const began = performance.now()
		const people = this.room.world.people()
		this.last = now
		this.step(Number.clamp(wall / 1000, {maximum: 0.05, minimum: 0}))
		Option.map(this.pulse.beat(wall, performance.now() - began, people, Number.round(this.opened, 0)), feeling => {
			this.isResized = true
			this.room.feel(feeling)
		})
	}

	public start() {
		requestAnimationFrame(now => {
			this.last = now
			this.frame(now)
		})
	}
}
