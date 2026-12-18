import './system.css'

import {Option, Schema, String, type Record} from 'effect'

import airplaneLandingSvg from '@phosphor-icons/core/regular/airplane-landing.svg'
import airplaneTakeoffSvg from '@phosphor-icons/core/regular/airplane-takeoff.svg'
import airplaneSvg from '@phosphor-icons/core/regular/airplane.svg'
import appWindowSvg from '@phosphor-icons/core/regular/app-window.svg'
import armchairSvg from '@phosphor-icons/core/regular/armchair.svg'
import arrowCircleDownSvg from '@phosphor-icons/core/regular/arrow-circle-down.svg'
import arrowClockwiseSvg from '@phosphor-icons/core/regular/arrow-clockwise.svg'
import arrowUpRightSvg from '@phosphor-icons/core/regular/arrow-up-right.svg'
import bookSvg from '@phosphor-icons/core/regular/book.svg'
import bugSvg from '@phosphor-icons/core/regular/bug.svg'
import busSvg from '@phosphor-icons/core/regular/bus.svg'
import calendarSvg from '@phosphor-icons/core/regular/calendar.svg'
import caretDownSvg from '@phosphor-icons/core/regular/caret-down.svg'
import caretLeftSvg from '@phosphor-icons/core/regular/caret-left.svg'
import caretRightSvg from '@phosphor-icons/core/regular/caret-right.svg'
import caretUpSvg from '@phosphor-icons/core/regular/caret-up.svg'
import checkCircleSvg from '@phosphor-icons/core/regular/check-circle.svg'
import checkSvg from '@phosphor-icons/core/regular/check.svg'
import circleHalfSvg from '@phosphor-icons/core/regular/circle-half.svg'
import clockCounterClockwiseSvg from '@phosphor-icons/core/regular/clock-counter-clockwise.svg'
import clockSvg from '@phosphor-icons/core/regular/clock.svg'
import codeSvg from '@phosphor-icons/core/regular/code.svg'
import copySvg from '@phosphor-icons/core/regular/copy.svg'
import cpuSvg from '@phosphor-icons/core/regular/cpu.svg'
import cubeSvg from '@phosphor-icons/core/regular/cube.svg'
import cursorSvg from '@phosphor-icons/core/regular/cursor.svg'
import desktopSvg from '@phosphor-icons/core/regular/desktop.svg'
import deviceMobileSvg from '@phosphor-icons/core/regular/device-mobile.svg'
import deviceTabletSvg from '@phosphor-icons/core/regular/device-tablet.svg'
import doorOpenSvg from '@phosphor-icons/core/regular/door-open.svg'
import dotSvg from '@phosphor-icons/core/regular/dot.svg'
import dotsThreeSvg from '@phosphor-icons/core/regular/dots-three.svg'
import envelopeSvg from '@phosphor-icons/core/regular/envelope.svg'
import exportSvg from '@phosphor-icons/core/regular/export.svg'
import eyeSvg from '@phosphor-icons/core/regular/eye.svg'
import fileTextSvg from '@phosphor-icons/core/regular/file-text.svg'
import folderSimpleDashedSvg from '@phosphor-icons/core/regular/folder-simple-dashed.svg'
import funnelSimpleSvg from '@phosphor-icons/core/regular/funnel-simple.svg'
import githubLogoSvg from '@phosphor-icons/core/regular/github-logo.svg'
import globeSvg from '@phosphor-icons/core/regular/globe.svg'
import hardDriveSvg from '@phosphor-icons/core/regular/hard-drive.svg'
import hardDrivesSvg from '@phosphor-icons/core/regular/hard-drives.svg'
import hourglassSvg from '@phosphor-icons/core/regular/hourglass.svg'
import imageSvg from '@phosphor-icons/core/regular/image.svg'
import infoSvg from '@phosphor-icons/core/regular/info.svg'
import keySvg from '@phosphor-icons/core/regular/key.svg'
import keyboardSvg from '@phosphor-icons/core/regular/keyboard.svg'
import laptopSvg from '@phosphor-icons/core/regular/laptop.svg'
import lightningSvg from '@phosphor-icons/core/regular/lightning.svg'
import linkSvg from '@phosphor-icons/core/regular/link.svg'
import listBulletsSvg from '@phosphor-icons/core/regular/list-bullets.svg'
import lockSvg from '@phosphor-icons/core/regular/lock.svg'
import magnifyingGlassSvg from '@phosphor-icons/core/regular/magnifying-glass.svg'
import mapPinSvg from '@phosphor-icons/core/regular/map-pin.svg'
import memorySvg from '@phosphor-icons/core/regular/memory.svg'
import monitorSvg from '@phosphor-icons/core/regular/monitor.svg'
import navigationArrowSvg from '@phosphor-icons/core/regular/navigation-arrow.svg'
import pathSvg from '@phosphor-icons/core/regular/path.svg'
import phoneSvg from '@phosphor-icons/core/regular/phone.svg'
import playSvg from '@phosphor-icons/core/regular/play.svg'
import plusSvg from '@phosphor-icons/core/regular/plus.svg'
import printerSvg from '@phosphor-icons/core/regular/printer.svg'
import pulseSvg from '@phosphor-icons/core/regular/pulse.svg'
import scrollSvg from '@phosphor-icons/core/regular/scroll.svg'
import sealCheckSvg from '@phosphor-icons/core/regular/seal-check.svg'
import sidebarSimpleSvg from '@phosphor-icons/core/regular/sidebar-simple.svg'
import signOutSvg from '@phosphor-icons/core/regular/sign-out.svg'
import sparkleSvg from '@phosphor-icons/core/regular/sparkle.svg'
import squaresFourSvg from '@phosphor-icons/core/regular/squares-four.svg'
import stackSvg from '@phosphor-icons/core/regular/stack.svg'
import stopSvg from '@phosphor-icons/core/regular/stop.svg'
import tagSvg from '@phosphor-icons/core/regular/tag.svg'
import terminalWindowSvg from '@phosphor-icons/core/regular/terminal-window.svg'
import ticketSvg from '@phosphor-icons/core/regular/ticket.svg'
import trainSvg from '@phosphor-icons/core/regular/train.svg'
import trashSvg from '@phosphor-icons/core/regular/trash.svg'
import userCircleSvg from '@phosphor-icons/core/regular/user-circle.svg'
import userMinusSvg from '@phosphor-icons/core/regular/user-minus.svg'
import warningCircleSvg from '@phosphor-icons/core/regular/warning-circle.svg'
import warningSvg from '@phosphor-icons/core/regular/warning.svg'
import wifiSlashSvg from '@phosphor-icons/core/regular/wifi-slash.svg'
import xCircleSvg from '@phosphor-icons/core/regular/x-circle.svg'
import xSvg from '@phosphor-icons/core/regular/x.svg'
import type {Html} from 'effect/ui/html'

