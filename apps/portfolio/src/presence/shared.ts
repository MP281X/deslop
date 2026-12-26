import {Array, Number, Option, Record, Schema, Struct, pipe} from 'effect'

import type {MoveVisitor, Scene} from './contract.ts'
import {Visitors} from './contract.ts'

const CELL = 26

// The moments a bot's lap is drawn from; between two of them the browser glides.
const LAP_STEPS = 480

// Where a mouse, a pen or the one finger on the page sits, as fractions of the viewport the room shares; a pinch's second finger or an empty viewport moves nothing.
export function roomPosition(points: readonly {readonly clientX: number; readonly clientY: number}[], viewport: Size) {
	if (points.length !== 1 || viewport.width <= 0 || viewport.height <= 0) return Option.none()
	return Option.map(Array.head(points), point => ({
		x: Number.clamp(point.clientX / viewport.width, {maximum: 0.999999, minimum: 0}),
		y: Number.clamp(point.clientY / viewport.height, {maximum: 0.999999, minimum: 0})
	}))
}

// Pixel placement of a cursor inside the viewport: keeps the cursor on screen across resizes and hides labels over the 768px reading column.
export function cursorLayout(cursor: {readonly name: string; readonly x: number; readonly y: number}, viewport: Size) {
	const x = cursor.x * viewport.width
	// An 8px glyph plus 28px for the icon and padding.
	const labelWidth = cursor.name.length * 8 + 28
	// The label sits right of the cursor, or left of it near the screen's edge, and hides where it would cover the 768px column.
	const labelFlipped = x + labelWidth > viewport.width - 8
	const start = labelFlipped ? x - labelWidth : x
	const over = start < (viewport.width + 768) / 2 && start + labelWidth > (viewport.width - 768) / 2

	return {
		flipped: over ? x + 16 > viewport.width : labelFlipped,
		over,
		upward: cursor.y * viewport.height > viewport.height - 20,
		x,
		y: cursor.y * viewport.height
	}
}

export type Point = {readonly color: string; readonly id: string; readonly x: number; readonly y: number}
export class Viewport extends Schema.Class<Viewport, {readonly brand: unique symbol}>('portfolio/Viewport')({
	height: Schema.Finite,
	width: Schema.Finite
}) {}
export type Size = typeof Viewport.Encoded

export class Pass extends Schema.Class<Pass, {readonly brand: unique symbol}>('portfolio/Pass')({
	at: Schema.Finite,
	color: Schema.String,
	key: Schema.String,
	x: Schema.Finite,
	y: Schema.Finite
}) {}

function gridPoint(point: Point, size: Size) {
	return {col: Math.floor((point.x * size.width) / CELL), row: Math.floor((point.y * size.height) / CELL)}
}

// Fill gaps between samples without repainting a stationary cell. Separate passes blend naturally in SVG.
export function trailCells(before: Option.Option<Point>, point: Point, size: Size, at: number) {
	const end = gridPoint(point, size)
	const start = Option.match(before, {onNone: () => end, onSome: previous => gridPoint(previous, size)})
	const dx = end.col - start.col
	const dy = end.row - start.row
	const steps = Number.max(Math.abs(dx), Math.abs(dy))
	if (steps === 0 && Option.exists(before, previous => previous.color === point.color)) return []
	const count = Number.max(1, steps)
	return Array.makeBy(count, index => {
		const progress = Number.increment(index) / count
		const x = Number.increment(Number.round(start.col + dx * progress, 0) * CELL)
		const y = Number.increment(Number.round(start.row + dy * progress, 0) * CELL)
		return Pass.make({at, color: point.color, key: `${at}:${point.id}:${index}`, x, y})
	})
}

