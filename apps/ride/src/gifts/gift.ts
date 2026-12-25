import type {Game} from '#game/game.ts'
import type {Rider} from '#game/rider.ts'
import type {Variant} from '#game/variant.ts'

// Before every step of every rider, the carrier included: `rider.bend` changes what pulls at it in this step, `rider.nudge` moves it.
export type Touch = (rider: Rider, dt: number) => void

// What one rider is given. Everybody knows who carries what, so a gift can also change a friend near you without a message. `give` hands it to a carrier, and what it has to remember it keeps to itself. Rules only, no drawing.
export type Gift = Variant & {readonly give: (carrier: Rider, game: Game) => Touch}
