import SwiftUI

// Where each tile stands, worked out rather than measured, so a place in it is the same place at another width.
struct TileGrid: Equatable {
  // A tile, and how far into it.
  struct Place {
    let id: String
    // Where it stood, for the one that takes its place once it went.
    let at: Int
    let fraction: CGFloat

    // The same place among other tiles.
    func kept(in tiles: [TileContent]) -> Place {
      guard !tiles.isEmpty else { return self }
      let stands = tiles.firstIndex { $0.id == id } ?? min(at, tiles.count - 1)
      return Place(id: tiles[stands].id, at: stands, fraction: fraction)
    }
  }

  let gap: CGFloat
  let frames: [CGRect]

  var height: CGFloat { frames.map(\.maxY).max() ?? 0 }

  init(_ shape: TileShape, tiles: Int, wide: Bool, width: CGFloat) {
    // Each picture in its own shape, about as many columns as make a tile 150 points wide.
    if let wall = shape.walls?.min(by: { abs(width / CGFloat($0.columns) - 150) < abs(width / CGFloat($1.columns) - 150) }) {
      let gap: CGFloat = 3
      let side = max((width - gap * CGFloat(wall.columns - 1)) / CGFloat(wall.columns), 0)
      self.gap = gap
      frames = wall.boxes.prefix(tiles).map {
        CGRect(
          x: CGFloat($0.column) * (side + gap), y: $0.top * side + CGFloat($0.gaps) * gap,
          width: CGFloat($0.span) * (side + gap) - gap, height: $0.height * side)
      }
      return
    }
    let gap: CGFloat = 8
    let columns = max(wide ? shape.wide : shape.narrow, 1)
    let side = max((width - gap * CGFloat(columns - 1)) / CGFloat(columns), 0)
    let tile = CGSize(width: side, height: side / shape.shape)
    // The first, two columns wide beside three lines of the others.
    let lines = 3
    let beside = shape.leads && tiles > 1 ? max(columns - 2, 0) : 0
    self.gap = gap
    frames = (0..<tiles).map { at in
      if beside > 0, at == 0 {
        return CGRect(x: 0, y: 0, width: side * 2 + gap, height: (tile.height + gap) * CGFloat(lines) - gap)
      }
      let near = beside > 0 && at <= beside * lines
      let cell = beside > 0 ? at + 2 * lines - 1 : at
      let (line, column) = near ? ((at - 1) / beside, 2 + (at - 1) % beside) : (cell / columns, cell % columns)
      return CGRect(origin: CGPoint(x: CGFloat(column) * (side + gap), y: CGFloat(line) * (tile.height + gap)), size: tile)
    }
  }

  // The first tile still in view under a line, and how far into it the line is.
  func place(_ y: CGFloat, in tiles: [TileContent]) -> Place? {
    // Pulled past its end, it stands at its last tile.
    guard y > 1, let at = frames.firstIndex(where: { $0.maxY + gap > y }) ?? frames.indices.last, at < tiles.count else { return nil }
    return Place(id: tiles[at].id, at: at, fraction: (y - frames[at].minY) / max(frames[at].height, 1))
  }

  // The same view among other tiles. Those newer than a change are dealt anew, so the oldest in view stays where it is.
  func held(_ place: Place, screen: CGFloat, from tiles: [TileContent], to next: [TileContent], in after: TileGrid) -> Place? {
    let kept = place.kept(in: next)
    guard after != self, frames.count == tiles.count, after.frames.count == next.count else { return kept }
    let y = top(place)
    let stands = Dictionary(uniqueKeysWithValues: next.enumerated().map { ($1.id, $0) })
    guard let old = tiles.indices.last(where: { frames[$0].minY < y + screen && stands[tiles[$0].id] != nil }), let new = stands[tiles[old].id]
    else { return kept }
    return after.place(y + after.frames[new].minY - frames[old].minY, in: next)
  }

  func top(_ place: Place) -> CGFloat {
    guard place.at < frames.count else { return 0 }
    return frames[place.at].minY + place.fraction * frames[place.at].height
  }
}

// Whether a tap at the very top leads to the grid's start. Where the grid runs up to the edge with the clock beside it, such a tap opens a tile, which must not lose the place.
struct TopTap: UIViewRepresentable {
  let leads: Bool

  final class Probe: UIView {
    var leads = true { didSet { setNeedsLayout() } }

    override func layoutSubviews() {
      super.layoutSubviews()
      var around = superview
      while let view = around, !(view is UIScrollView) { around = view.superview }
      (around as? UIScrollView)?.scrollsToTop = leads
    }
  }

  func makeUIView(context: Context) -> Probe { Probe() }

  func updateUIView(_ view: Probe, context: Context) { view.leads = leads }
}
