import {assert, it} from '@effect/vitest'

import {
	Array,
	Cause,
	Effect,
	Function,
	Layer,
	MutableRef,
	Option,
	Predicate,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {AiError} from 'effect/ai'
import {HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'

import {AiGateway, AiUnavailableError} from '@deslop/runtime/server/ai'

import {ImportError, RidesError, TicketSource} from './contract.ts'
import {Extractor, extractionFailure} from './extractor.ts'
import {BookingSource} from './import.ts'

const Asked = Schema.fromJsonString(
	Schema.Struct({
		messages: Schema.Tuple([
			Schema.Struct({content: Schema.Array(Schema.Struct({text: Schema.OptionFromOptionalKey(Schema.String)}))})
		])
	})
)

const asked = MutableRef.make<readonly string[]>([])
const answer = MutableRef.make({body: '', status: 529})

// The provider keeps the words of each request and refuses it with the test's answer.
const extractorLayer = Extractor.layer.pipe(
	Layer.provide(
		Layer.mock(AiGateway, {apiUrl: Effect.succeed('https://gateway.test/ai'), authorize: Function.identity})
	),
	Layer.provide(
		Layer.succeed(
			HttpClient.HttpClient,
			HttpClient.make(request =>
				Effect.sync(() => {
					const body = Predicate.isTagged(request.body, 'Uint8Array') ? request.body.body : new Uint8Array()
					MutableRef.set(
						asked,
						pipe(
							Option.getOrThrow(Schema.decodeOption(Asked)(new TextDecoder().decode(body))).messages[0].content,
							Array.map(Struct.get('text')),
							Array.getSomes
						)
					)
					const reply = MutableRef.get(answer)
					return HttpClientResponse.fromWeb(
						request,
						HttpServerResponse.toWeb(HttpServerResponse.text(reply.body, {status: reply.status}))
					)
				})
			)
		)
	)
)

function read(source: TicketSource, caption = Option.none<string>()) {
	return Effect.flatMap(Extractor, extractor =>
		Effect.flip(extractor.read(BookingSource.cases.read.make({caption, source, walletPass: false})))
	)
}

// What the AI is asked about a text, without the day in front of it.
const wordsOf = Effect.fnUntraced(function* (text: string) {
	MutableRef.set(asked, [])
	yield* read(TicketSource.cases.text.make({text}))
	return Array.map(MutableRef.get(asked), sent => String.replace(sent, /^Today: [\d-]+\n\n/u, ''))
})

it.layer(extractorLayer)(test =>
	test.effect(
		'the AI reads the words around a link and never the link',
		Effect.fnUntraced(function* () {
			const link = 'https://example.test/manage?booking=1&token=secret'
			const texts = [
				[`BA 553, 15:40\n${link}\nSeat 4A`, 'BA 553, 15:40\n\nSeat 4A'],
				[`BA 553 (${link}) 15:40, <${link}>.`, 'BA 553 () 15:40, <>.'],
				[`[BA 553](${link})|[15:40](${link}) "${link}"`, '[BA 553]()|[15:40]() ""'],
				[
					`<a href='${link}'>BA 553</a><a href="HTTPS://example.test/?a=1&amp;token=secret">15:40</a>`,
					`<a href=''>BA 553</a><a href="">15:40</a>`
				],
				['{"url":"https:\\/\\/example.test\\/m?token=secret","at":"15:40"}', '{"url":"","at":"15:40"}'],
				['https://example.test/a,BA 553,15:40', ',BA 553,15:40'],
				['www.example.test/m?token=secret 15:40 http://example.test/a_(b)?c[]=1,2&token=secret', ' 15:40 '],
				[
					'BEGIN:VCALENDAR\r\nDTSTART:20261123T154000\r\nURL:https://example.test/m?booking=1&tok\r\n en=secret\r\nEND:VCALENDAR',
					'BEGIN:VCALENDAR\r\nDTSTART:20261123T154000\r\nURL:\r\nEND:VCALENDAR'
				],
				['Departs 15:40 from www, gate 4', 'Departs 15:40 from www, gate 4']
			] as const
			assert.deepStrictEqual(
				yield* Effect.forEach(texts, text => wordsOf(text[0]), {concurrency: 1}),
				Array.map(texts, text => [text[1]])
			)
			MutableRef.set(asked, [])
			yield* read(TicketSource.cases.image.make({image: new Uint8Array([1])}), Option.some(`Seat 4A ${link}`))
			assert.deepStrictEqual(MutableRef.get(asked), ['Today: 1969-12-31\n\nSeat 4A '])
		})
	)
)

it.layer(extractorLayer)(test =>
	test.effect(
		'a link alone or beside a page title is refused without asking the AI',
		Effect.fnUntraced(function* () {
			const texts = [
				'  https://example.test/manage?token=secret  ',
				'www.example.test/manage',
				'Manage my booking ABC123 | Example Air 2026\nhttps://example.test/manage?token=secret'
			]
			for (const text of texts) {
				MutableRef.set(asked, [])
				const failure = yield* read(TicketSource.cases.text.make({text}))
				assert.deepStrictEqual([Schema.is(RidesError)(failure), MutableRef.get(asked)], [true, []])
			}
			// The same words without a link are read as ever.
			assert.lengthOf(yield* wordsOf('Manage my booking ABC123'), 1)
		})
	)
)

it.layer(extractorLayer)(test =>
	test.effect(
		'a file the provider cannot read is the ticket’s fault, and every other answer is worth another try',
		Effect.fnUntraced(function* () {
			const pdf = TicketSource.cases.pdf.make({pdf: new Uint8Array([1])})
			// As the provider answered to made-up files.
			const refusals = [
				'"message":"messages.0.content.0.pdf.source.base64.data: The PDF specified is password protected."',
				'"message":"messages.0.content.0.pdf.source.base64.data: The PDF specified was not valid.","details":{"error_code":"media_processing_failed","paths":["messages.0.content.0"]}',
				'"message":"Could not process image","details":{"error_code":"media_processing_failed","paths":["messages.0.content.0"]}'
			]
			const outages = [
				[400, '"message":"Your credit balance is too low to access the Anthropic API."'],
				[400, '"message":"messages.0.content.0.pdf.source.type: Input should be \'base64\'","details":null'],
				[400, '"message":"tools.0.input_schema: Field required"'],
				[429, '"message":"This request would exceed your rate limit."'],
				[529, '"message":"Overloaded"']
			] as const
			const failing = Effect.fnUntraced(function* (status: number, error: string) {
				MutableRef.set(answer, {
					body: `{"type":"error","error":{"type":"invalid_request_error",${error}},"request_id":"req_1"}`,
					status
				})
				return yield* read(pdf)
			})
			for (const error of refusals) assert.isTrue(Schema.is(RidesError)(yield* failing(400, error)))
			for (const outage of outages) assert.isTrue(Schema.is(ImportError)(yield* failing(outage[0], outage[1])))
		})
	)
)

it('an AI refusal of the ticket’s words is final, and a Gateway or an AI that does not answer is not', () => {
	const refused = AiError.make({
		method: 'generateObject',
		module: 'Test',
		reason: AiError.ContentPolicyError.make({description: 'Refused'})
	})
	assert.isTrue(Schema.is(RidesError)(extractionFailure(refused)))
	for (const cause of [AiUnavailableError.make({message: 'Gateway is down.'}), new Cause.TimeoutError()]) {
		assert.isTrue(Schema.is(ImportError)(extractionFailure(cause)))
	}
})
