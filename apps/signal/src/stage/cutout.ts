// Cuts the parts of the opening's figure out of its drawing: an element for each, and how it looks on its way in.
import {Array, Effect, Number, String, Struct, pipe} from 'effect'

import {BANDS, GRIP, PIECES} from './drawing.ts'
import type {Box, Piece} from './drawing.ts'
import type {Part} from './score.ts'

const SVG = 'http://www.w3.org/2000/svg'

export function percent(share: number) {
	return String.concat(`${share * 100}`, '%')
}

export function find(id: string) {
	return Effect.fromNullishOr(document.getElementById(id))
}

// The sheet's middle is the middle of the page, and 2715 of its pixels are the page's height.
export function place(el: HTMLElement, box: Box, height = 1) {
	el.style.setProperty('left', percent(0.5 + (box.x - 1109) / 2715))
	el.style.setProperty('top', percent((0.5 + (box.y - 1666) / 2715) / height))
	el.style.setProperty('width', percent(box.width / 2715))
	el.style.setProperty('height', percent(box.height / 2715 / height))
}

function shape(d: string, fill: string) {
	const path = document.createElementNS(SVG, 'path')
	path.setAttribute('d', d)
	path.setAttribute('fill', fill)
	return path
}

// An element of the figure that holds `shapes`.
function cut(box: Box, shapes: readonly SVGPathElement[]) {
	const el = document.createElement('div')
	el.classList.add('run')
	const svg = document.createElementNS(SVG, 'svg')
	svg.setAttribute('aria-hidden', 'true')
	svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`)
	svg.append(...shapes)
	el.append(svg)
	place(el, box)
	return el
}

// Where a band is cut across: both edges, and how far the light reaches from the first.
type Cut = {readonly edge: string; readonly lit: string; readonly other: string}
// The band between two cuts, and the light on it if it is turned that way.
function fold(from: Cut, to: Cut, light: number) {
	const dark = light < -0.5 ? '#19151c' : '#262024'
	const cloth = shape(`M${from.edge} ${to.edge} ${to.other} ${from.other}Z`, light > 0.4 ? '#3c302c' : dark)
	cloth.setAttribute('stroke', '#19161a')
	cloth.setAttribute('stroke-width', '.8')
	if (light <= -0.08) return [cloth]
	return [cloth, shape(`M${from.edge} ${to.edge} ${to.lit} ${from.lit}Z`, light > 0.72 ? '#916342' : '#5a3b2e')]
}

// Where a piece still is from its place, `u` of the way in.
function flight(piece: Piece, u: number) {
	const t = Number.min(1, u / 0.735)
	const left = (1 - t) * (1 - t) * (1 + 1.6 * t)
	const bow = Math.sin(Math.PI * t)
	return {
		bow,
		left,
		t,
		x: piece.dx * left + Math.sign(piece.dx) * bow * piece.weight,
		y: piece.dy * left + piece.arc * bow * (1 - t * 0.58)
	}
}

// The torn cloth that pulls a piece in, and is gone before it lands.
function tetherPart(piece: Piece) {
	const end =
		piece.id === 'sword' ? GRIP : {x: piece.box.x + piece.box.width / 2, y: piece.box.y + piece.box.height / 2}
	const el = cut({height: 60, width: 200, x: end.x, y: end.y - 30}, [
		shape('M0 30L23 24 52 6 76 9 111 37 148 45 183 23 200 30 157 54 123 52 73 18 54 19 32 31Z', '#211a20'),
		shape('M0 30L27 22 56 5 77 9 49 14 35 25Z M112 37L149 45 185 23 167 43 138 48Z', '#392b28'),
		shape('M28 22L57 5 71 8 52 9Z M138 44L148 45 172 31 152 48Z', '#664833')
	])
	el.style.setProperty('transform-origin', '0 50%')
	return {
		el,
		from: piece.from,
		look: u => {
			const at = flight(piece, u)
			return {
				opacity: pipe(u * 7, Number.min((0.64 - u) * 6), Number.clamp({maximum: 1, minimum: 0})),
				transform: `rotate(${Math.atan2(at.y, at.x)}rad) scale(${Math.hypot(at.x, at.y) / 200},${1 - 0.53 * at.t})`
			}
		},
		passing: true,
		to: piece.to
	} satisfies Part
}

function piecePart(piece: Piece, el: HTMLElement) {
	el.classList.add('run')
	place(el, piece.box)
	if (piece.id === 'sword') {
		el.style.setProperty(
			'transform-origin',
			`${percent((GRIP.x - piece.box.x) / piece.box.width)} ${percent((GRIP.y - piece.box.y) / piece.box.height)}`
		)
	}
	return {
		el,
		from: piece.from,
		look: u => {
			const at = flight(piece, u)
			const landed = Number.max(0, (u - 0.69) / 0.31)
			const bounce = Math.sin(landed * 2.15 * Math.PI) * (1 - landed) ** 2
			const y = at.y + piece.weight * 1.72 * bounce
			const turn = piece.turn * at.left - piece.turn * 0.22 * at.bow - piece.turn * 0.105 * bounce
			return {
				opacity: Number.min(1, u * 3.7),
				transform: `translate3d(${percent(at.x / piece.box.width)},${percent(y / piece.box.height)},0) rotate(${turn}deg)`
			}
		},
		passing: false,
		to: piece.to
	} satisfies Part
}

// Every part of the figure, laid into `scene` over each other.
export const cutFigure = Effect.fn('Cutout.cutFigure')(function* (scene: HTMLElement) {
	const bands = Array.map(BANDS, band => {
		const xs = Array.map(band.path, point => point[0])
		const ys = Array.map(band.path, point => point[1])
		const x = Array.min(xs, Number.Order) - 16
		const y = Array.min(ys, Number.Order) - 16
		const box = {height: Array.max(ys, Number.Order) - y + 16, width: Array.max(xs, Number.Order) - x + 16, x, y}
		const cuts = Array.map(band.path, (point, i) => {
			const before = band.path[Number.decrement(i)] ?? point
			const after = band.path[Number.increment(i)] ?? point
			const u = after[0] - before[0]
			const v = after[1] - before[1]
			const k =
				(0.54 * point[2] * (0.39 + 0.72 * Math.abs(Math.sin(0.56 * i + band.turn)))) / Number.max(1, Math.hypot(u, v))
			function across(side: number) {
				return `${Number.round(point[0] - x + v * k * side, 0)},${Number.round(point[1] - y - u * k * side, 0)}`
			}
			return {edge: across(1), lit: across(0.64), other: across(-1)}
		})
		const el = cut(
			box,
			pipe(
				cuts,
				Array.zip(Array.drop(cuts, 1)),
				Array.flatMap((pair, i) => fold(pair[0], pair[1], Math.sin(Number.increment(i) * 0.94 + band.turn)))
			)
		)
		el.style.setProperty(
			'transform-origin',
			`${percent((band.path[0][0] - x) / box.width)} ${percent((band.path[0][1] - y) / box.height)}`
		)
		return {
			el,
			from: band.from,
			look: u => {
				const lead = Number.min(1, u / 0.8)
				const rolled = 1 - lead ** 2 * (3 - 2 * lead)
				const turn = band.turn * rolled - band.turn * 0.13 * Math.sin(u * Math.PI * 2) * (1 - u)
				return {
					opacity: Number.min(1, u * 3.6),
					transform: `rotate(${turn}deg) scale(${1 - 0.62 * rolled},${1 - 0.82 * rolled})`
				}
			},
			passing: false,
			to: band.to
		} satisfies Part
	})
	const pieces = yield* Effect.forEach(
		PIECES,
		piece => Effect.map(find(`part-${piece.id}`), el => piecePart(piece, el)),
		{concurrency: 1}
	)
	const parts: readonly Part[] = [...bands, ...Array.map(PIECES, tetherPart), ...pieces]
	scene.append(...Array.map(parts, Struct.get('el')))
	return parts
})
