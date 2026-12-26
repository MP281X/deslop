// The great station, home of the Conductor: a hall in the edge of the high plain, trains on three levels, everything on one beat. Brick, black iron, yellow glass
import { seed } from './kit.js'
import { stationArt, stationBrick, stationIron, stationFloor, stationFlap } from './station-sheet.js'
import { X, W, S, N, STAGE, LINES_, FLOOR, cut, town, inHall, SHED } from './station-land.js'
import { hall } from './station-hall.js'
import { platform } from './station-platform.js'
import { greatClock, podium, down } from './station-heart.js'
import { front, inside, tower } from './station-front.js'
import { way } from './station-way.js'
import { dress } from './station-dress.js'
import { voice } from './station-sound.js'
import { shed, BERTHS } from './station-shed.js'
import { rails } from './station-rails.js'
import { cradle, TWO } from './station-cradle.js'
import { endless } from './station-endless.js'
import { van } from './station-van.js'
import { lights } from './station-light.js'
import { dealtYard } from './station-yard.js'
import { acts } from './station-acts.js'
import { GLOBES } from './station-kit.js'
import { box, signals } from './station-box.js'
import { cistern, jet } from './station-jet.js'
import { glass, patches, hands, flaps, beacons, lanes, trains, arms, leaves, toys, table, sleepers, plates, steam, belt, warm, folk } from './station-live.js'
export default {
  name: 'station', at: [510, -170], reach: 190, town, sunny: (x, z) => (inHall(x, z, 24) ? 1 : 0), stage: STAGE, see: [[470, 98, -40]],
  kinds: { rwart: { sheet: stationArt }, rwlit: { sheet: stationArt, glow: 1 }, rwbrick: { sheet: stationBrick }, rwiron: { sheet: stationIron }, rwfloor: { sheet: stationFloor }, rwflap: { sheet: stationFlap }, rwflag: { sheet: 'pave' } },
  ground: cut,
  build(K) { seed(32); GLOBES.length = 0; const n0 = K.casters.length, L = { beacons: [], dials: [], flaps: [], arms: [], leaves: [] }, h = hall(K); platform(K, L); greatClock(K, L); podium(K, L); down(K); front(K, L, h.panes); inside(K); tower(K, L); way(K, L); shed(K, L); cradle(K); dress(K, L); rails(K); box(K); cistern(K, L); van(K); dealtYard(K)
    // what throws the far shadow: the piers of the west wall, so that the sun falls in stripes over the floor, not the roof
    K.casters.length = n0; for (const z of LINES_) K.cast(X - W - 1.2, z, 1.6, 2.4, 87); K.cast(X - W + 1, -118, 9, 3, 108); K.cast(X + W - 1, -118, 9, 3, 108); K.cast(X, -118, 20, 3, 95); K.cast(465, -109, 8.5, 8.5, 150); for (let i = 0; i < SHED.n; i++) { const a = SHED.a0 + (i + 0.5) * SHED.d, R = (SHED.R0 + SHED.R1) / 2; i === 7 || K.cast(SHED.x + Math.sin(a) * R, SHED.z - Math.cos(a) * R, 5.6, (SHED.R1 - SHED.R0) / 2, SHED.y + SHED.H, -a) }
    K.spot({ x: STAGE.x, y: STAGE.y, z: STAGE.z, R: STAGE.r, boss: 1 }); void S; void N; void FLOOR; return { ...L, globes: GLOBES.filter(([x, y, z]) => Math.abs(x - X) < 27.5 && z < -121 && z > -250 && y < 110), berths: BERTHS, panes: h.panes, cells: h.cells, zs: h.zs } },
  live(A, D) { glass(A, D.panes); patches(A, D); hands(A, D.dials); flaps(A, D.flaps); beacons(A, D.beacons); lanes(A); const S = trains(A); arms(A, D.arms); leaves(A, D.leaves); toys(A, D.toy, S); table(A, D.table, S); sleepers(A, D.berths, S); plates(A); belt(A); warm(A); folk(A); (A.things.twos ??= []).push(TWO); voice(A); steam(A, D.berths); signals(A); jet(A); endless(A, S); lights(A); acts(A, D.globes, S) } }
