import {Array, Number, Option, Record, Schema, Struct, pipe} from 'effect'

import type {MoveVisitor, Scene} from './contract.ts'
import {Visitors} from './contract.ts'

const CELL = 26

// The two paths share a clock across browsers. They exist only in the drawing, never in the room.
const BOTS = [
	{color: '#879a39', id: 'alpha', name: 'Alpha · bot', xFreq: 0.47, xPhase: 0, yFreq: 0.71, yPhase: 0},
	{color: '#ce5d97', id: 'beta', name: 'Beta · bot', xFreq: 0.83, xPhase: Math.PI, yFreq: 0.53, yPhase: Math.PI / 2}
] as const

// Where a mouse, a pen or the one finger on the page sits, as fractions of the viewport the room shares; a pinch's second finger or an empty viewport moves nothing.
export function roomPosition(points: readonly {readonly clientX: number; readonly clientY: number}[], viewport: Size) {
	if (points.length !== 1 || viewport.width <= 0 || viewport.height <= 0) return Option.none()
	return Option.map(Array.head(points), point => ({
		x: Number.clamp(point.clientX / viewport.width, {maximum: 0.999999, minimum: 0}),
		y: Number.clamp(point.clientY / viewport.height, {maximum: 0.999999, minimum: 0})
	}))
}

// Pixel placement of a cursor inside the viewport: keeps the cursor on screen across resizes and hides labels over the 768px reading column.
export function cursorLayout(
	cursor: {readonly github: boolean; readonly name: string; readonly x: number; readonly y: number},
	viewport: Size
) {
	const x = Number.clamp(cursor.x * viewport.width, {maximum: Number.max(0, viewport.width), minimum: 0})
	// An 8px glyph plus 28px for the icon and padding.
	const labelWidth = cursor.name.length * 8 + (cursor.github ? 45 : 28)
	// The label sits right of the cursor, or left of it near the screen's edge, and hides where it would cover the 768px column.
	const labelFlipped = x + labelWidth > viewport.width - 8
	const start = labelFlipped ? x - labelWidth : x
	const over = start < (viewport.width + 768) / 2 && start + labelWidth > (viewport.width - 768) / 2

	return {
		flipped: over ? x + 16 > viewport.width : labelFlipped,
		over,
		upward: cursor.y * viewport.height > viewport.height - 20,
		x,
		y: Number.clamp(cursor.y * viewport.height, {maximum: Number.max(0, viewport.height), minimum: 0})
	}
}

class Bot extends Schema.Class<Bot, {readonly brand: unique symbol}>('portfolio/Bot')({
	color: Schema.String,
	github: Schema.Boolean,
	id: Schema.Literals(['alpha', 'beta']),
	name: Schema.String,
	x: Schema.Finite,
	y: Schema.Finite
}) {}

export function botsAt(seconds: number) {
	return Array.map(BOTS, bot =>
		Bot.make({
			color: bot.color,
			github: false,
			id: bot.id,
			name: bot.name,
			x: 0.5 + 0.4 * Math.sin(seconds * bot.xFreq + bot.xPhase),
			y: 0.5 + 0.4 * Math.cos(seconds * bot.yFreq + bot.yPhase)
		})
	)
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

export class Drawing extends Schema.Class<Drawing, {readonly brand: unique symbol}>('portfolio/Drawing')({
	bots: Schema.Array(Bot),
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
		Array.flatMap(scene => Array.filter(scene.visitors, visitor => visitor.id !== scene.own && visitor.onProfile))
	)
	const bots = botsAt(at / 1000)
	return {
		at,
		bots,
		points: [
			...visitors,
			...bots,
			...Array.map(Option.toArray(local), point => ({color, id: 'own', x: point.x, y: point.y}))
		],
		viewport,
		visitors
	}
}
