import {Array, pipe, Number, Predicate, String, Option} from 'effect'

// The page hosts do not grant browsers canvas access. Only these published
// page identifiers can be read through the member route.
export function scanPath(source: string) {
	return pipe(
		source,
		String.replace(/^https:\/\/mangaberri\.com\/media\/source\/page\/(?<page>\d+)$/u, '/api/scans/manga/$1'),
		String.replace(/^https:\/\/opm-images\.anwinsharon\.com\/image\?id=(?<page>[\w-]+)$/u, '/api/scans/comic/$1'),
		String.replace(/^https:\/\/files\.catbox\.moe\/(?<page>[\w-]+\.(?:png|webp|jpe?g))$/u, '/api/scans/file/$1')
	)
}

export function scanAddress(provider: string, id: string) {
	const other =
		provider === 'comic' ? `https://opm-images.anwinsharon.com/image?id=${id}` : `https://files.catbox.moe/${id}`
	const source = provider === 'manga' ? `https://mangaberri.com/media/source/page/${id}` : other
	return scanPath(source) === `/api/scans/${provider}/${id}` ? Option.some(source) : Option.none()
}

// Only remove uninterrupted paper and a thin full-length printer's rule.
// A mark anywhere on the edge stops the cut. Leave spreads and broad fields
// of white alone. All four edges are measured on the unmodified scan.
export function scanBounds(width: number, height: number, rgba: Uint8ClampedArray) {
	if (width >= height || width <= 16) return {height, left: 0, top: 0, width}
	function margin(start: number, step: number, stride: number, length: number) {
		const depth = stride === 1 ? height : width
		const pixels = Array.range(0, Number.decrement(length))
		function line(at: number, low: number, high: number) {
			function inRange(color: unknown) {
				return Predicate.isNumber(color) && color >= low && color <= high
			}
			return Array.every(pixels, p => {
				const i = 4 * (start + at * step + p * stride)
				return inRange(rgba[i]) && inRange(rgba[Number.increment(i)]) && inRange(rgba[i + 2]) && rgba[i + 3] === 255
			})
		}
		const cap = Math.ceil(depth / 9)
		const paper = Array.takeWhile(Array.range(0, Number.decrement(cap)), i => line(i, 225, 255)).length
		if (paper === cap) return 0
		// A faint compression fringe must follow a continuous rule over a
		// substantial distance. An isolated mark beside a rule belongs to the scan.
		const startRule =
			paper > 0 &&
			line(paper, 160, 255) &&
			line(Number.increment(paper), 0, 110) &&
			Array.countBy(pixels, p => (rgba[4 * (start + paper * step + p * stride)] ?? 255) < 225) >= length / 20
				? Number.increment(paper)
				: paper
		const limit = Number.max(2, Math.ceil(depth / 300))
		const end = startRule + Array.takeWhile(Array.range(startRule, startRule + limit), i => line(i, 0, 110)).length
		return end > startRule && end - startRule <= limit ? end : paper
	}
	const left = margin(0, 1, width, height)
	const right = margin(Number.decrement(width), -1, width, height)
	const top = margin(0, width, 1, width)
	const bottom = margin(Number.decrement(height) * width, -width, 1, width)
	return {height: height - top - bottom, left, top, width: width - left - right}
}
