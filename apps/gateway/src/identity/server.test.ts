import {NodeCrypto} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {ConfigProvider, Context, Effect, Layer, Option, Predicate, Redacted, Result, Schema} from 'effect'

import {Headers} from 'effect/http'

import {Origins} from '@deslop/runtime/server/origins'
import {layerMemoryStore} from '@deslop/runtime/server/store'
import {
	AuthError,
	AuthReason,
	CLIENT_HEADER,
	IdentifyRequest,
	SESSION_COOKIE,
	UserId,
	asAuthError
} from '@deslop/runtime/shared/auth'
import {Recipient} from '@deslop/runtime/shared/notifications'

import {Identity} from './server.ts'

import {Sessions} from '#sessions/server.ts'
import {StatusJson, WhoisJson} from '#tailnet/contract.ts'
import type {Status} from '#tailnet/contract.ts'
import {Tailnet, machineCaller} from '#tailnet/server.ts'

// Two Tailscale accounts whose ids differ only past 2^53, as `tailscale` writes them.
const OWN = '9007199254740993'
const ELSE = '9007199254740992'
const SIGN_IN = ['SignIn', 'Sign in first']
const NO_ACCESS = ['Refused', 'This account has no access']

const OWNER = UserId.make('github:1')
const FORMER = UserId.make('github:2')
const PROFILES = {
	[ELSE]: `{"DisplayName": "Else", "ID": ${ELSE}, "LoginName": "else@example.com"}`,
	[OWN]: `{"DisplayName": "Owner", "ID": ${OWN}, "LoginName": "owner-login@github"}`
}
// What `tailscale whois` says of each device, by its address.
const DEVICES: Readonly<Record<string, string>> = {
	'100.64.0.1': `{"Node": {"User": ${OWN}}, "UserProfile": ${PROFILES[OWN]}}`,
	'100.64.0.2': `{"Node": {"User": ${ELSE}}, "UserProfile": ${PROFILES[ELSE]}}`,
	'100.64.0.3': `{"Node": {"User": ${OWN}, "Tags": ["tag:server"]}, "UserProfile": ${PROFILES[OWN]}}`,
	'100.64.0.4': `{"Node": {"User": ${OWN}, "Sharer": ${ELSE}}, "UserProfile": ${PROFILES[OWN]}}`,
	'100.64.0.5': `{"Node": {"User": ${OWN}, "Hostinfo": {"ShareeNode": true}}, "UserProfile": ${PROFILES[OWN]}}`,
	'100.64.0.6': `{"Node": {"User": ${OWN}}, "UserProfile": ${PROFILES[ELSE]}}`
}

// One database, as the Gateway that lets `admins` in reads it.
function layerSessions(admins: string) {
	return Layer.provideMerge(
		Sessions.layer,
		Layer.merge(
			ConfigProvider.layer(ConfigProvider.fromUnknown({GITHUB_ADMINS: admins})),
			Layer.succeed(
				Origins,
				Origins.of({
					app: new URL('https://gateway.example.test'),
					domain: Option.some({
						gateway: new URL('https://gateway.example.test'),
						traces: new URL('https://scope.example.test')
					})
				})
			)
		)
	)
}

const outage = AuthError.make({message: 'tailscaled is not running', reason: AuthReason.cases.Unavailable.make({})})

// What `tailscale status` says of this machine, with whatever else it says of it.
function statusOf(more: string) {
	return asAuthError('Cannot read the tailnet owner')(
		Schema.decodeEffect(StatusJson)(
			`{"Self": {"UserID": ${OWN}${more}}, "User": {"${ELSE}": ${PROFILES[ELSE]}, "${OWN}": ${PROFILES[OWN]}}}`
		)
	)
}

function layerIdentity(status: Effect.Effect<Status, AuthError>) {
	return Identity.layer.pipe(
		Layer.provideMerge(layerSessions('1')),
		Layer.provide(
			Layer.succeed(Tailnet, {
				status,
				whois: Effect.fn('Tailnet.whois')(function* (address: string) {
					const answer = DEVICES[address]
					if (Predicate.isUndefined(answer)) return yield* outage
					return yield* asAuthError('Cannot identify the tailnet caller')(Schema.decodeEffect(WhoisJson)(answer))
				})
			})
		)
	)
}

const store = Layer.merge(layerMemoryStore, NodeCrypto.layer)
const machine = machineCaller(Headers.fromInput({[CLIENT_HEADER]: '127.0.0.1'}), 'Only this machine')
const browser = {address: Option.none(), browser: 'Safari', name: 'owner-login'}

// The Gateway that let someone else in, on the same database.
const before = layerSessions('2').pipe(Layer.fresh, Layer.build, Effect.map(Context.get(Sessions)))

// Who an app is told is asking, or why nobody is.
const named = Effect.fnUntraced(function* (caller: {readonly address?: string; readonly session?: string}) {
	return Result.match(
		yield* Effect.result(
			(yield* Identity).resolve(
				yield* machine,
				IdentifyRequest.make({
					address: Option.fromUndefinedOr(caller.address),
					purpose: 'use',
					session: Option.map(Option.fromUndefinedOr(caller.session), Redacted.make<string>)
				})
			)
		),
		{
			onFailure: error => [error.reason._tag, error.message],
			onSuccess: account => [account.id, account.name, account.signOut]
		}
	)
})

