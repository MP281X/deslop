import SwiftUI

// Where each tile of a grid stands, worked out rather than measured, so a place in it is the same place at another width.
struct TileGrid: Equatable {
  static let gap: CGFloat = 8
  private static let leadLines = 3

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

  // One of the grid's cells: a tile, or the room the leading one takes.
  struct Cell: Identifiable {
    let id: String
    let tile: TileContent?
  }

  let columns: Int
  let tile: CGSize
  // The first, two columns wide beside three lines of the others.
  let lead: CGSize?

  init(_ shape: TileShape, tiles: Int, wide: Bool, width: CGFloat) {
    columns = max(wide ? shape.wide : shape.narrow, 1)
    let side = max((width - Self.gap * CGFloat(columns - 1)) / CGFloat(columns), 0)
    tile = CGSize(width: side, height: side / shape.shape)
    lead = shape.leads && columns > 2 && tiles > 1
      ? CGSize(width: side * 2 + Self.gap, height: (tile.height + Self.gap) * CGFloat(Self.leadLines) - Self.gap) : nil
  }

  // How many cells the leading tile takes beyond its own.
  private var taken: Int { lead == nil ? 0 : 2 * Self.leadLines - 1 }

  func cells(_ tiles: [TileContent]) -> [Cell] {
    guard lead != nil else { return tiles.map { Cell(id: $0.id, tile: $0) } }
    var rest = tiles.dropFirst()
    let beside = (0..<columns * Self.leadLines).map { at in
      let next = at % columns < 2 ? nil : rest.popFirst()
      return Cell(id: next?.id ?? "\(at)", tile: next)
    }
    return beside + rest.map { Cell(id: $0.id, tile: $0) }
  }

  // The tile a line begins with, and how far into it the line is.
  func place(_ y: CGFloat, in tiles: [TileContent]) -> Place? {
    let step = tile.height + Self.gap
    // Pulled past its end, it stands at its last line.
    let line = min(max(Int(y / step), 0), (tiles.count + taken - 1) / columns)
    let leading = lead != nil && line < Self.leadLines
    let at = leading ? 0 : line * columns - taken
    guard y > 1, !tiles.isEmpty else { return nil }
    return Place(id: tiles[at].id, at: at, fraction: leading ? y / (step * CGFloat(Self.leadLines)) : y / step - CGFloat(line))
  }

  func top(_ place: Place) -> CGFloat {
    let at = place.at
    let step = tile.height + Self.gap
    if lead != nil, at < 1 + (columns - 2) * Self.leadLines { return at == 0 ? place.fraction * step * CGFloat(Self.leadLines) : (CGFloat((at - 1) / (columns - 2)) + place.fraction) * step }
    return (CGFloat((at + taken) / columns) + place.fraction) * step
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
