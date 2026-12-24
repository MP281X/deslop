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
				['{"url":"https:\\/\\/example.test\\/m?token=secret","at":"BA 553, 15:40"}', '{"url":"","at":"BA 553, 15:40"}'],
				['https://example.test/a,BA 553,15:40', ',BA 553,15:40'],
				[
					'www.example.test/m?token=secret BA 553, 15:40 http://example.test/a_(b)?c[]=1,2&token=secret',
					' BA 553, 15:40 '
				],
				[
					'BEGIN:VCALENDAR\r\nSUMMARY:BA553\r\nDTSTART:20261123T154000\r\nURL:https://example.test/m?booking=1&tok\r\n en=secret\r\nEND:VCALENDAR',
					'BEGIN:VCALENDAR\r\nSUMMARY:BA553\r\nDTSTART:20261123T154000\r\nURL:\r\nEND:VCALENDAR'
				],
				[
					'BA 553, 15:40\n  Seat 4A\nBEGIN:VCALENDAR\r\nURL:https://example.test/m?booking=1&tok\r\n en=secret\r\nEND:VCALENDAR',
					'BA 553, 15:40\n  Seat 4A\nBEGIN:VCALENDAR\r\nURL:\r\nEND:VCALENDAR'
				],
				// Written as HTML, JSON or part of another address.
				[
					'<a href="https:&#x2F;&#x2F;example.test/m?booking&#x3D;1&amp;token&#x3D;secret">BA 553, 15:40</a>',
					'<a href="">BA 553, 15:40</a>'
				],
				[
					String.String.raw`{"url":"https:\u002F\u002Fexample.test\u002Fm?token=secret","at":"BA 553, 15:40"}`,
					'{"url":"","at":"BA 553, 15:40"}'
				],
				[
					String.String.raw`{\"url\":\"https:\\/\\/example.test\\/m?token=secret\",\"at\":\"BA 553, 15:40\"}`,
					String.String.raw`{\"url\":\"\",\"at\":\"BA 553, 15:40\"}`
				],
				[
					String.String.raw`Manage:\nwww.example.test/m?token=secret\nBA 553, 15:40`,
					String.String.raw`Manage:\n\nBA 553, 15:40`
				],
				['BA 553, 15:40 mailto:?body=https%3A%2F%2Fexample.test%2Fm%3Ftoken%3Dsecret', 'BA 553, 15:40 mailto:?body='],
				// Broken over lines, or by a mark of the text around it.
				['https://example.test/m?booking=1&\ntoken=secret BA 553, 15:40', ' BA 553, 15:40'],
				['<https://example.test/m?booking=1\n&token=secret> BA 553, 15:40', '<> BA 553, 15:40'],
				[String.String.raw`https://example.test/my\_trip?a=1\,2\;token=secret BA 553, 15:40`, ' BA 553, 15:40'],
				['https://example.test/m?a|token=secret|BA 553, 15:40', '|BA 553, 15:40'],
				// Lists inside it, as mail senders write them.
				['https://example.test/r/?id=h26e8a4d4,1c3ae3bd,1c3ae3c2&p1=secret BA 553, 15:40', ' BA 553, 15:40'],
				['https://example.test/r/?id=h26e8a4d4,1c3ae3bd,1c3ae3c2 BA 553, 15:40', ' BA 553, 15:40'],
				['https://example.test/?data=05|02|me|0|TWFp|0|||&sdata=secret%3D&reserved=0 BA 553, 15:40', ' BA 553, 15:40'],
				['https://example.test/a,BA553,15:40,https://example.test/b?token=secret', ',BA553,15:40,'],
				// Words right behind it.
				['[Add](https://example.test/a)23/11/2026 15:40', '[Add]()23/11/2026 15:40'],
				[
					'[Roma](https://example.test/a)/[Londra](https://example.test/b) BA 553, 15:40',
					'[Roma]()/[Londra]() BA 553, 15:40'
				],
				['https://example.test/a&#13;&#10;BA 553, 15:40', '&#13;&#10;BA 553, 15:40'],
				["(https://example.test/a)BA 553 'https://example.test/a'15:40", "()BA 553 ''15:40"],
				['**https://example.test/a**BA 553, “https://example.test/a”15:40', '****BA 553, “”15:40'],
				['https://example.test/a&nbsp;BA 553&nbsp;15:40', '&nbsp;BA 553&nbsp;15:40'],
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
			// The same words without a link are read as ever, and so is a ride beside one, however it prints its hour.
			const rides = [
				'Manage my booking ABC123',
				...Array.map(
					['15:40', '15.40', '15h40', '1540', '3 pm', '15 Uhr', 'klo 15'],
					hour => `BA553 on 23 Nov, ${hour} https://example.test/manage`
				)
			]
			for (const text of rides) assert.lengthOf(yield* wordsOf(text), 1)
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
				'"message":"prompt is too long: 3446336 tokens > 1000000 maximum"',
				'"message":"messages.0.content.0.pdf.source.base64.data: A maximum of 600 PDF pages may be provided."',
				'"message":"messages.0.content.0.image.source.base64.data: At least one of the image dimensions exceed max allowed size: 8000 pixels"',
				'"message":"messages.0.content.0.pdf.source.base64.data: The PDF specified is password protected."',
				'"message":"messages.0.content.0.pdf.source.base64.data: The PDF specified was not valid.","details":{"error_code":"media_processing_failed","paths":["messages.0.content.0"]}',
				'"message":"Could not process image","details":{"error_code":"media_processing_failed","paths":["messages.0.content.0"]}'
			]
			const outages = [
				[400, '"message":"Your credit balance is too low to access the Anthropic API."'],
				[400, '"message":"messages.0.content.0.pdf.source.type: Input should be \'base64\'","details":null'],
				[400, '"message":"messages.0.content.0.pdf.source.base64.data: Field required"'],
				[500, '"message":"Could not process image","details":{"error_code":"media_processing_failed"}'],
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
