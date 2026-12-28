// The controls follow the player across folds and reloads. No world or
// combat switches: everyone in the shared street plays by the same rules.
import {Function, Option, Schema, pipe} from 'effect'

const KEY = 'signal-hand'
const NAME_KEY = 'signal-name'
const Level = Schema.Finite.check(Schema.isBetween({maximum: 1, minimum: 0}))
class Preferences extends Schema.Class<Preferences, {readonly brand: unique symbol}>('Signal/Preferences')({
	camera: Level,
	corner: Schema.Boolean,
	left: Schema.Boolean,
	settings: Schema.Boolean,
	sound: Level
}) {}
export const hand = {
	dev: false,
	name: pipe(
		Option.liftThrowable(() => localStorage.getItem(NAME_KEY))(),
		Option.flatMap(Option.fromNullishOr),
		Option.getOrElse(Function.constant(''))
	),
	open: false,
	// Active name shown by the server for this connection (may differ on a temporary clash).
	shownName: '',

	...pipe(
		Option.liftThrowable(() => localStorage.getItem(KEY))(),
		Option.flatMap(Schema.decodeUnknownOption(Schema.fromJsonString(Preferences))),
		Option.map(value => ({
			camera: value.camera,
			corner: value.corner,
			left: value.left,
			settings: value.settings,
			sound: value.sound
		})),
		Option.getOrElse(() => ({camera: 0.5, corner: false, left: false, settings: false, sound: 1}))
	)
}
// A sheet that stops the hands. Beside that of Dev mode one plays on.
export function pauses() {
	return hand.open && !hand.dev
}
export const save = Option.liftThrowable(() => {
	Option.map(Schema.encodeOption(Schema.fromJsonString(Preferences))(Preferences.make(hand)), value => {
		localStorage.setItem(KEY, value)
	})
})
export const saveName = Option.liftThrowable((name: string) => {
	localStorage.setItem(NAME_KEY, name)
})
