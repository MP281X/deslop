import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, FileSystem, Layer, Record, String} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- a migration's test reads the rows it rewrote.
import {Migrator, SqlClient} from 'effect/sql'

import {layerDataStore} from '@deslop/runtime/server/store'

import {migrations} from './migrations.ts'

const KEPT = '11111111-0d0a-4a5e-9d8f-5b2a1c3d4e5f'
const JOINED = '22222222-0d0a-4a5e-9d8f-5b2a1c3d4e5f'
const OTHER = '33333333-0d0a-4a5e-9d8f-5b2a1c3d4e5f'
const NEXT_DAY = '44444444-0d0a-4a5e-9d8f-5b2a1c3d4e5f'
const BUNDLE = 'xyz.mp281x.trips'
const DEPARTS = DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-23T15:30:00Z'))

const store = Layer.provide(
	Layer.unwrap(
		Effect.gen(function* () {
			return layerDataStore(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())
		})
	),
	NodeServices.layer
)

function migrate(upTo: string) {
	return Migrator.make({})({
		loader: Migrator.fromRecord(Record.filter(migrations, (_, key) => String.localeCompare(key, upTo) < 0)),
		table: 'bookings_migrations'
	})
}

function place(code: string) {
	return `{"code":"${code}","name":"${code}","timeZone":"UTC"}`
}

// The flights and push tables as they stand before travellers: a row per ticket, and push records that name each row as their booking.
const tickets = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	yield* migrate('0005')
	yield* sql`
		INSERT INTO flights (id, status, airline, airlineCode, number, "from", "to", departs, arrives, boardingAt, confirmation, seat)
		VALUES
			(${KEPT}, 'confirmed', 'British Airways', 'BA', '1234', ${place('BGY')}, ${place('STN')}, ${DEPARTS}, ${DEPARTS + 7_200_000}, NULL, 'ONE', '11A'),
			(${JOINED}, 'confirmed', 'British Airways', 'BA', '1234', ${place('BGY')}, ${place('STN')}, ${DEPARTS + 600_000}, ${DEPARTS + 7_200_000}, ${DEPARTS - 1_800_000}, 'TWO', '11B'),
			(${OTHER}, 'cancelled', 'British Airways', 'BA', '553', ${place('FCO')}, ${place('LHR')}, ${DEPARTS}, ${DEPARTS + 9_000_000}, NULL, NULL, NULL),
			(${NEXT_DAY}, 'confirmed', 'British Airways', 'BA', '1234', ${place('BGY')}, ${place('STN')}, ${DEPARTS + 68_400_000}, ${DEPARTS + 75_600_000}, NULL, 'ONE', '11A')
	`
	yield* sql`CREATE TABLE activities (channel TEXT PRIMARY KEY, bookingId TEXT NOT NULL, leg TEXT NOT NULL, bundle TEXT NOT NULL, startedAt INTEGER NOT NULL, endedAt INTEGER, props TEXT NOT NULL, UNIQUE (bookingId, leg, bundle)) STRICT`
	yield* sql`CREATE TABLE sent_alerts (bookingId TEXT NOT NULL, category TEXT NOT NULL, value TEXT, sentAt INTEGER NOT NULL) STRICT`
	yield* sql`CREATE UNIQUE INDEX alert_value ON sent_alerts (bookingId, category, value) WHERE value IS NOT NULL`
	yield* sql`CREATE UNIQUE INDEX alert_once ON sent_alerts (bookingId, category) WHERE value IS NULL`
	yield* sql`CREATE TABLE deliveries (bookingId TEXT NOT NULL, category TEXT NOT NULL, value TEXT, sentAt INTEGER NOT NULL, token TEXT NOT NULL) STRICT`
	yield* sql`CREATE UNIQUE INDEX delivery_value ON deliveries (bookingId, category, value, token) WHERE value IS NOT NULL`
	yield* sql`CREATE UNIQUE INDEX delivery_once ON deliveries (bookingId, category, token) WHERE value IS NULL`
	yield* sql`CREATE TABLE retirements (channel TEXT PRIMARY KEY, bundle TEXT NOT NULL, props TEXT, retiredAt INTEGER NOT NULL) STRICT, WITHOUT ROWID`
	yield* sql`
		INSERT INTO activities (channel, bookingId, leg, bundle, startedAt, endedAt, props) VALUES
			('kept', ${KEPT}, 'departure', ${BUNDLE}, 1, NULL, '{}'),
			('clash', ${JOINED}, 'departure', ${BUNDLE}, 1, NULL, '{}'),
			('other', ${OTHER}, 'departure', 'xyz.mp281x.trips.dev', 1, NULL, '{}'),
			('ended', ${JOINED}, 'arrival', ${BUNDLE}, 1, 2, '{}')
	`
	yield* sql`
		INSERT INTO sent_alerts (bookingId, category, value, sentAt) VALUES
			(${KEPT}, 'gate', 'A1', 1), (${KEPT}, 'gate', 'B12', 2), (${KEPT}, 'gate', 'C7', 3),
			(${JOINED}, 'gate', 'B12', 4), (${JOINED}, 'delay', '15', 5), (${JOINED}, 'cancelled', NULL, 6), (${KEPT}, 'cancelled', NULL, 7)
	`
	yield* sql`
		INSERT INTO deliveries (bookingId, category, value, sentAt, token) VALUES
			(${KEPT}, 'gate', 'B12', 2, 'device'), (${KEPT}, 'gate', 'C7', 3, 'device'),
			(${JOINED}, 'gate', 'B12', 4, 'device'), (${JOINED}, 'delay', '15', 5, 'device')
	`
})

