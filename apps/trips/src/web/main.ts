import {Array, Effect, HashSet, Layer, MutableRef, Option, Predicate, Schema, Stream, String, pipe} from 'effect'

import {Atom, AtomRegistry} from 'effect/reactivity'
import {Router} from 'effect/ui'

import {mountPage, mountWeb} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {TripsApp} from '#app'
import {layerTrips} from '#reads'

import {Handset} from '#board/screen.ts'
import {BookingDocument, DocumentId, DocumentMime, FlightsError} from '#flights/contract.ts'
import {TripsRoute} from '#itinerary/contract.ts'
import {TripsPage} from '#workspace/web.ts'

const TICKET_CACHE = 'trips-tickets-v1'
const registry = AtomRegistry.make()
const savedAtom = Atom.keepAlive(Atom.make(HashSet.empty<DocumentId>()))
const epoch = MutableRef.make(0)

function storageError(cause: unknown) {
	return FlightsError.make({cause: Option.some(cause), message: 'Couldn’t save the ticket offline on this device.'})
}

const openCache = Effect.tryPromise({catch: storageError, try: () => caches.open(TICKET_CACHE)})
function cacheUrl(id: DocumentId) {
	return `${location.origin}/_trips-ticket/${id}`
}

function cacheId(url: string) {
	const prefix = `${location.origin}/_trips-ticket/`
	if (!String.startsWith(url, prefix)) return Option.none<DocumentId>()
	return Schema.decodeOption(DocumentId)(String.slice(url, prefix.length))
}

const scan = Effect.gen(function* () {
	const cache = yield* openCache
	const requests = yield* Effect.tryPromise({
		catch: storageError,
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Cache.keys reads the requests in browser storage.
		try: () => cache.keys()
	})
	registry.set(savedAtom, HashSet.fromIterable(Array.getSomes(Array.map(requests, request => cacheId(request.url)))))
})

const cachedTicket = Effect.fnUntraced(function* (id: DocumentId) {
	const cache = yield* openCache
	const response = yield* Effect.tryPromise({catch: storageError, try: () => cache.match(cacheUrl(id))})
	if (Predicate.isUndefined(response)) return Option.none<BookingDocument>()
	const bytes = yield* Effect.tryPromise({catch: storageError, try: () => response.arrayBuffer()})
	return Option.map(Schema.decodeUnknownOption(DocumentMime)(response.headers.get('content-type')), mime =>
		BookingDocument.make({data: new Uint8Array(bytes), id, mime})
	)
})

const saveTicket = Effect.fnUntraced(function* (at: number, ticket: BookingDocument) {
	const cache = yield* openCache
	if (at !== MutableRef.get(epoch)) return yield* storageError('Session changed')
	yield* Effect.tryPromise({
		catch: storageError,
		try: () =>
			cache.put(
				cacheUrl(ticket.id),
				new Response(new Uint8Array(ticket.data), {headers: {'Content-Type': ticket.mime}})
			)
	})
	if (at === MutableRef.get(epoch)) registry.update(savedAtom, HashSet.add(ticket.id))
})

const download = Effect.fnUntraced(function* <E>(id: DocumentId, read: Effect.Effect<BookingDocument, E>) {
	const at = MutableRef.get(epoch)
	if (HashSet.has(registry.get(savedAtom), id)) return
	yield* saveTicket(at, yield* read)
})

const keep = Effect.fnUntraced(
	function* <E>(
		ids: readonly DocumentId[],
		read: (id: DocumentId) => Effect.Effect<BookingDocument, E>,
		retained: readonly DocumentId[] = ids
	) {
		const at = MutableRef.get(epoch)
		const cache = yield* openCache
		const obsolete = HashSet.difference(registry.get(savedAtom), HashSet.fromIterable(retained))
		for (const id of obsolete) {
			yield* Effect.tryPromise({catch: storageError, try: () => cache.delete(cacheUrl(id))})
			registry.update(savedAtom, HashSet.remove(id))
		}
		yield* Effect.forEach(
			ids,
			id =>
				Effect.ignore(at === MutableRef.get(epoch) ? download(id, read(id)) : Effect.void, {
					log: 'Warn',
					message: 'Could not keep a ticket offline'
				}),
			{concurrency: 2, discard: true}
		)
	},
	Effect.ignore({log: 'Warn', message: 'Offline ticket storage is unavailable'})
)

