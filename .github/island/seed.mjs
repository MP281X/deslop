// node seed.mjs <scenario> [root] — writes one invented day into the scratch database.
import {DatabaseSync} from 'node:sqlite'
const ROOT = process.argv[3] ?? process.cwd()
const MIN = 60000, t0 = Math.floor(Date.now() / MIN) * MIN
const at = m => t0 + m * MIN
const pl = (city, name, code) => ({city, name, timeZone: 'Europe/Rome', ...(code && {code})})
const UD = pl('Udine', 'Udine'), BO = pl('Bologna', 'Bologna Centrale'), RN = pl('Rimini', 'Rimini'), VE = pl('Venezia', 'Venezia Mestre'), FI = pl('Firenze', 'Firenze Santa Maria Novella'), RC = pl('Roma', 'Roma Termini'), FCO = pl('Roma', 'Roma Fiumicino', 'FCO'), LHR = {...pl('London', 'London Heathrow', 'LHR'), timeZone: 'Europe/London'}, AN = pl('Ancona', 'Ancona Piazza Cavour')
let n = 0
function ride(code, number, from, to, d, a, o = {}) {
	const now = Date.now(), mode = o.mode ?? 'train', old = o.old ? now - o.old * MIN : now
	const live = o.live === null ? null : {state: 'scheduled', checkedAt: old, statusCheckedAt: old, ...(o.live?.departureGate && {gateCheckedAt: old}), ...o.live}
	return {id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, airline: mode === 'flight' ? 'British Airways' : mode === 'bus' ? 'FlixBus' : code === 'Italo' ? 'Italo' : 'Trenitalia', airlineCode: code, number, from: JSON.stringify(from), to: JSON.stringify(to), departs: at(d), arrives: at(a), boardingAt: o.boards === undefined ? null : at(o.boards), live: live && JSON.stringify(live), mode, reservation: JSON.stringify({boardingPass: false, status: 'confirmed', ...(o.coach && {coach: o.coach}), ...(o.seat && {seat: o.seat}), ...(o.conf && {confirmation: o.conf})})}
}
const S = {
	aboard: () => [ride('FR', '90412', UD, BO, -96, 40, {coach: '4', seat: '12A', conf: 'K7Q2XW', live: {state: 'departed', departureActual: at(-96), arrivalEstimated: at(44), arrivalGate: '6'}}), ride('RV', '93921', BO, RN, 65, 138, {live: {departureGate: '3'}}), ride('FlixBus', 'N1840', RN, AN, 250, 340, {mode: 'bus'})],
	waiting: () => [ride('FR', '90412', UD, BO, 42, 178, {coach: '4', seat: '12A', conf: 'K7Q2XW', live: {departureGate: '5'}}), ride('RV', '93921', BO, RN, 199, 272), ride('FR', '90777', RN, UD, 2900, 3100, {coach: '7', seat: '3C'})],
	go: () => [ride('FR', '90412', UD, BO, 12, 178, {coach: '4', seat: '12A', live: {departureGate: '5', previousGate: '2'}}), ride('RV', '93921', BO, RN, 199, 272)],
	late: () => [ride('Italo', '98912', UD, BO, 20, 156, {coach: '4', seat: '12A', live: {departureGate: '5', departureEstimated: at(34), arrivalEstimated: at(170)}}), ride('IC', '90605', BO, RN, 199, 272)],
	change: () => [ride('FR', '90412', UD, BO, -140, -4, {live: {state: 'arrived', departureActual: at(-140), arrivalActual: at(-2), arrivalGate: '6'}}), ride('RV', '93921', BO, RN, 19, 92, {live: {departureGate: '3'}}), ride('FlixBus', 'N1840', RN, AN, 204, 294, {mode: 'bus'})],
	tight: () => [ride('FR', '90412', UD, BO, -96, 30, {coach: '4', seat: '12A', live: {state: 'departed', departureActual: at(-96), arrivalEstimated: at(44), arrivalGate: '16'}}), ride('ICN', '90755', BO, FI, 50, 138, {coach: '11', seat: '61', live: {departureGate: '19'}})],
	missed: () => [ride('FR', '90412', UD, BO, -96, 30, {coach: '4', seat: '12A', live: {state: 'departed', departureActual: at(-96), arrivalEstimated: at(54), arrivalGate: '16'}}), ride('RV', '93921', BO, FI, 50, 138, {live: {departureGate: '19'}})],
	last: () => [ride('FR', '90412', UD, RC, -96, 104, {coach: '4', seat: '12A', live: {state: 'departed', departureActual: at(-96), arrivalGate: '12'}})],
	flight: () => [ride('FR', '90612', FI, FCO, -60, 30, {coach: '4', seat: '12A', live: {state: 'departed', departureActual: at(-60), arrivalGate: '2'}}), ride('BA', '90553', FCO, LHR, 128, 290, {mode: 'flight', boards: 88, seat: '23F', live: {departureGate: 'E38', departureTerminal: '3'}})],
	before: () => [ride('FR', '90412', UD, BO, 4340, 4476, {coach: '4', seat: '12A'}), ride('RV', '93921', BO, RN, 4497, 4570), ride('FR', '90777', RN, UD, 8900, 9100, {coach: '7', seat: '3C'})],
	stale: () => [ride('FR', '90412', UD, BO, 42, 178, {coach: '4', seat: '12A', old: 75, live: {departureGate: '5'}}), ride('RV', '93921', BO, RN, 199, 272)],
	cancelled: () => [ride('FR', '90412', UD, BO, 42, 178, {coach: '4', seat: '12A', live: {state: 'cancelled'}}), ride('RV', '93921', BO, RN, 199, 272)],
	overdue: () => [ride('FR', '90412', UD, BO, -150, -18, {coach: '4', seat: '12A', live: {state: 'departed', departureActual: at(-150), arrivalGate: '6'}}), ride('RV', '93921', BO, RN, 2.5, 75, {live: {departureGate: '11'}})],
	wide: () => [ride('FR', '90412', UD, BO, -96, 30, {coach: '4', seat: '12A', live: {state: 'departed', departureActual: at(-96), arrivalEstimated: at(44), arrivalGate: '12'}}), ride('RV', '93921', BO, FI, 50, 138, {live: {departureGate: '14', departureEstimated: at(75)}})],
	tronco: () => [ride('FR', '90412', UD, BO, -96, 30, {coach: '4', seat: '12A', live: {state: 'departed', departureActual: at(-96), arrivalEstimated: at(44), arrivalGate: '12 Tronco'}}), ride('RV', '93921', BO, FI, 50, 138, {live: {departureGate: '14 Tronco', departureEstimated: at(75)}})],
	empty: () => [ride('FR', '90412', UD, BO, -2900, -2764, {live: {state: 'arrived', arrivalActual: at(-2764)}})]
}

if (process.argv[2]) {
	const db = new DatabaseSync(`${ROOT}/.deslop/trips/data.sqlite`); db.exec('DELETE FROM rides')
	for (const r of S[process.argv[2]]()) db.prepare('INSERT INTO rides (id,airline,airlineCode,number,"from","to",departs,arrives,boardingAt,live,mode,reservation) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(r.id, r.airline, r.airlineCode, r.number, r.from, r.to, r.departs, r.arrives, r.boardingAt, r.live, r.mode, r.reservation)
	db.close()
}
