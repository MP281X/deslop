import {assert, it} from '@effect/vitest'

import {Array, Cause, Effect, Number, Option, Ref, Result, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {Board, BoardCut, FlightsError, IMAGE_BYTES, ReadBoard, TicketSource, WalletUpload} from './contract.ts'
import {
	BookingCapture,
	BookingDraft,
	ImportIntent,
	NativeShares,
	bookingFile,
	PickedBooking,
	notCurrent,
	NativeShare,
	readTicketFile,
	settledShares,
	ShareId,
	shownBoard,
	startBooking
} from './screen.ts'

import {withAcknowledgement} from '#board/screen.ts'
import {LocalBoard} from '#itinerary/contract.ts'

const IMAGE_ERROR = 'The booking image is too large.'
const PDF_TYPE = 'application/pdf'

it('opens a dropped booking in the booking draft and refuses a second input until it finishes', () => {
	const input = bookingFile(
		Option.some(new PickedBooking(Effect.succeed(TicketSource.cases.pdf.make({pdf: Uint8Array.of(37)}))))
	)
	const typed = startBooking(
		BookingDraft.make(Struct.assign(BookingDraft.empty, {open: true})),
		BookingCapture.make({dropped: false, input: Option.some(input)})
	)
	const dropped = startBooking(BookingDraft.empty, BookingCapture.make({dropped: true, input: Option.some(input)}))
	assert.isTrue(Option.isSome(dropped), 'Drop did not open the booking draft')
	assert.deepStrictEqual(dropped, typed)
	assert.isTrue(Option.exists(dropped, capture => Option.contains(capture.intent, input)))
	assert.deepStrictEqual(
		Option.flatMap(dropped, capture =>
			startBooking(capture.draft, BookingCapture.make({dropped: true, input: Option.some(input)}))
		),
		Option.map(dropped, capture => ({
			draft: BookingDraft.make(Struct.assign(capture.draft, {state: 'refused' as const})),
			intent: Option.none()
		}))
	)
})

it('imports a dropped link without replacing the open booking draft', () => {
	const draft = BookingDraft.make(Struct.assign(BookingDraft.empty, {open: true}))
	const input = ImportIntent.cases.Text.make({text: 'https://example.com/booking'})
	assert.deepStrictEqual(
		startBooking(draft, BookingCapture.make({dropped: true, input: Option.some(input)})),
		Option.some({
			draft: BookingDraft.make(Struct.assign(draft, {attempt: 1, state: 'importing' as const})),
			intent: Option.some(input)
		})
	)
})

it('lets only the reply to the latest import settle the draft, across a reset', () => {
	const input = ImportIntent.cases.Text.make({text: 'Booking ABC123'})
	const first = Option.getOrThrow(
		startBooking(
			BookingDraft.make(Struct.assign(BookingDraft.empty, {open: true})),
			BookingCapture.make({dropped: false, input: Option.some(input)})
		)
	)
	// The account changed while the first import was on its way, and the next one started from the cleared draft.
	const cleared = BookingDraft.cleared(first.draft, {open: true})
	const second = Option.getOrThrow(
		startBooking(cleared, BookingCapture.make({dropped: false, input: Option.some(input)}))
	)
	assert.deepStrictEqual([first.draft.attempt, second.draft.attempt], [1, 2])
	assert.isFalse(BookingDraft.awaits(second.draft, first.draft.attempt))
	assert.isTrue(BookingDraft.awaits(second.draft, second.draft.attempt))
	assert.isFalse(BookingDraft.awaits(cleared, first.draft.attempt))
	// A second input refused while one is on its way leaves the reply to the first in charge.
	const refused = Option.getOrThrow(
		startBooking(second.draft, BookingCapture.make({dropped: false, input: Option.some(input)}))
	)
	assert.isTrue(BookingDraft.awaits(refused.draft, second.draft.attempt))
})

it('keeps the live board through an outage and calls it stale, never a saved one', () => {
	const board = ReadBoard.make({cut: Option.none(), documents: [], flights: []})

	const model = {account: AsyncResult.success({}), copy: Option.none(), reachable: true, waited: true}
	const live = shownBoard({...model, board: AsyncResult.success(board)})
	assert.deepStrictEqual([live.local, live.stale], [false, false])
	const outage = shownBoard({
		...model,
		board: AsyncResult.failure(Cause.fail('Unavailable'), {previousSuccess: Option.some(AsyncResult.success(board))})
	})
	assert.deepStrictEqual([outage.local, outage.stale, Option.isSome(outage.snapshot)], [false, true, true])
})

it('shows the saved board at once, quietly at first, and never over a refusal or a live board', () => {
	const saved = LocalBoard.make({board: Board.make({documents: [], flights: []}), signOut: false})
	const live = ReadBoard.make({cut: Option.none(), documents: [], flights: []})
	const launch = {
		account: AsyncResult.initial(),
		board: AsyncResult.initial(),
		copy: Option.some(saved),
		reachable: true
	}
	// A pending sign-in shows the saved board, with no notice until the first moments pass or the server is out of reach.
	const pending = shownBoard({...launch, waited: false})
	assert.deepStrictEqual([pending.local, pending.settling, notCurrent(pending)], [true, true, undefined])
	assert.strictEqual(notCurrent(shownBoard({...launch, waited: true})), SAVED_VIEW)
	assert.strictEqual(notCurrent(shownBoard({...launch, reachable: false, waited: false})), SAVED_VIEW)
	// An outage of the sign-in still shows it, and says so.
	const outage = shownBoard({...launch, account: AsyncResult.failure(Cause.fail('Unavailable')), waited: false})
	assert.deepStrictEqual([outage.local, notCurrent(outage), Option.isNone(outage.problem)], [true, SAVED_VIEW, true])
	// A refusal hides it and is the problem shown.
	const refused = shownBoard({
		...launch,
		account: AsyncResult.failure(
			Cause.fail(AuthError.make({message: 'Refused', reason: AuthReason.cases.Refused.make({})}))
		),
		waited: true
	})
	assert.deepStrictEqual(
		[refused.local, Option.isSome(refused.problem), Option.isNone(refused.snapshot)],
		[false, true, true]
	)
	// The live board wins over the saved one.
	const current = shownBoard({...launch, board: AsyncResult.success(live), waited: false})
	assert.deepStrictEqual([current.local, current.snapshot], [false, Option.some(live)])
})

it('preserves a newer acknowledgement on a failed read without overriding a new server epoch', () => {
	const older = ReadBoard.make({
		cut: Option.some(BoardCut.make({epoch: 'one', revision: 2})),
		documents: [],
		flights: []
	})
	const latest = ReadBoard.make(Struct.assign(older, {cut: Option.some(BoardCut.make({epoch: 'one', revision: 3}))}))
	const failed = AsyncResult.failure(Cause.fail(FlightsError.make({message: 'Offline'})), {
		previousSuccess: Option.some(AsyncResult.success(older))
	})
	const saved = withAcknowledgement(failed, Option.some(latest))
	assert.isTrue(AsyncResult.isFailure(saved))
	assert.deepStrictEqual(AsyncResult.value(saved), Option.some(latest))
	const restarted = ReadBoard.make(Struct.assign(older, {cut: Option.some(BoardCut.make({epoch: 'two', revision: 1}))}))
	assert.deepStrictEqual(
		AsyncResult.value(withAcknowledgement(AsyncResult.success(restarted), Option.some(latest))),
		Option.some(restarted)
	)
})

it('binds Retry to the input that failed, never a file chosen before it', () => {
	const chosen = new PickedBooking(Effect.succeed(TicketSource.cases.pdf.make({pdf: Uint8Array.of(37)})))
	const failed = BookingDraft.make(
		Struct.assign(BookingDraft.empty, {
			error: Option.some('The booking image could not be read.'),
			open: true,
			selection: Option.some(chosen)
		})
	)
	const link = ImportIntent.cases.Text.make({text: 'https://example.com/booking'})
	const replaced = startBooking(failed, BookingCapture.make({dropped: false, input: Option.some(link)}))
	assert.isTrue(Option.exists(replaced, capture => Option.isNone(capture.draft.selection)))
	assert.isTrue(
		Option.isNone(
			Option.flatMap(replaced, capture =>
				startBooking(
					BookingDraft.make(Struct.assign(capture.draft, {state: 'ready' as const})),
					BookingCapture.make({dropped: false, input: Option.none()})
				)
			)
		),
		'Retry after a rejected link read the earlier file'
	)
	const retried = startBooking(failed, BookingCapture.make({dropped: false, input: Option.none()}))
	assert.isTrue(
		Option.exists(retried, capture =>
			Option.exists(
				capture.intent,
				intent => ImportIntent.isAnyOf(['File'])(intent) && Option.contains(intent.selection, chosen)
			)
		)
	)
})

it.effect(
	'reads only the selected format once and returns the bytes as a ticket',
	Effect.fnUntraced(function* () {
		const reads = yield* Ref.make(0)
		const pdf = new Uint8Array([37, 80, 68, 70])
		const ticket = yield* readTicketFile(
			{name: 'ticket.pdf', size: pdf.length, type: PDF_TYPE},
			{
				image: Effect.die('The PDF was treated as an image.'),
				imageError: IMAGE_ERROR,
				pass: Effect.die('The PDF was treated as a Wallet pass.'),
				pdf: pipe(reads, Ref.update(Number.increment), Effect.as(pdf))
			}
		)
		assert.deepStrictEqual(ticket, TicketSource.cases.pdf.make({pdf}))
		assert.strictEqual(yield* Ref.get(reads), 1)
	})
)

it.effect(
	'uses the bytes read, not the picker size, to accept a ticket',
	Effect.fnUntraced(function* () {
		const readWrongSize = {
			image: Effect.succeed(new Uint8Array(Number.increment(IMAGE_BYTES))),
			imageError: IMAGE_ERROR,
			pass: Effect.succeed(new Uint8Array()),
			pdf: Effect.succeed(new Uint8Array())
		}
		const pdf = yield* Effect.result(readTicketFile({name: 'ticket.pdf', size: 4, type: PDF_TYPE}, readWrongSize))
		const image = yield* Effect.result(readTicketFile({name: 'ticket.png', size: 4, type: 'image/png'}, readWrongSize))
		assert.strictEqual(Result.isFailure(pdf) && pdf.failure.message, 'The booking PDF could not be read.')
		assert.strictEqual(Result.isFailure(image) && image.failure.message, IMAGE_ERROR)
		const shrunk = new Uint8Array([255, 216, 255])
		assert.deepStrictEqual(
			yield* readTicketFile(
				{name: 'ticket.jpg', size: Number.increment(IMAGE_BYTES), type: 'image/jpeg'},
				{...readWrongSize, image: Effect.succeed(shrunk)}
			),
			TicketSource.cases.image.make({image: shrunk})
		)
	})
)

it.effect(
	'refuses an out-of-range file before reading and preserves a host read error',
	Effect.fnUntraced(function* () {
		const unreadable = FlightsError.make({message: 'The booking PDF could not be read.'})
		const read = {
			image: Effect.die('The PDF was treated as an image.'),
			imageError: IMAGE_ERROR,
			pass: Effect.die('The PDF was treated as a Wallet pass.'),
			pdf: Effect.fail(unreadable)
		}
		const tooLarge = yield* Effect.result(
			readTicketFile({name: 'ticket.pdf', size: Number.increment(IMAGE_BYTES), type: PDF_TYPE}, read)
		)
		const failure = yield* Effect.result(readTicketFile({name: 'ticket.pdf', size: 4, type: PDF_TYPE}, read))
		assert.strictEqual(
			Result.isFailure(tooLarge) && tooLarge.failure.message,
			'Choose an image, PDF or Wallet pass up to 4 MB.'
		)
		assert.strictEqual(Result.isFailure(failure) && failure.failure, unreadable)
	})
)

it.effect(
	'sends a Wallet pass whole for the pass reader, named by type or extension, never through the image decoder',
	Effect.fnUntraced(function* () {
		const pass = new Uint8Array([80, 75, 3, 4])
		const read = {
			image: Effect.die('The Wallet pass was treated as an image.'),
			imageError: IMAGE_ERROR,
			pass: Effect.succeed(pass),
			pdf: Effect.die('The Wallet pass was treated as a PDF.')
		}
		const expected = WalletUpload.make({pass})
		assert.deepStrictEqual(
			yield* readTicketFile({name: 'boarding.pkpass', size: 4, type: 'application/vnd.apple.pkpass'}, read),
			expected
		)
		assert.deepStrictEqual(yield* readTicketFile({name: 'Boarding.PKPASS', size: 4, type: ''}, read), expected)
		const tooLarge = yield* Effect.result(
			readTicketFile({name: 'boarding.pkpass', size: Number.increment(IMAGE_BYTES), type: ''}, read)
		)
		assert.strictEqual(
			Result.isFailure(tooLarge) && tooLarge.failure.message,
			'Choose an image, PDF or Wallet pass up to 4 MB.'
		)
	})
)

it('keeps the import receipt through a timeout until the booking text changes', () => {
	const text = 'FR 1234 BGY-STN'
	const picked = new PickedBooking(Effect.succeed(TicketSource.cases.text.make({text})), Option.some(text))
	const paste = BookingDraft.make(
		Struct.assign(BookingDraft.empty, {error: Option.some('Timed out'), open: true, selection: Option.some(picked)})
	)
	function submit(value: string) {
		return Option.getOrThrow(
			startBooking(
				paste,
				BookingCapture.make({dropped: false, input: Option.some(ImportIntent.cases.Text.make({text: value}))})
			)
		)
	}
	assert.deepStrictEqual(submit(` ${text} `).intent, Option.some(bookingFile(Option.some(picked))))
	assert.isTrue(Option.isNone(submit('FR 1235 STN-BGY').draft.selection))
})

function shareId(n: number) {
	return ShareId.make(`00000000-0000-4000-8000-00000000000${n}`)
}

function answer(n: number, status: number, message = '', unmatched = Option.none<number>()) {
	return NativeShare.cases.Answered.make({id: shareId(n), message, status, unmatched})
}

it('says why each queued share needs a look, keeps proxy pages out and offers Retry only where it can help', () => {
	const report = settledShares(
		NativeShares.make({
			accepted: 1,
			queued: [
				NativeShare.cases.Sending.make({id: shareId(0)}),
				NativeShare.cases.Interrupted.make({id: shareId(1)}),
				answer(2, 0, 'The Internet connection appears to be offline.'),
				answer(3, 401, 'Session expired'),
				answer(4, 502, '<html><body>Bad gateway</body></html>'),
				answer(5, 422, 'Use booking text, an image or a PDF instead.'),
				answer(6, 413),
				answer(7, 200, '', Option.some(2)),
				answer(8, 200),
				answer(9, 503, String.repeat('x', 500))
			]
		})
	)
	assert.strictEqual(report.accepted, 1)
	assert.deepStrictEqual(
		Array.map(report.queued, share => [share.state, share.title, share.cause]),
		[
			['sending', '', ''],
			['failed', 'Booking not sent', 'The upload stopped before Trips answered.'],
			['failed', 'Booking not sent', 'Trips couldn’t be reached. The Internet connection appears to be offline.'],
			['failed', 'Booking not sent', 'Trips needs you to sign in again. Sign in, then Retry.'],
			['failed', 'Booking not sent', 'Trips is unavailable right now (HTTP 502).'],
			['refused', 'Booking not added', 'Use booking text, an image or a PDF instead.'],
			['refused', 'Booking not added', 'Trips couldn’t read this booking (HTTP 413).'],
			['taken', '2 cancellations not applied', 'No reservation in Trips matches it.'],
			['taken', 'Booking sent', 'Trips didn’t confirm what changed. Check the trip.'],
			['failed', 'Booking not sent', `${String.repeat('x', 239)}…`]
		]
	)
})

it('reads the iPhone queue only as known shares with valid ids', () => {
	const replies = [
		`{"accepted":0,"queued":[{"_tag":"Answered","id":"${shareId(1)}","message":"","status":200,"unmatched":1}]}`,
		'{"accepted":0,"queued":[{"_tag":"Sending","id":"x"}]}',
		`{"accepted":0,"queued":[{"_tag":"Failed","id":"${shareId(1)}"}]}`
	]
	assert.deepStrictEqual(
		Array.map(replies, reply => Result.isSuccess(Schema.decodeResult(Schema.fromJsonString(NativeShares))(reply))),
		[true, false, false]
	)
})
