import {mountWall} from '@deslop/runtime/web/wall'

// Sign-in is Gateway's own, so its page offers it rather than leaving for it.
mountWall({app: 'gateway', name: 'Gateway', signIn: 'manual', tiles: 8})
