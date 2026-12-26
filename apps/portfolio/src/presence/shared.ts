import {Array, Number, Option, Record, Struct, pipe} from 'effect'

import type {Scene} from './contract.ts'

const CELL = 26

// Where a mouse, a pen or the one finger on the page sits, as fractions of the viewport the room shares; a pinch's second finger or an empty viewport moves nothing.
export function roomPosition(points: readonly {readonly clientX: number; readonly clientY: number}[], viewport: Size) {
	if (points.length !== 1 || viewport.width <= 0 || viewport.height <= 0) return Option.none()
	return Option.map(Array.head(points), point => ({
		x: Number.clamp(point.clientX / viewport.width, {maximum: 0.999999, minimum: 0}),
		y: Number.clamp(point.clientY / viewport.height, {maximum: 0.999999, minimum: 0})
	}))
}

export type Point = {readonly color: string; readonly id: string; readonly x: number; readonly y: number}
export type Size = {readonly height: number; readonly width: number}
export type Pass = {readonly at: number; readonly color: string; readonly x: number; readonly y: number}

function gridPoint(point: Point, size: Size) {
	return {col: Math.floor((point.x * size.width) / CELL), row: Math.floor((point.y * size.height) / CELL)}
}

// Fill gaps between samples without repainting a stationary cell. Separate passes blend naturally.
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
		return {at, color: point.color, x, y}
	})
}

// Keep only the last second of paint, bounded even when a full room crosses a wide display.
export function appendTrails(
	trails: readonly Pass[],
	previous: readonly Point[],
	next: readonly Point[],
	frame: {at: number; size: Size}
) {
	const byId = Record.fromIterableBy(previous, Struct.get('id'))
	return pipe(
		trails,
		Array.filter(cell => frame.at - cell.at < 1000),
		Array.appendAll(Array.flatMap(next, point => trailCells(Record.get(byId, point.id), point, frame.size, frame.at))),
		Array.takeRight(1024)
	)
}

// The bots' closed paths: how long a lap takes, and how often it swings across and down. They are only drawn, never in the room.
const BOTS = [
	{across: 2, color: '#879a39', down: 3, millis: 27_000, name: 'Alpha · bot', start: 0},
	{across: 3, color: '#ce5d97', down: 2, millis: 23_000, name: 'Beta · bot', start: Math.PI}
]

export function movingPoints(room: Option.Option<Scene>, now: number): readonly Point[] {
	return [
		...Array.map(BOTS, bot => {
			const turn = (2 * Math.PI * (now % bot.millis)) / bot.millis
			return {
				color: bot.color,
				id: bot.name,
				x: 0.5 + 0.4 * Math.sin(turn * bot.across + bot.start),
				y: 0.5 + 0.4 * Math.cos(turn * bot.down + bot.start / 2)
			}
		}),
		...Array.flatMap(Option.toArray(room), scene =>
			Array.filter(scene.visitors, visitor => visitor.id !== scene.own && visitor.isDrawn)
		)
	]
}
