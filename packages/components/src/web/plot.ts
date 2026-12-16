import {Array, Function, Number, Option, pipe} from 'effect'

export function plotPaths(points: readonly Option.Option<number>[], top: number) {
	// Unbroken runs of readings over a viewBox one unit per slot wide and 100 high: a slot not read breaks the line and its fill.
	const readings = Array.map(points, (point, index) =>
		Option.map(point, value => ({index, y: 100 - (Number.clamp(value, {maximum: top, minimum: 0}) / top) * 100}))
	)
	const runs = Array.isReadonlyArrayNonEmpty(readings)
		? pipe(
				readings,
				Array.groupWith((left, right) => Option.isSome(left) === Option.isSome(right)),
				Array.map(group => Array.getSomes(group))
			)
		: []
	const line = pipe(
		runs,
		Array.map(
			Array.match({
				onEmpty: Function.constant(''),
				onNonEmpty: run =>
					`M${pipe(
						run,
						Array.map(point => `${point.index} ${point.y.toFixed(2)}`),
						Array.join('L')
					)}${run.length === 1 ? 'h0' : ''}`
			})
		),
		Array.join('')
	)
	return {
		fill: pipe(
			runs,
			Array.map(
				Array.match({
					onEmpty: Function.constant(''),
					onNonEmpty: run =>
						`M${Array.headNonEmpty(run).index} 100L${pipe(
							run,
							Array.map(point => `${point.index} ${point.y.toFixed(2)}`),
							Array.join('L')
						)}L${Array.lastNonEmpty(run).index} 100Z`
				})
			),
			Array.join('')
		),
		line,
		viewBox: `-0.5 0 ${Number.max(1, points.length)} 100`
	}
}
