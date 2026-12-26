// What a run needs to know of the quarry, as gardens-places.js has it for the gardens: numbers only. The pool's floor lies at 35.1, its water stands at 36
export const QUARRY = {
  start: { x: -440, z: -250, yaw: -2.86, to: [-449.3, -282] },
  // where the bridge, the sledge, the swimming stone, the crane and the standing hill carry on by themselves: things.quarry (bridge, sledge, way.ferry, way.lift, way.gate)
  way: [[-440, 64, -250], [-449, 64, -282], [-460.5, 64, -321], [-466, 64, -330], [-476, 64, -328], [-490, 64, -327], [-500, 63.4, -325], [-541, 52, -326], [-538, 52, -335], [-531, 52, -339.5], [-531, 37.7, -353], [-532, 37.6, -358.2], [-532, 37.6, -403], [-518.7, 37.6, -426.6], [-492, 37.6, -432], [-452.6, 37.6, -420], [-444, 37.2, -420], [-439, 38.6, -420], [-396, 76, -411], [-406, 74, -392], [-408, 74, -372], [-411, 74, -352], [-395, 66.5, -318], [-388, 64, -290], [-386, 64, -277]],
  stations: [[-446.5, 64, -270], [-463, 64, -331], [-548, 52, -334], [-438, 37.2, -414], [-399, 74, -404], [-411, 74, -360]],
  wood: [], lure: { x: -385, y: 64, z: -268, r: 16 }, water: 36,
  // warm wind over the kiln: from the balcony's west corner one is at the Mason in 18 s. Three small ones round the Mason's floor bring whoever flew off back up
  wind: [-487, 57, -352],
}