const clear = Effect.gen(function* () {
	MutableRef.increment(epoch)
	registry.set(savedAtom, HashSet.empty())
	yield* Effect.tryPromise({catch: storageError, try: () => caches.delete(TICKET_CACHE)})
})

const openTicket = Effect.fnUntraced(function* <E>(id: DocumentId, read: Effect.Effect<BookingDocument, E>) {
	const at = MutableRef.get(epoch)
	const cached = yield* pipe(cachedTicket(id), Effect.option, Effect.map(Option.flatten))
	const ticket = yield* Option.match(cached, {
		onNone: () =>
			Effect.tap(read, found =>
				Effect.ignore(saveTicket(at, found), {log: 'Warn', message: 'Ticket opened without an offline copy'})
			),
		onSome: Effect.succeed
	})
	if (at !== MutableRef.get(epoch)) return yield* FlightsError.make({message: 'Session changed.'})
	const url = URL.createObjectURL(new Blob([new Uint8Array(ticket.data)], {type: ticket.mime}))
	// Browsers without a PDF viewer leave an empty tab when handed a PDF blob.
	const pass = ticket.mime === 'application/vnd.apple.pkpass'
	if (pass || (ticket.mime === 'application/pdf' && !navigator.pdfViewerEnabled)) {
		const link = document.createElement('a')
		link.href = url
		link.download = `ticket-${id}.${pass ? 'pkpass' : 'pdf'}`
		link.click()
	} else {
		// Use the browser’s zoomable document viewer. A blocked tab still opens the ticket in this window.
		const tab = window.open('', '_blank')
		if (Predicate.isNull(tab)) {
			location.assign(url)
		} else {
			// oxlint-disable-next-line unicorn/no-null -- Window.opener only detaches on assignment of null.
			tab.opener = null
			tab.location.replace(url)
		}
	}
	yield* Effect.sync(() => URL.revokeObjectURL(url)).pipe(Effect.delay('1 minute'), Effect.forkDetach)
})

const saved = Atom.toStream(savedAtom).pipe(
	Stream.map(entries => Array.sort(entries, String.Order)),
	Stream.changesWith(Array.makeEquivalence<DocumentId>(String.Equivalence)),
	Stream.provideService(AtomRegistry.AtomRegistry, registry)
)

// The web host keeps upcoming tickets in Cache Storage for offline access, opens tickets cleanly, and opens Apple Maps links directly.
const layerActions = Layer.succeed(Handset, {
	activation: Stream.empty,
	checkDistance() {
		return Effect.void
	},
	clearDocuments: Effect.ignore(clear, {log: 'Warn', message: 'Could not clear offline tickets'}),
	downloadDocument: download,
	keepDocuments: keep,
	openDocument: openTicket,
	openUrl(url) {
		return Effect.sync(() => location.assign(url))
	},
	push: Option.none(),
	restoreActivities: Option.none(),
	savedDocuments: saved,
	shares: Option.none()
})

mountPage(TripsRoute, root =>
	Layer.provide(
		mountWeb(elements => TripsApp(elements, TripsPage), Router.props(TripsRoute), root),
		Layer.provideMerge(
			layerTrips,
			Layer.merge(
				layerWebShell('trips', {signIn: 'manual', snapshots: ['/', '/day/']}),
				Layer.merge(
					layerActions,
					Layer.effectDiscard(Effect.ignore(scan, {log: 'Warn', message: 'Could not read offline tickets'}))
				)
			)
		)
	)
)