it.layer(store)(test =>
	test.effect(
		'joins rows of one service into one flight, each row a traveller under its own reservation, moves their push records to it, and retires every running Live Activity',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			yield* tickets
			yield* migrate('9999')
			assert.deepStrictEqual(
				[
					yield* sql`SELECT name FROM pragma_table_info('flights') ORDER BY cid`,
					yield* sql`SELECT id, number, departs, coalesce(boardingAt, 0) AS boardingAt, travellers FROM flights ORDER BY rowid`,
					yield* sql`SELECT channel, bookingId FROM activities ORDER BY channel`,
					yield* sql`SELECT channel, props FROM retirements ORDER BY channel`,
					yield* sql`SELECT bookingId, category, coalesce(value, '') AS value, sentAt FROM sent_alerts ORDER BY sentAt`,
					yield* sql`SELECT bookingId, value, sentAt FROM deliveries ORDER BY sentAt`
				],
				[
					Array.map(
						[
							'id',
							'airline',
							'airlineCode',
							'number',
							'from',
							'to',
							'departs',
							'arrives',
							'boardingAt',
							'live',
							'travellers',
							'mode',
							'deleteAt'
						],
						name => ({name})
					),
					[
						{
							boardingAt: DEPARTS - 1_800_000,
							departs: DEPARTS,
							id: KEPT,
							number: '1234',
							travellers:
								'[{"confirmation":"ONE","seat":"11A","status":"confirmed","boardingPass":true},{"confirmation":"TWO","seat":"11B","status":"confirmed","boardingPass":true}]'
						},
						{
							boardingAt: 0,
							departs: DEPARTS,
							id: OTHER,
							number: '553',
							travellers: '[{"status":"cancelled","boardingPass":false}]'
						},
						// The same number nineteen hours later, on the next day, is another service.
						{
							boardingAt: 0,
							departs: DEPARTS + 68_400_000,
							id: NEXT_DAY,
							number: '1234',
							travellers: '[{"confirmation":"ONE","seat":"11A","status":"confirmed","boardingPass":false}]'
						}
					],
					// A running activity opens a booking link, so it ends and the next round starts one that opens the flight.
					[{bookingId: KEPT, channel: 'ended'}],
					[
						{channel: 'clash', props: '{}'},
						{channel: 'kept', props: '{}'},
						{channel: 'other', props: '{}'}
					],
					// Gate B12 was received after C7, on the joined row, so it stays the latest gate; each record keeps its later time.
					[
						{bookingId: KEPT, category: 'gate', sentAt: 1, value: 'A1'},
						{bookingId: KEPT, category: 'gate', sentAt: 3, value: 'C7'},
						{bookingId: KEPT, category: 'gate', sentAt: 4, value: 'B12'},
						{bookingId: KEPT, category: 'delay', sentAt: 5, value: '15'},
						{bookingId: KEPT, category: 'cancelled', sentAt: 7, value: ''}
					],
					[
						{bookingId: KEPT, sentAt: 3, value: 'C7'},
						{bookingId: KEPT, sentAt: 4, value: 'B12'},
						{bookingId: KEPT, sentAt: 5, value: '15'}
					]
				]
			)
		})
	)
)

