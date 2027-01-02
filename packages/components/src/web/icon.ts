import './icon.css'

import {Record, Schema, String} from 'effect'

import airplaneLandingSvg from '@phosphor-icons/core/regular/airplane-landing.svg'
import airplaneSvg from '@phosphor-icons/core/regular/airplane.svg'
import appWindowSvg from '@phosphor-icons/core/regular/app-window.svg'
import arrowClockwiseSvg from '@phosphor-icons/core/regular/arrow-clockwise.svg'
import arrowUpRightSvg from '@phosphor-icons/core/regular/arrow-up-right.svg'
import bookSvg from '@phosphor-icons/core/regular/book.svg'
import busSvg from '@phosphor-icons/core/regular/bus.svg'
import caretDownSvg from '@phosphor-icons/core/regular/caret-down.svg'
import caretLeftSvg from '@phosphor-icons/core/regular/caret-left.svg'
import caretRightSvg from '@phosphor-icons/core/regular/caret-right.svg'
import caretUpSvg from '@phosphor-icons/core/regular/caret-up.svg'
import checkCircleSvg from '@phosphor-icons/core/regular/check-circle.svg'
import checkSvg from '@phosphor-icons/core/regular/check.svg'
import clockCounterClockwiseSvg from '@phosphor-icons/core/regular/clock-counter-clockwise.svg'
import clockSvg from '@phosphor-icons/core/regular/clock.svg'
import codeSvg from '@phosphor-icons/core/regular/code.svg'
import cpuSvg from '@phosphor-icons/core/regular/cpu.svg'
import cubeSvg from '@phosphor-icons/core/regular/cube.svg'
import cursorSvg from '@phosphor-icons/core/regular/cursor.svg'
import desktopSvg from '@phosphor-icons/core/regular/desktop.svg'
import deviceMobileSvg from '@phosphor-icons/core/regular/device-mobile.svg'
import dotsThreeSvg from '@phosphor-icons/core/regular/dots-three.svg'
import envelopeSvg from '@phosphor-icons/core/regular/envelope.svg'
import exportSvg from '@phosphor-icons/core/regular/export.svg'
import eyeSvg from '@phosphor-icons/core/regular/eye.svg'
import fileTextSvg from '@phosphor-icons/core/regular/file-text.svg'
import filmSlateSvg from '@phosphor-icons/core/regular/film-slate.svg'
import folderSimpleDashedSvg from '@phosphor-icons/core/regular/folder-simple-dashed.svg'
import forkKnifeSvg from '@phosphor-icons/core/regular/fork-knife.svg'
import gameControllerSvg from '@phosphor-icons/core/regular/game-controller.svg'
import githubLogoSvg from '@phosphor-icons/core/regular/github-logo.svg'
import globeSvg from '@phosphor-icons/core/regular/globe.svg'
import hardDriveSvg from '@phosphor-icons/core/regular/hard-drive.svg'
import hardDrivesSvg from '@phosphor-icons/core/regular/hard-drives.svg'
import heartSvg from '@phosphor-icons/core/regular/heart.svg'
import houseSvg from '@phosphor-icons/core/regular/house.svg'
import imageBrokenSvg from '@phosphor-icons/core/regular/image-broken.svg'
import imageSvg from '@phosphor-icons/core/regular/image.svg'
import imagesSvg from '@phosphor-icons/core/regular/images.svg'
import keySvg from '@phosphor-icons/core/regular/key.svg'
import laptopSvg from '@phosphor-icons/core/regular/laptop.svg'
import leafSvg from '@phosphor-icons/core/regular/leaf.svg'
import linkSvg from '@phosphor-icons/core/regular/link.svg'
import lockSvg from '@phosphor-icons/core/regular/lock.svg'
import magnifyingGlassSvg from '@phosphor-icons/core/regular/magnifying-glass.svg'
import memorySvg from '@phosphor-icons/core/regular/memory.svg'
import moneySvg from '@phosphor-icons/core/regular/money.svg'
import monitorSvg from '@phosphor-icons/core/regular/monitor.svg'
import musicNoteSvg from '@phosphor-icons/core/regular/music-note.svg'
import navigationArrowSvg from '@phosphor-icons/core/regular/navigation-arrow.svg'
import paletteSvg from '@phosphor-icons/core/regular/palette.svg'
import phoneSvg from '@phosphor-icons/core/regular/phone.svg'
import printerSvg from '@phosphor-icons/core/regular/printer.svg'
import robotSvg from '@phosphor-icons/core/regular/robot.svg'
import scrollSvg from '@phosphor-icons/core/regular/scroll.svg'
import signOutSvg from '@phosphor-icons/core/regular/sign-out.svg'
import sparkleSvg from '@phosphor-icons/core/regular/sparkle.svg'
import squaresFourSvg from '@phosphor-icons/core/regular/squares-four.svg'
import stackSvg from '@phosphor-icons/core/regular/stack.svg'
import stopSvg from '@phosphor-icons/core/regular/stop.svg'
import tagSvg from '@phosphor-icons/core/regular/tag.svg'
import ticketSvg from '@phosphor-icons/core/regular/ticket.svg'
import trainSvg from '@phosphor-icons/core/regular/train.svg'
import trashSvg from '@phosphor-icons/core/regular/trash.svg'
import trendUpSvg from '@phosphor-icons/core/regular/trend-up.svg'
import userCircleSvg from '@phosphor-icons/core/regular/user-circle.svg'
import warningSvg from '@phosphor-icons/core/regular/warning.svg'
import wifiSlashSvg from '@phosphor-icons/core/regular/wifi-slash.svg'
import xSvg from '@phosphor-icons/core/regular/x.svg'
import type {Html} from 'effect/ui/html'

