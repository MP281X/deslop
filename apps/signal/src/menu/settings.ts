// The controls follow the player across folds and reloads. No world or
// combat switches: everyone in the shared street plays by the same rules.
import {Option, Schema, pipe} from 'effect'

const KEY = 'signal-hand'
const Level = Schema.Finite.check(Schema.isBetween({maximum: 1, minimum: 0}))
class Preferences extends Schema.Class<Preferences, {readonly brand: unique symbol}>('Signal/Preferences')({
	camera: Level,
	corner: Schema.Boolean,
	left: Schema.Boolean,
	open: Schema.Boolean,
	settings: Schema.Boolean,
	sound: Level
}) {}
export const hand = {
	...pipe(
		Option.liftThrowable(() => localStorage.getItem(KEY))(),
		Option.flatMap(Schema.decodeUnknownOption(Schema.fromJsonString(Preferences))),
		Option.map(value => ({
			camera: value.camera,
			corner: value.corner,
			left: value.left,
			open: value.open,
			settings: value.settings,
			sound: value.sound
		})),
		Option.getOrElse(() => ({camera: 0.5, corner: false, left: false, open: false, settings: false, sound: 1}))
	)
}
export const save = Option.liftThrowable(() => {
	Option.map(Schema.encodeOption(Schema.fromJsonString(Preferences))(Preferences.make(hand)), value => {
		localStorage.setItem(KEY, value)
	})
})
