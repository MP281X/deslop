import './base.css'

import {String, Option, type Record} from 'effect'

import type {Html} from 'effect/ui/html'

import airplaneArrivalMask from './symbols/airplane.arrival.png'
import airplaneDepartureMask from './symbols/airplane.departure.png'
import airplaneMask from './symbols/airplane.png'
import antMask from './symbols/ant.svg'
import appMask from './symbols/app.svg'
import arrowClockwiseMask from './symbols/arrow.clockwise.png'
import arrowDownCircleMask from './symbols/arrow.down.circle.svg'
import arrowUpRightMask from './symbols/arrow.up.right.svg'
import boltMask from './symbols/bolt.svg'
import bookClosedFillMask from './symbols/book.closed.fill.svg'
import busMask from './symbols/bus.svg'
import chairMask from './symbols/chair.svg'
import checkmarkMask from './symbols/checkmark.png'
import chevronDownMask from './symbols/chevron.down.png'
import chevronLeftMask from './symbols/chevron.left.png'
import chevronRightMask from './symbols/chevron.right.png'
import dot from './symbols/circle.fill.svg'
import clockMask from './symbols/clock.png'
import cpuMask from './symbols/cpu.png'
import cubeMask from './symbols/cube.svg'
import desktopcomputerMask from './symbols/desktopcomputer.svg'
import docTextMask from './symbols/doc.text.png'
import doorLeftHandOpenMask from './symbols/door.left.hand.open.svg'
import ellipsisMask from './symbols/ellipsis.png'
import exclamationmarkCircleMask from './symbols/exclamationmark.circle.png'
import warning from './symbols/exclamationmark.triangle.svg'
import eyeMask from './symbols/eye.svg'
import globeMask from './symbols/globe.svg'
import infoCircleMask from './symbols/info.circle.svg'
import internaldriveMask from './symbols/internaldrive.svg'
import ipadMask from './symbols/ipad.svg'
import iphoneMask from './symbols/iphone.svg'
import keyMask from './symbols/key.svg'
import laptopcomputerMask from './symbols/laptopcomputer.svg'
import line3HorizontalDecreaseMask from './symbols/line.3.horizontal.decrease.png'
import linkMask from './symbols/link.png'
import listBulletMask from './symbols/list.bullet.svg'
import locationMask from './symbols/location.png'
import lockMask from './symbols/lock.svg'
import magnifyingglassMask from './symbols/magnifyingglass.svg'
import mappinMask from './symbols/mappin.svg'
import memorychipMask from './symbols/memorychip.svg'
import accountMask from './symbols/person.crop.circle.svg'
import photoMask from './symbols/photo.png'
import playMask from './symbols/play.svg'
import plusMask from './symbols/plus.png'
import pointTopleftDownToPointBottomrightCurvepathMask from './symbols/point.topleft.down.to.point.bottomright.curvepath.svg'
import rectangleOnRectangleMask from './symbols/rectangle.on.rectangle.svg'
import rectanglePortraitAndArrowRightMask from './symbols/rectangle.portrait.and.arrow.right.png'
import scrollMask from './symbols/scroll.svg'
import serverRackMask from './symbols/server.rack.svg'
import squareAndArrowUpMask from './symbols/square.and.arrow.up.png'
import squareGrid2x2Mask from './symbols/square.grid.2x2.svg'
import stopMask from './symbols/stop.svg'
import tagMask from './symbols/tag.svg'
import terminalMask from './symbols/terminal.svg'
import ticketMask from './symbols/ticket.png'
import trainSideFrontCarMask from './symbols/train.side.front.car.svg'
import trashMask from './symbols/trash.png'
import waveformMask from './symbols/waveform.path.ecg.svg'
import error from './symbols/xmark.octagon.svg'
import xmarkMask from './symbols/xmark.png'

import type {SymbolName} from '#src/shared/model.ts'

// An MCP view renders on the server. Its host cannot load a mask relative to the server bundle.
export function embedded(svg: string) {
	return String.startsWith(svg, '<') ? `data:image/svg+xml,${encodeURIComponent(svg)}` : svg
}

export const ICON_SIZE = 18

const images = {
	airplane: airplaneMask,
	'airplane.arrival': airplaneArrivalMask,
	'airplane.departure': airplaneDepartureMask,
	ant: embedded(antMask),
	app: embedded(appMask),
	'arrow.clockwise': arrowClockwiseMask,
	'arrow.down.circle': embedded(arrowDownCircleMask),
	'arrow.up.right': embedded(arrowUpRightMask),
	bolt: embedded(boltMask),
	'book.closed.fill': embedded(bookClosedFillMask),
	bus: embedded(busMask),
	chair: embedded(chairMask),
	checkmark: checkmarkMask,
	'chevron.down': chevronDownMask,
	'chevron.left': chevronLeftMask,
	'chevron.right': chevronRightMask,
	'circle.fill': embedded(dot),
	clock: clockMask,
	cpu: cpuMask,
	cube: embedded(cubeMask),
	desktopcomputer: embedded(desktopcomputerMask),
	'doc.text': docTextMask,
	'door.left.hand.open': embedded(doorLeftHandOpenMask),
	ellipsis: ellipsisMask,
	'exclamationmark.circle': exclamationmarkCircleMask,
	'exclamationmark.triangle': embedded(warning),
	eye: embedded(eyeMask),
	globe: embedded(globeMask),
	'info.circle': embedded(infoCircleMask),
	internaldrive: embedded(internaldriveMask),
	ipad: embedded(ipadMask),
	iphone: embedded(iphoneMask),
	key: embedded(keyMask),
	laptopcomputer: embedded(laptopcomputerMask),
	'line.3.horizontal.decrease': line3HorizontalDecreaseMask,
	link: linkMask,
	'list.bullet': embedded(listBulletMask),
	location: locationMask,
	lock: embedded(lockMask),
	magnifyingglass: embedded(magnifyingglassMask),
	mappin: embedded(mappinMask),
	memorychip: embedded(memorychipMask),
	'person.crop.circle': embedded(accountMask),
	photo: photoMask,
	play: embedded(playMask),
	plus: plusMask,
	'point.topleft.down.to.point.bottomright.curvepath': embedded(pointTopleftDownToPointBottomrightCurvepathMask),
	'rectangle.on.rectangle': embedded(rectangleOnRectangleMask),
	'rectangle.portrait.and.arrow.right': rectanglePortraitAndArrowRightMask,
	scroll: embedded(scrollMask),
	'server.rack': embedded(serverRackMask),
	'square.and.arrow.up': squareAndArrowUpMask,
	'square.grid.2x2': embedded(squareGrid2x2Mask),
	stop: embedded(stopMask),
	tag: embedded(tagMask),
	terminal: embedded(terminalMask),
	ticket: ticketMask,
	'train.side.front.car': embedded(trainSideFrontCarMask),
	trash: trashMask,
	'waveform.path.ecg': embedded(waveformMask),
	xmark: xmarkMask,
	'xmark.octagon': embedded(error)
} satisfies Record.ReadonlyRecord<SymbolName, string>

export function Icon<M>(h: Html.H<M>, name: SymbolName, size: number, color = Option.none<string>()) {
	return h.span
		.class('design-icon')
		.attrs({'aria-hidden': 'true'})
		.style({
			color: Option.getOrUndefined(color),
			height: `${size}px`,
			mask: `url("${images[name]}") center / contain no-repeat`,
			width: `${size}px`
		})
}