import type {SymbolName} from '#src/shared/model.ts'

// A server-rendered view, such as an MCP App, receives the SVG as markup; the browser bundle gives a URL. Either becomes a mask the host can load.
function embedded(svg: string) {
	return String.startsWith(svg, '<') ? `data:image/svg+xml,${encodeURIComponent(svg)}` : svg
}

// The web draws each shared symbol with its Phosphor regular counterpart; the iPhone keeps SF Symbols under the same names.
const images = {
	airplane: airplaneSvg,
	'airplane.arrival': airplaneLandingSvg,
	app: appWindowSvg,
	'arrow.clockwise': arrowClockwiseSvg,
	'arrow.up.right': arrowUpRightSvg,
	banknote: moneySvg,
	'book.closed.fill': bookSvg,
	bus: busSvg,
	'chart.line.uptrend.xyaxis': trendUpSvg,
	checkmark: checkSvg,
	'checkmark.circle': checkCircleSvg,
	'chevron.down': caretDownSvg,
	'chevron.left': caretLeftSvg,
	'chevron.left.forwardslash.chevron.right': codeSvg,
	'chevron.right': caretRightSvg,
	'chevron.up': caretUpSvg,
	clock: clockSvg,
	'clock.arrow.circlepath': clockCounterClockwiseSvg,
	cpu: cpuSvg,
	cube: cubeSvg,
	cursorarrow: cursorSvg,
	desktopcomputer: desktopSvg,
	display: monitorSvg,
	'doc.text': fileTextSvg,
	ellipsis: dotsThreeSvg,
	envelope: envelopeSvg,
	'exclamationmark.triangle': warningSvg,
	eye: eyeSvg,
	film: filmSlateSvg,
	'fork.knife': forkKnifeSvg,
	gamecontroller: gameControllerSvg,
	globe: globeSvg,
	heart: heartSvg,
	house: houseSvg,
	internaldrive: hardDriveSvg,
	iphone: deviceMobileSvg,
	key: keySvg,
	laptopcomputer: laptopSvg,
	leaf: leafSvg,
	link: linkSvg,
	location: navigationArrowSvg,
	lock: lockSvg,
	macwindow: appWindowSvg,
	magnifyingglass: magnifyingGlassSvg,
	memorychip: memorySvg,
	'music.note': musicNoteSvg,
	paintpalette: paletteSvg,
	'person.crop.circle': userCircleSvg,
	phone: phoneSvg,
	photo: imageSvg,
	'photo.on.rectangle.angled': imagesSvg,
	'photo.slash': imageBrokenSvg,
	printer: printerSvg,
	'questionmark.folder': folderSimpleDashedSvg,
	'rectangle.portrait.and.arrow.right': signOutSvg,
	scroll: scrollSvg,
	'server.rack': hardDrivesSvg,
	sparkles: sparkleSvg,
	'square.and.arrow.up': exportSvg,
	'square.grid.2x2': squaresFourSvg,
	'square.stack.3d.up': stackSvg,
	stop: stopSvg,
	tag: tagSvg,
	ticket: ticketSvg,
	'tram.fill': trainSvg,
	trash: trashSvg,
	'wifi.slash': wifiSlashSvg,
	xmark: xSvg
} satisfies Record.ReadonlyRecord<SymbolName, string>

// What no shared symbol names, since SF Symbols has none: a brand's own mark, such as GitHub's, and a robot. The web draws Phosphor's, and the iPhone keeps a generic symbol.
export type LogoName = typeof LogoName.Type
export const LogoName = Schema.Literals(['github', 'robot'])

const logos = {github: githubLogoSvg, robot: robotSvg} satisfies Record.ReadonlyRecord<LogoName, string>

const marks: Record.ReadonlyRecord<SymbolName | LogoName, string> = Record.map({...images, ...logos}, embedded)

// A symbol or a brand's mark in the text's colour at 16 px, 14 px beside small text, or another size a primitive gives it.
export function Icon<M>(h: Html.H<M>, name: SymbolName | LogoName, size = 16) {
	return h.span
		.class('ui-icon')
		.attrs({'aria-hidden': 'true'})
		.style({'--icon': `url("${marks[name]}")`, '--size': `${size}px`})
}
