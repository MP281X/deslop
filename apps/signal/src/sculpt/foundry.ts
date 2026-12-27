// Makes the foundry, by hand: `node src/sculpt/foundry.ts` from this app writes what the page loads and what the rules stand on.
// Its light takes every core of the machine a few minutes.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Run by hand on a developer's machine: a dependency for two files is one too many.
import {writeFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'

import {bakeFoundry} from './foundry-bake.ts'
import {askAll} from './foundry-crew.ts'
import {raiseFoundry} from './foundry-solid.ts'

const found = bakeFoundry(raiseFoundry(), askAll)
writeFileSync('src/foundry/city.bin', gzipSync(found.city, {level: 9}))
writeFileSync('src/places/foundry.json', found.place)
