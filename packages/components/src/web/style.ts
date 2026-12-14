import './base.css'

import {String, type Record} from 'effect'

import type {Html} from 'effect/ui/html'

import warning from './symbols/exclamationmark.triangle.svg'
import error from './symbols/xmark.octagon.svg'

import type {SymbolName} from '#src/shared/model.ts'

// An MCP view renders on the server. Its host cannot load a mask relative to the server bundle.
function embedded(svg: string) {
	return String.startsWith(svg, '<') ? `data:image/svg+xml,${encodeURIComponent(svg)}` : svg
}

export const ICON_SIZE = 18

const images = {
	airplane: new URL('./symbols/airplane.png', import.meta.url).href,
	'airplane.arrival': new URL('./symbols/airplane.arrival.png', import.meta.url).href,
	'airplane.departure': new URL('./symbols/airplane.departure.png', import.meta.url).href,
	ant: new URL('./symbols/ant.svg', import.meta.url).href,
	app: new URL('./symbols/app.svg', import.meta.url).href,
	'arrow.clockwise': new URL('./symbols/arrow.clockwise.png', import.meta.url).href,
	'arrow.up.right': new URL('./symbols/arrow.up.right.svg', import.meta.url).href,
	bolt: new URL('./symbols/bolt.svg', import.meta.url).href,
	'book.closed.fill': new URL('./symbols/book.closed.fill.svg', import.meta.url).href,
	bus: new URL('./symbols/bus.svg', import.meta.url).href,
	chair: new URL('./symbols/chair.svg', import.meta.url).href,
	checkmark: new URL('./symbols/checkmark.png', import.meta.url).href,
	'chevron.down': new URL('./symbols/chevron.down.png', import.meta.url).href,
	'chevron.left': new URL('./symbols/chevron.left.png', import.meta.url).href,
	'chevron.right': new URL('./symbols/chevron.right.png', import.meta.url).href,
	clock: new URL('./symbols/clock.png', import.meta.url).href,
	cpu: new URL('./symbols/cpu.png', import.meta.url).href,
	cube: new URL('./symbols/cube.svg', import.meta.url).href,
	desktopcomputer: new URL('./symbols/desktopcomputer.svg', import.meta.url).href,
	'doc.text': new URL('./symbols/doc.text.png', import.meta.url).href,
	'door.left.hand.open': new URL('./symbols/door.left.hand.open.svg', import.meta.url).href,
	ellipsis: new URL('./symbols/ellipsis.png', import.meta.url).href,
	'exclamationmark.circle': new URL('./symbols/exclamationmark.circle.png', import.meta.url).href,
	'exclamationmark.triangle': embedded(warning),
	globe: new URL('./symbols/globe.svg', import.meta.url).href,
	'info.circle': new URL('./symbols/info.circle.svg', import.meta.url).href,
	internaldrive: new URL('./symbols/internaldrive.svg', import.meta.url).href,
	ipad: new URL('./symbols/ipad.svg', import.meta.url).href,
	iphone: new URL('./symbols/iphone.svg', import.meta.url).href,
	key: new URL('./symbols/key.svg', import.meta.url).href,
	laptopcomputer: new URL('./symbols/laptopcomputer.svg', import.meta.url).href,
	'line.3.horizontal.decrease': new URL('./symbols/line.3.horizontal.decrease.png', import.meta.url).href,
	link: new URL('./symbols/link.png', import.meta.url).href,
	'list.bullet': new URL('./symbols/list.bullet.svg', import.meta.url).href,
	location: new URL('./symbols/location.png', import.meta.url).href,
	lock: new URL('./symbols/lock.svg', import.meta.url).href,
	magnifyingglass: new URL('./symbols/magnifyingglass.svg', import.meta.url).href,
	mappin: new URL('./symbols/mappin.svg', import.meta.url).href,
	memorychip: new URL('./symbols/memorychip.svg', import.meta.url).href,
	photo: new URL('./symbols/photo.png', import.meta.url).href,
	play: new URL('./symbols/play.svg', import.meta.url).href,
	plus: new URL('./symbols/plus.png', import.meta.url).href,
	'point.topleft.down.to.point.bottomright.curvepath': new URL(
		'./symbols/point.topleft.down.to.point.bottomright.curvepath.svg',
		import.meta.url
	).href,
	'rectangle.on.rectangle': new URL('./symbols/rectangle.on.rectangle.svg', import.meta.url).href,
	'rectangle.portrait.and.arrow.right': new URL('./symbols/rectangle.portrait.and.arrow.right.png', import.meta.url)
		.href,
	'server.rack': new URL('./symbols/server.rack.svg', import.meta.url).href,
	'square.and.arrow.up': new URL('./symbols/square.and.arrow.up.png', import.meta.url).href,
	'square.grid.2x2': new URL('./symbols/square.grid.2x2.svg', import.meta.url).href,
	stop: new URL('./symbols/stop.svg', import.meta.url).href,
	terminal: new URL('./symbols/terminal.svg', import.meta.url).href,
	ticket: new URL('./symbols/ticket.png', import.meta.url).href,
	'train.side.front.car': new URL('./symbols/train.side.front.car.svg', import.meta.url).href,
	trash: new URL('./symbols/trash.png', import.meta.url).href,
	xmark: new URL('./symbols/xmark.png', import.meta.url).href,
	'xmark.octagon': embedded(error)
} satisfies Record.ReadonlyRecord<SymbolName, string>

export function Icon<M>(h: Html.H<M>, name: SymbolName, size: number) {
	return h.span
		.attrs({'aria-hidden': 'true'})
		.style({
			backgroundColor: 'currentColor',
			display: 'inline-block',
			flexShrink: '0',
			height: `${size}px`,
			mask: `url("${images[name]}") center / contain no-repeat`,
			width: `${size}px`
		})
}