it.layer(store)(test =>
	test.effect(
		'keeps one copy of a ticket added twice, linked to every leg either copy was, and joins a train category read with spaces',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			yield* migrate('0011')
			yield* sql`
				INSERT INTO flights (id, airline, airlineCode, number, "from", "to", departs, arrives, travellers, mode) VALUES
					(${KEPT}, 'Trenitalia', 'R V', '4040', ${place('LI')}, ${place('FI')}, ${DEPARTS}, ${DEPARTS + 3_600_000}, '[]', 'train'),
					(${JOINED}, 'British Airways', 'B A', '1234', ${place('BGY')}, ${place('STN')}, ${DEPARTS}, ${DEPARTS + 3_600_000}, '[]', 'flight')
			`
			yield* sql`
				INSERT INTO documents (id, mime, data, addedAt) VALUES
					('first', 'application/pdf', x'0102', 1), ('again', 'application/pdf', x'0102', 2), ('other', 'application/pdf', x'0103', 3)
			`
			yield* sql`
				INSERT INTO flight_documents (flightId, documentId) VALUES
					(${KEPT}, 'first'), (${KEPT}, 'again'), (${JOINED}, 'again'), (${JOINED}, 'other')
			`
			yield* migrate('9999')
			assert.deepStrictEqual(
				[
					yield* sql`SELECT id FROM documents ORDER BY id`,
					yield* sql`SELECT flightId, documentId FROM flight_documents ORDER BY flightId, documentId`,
					yield* sql`SELECT airlineCode FROM flights ORDER BY id`
				],
				[
					[{id: 'first'}, {id: 'other'}],
					[
						{documentId: 'first', flightId: KEPT},
						{documentId: 'first', flightId: JOINED},
						{documentId: 'other', flightId: JOINED}
					],
					// Only a train's category is joined: an airline code is printed as it is.
					[{airlineCode: 'RV'}, {airlineCode: 'B A'}]
				]
			)
		})
	)
)

it.layer(store)(test =>
	test.effect(
		'drops the calls between stations from every train report and leaves every other report as it was',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			yield* migrate('0014')
			yield* sql`
				INSERT INTO flights (id, airline, airlineCode, number, "from", "to", departs, arrives, travellers, mode, live) VALUES
					(${KEPT}, 'Trenitalia', 'FR', '9505', ${place('MI')}, ${place('BO')}, ${DEPARTS}, ${DEPARTS + 3_600_000}, '[]', 'train',
						'{"checkedAt":1,"departureGate":"8","state":"departed","stops":[{"at":2,"name":"Reggio Emilia"}]}'),
					(${JOINED}, 'British Airways', 'BA', '1234', ${place('BGY')}, ${place('STN')}, ${DEPARTS}, ${DEPARTS + 3_600_000}, '[]', 'flight',
						'{"checkedAt":1,"departureGate":"B12","state":"scheduled"}'),
					(${OTHER}, 'Trenitalia', 'R', '2461', ${place('UD')}, ${place('VE')}, ${DEPARTS}, ${DEPARTS + 3_600_000}, '[]', 'train', NULL)
			`
			yield* migrate('9999')
			assert.deepStrictEqual(yield* sql`SELECT id, coalesce(live, '') AS live FROM flights ORDER BY id`, [
				{id: KEPT, live: '{"checkedAt":1,"departureGate":"8","state":"departed"}'},
				{id: JOINED, live: '{"checkedAt":1,"departureGate":"B12","state":"scheduled"}'},
				{id: OTHER, live: ''}
			])
		})
	)
)