it.layer(Layer.provideMerge(layerIdentity(statusOf('')), store))(test => {
	test.effect(
		'names the owner by their session, their own untagged device and this machine, and nobody else at all',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			// Someone let in before is still signed in, in the same database, when this Gateway starts.
			const theirs = yield* (yield* before).create({...browser, name: 'former-login'})

			assert.deepStrictEqual(yield* named({session: yield* sessions.create(browser)}), [OWNER, 'owner-login', true])
			assert.deepStrictEqual(yield* named({address: '100.64.0.1'}), [OWNER, 'owner-login', false])
			assert.deepStrictEqual(yield* named({address: '127.0.0.1'}), [OWNER, 'owner-login', false])

			assert.deepStrictEqual(yield* named({session: theirs}), NO_ACCESS)
			// Not even from the owner's own device: the browser says who it is.
			assert.deepStrictEqual(yield* named({address: '100.64.0.1', session: theirs}), NO_ACCESS)
			// Another account of the tailnet, a tagged device, one shared in, one it is shared with, and a profile that is not the device's.
			for (const address of ['100.64.0.2', '100.64.0.3', '100.64.0.4', '100.64.0.5', '100.64.0.6']) {
				assert.deepStrictEqual(yield* named({address}), SIGN_IN, address)
			}
			assert.deepStrictEqual(yield* named({address: '203.0.113.4'}), SIGN_IN)
			assert.deepStrictEqual(yield* named({session: 'made up'}), SIGN_IN)
			assert.deepStrictEqual(yield* named({}), SIGN_IN)
			// Tailscale that does not answer names nobody, and says so rather than asking for a sign-in.
			assert.strictEqual((yield* named({address: '100.64.0.9'}))[0], 'Unavailable')
		})
	)

	test.effect(
		'believes only the address the runtime derived, never what a caller says of itself',
		Effect.fnUntraced(function* () {
			const identity = yield* Identity
			const forged = Headers.fromInput({
				'tailscale-user-login': 'owner-login@github',
				'x-deslop-on-behalf-of': OWNER,
				'x-forwarded-for': '100.64.0.1',
				'x-real-ip': '127.0.0.1'
			})
			assert.strictEqual((yield* Effect.flip(identity.caller(forged, 'use'))).reason._tag, 'SignIn')
			const cookie = Headers.fromInput({cookie: `${SESSION_COOKIE}=${yield* (yield* Sessions).create(browser)}`})
			assert.strictEqual((yield* identity.caller(cookie, 'use')).id, OWNER)
		})
	)

	test.effect(
		'tells which phones are still the owner’s, in the order asked',
		Effect.fnUntraced(function* () {
			const identity = yield* Identity
			const sessions = yield* Sessions
			const secret = yield* sessions.create(browser)
			const phone = Option.getOrThrow(yield* sessions.current(secret, 'verify')).id
			const former = yield* before
			const theirs = Option.getOrThrow(
				yield* former.current(yield* former.create({...browser, name: 'former-login'}), 'verify')
			).id
			const asked = identity.recipients(yield* machine, [
				Recipient.make({owner: FORMER, session: Option.none()}),
				Recipient.make({owner: OWNER, session: Option.some(phone)}),
				Recipient.make({owner: OWNER, session: Option.none()}),
				Recipient.make({owner: FORMER, session: Option.some(theirs)}),
				Recipient.make({owner: OWNER, session: Option.some(theirs)})
			])
			assert.deepStrictEqual(yield* asked, ['denied', 'admin', 'admin', 'denied', 'denied'])
			yield* sessions.remove(phone)
			assert.deepStrictEqual(yield* asked, ['denied', 'denied', 'admin', 'denied', 'denied'])
		})
	)
})

it.layer(Layer.provideMerge(layerIdentity(statusOf(', "Tags": ["tag:server"]')), store))(test =>
	test.effect(
		'a tagged machine belongs to nobody, so neither it nor any device is the owner’s',
		Effect.fnUntraced(function* () {
			for (const address of ['127.0.0.1', '100.64.0.1']) {
				assert.deepStrictEqual(yield* named({address}), SIGN_IN, address)
			}
		})
	)
)

it.layer(Layer.provideMerge(layerIdentity(outage), store))(test =>
	test.effect(
		'without Tailscale this machine is still the owner’s, and another device is an outage',
		Effect.fnUntraced(function* () {
			assert.deepStrictEqual(yield* named({address: '127.0.0.1'}), [OWNER, OWNER, false])
			assert.strictEqual((yield* named({address: '100.64.0.1'}))[0], 'Unavailable')
		})
	)
)

it.layer(store)(test =>
	test.effect(
		'does not start without exactly one account to let in',
		Effect.fnUntraced(function* () {
			const starts = yield* Effect.forEach(
				['', '0', '1,2', 'someone', '7'],
				admins => layerSessions(admins).pipe(Layer.build, Effect.isSuccess, Effect.scoped),
				{concurrency: 1}
			)
			assert.deepStrictEqual(starts, [false, false, false, false, true])
		})
	)
)
