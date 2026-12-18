import {Array, Number, Option} from 'effect'

// Where a mouse, a pen or the one finger on the page sits, as fractions of the viewport the room shares; a pinch's second finger or an empty viewport moves nothing.
export function roomPosition(
	points: readonly {readonly clientX: number; readonly clientY: number}[],
	viewport: {readonly height: number; readonly width: number}
) {
	if (points.length !== 1 || viewport.width <= 0 || viewport.height <= 0) return Option.none()
	return Option.map(Array.head(points), point => ({
		x: Number.clamp(point.clientX / viewport.width, {maximum: 0.999999, minimum: 0}),
		y: Number.clamp(point.clientY / viewport.height, {maximum: 0.999999, minimum: 0})
	}))
}

// Pixel placement of a cursor inside the viewport: keeps the cursor on screen across resizes and hides labels over the 768px reading column.
export function cursorLayout(
	cursor: {readonly github: boolean; readonly name: string; readonly x: number; readonly y: number},
	viewport: {readonly height: number; readonly width: number}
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