import type {SymbolName} from '#src/shared/model.ts'

// A server-rendered view, such as an MCP App, receives the SVG as markup; the browser bundle gives a URL. Either becomes a mask the host can load.
function embedded(svg: string) {
	return String.startsWith(svg, '<') ? `data:image/svg+xml,${encodeURIComponent(svg)}` : svg
}

// The web draws each shared symbol with its Phosphor regular counterpart; the iPhone keeps SF Symbols under the same names.
const images = {
	airplane: embedded(airplaneSvg),
	'airplane.arrival': embedded(airplaneLandingSvg),
	'airplane.departure': embedded(airplaneTakeoffSvg),
	ant: embedded(bugSvg),
	app: embedded(appWindowSvg),
	'arrow.clockwise': embedded(arrowClockwiseSvg),
	'arrow.down.circle': embedded(arrowCircleDownSvg),
	'arrow.up.right': embedded(arrowUpRightSvg),
	bolt: embedded(lightningSvg),
	'book.closed.fill': embedded(bookSvg),
	bus: embedded(busSvg),
	calendar: embedded(calendarSvg),
	chair: embedded(armchairSvg),
	checkmark: embedded(checkSvg),
	'checkmark.circle': embedded(checkCircleSvg),
	'checkmark.seal': embedded(sealCheckSvg),
	'chevron.down': embedded(caretDownSvg),
	'chevron.left': embedded(caretLeftSvg),
	'chevron.left.forwardslash.chevron.right': embedded(codeSvg),
	'chevron.right': embedded(caretRightSvg),
	'chevron.up': embedded(caretUpSvg),
	'circle.fill': embedded(dotSvg),
	'circle.lefthalf.filled': embedded(circleHalfSvg),
	clock: embedded(clockSvg),
	'clock.arrow.circlepath': embedded(clockCounterClockwiseSvg),
	cpu: embedded(cpuSvg),
	cube: embedded(cubeSvg),
	cursorarrow: embedded(cursorSvg),
	desktopcomputer: embedded(desktopSvg),
	display: embedded(monitorSvg),
	'doc.text': embedded(fileTextSvg),
	'door.left.hand.open': embedded(doorOpenSvg),
	ellipsis: embedded(dotsThreeSvg),
	envelope: embedded(envelopeSvg),
	'exclamationmark.circle': embedded(warningCircleSvg),
	'exclamationmark.triangle': embedded(warningSvg),
	eye: embedded(eyeSvg),
	globe: embedded(globeSvg),
	hourglass: embedded(hourglassSvg),
	'info.circle': embedded(infoSvg),
	internaldrive: embedded(hardDriveSvg),
	ipad: embedded(deviceTabletSvg),
	iphone: embedded(deviceMobileSvg),
	key: embedded(keySvg),
	keyboard: embedded(keyboardSvg),
	laptopcomputer: embedded(laptopSvg),
	'line.3.horizontal.decrease': embedded(funnelSimpleSvg),
	link: embedded(linkSvg),
	'list.bullet': embedded(listBulletsSvg),
	location: embedded(navigationArrowSvg),
	lock: embedded(lockSvg),
	magnifyingglass: embedded(magnifyingGlassSvg),
	mappin: embedded(mapPinSvg),
	memorychip: embedded(memorySvg),
	'person.badge.minus': embedded(userMinusSvg),
	'person.crop.circle': embedded(userCircleSvg),
	phone: embedded(phoneSvg),
	photo: embedded(imageSvg),
	play: embedded(playSvg),
	plus: embedded(plusSvg),
	'point.topleft.down.to.point.bottomright.curvepath': embedded(pathSvg),
	printer: embedded(printerSvg),
	'questionmark.folder': embedded(folderSimpleDashedSvg),
	'rectangle.on.rectangle': embedded(copySvg),
	'rectangle.portrait.and.arrow.right': embedded(signOutSvg),
	scroll: embedded(scrollSvg),
	'server.rack': embedded(hardDrivesSvg),
	'sidebar.left': embedded(sidebarSimpleSvg),
	sparkles: embedded(sparkleSvg),
	'square.and.arrow.up': embedded(exportSvg),
	'square.grid.2x2': embedded(squaresFourSvg),
	'square.stack.3d.up': embedded(stackSvg),
	stop: embedded(stopSvg),
	tag: embedded(tagSvg),
	terminal: embedded(terminalWindowSvg),
	ticket: embedded(ticketSvg),
	'train.side.front.car': embedded(trainSvg),
	trash: embedded(trashSvg),
	'waveform.path.ecg': embedded(pulseSvg),
	'wifi.slash': embedded(wifiSlashSvg),
	xmark: embedded(xSvg),
	'xmark.circle': embedded(xCircleSvg),
	'xmark.octagon': embedded(xCircleSvg)
} satisfies Record.ReadonlyRecord<SymbolName, string>

// A brand's own mark, such as GitHub's, which no shared symbol names: the web draws Phosphor's logo, and the iPhone, without one in SF Symbols, keeps a generic symbol.
export type LogoName = typeof LogoName.Type
export const LogoName = Schema.Literal('github')

const logos = {github: embedded(githubLogoSvg)} satisfies Record.ReadonlyRecord<LogoName, string>

const marks: Record.ReadonlyRecord<SymbolName | LogoName, string> = {...images, ...logos}

// A symbol or a brand's mark in the text's colour at 16 px, 14 px beside small text, or another size a primitive gives it.
export function Icon<M>(h: Html.H<M>, name: SymbolName | LogoName, size = 16, color = Option.none<string>()) {
	return h.span
		.class('ui-icon')
		.attrs({'aria-hidden': 'true'})
		.style({'--icon': `url("${marks[name]}")`, '--size': `${size}px`, color: Option.getOrUndefined(color)})
}