// Keep only the last second of paint, bounded even when a full room crosses a wide display.
export function appendTrails(
	trails: readonly Pass[],
	previous: readonly Point[],
	next: readonly Point[],
	size: Size,
	at: number
) {
	const byId = Record.fromIterableBy(previous, Struct.get('id'))
	return pipe(
		trails,
		Array.filter(cell => cell.at < at && at - cell.at < 1000),
		Array.appendAll(Array.flatMap(next, point => trailCells(Record.get(byId, point.id), point, size, at))),
		Array.takeRight(1024)
	)
}

// The bots' closed paths: how long a lap takes, and how often it swings across and down. They are only drawn, never in the room.
const BOTS = [
	{across: 2, color: '#879a39', down: 3, millis: 27_000, name: 'Alpha · bot', start: 0},
	{across: 3, color: '#ce5d97', down: 2, millis: 23_000, name: 'Beta · bot', start: Math.PI}
]

// Each bot's whole lap as keyframes: its cursor, when its name shows, and the squares that take turns along its trail, each faded before its next turn.
export function botLaps(size: Size) {
	return Array.map(BOTS, bot => {
		const points = Array.makeBy(Number.increment(LAP_STEPS), step => {
			const turn = (2 * Math.PI * step) / LAP_STEPS
			const x = 0.5 + 0.4 * Math.sin(turn * bot.across + bot.start)
			return {
				color: bot.color,
				id: bot.name,
				name: bot.name,
				x,
				y: 0.5 + 0.4 * Math.cos(turn * bot.down + bot.start / 2)
			}
		})
		const passes = Array.flatMap(points, (point, step) =>
			trailCells(Option.some(points[Number.decrement(step)] ?? point), point, size, (step * bot.millis) / LAP_STEPS)
		)
		// As many squares as the busiest second needs.
		const squares = Array.reduce(passes, 0, (most, pass, index) =>
			pass.at - (passes[index - most]?.at ?? 0) <= 1000 ? Number.increment(most) : most
		)
		const covers = Array.map(points, point => cursorLayout(point, size).over)
		const fade = 1000 / bot.millis
		return {
			...bot,
			cursor: Array.map(points, point => ({
				transform: `translate(${point.x * size.width}px, ${point.y * size.height}px)`
			})),
			// The browser fades between two steps, so the name goes a step before the text.
			named: Array.map(covers, (over, step) => ({
				opacity: Array.contains([covers[Number.decrement(step)], over, covers[Number.increment(step)]], true) ? 0 : 1
			})),
			// The lap's last squares are still fading as the next lap starts, so each has a place of its own.
			trail: Array.makeBy(2 * squares, square =>
				Array.flatMap(passes, (pass, index) => {
					const offset = pass.at / bot.millis
					const isLast = offset + fade > 1
					if ((index % squares) + (isLast ? squares : 0) !== square) return []
					const gone = {offset, opacity: 0, transform: `translate(${pass.x}px, ${pass.y}px)`}
					const inked = {...gone, opacity: 0.22}
					if (!isLast) return [gone, inked, {...gone, offset: offset + fade}]
					const half = {...gone, opacity: 0.22 * (1 - (1 - offset) / fade)}
					return [
						{...half, offset: 0},
						{...gone, offset: Number.decrement(offset + fade)},
						gone,
						inked,
						{...half, offset: 1}
					]
				})
			)
		}
	})
}

export class Drawing extends Schema.Class<Drawing, {readonly brand: unique symbol}>('portfolio/Drawing')({
	trails: Schema.Array(Pass),
	viewport: Viewport,
	visitors: Visitors
}) {}

export function frame(
	room: Option.Option<Scene>,
	local: Option.Option<MoveVisitor>,
	color: string,
	at: number,
	viewport: Viewport
) {
	const visitors = pipe(
		room,
		Option.toArray,
		Array.flatMap(scene => Array.filter(scene.visitors, visitor => visitor.id !== scene.own && visitor.isDrawn))
	)
	return {
		at,
		points: [...visitors, ...Array.map(Option.toArray(local), point => ({color, id: 'own', x: point.x, y: point.y}))],
		viewport,
		visitors
	}
}
