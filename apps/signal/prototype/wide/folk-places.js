// Where they live. { region: [{ who, x, z, y?, yaw?, walk?: [[x, z] or [x, y, z] ...], up?: [the wall's outside], v?, pause?, from?: metres along the walk, water?: its height, sees?: [x, y, z] they look at now and then }] }. who: roof fold wave beat crate, the second ones light read tub trunk stool chip (under `<region>2`; chip has his stone 1 m in front of him, yaw points at it; the tub's y is the water's), and the animals birds cat goat tin.
// These are only my guesses. The artist of a region decides: `A.things.folk = { ...A.things.folk, roofs: [...] }` in live(), and what stands here under that name is gone
export const HERE = {
  roofs: [
    { who: 'roof', x: 62, z: 236, y: 60, walk: [[61.6, 236.4], [61.6, 234.0]] },
    { who: 'roof', x: 108, z: 304, y: 68.2, walk: [[109, 301.5], [112.5, 300.5]] },
    { who: 'roof', x: 160.5, z: 289, y: 77, walk: [[160.5, 289.4], [164, 286.6]] },
  ],
  station: [[505.6, 0], [507.2, 0.62], [512.8, 0], [514.4, 0.62], [506.4, 2.5], [513.6, 2.5]].map(([x, from]) => ({ who: 'beat', x, z: -150, y: 52, walk: [[x, -146], [x, -192]], from: from + 4 })),
  gardens: [
    { who: 'wave', x: -273, z: 171, y: 19.15, water: 20, walk: [[-273, 171], [-279, 174]] },
    { who: 'wave', x: -296, z: 154, y: 19.15, water: 20, walk: [[-296, 154], [-291, 151]] },
    { who: 'wave', x: -273.6, z: 237.5, y: 35.4, yaw: 1.2, big: 0.92 },
  ],
  stacked: [
    { who: 'crate', x: 186, z: -309, y: 35, walk: [[187, -308], [202, -308], [203, -314]] },
    { who: 'crate', x: 194, z: -298, y: 35, walk: [[193, -293], [193, -304]] },
  ],
  // the second ones, under names of their own too
  roofs2: [{ who: 'light', x: 99, z: 303, y: 68.25, walk: [[99, 305], [99, 297]] }, { who: 'light', x: 109, z: 266, y: 68.2, yaw: 2 }],
  folded2: [{ who: 'read', x: 111, z: 60, y: 38.05, yaw: 0.5 }, { who: 'read', x: 181, z: -38, y: 66.05, yaw: -1 }],
  gardens2: [{ who: 'tub', x: -280, z: 166, y: 20, yaw: 1 }],
  station2: [{ who: 'trunk', x: 510, z: -158, y: 52.04, walk: [[510, -154], [510, -190]] }],
  stacked2: [{ who: 'stool', x: 190, z: -303, y: 35, yaw: 0.8 }],
  // animals under names of their own, so that a region that brings its people keeps them until it brings its animals too: `roofs_`, `gardens_`, `stacked_`, `station_`, `folded_`
  roofs_: [{ who: 'cat', x: 111, z: 300, y: 68.2, yaw: 1 }, { who: 'birds', x: 113, z: 304.5, y: 68.2 }, { who: 'tin', x: 62.5, z: 256, y: 60 }],
  gardens_: [{ who: 'goat', x: -273, z: 236.8, y: 35.4, r: 4 }, { who: 'goat', x: -258, z: 211, y: 25.2, r: 4, big: 0.8 }, { who: 'birds', x: -256, z: 224.5, y: 30.2, n: 5 }],
  stacked_: [{ who: 'cat', x: 199, z: -300, y: 35, yaw: 0.5 }],
  station_: [{ who: 'birds', x: 510, z: -162, y: 52, r: 2.4 }],
  // the quarry: one carves the hooded statue's little brother, one holds the plan, one waves from the quay; goats on the two ledges
  quarry2: [{ who: 'chip', x: -563, z: -334, y: 52, yaw: 0 }, { who: 'read', x: -450.8, z: -325.2, y: 64, yaw: 0 }, { who: 'wave', x: -436, z: -414, y: 37.2, yaw: 2.6 }],
  quarry_: [{ who: 'goat', x: -425, y: 52, z: -375, r: 7 }, { who: 'goat', x: -409, y: 74, z: -398, r: 5, big: 0.8 }, { who: 'birds', x: -505, y: 39.6, z: -407, n: 6, r: 4 }, { who: 'birds', x: -574, y: 52, z: -338, n: 5, r: 4 }],
}
// a region that is not in the land yet has nobody: they need the ground they were given
const there = (m) => Math.abs(globalThis.things.floor(m.x, m.z, m.y + 1.5) - m.y) < 1.5
export const places = () => { const L = { ...HERE, ...globalThis.things.folk }; for (const k of ['quarry2', 'quarry_']) if (L[k] === HERE[k]) { L[k] = L[k].filter(there); if (!L[k].length) delete L[k] } return L }
