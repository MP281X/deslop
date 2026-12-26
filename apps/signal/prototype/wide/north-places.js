// The end of a run, in the north: where everything lies. Numbers only, node can read it too
// a white sheet of paper over the edge of the cliff; before it the lake of ink, and in the lake the one that has watched all the time
export const STAGE = { x: -20, y: 152.6, z: -606, w: 44, d: 44, yaw: 0 }
export const LAKE = { x: -20, y: 150.4, shore: [[-94, -636], [58, -636], [74, -650], [72, -690], [104, -716], [112, -790], [60, -862], [-100, -862], [-150, -786], [-146, -694], [-118, -662]] } // the ground under it is level with it: one walks on it, a hand deep
// metres to the shore, below 0 in the ink
export const shore = (x, z) => { let d = 1e9, ins = false; const L = LAKE.shore; for (let i = 0, j = L.length - 1; i < L.length; j = i++) { const [a, b] = L[i], [c, e] = L[j]; if (b > z !== e > z && x < (c - a) * (z - b) / (e - b) + a) ins = !ins; const X = c - a, Z = e - b, u = Math.max(0, Math.min(1, ((x - a) * X + (z - b) * Z) / (X * X + Z * Z))); d = Math.min(d, Math.hypot(x - a - X * u, z - b - Z * u)) } return ins ? -d : d }
// one corner of the sheet is bent up: beyond the crease it rises over RAMP metres to UP. q: metres beyond the crease
const { SQRT1_2: H, max, min } = Math
export const FOLD = { at: 22 * H, ramp: 3.4, up: 2.2 }, crease = (x, z) => ((STAGE.x - x) + (z - STAGE.z)) * H - FOLD.at
export const rise = (x, z) => FOLD.up * max(0, min(1, crease(x, z) / FOLD.ramp))
export const on = (x, z, m = 0) => Math.abs(x - STAGE.x) < STAGE.w / 2 + m && Math.abs(z - STAGE.z) < STAGE.d / 2 + m
// six folded paper screens: x, z, yaw. The middle twelve metres stay free
export const SCREENS = [[-33, -615, 0.5], [-7, -616, -0.6], [-4, -603, 1.3], [-10, -592, 0.2], [-27, -591, -0.4], [-36, -601.5, 1.5]].map(([x, z, yaw]) => ({ x, y: STAGE.y + rise(x, z), z, yaw, w: 4.2, h: 2.5, d: 0.5, hp: 3 }))
// the fingers that hold it down: x of each, how far its tip lies on the sheet
export const FINGERS = [[-39.5, 4.2, 0.92], [-33, 5.6, 1], [-26.4, 4.8, 0.96], [-13.6, 4.8, 0.96], [-7, 5.6, 1], [-0.5, 4.2, 0.92]]
// the mask: how high its middle is and how far it leans, before and after it has moved
export const FACE = { x: -20, z: -742, tall: 244, rest: { y: 247, z: -742, lean: -0.10, roll: 0.05 }, near: { y: 200, z: -817, lean: 0.20, roll: -0.03 }, long: 4.2 }
// the way there from the red door on the shelf (94, -662): bone steps through the ink along the edge of the cliff, in between the two middle fingers and up. [x, z, across, yaw, height above the ink]
export const STEPS = [[72, -649, 4.2, 0.4, 0.3], [65, -645, 3.6, 1.1, 0.35], [58, -642.5, 4, 0.2, 0.3], [51, -641, 3.4, 0.8, 0.4], [44, -641.5, 4.2, 1.3, 0.3], [37, -640.5, 3.4, 0.5, 0.35], [30, -641.5, 3.8, 0.1, 0.3], [23, -642, 3.5, 0.9, 0.4], [16, -643, 4.2, 0.3, 0.3], [9, -643.5, 3.5, 1.2, 0.35], [2, -643.5, 3.8, 0.6, 0.3], [-5, -643, 3.6, 0.2, 0.35], [-12, -641.5, 4, 1.0, 0.4], [-17.5, -637.5, 4.2, 0.4, 0.75], [-20, -632.5, 5, 0.1, 1.35]]
// those who came before: a mask on a stake each, they turn after whoever walks by. [x, z, how tall, how it leans, size]
export const WATCHERS = [[68, -651.5, 4.2, 0.10, 1.6], [55.5, -646.8, 5.6, -0.14, 1.9], [46.5, -646.4, 3.4, 0.16, 1.4], [33.5, -645.8, 6.4, -0.08, 2.1], [20, -647, 4.0, 0.2, 1.6], [12, -648.4, 5.2, -0.18, 1.8], [-1, -648.2, 3.6, 0.12, 1.5], [-8, -647.6, 6.8, 0.06, 2.2]]
export const WINDS = [[-20, -575.5, 7.5], [-50, -604, 7], [10, -604, 7]]
