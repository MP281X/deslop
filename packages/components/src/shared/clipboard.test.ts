import {assert, it} from '@effect/vitest'

import {Context, Effect, Function, Layer, MutableRef, Option} from 'effect'

import {CopyId, inspectClipboard} from './clipboard.ts'
import type {ClipboardKind, ClipboardOffer} from './clipboard.ts'

class Board extends Context.Service<Board, ClipboardOffer<string, never>>()(
	'@deslop/components/shared/clipboard.test/Board'
) {}

function fixture() {
	const answered = MutableRef.make(CopyId.make(''))
	const id = MutableRef.make(CopyId.make('boot:1'))
	const kind = MutableRef.make(Option.some<ClipboardKind>('image'))
	const account = MutableRef.make(true)
	const approve = MutableRef.make(true)
	const asks = MutableRef.make(0)
	const reads = MutableRef.make(0)
	const onAsk = MutableRef.make(Function.constVoid)
	const onRead = MutableRef.make(Function.constVoid)
	const layer = Layer.succeed(Board, {
		ask: () =>
			Effect.sync(() => {
				MutableRef.incrementAndGet(asks)
				MutableRef.get(onAsk)()
				return MutableRef.get(approve)
			}),
		read: () =>
			Effect.sync(() => {
				MutableRef.incrementAndGet(reads)
				MutableRef.get(onRead)()
				return Option.some('original')
			}),
		revision: (classify, save) =>
			Effect.sync(() => {
				Option.map(save, saved => MutableRef.set(answered, saved))
				const current = MutableRef.get(id)
				return {
					answered: current === MutableRef.get(answered),
					id: current,
					kind: Option.filter(MutableRef.get(kind), () => classify)
				}
			})
	})

	return {
		account,
		approve,
		asks,
		id,
		inspect: (changed = false) =>
			Effect.scoped(
				Effect.flatMap(Layer.build(layer), context =>
					Effect.provideContext(
						Board.use(board => inspectClipboard(board, () => MutableRef.get(account), {accountChanged: changed})),
						context
					)
				)
			),
		kind,
		onAsk,
		onRead,
		reads
	}
}

it.effect(
	'declines the same revision without reading it and offers a new revision of the same type',
	Effect.fnUntraced(function* () {
		const board = fixture()
		MutableRef.set(board.approve, false)
		yield* board.inspect()
		yield* board.inspect()
		assert.strictEqual(MutableRef.get(board.asks), 1)
		assert.strictEqual(MutableRef.get(board.reads), 0)

		MutableRef.set(board.id, CopyId.make('boot:2'))
		MutableRef.set(board.approve, true)
		assert.deepStrictEqual(yield* (yield* board.inspect()).result ?? Effect.succeedNone, Option.some('original'))
		assert.strictEqual(MutableRef.get(board.asks), 2)
		assert.strictEqual(MutableRef.get(board.reads), 1)
	})
)

it.effect(
	'never asks or reads an ineligible copy or one still on the clipboard after an account change',
	Effect.fnUntraced(function* () {
		const board = fixture()
		MutableRef.set(board.kind, Option.none())
		yield* board.inspect()
		MutableRef.set(board.kind, Option.some('image'))
		yield* board.inspect(true)
		yield* board.inspect()
		assert.strictEqual(MutableRef.get(board.asks), 0)
		assert.strictEqual(MutableRef.get(board.reads), 0)
	})
)

it.effect(
	'does not read a replacement copy with the original approval',
	Effect.fnUntraced(function* () {
		const board = fixture()
		MutableRef.set(board.onAsk, () => {
			MutableRef.set(board.id, CopyId.make('boot:2'))
		})
		assert.deepStrictEqual(yield* board.inspect(), {changed: true})
		assert.strictEqual(MutableRef.get(board.reads), 0)
		MutableRef.set(board.onAsk, Function.constVoid)
		assert.isDefined((yield* board.inspect()).result)
	})
)

it.effect(
	'discards a read if the clipboard changes while the system is asking for paste permission',
	Effect.fnUntraced(function* () {
		const board = fixture()
		MutableRef.set(board.onRead, () => {
			MutableRef.set(board.id, CopyId.make('boot:2'))
		})
		assert.deepStrictEqual(yield* board.inspect(), {changed: true})
		assert.strictEqual(MutableRef.get(board.reads), 1)
		MutableRef.set(board.onRead, Function.constVoid)
		assert.isDefined((yield* board.inspect()).result)
	})
)

it.effect(
	'does not read if the account changed while the question was open',
	Effect.fnUntraced(function* () {
		const board = fixture()
		MutableRef.set(board.onAsk, () => {
			MutableRef.set(board.account, false)
		})
		assert.deepStrictEqual(yield* board.inspect(), {changed: false})
		assert.strictEqual(MutableRef.get(board.reads), 0)
	})
)
