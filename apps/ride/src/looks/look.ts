import type {Stage} from './stage.ts'

import type {Camera} from '#game/camera.ts'
import type {Variant} from '#game/variant.ts'
import type {World} from '#game/world.ts'

// What draws one frame, all of it: `stage.share` first, then everything one sees. Another look may draw the next one, so it leaves WebGL as it found it: depth test on, no culling, no blending, the screen as target.
export type Picture = {readonly draw: (world: World, camera: Camera) => void}

// `make` gets everything ready and hands back between its steps (`yield`), so the look before it goes on drawing meanwhile.
export type Look = Variant & {readonly make: (stage: Stage) => Generator<void, Picture>}
