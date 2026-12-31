import {Effect, Layer, Option, Record, Schema, Stream, String} from 'effect'

import {FetchHttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'
import type {Headers} from 'effect/http'
import {requireNativeModule} from 'expo'
import {fetch} from 'expo/fetch'

import {turned} from '#iphone/notifications.ts'
import {BATTERY_PATH, BatteryExport, BatteryReport} from '#shared/battery.ts'
import {fetchDecoded, okJson} from '#shared/fetch.ts'
import {RUNTIME_PATH, RuntimeConfig} from '#shared/schema.ts'

declare type BatteryModule = {
	dropBatteryReports: (names: readonly string[]) => PromiseLike<void>
	readBatteryReports: () => PromiseLike<Record.ReadonlyRecord<string, string>>
}

class BatteryError extends Schema.TaggedError<BatteryError, {readonly brand: unique symbol}>()('BatteryError', {
	cause: Schema.Defect()
}) {}

function asked<A>(ask: (device: BatteryModule) => PromiseLike<A>) {
	return Effect.tryPromise({
		catch: cause => BatteryError.make({cause}),
		try: () => ask(requireNativeModule<BatteryModule>('DeslopComponents'))
	})
}

// What iOS said this app cost the battery goes to Scope as the app is left, so no launch waits for it. The phone keeps each report until Scope has it: offline or signed out, it goes the next time.
export function layerBattery<E>(app: string, origin: string, sessionHeaders: Effect.Effect<Headers.Headers, E>) {
	if (!String.startsWith(origin, 'https://')) return Layer.empty
	const send = Effect.gen(function* () {
		const kept = yield* asked(device => device.readBatteryReports())
		if (Record.isEmptyReadonlyRecord(kept)) return
		const reports = yield* Effect.forEach(
			Record.values(kept),
			text => Schema.decodeEffect(Schema.fromJsonString(BatteryReport))(text),
			{concurrency: 1}
		)
		const config = yield* fetchDecoded(
			HttpClientRequest.get(new URL(RUNTIME_PATH, origin).href),
			okJson(RuntimeConfig),
			'3 seconds'
		)
		if (Option.isNone(config.traces)) return
		const request = yield* HttpClientRequest.schemaBodyJson(BatteryExport)(
			HttpClientRequest.post(new URL(BATTERY_PATH, config.traces.value).href, {headers: yield* sessionHeaders}),
			BatteryExport.make({app, reports})
		)
		yield* fetchDecoded(
			request,
			response =>
				// Scope is its admin's alone, so another person's phone has nobody to tell.
				response.status === 403
					? Effect.logWarning('Scope refused the battery reports of this account')
					: HttpClientResponse.filterStatusOk(response),
			'10 seconds'
		)
		yield* asked(device => device.dropBatteryReports(Record.keys(kept)))
	}).pipe(
		Effect.provideService(FetchHttpClient.Fetch, fetch),
		Effect.provideService(FetchHttpClient.RequestInit, {credentials: 'omit', redirect: 'error'}),
		Effect.withTracerEnabled(false)
	)
	return Layer.effectDiscard(
		turned('background').pipe(
			Stream.runForEach(() =>
				Effect.ignore(send, {log: 'Warn', message: 'The battery reports wait until the app is left again'})
			),
			Effect.forkScoped
		)
	)
}
