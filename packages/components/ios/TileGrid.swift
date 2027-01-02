import SwiftUI

// A feed owns one layout. Scrolling reads it; a new width invalidates both halves together.
@MainActor
final class PictureLayout {
  let shape: TileShape
  private let count: Int
  private var width: CGFloat?
  private var whole, rest: TileGrid?

  init(shape: TileShape, count: Int) {
    self.shape = shape
    self.count = count
  }

  func grid(width: CGFloat, tabletop: Bool) -> TileGrid? {
    guard count > 0 else { return nil }
    if self.width != width {
      self.width = width
      whole = TileGrid(shape, tiles: count, width: width)
      rest = nil
    }
    guard tabletop else { return whole }
    if rest == nil { rest = whole?.rest(width: width) }
    return rest
  }
}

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

  // Between a tile and the next one down.
  let gap: CGFloat
  let frames: [CGRect]
  // How each stands in its frame where that is not the whole of it.
  let panels: [TileShape.Panel]

  let height: CGFloat

  init(_ shape: TileShape, tiles: Int, width: CGFloat) {
    // A manga page, about a phone wide for each of its slabs.
    if let page = shape.pages?.min(by: { abs(width / CGFloat($0.slabs) - 440) < abs(width / CGFloat($1.slabs) - 440) }) {
      gap = 0
      panels = Array(page.panels.prefix(tiles))
      frames = panels.map { CGRect(x: $0.box.x * width, y: $0.box.y * width, width: $0.box.width * width, height: $0.box.height * width) }
      height = frames.map(\.maxY).max() ?? 0
      return
    }
    // Each picture in its own shape, about as many columns as make a tile 140 points wide.
    let wall = shape.walls?.min { abs(width / CGFloat($0.columns) - 140) < abs(width / CGFloat($1.columns) - 140) }
    let columns = CGFloat(wall?.columns ?? 1)
    let share = CGFloat(wall?.gap ?? 0)
    let side = max(width / (columns + (columns - 1) * share), 0)
    let gap = side * share
    self.gap = gap
    panels = []
    frames = (wall?.boxes ?? []).prefix(tiles).map {
      CGRect(
        x: CGFloat($0.column) * (side + gap), y: $0.top * side,
        width: CGFloat($0.span) * (side + gap) - gap, height: $0.height * side)
    }
    height = frames.map(\.maxY).max() ?? 0
  }

  private init(gap: CGFloat, frames: [CGRect], panels: [TileShape.Panel]) {
    self.gap = gap
    self.frames = frames
    height = frames.map(\.maxY).max() ?? 0
    self.panels = panels
  }

  // All but the first, which stands above the hinge of a half-open Duo: three columns, each tile in its own shape where the least stands yet. A manga's covers stand whole, as its slants only fit the full page.
  func rest(width: CGFloat) -> TileGrid {
    let columns = 3
    let gap = panels.isEmpty ? gap : 8
    let side = (width - gap * CGFloat(columns - 1)) / CGFloat(columns)
    var feet = Array(repeating: CGFloat.zero, count: columns)
    let places = frames.dropFirst().map { frame in
      let column = feet.indices.reduce(0) { feet[$1] < feet[$0] - 0.5 ? $1 : $0 }
      let place = CGRect(x: CGFloat(column) * (side + gap), y: feet[column], width: side, height: panels.isEmpty ? side * frame.height / max(frame.width, 1) : side / 0.7)
      feet[column] = place.maxY + gap
      return place
    }
    return TileGrid(gap: gap, frames: places, panels: panels.isEmpty ? [] : places.map { .straight($0.size) })
  }

  // The first tile still in view under a line, and how far into it the line is.
  func place(_ y: CGFloat, in tiles: [TileContent]) -> Place? {
    // Pulled past its end, it stands at its last tile.
    guard y > 1, let at = frames.firstIndex(where: { $0.maxY + gap > y }) ?? frames.indices.last, at < tiles.count else { return nil }
    return Place(id: tiles[at].id, at: at, fraction: (y - frames[at].minY) / max(frames[at].height, 1))
  }

  // The same view among other tiles. Pictures in their own shapes stand from the foot up, so each older than a change keeps its distance to there. A manga page stays where it is: reading a chapter moves it to the top, and the page must not follow.
  func held(_ place: Place, to next: [TileContent], in after: TileGrid) -> Place? {
    guard !next.isEmpty else { return place }
    if !panels.isEmpty {
      // Never found anew from where the page is, as each time could settle on a panel a little higher.
      let at = min(place.at, next.count - 1)
      return Place(id: next[at].id, at: at, fraction: place.fraction)
    }
    return after == self ? place.kept(in: next) : after.place(top(place) + after.height - height, in: next)
  }

  func top(_ place: Place) -> CGFloat {
    guard place.at < frames.count else { return 0 }
    return frames[place.at].minY + place.fraction * frames[place.at].height
  }
}

// A tile's outline: the whole of its frame or the slanted panel it is, with round corners. A fold turns one into the other's shape.
struct TileOutline: Shape, Equatable {
  // How round a slanted panel's corners are.
  private static let round: CGFloat = 12
  let isSlanted: Bool
  // The middle of what shows of it, as shares of the frame.
  let centre: UnitPoint
  typealias Corner = AnimatablePair<CGFloat, CGFloat>

  // Clockwise from the top left, as shares of the frame.
  var corners: AnimatablePair<AnimatablePair<Corner, Corner>, AnimatablePair<Corner, Corner>>
  var animatableData: AnimatablePair<AnimatablePair<Corner, Corner>, AnimatablePair<Corner, Corner>> {
    get { corners }
    set { corners = newValue }
  }

  init(_ panel: TileShape.Panel?) {
    isSlanted = panel != nil
    centre = panel.map { UnitPoint(x: $0.centre.x, y: $0.centre.y) } ?? .center
    let points = panel?.corners.map { Corner($0.x, $0.y) } ?? []
    let all = points.count == 4 ? points : [Corner(0, 0), Corner(1, 0), Corner(1, 1), Corner(0, 1)]
    corners = AnimatablePair(AnimatablePair(all[0], all[1]), AnimatablePair(all[2], all[3]))
  }

  private func point(_ corner: Corner, in rect: CGRect) -> CGPoint {
    CGPoint(x: rect.minX + corner.first * rect.width, y: rect.minY + corner.second * rect.height)
  }

  func path(in rect: CGRect) -> Path {
    // Core Animation rounds this one by itself, where any other outline is a mask.
    if !isSlanted { return RoundedRectangle.tile.path(in: rect) }
    // From the right, turning left along the top. The clip follows the same corners through a fold.
    let points = [corners.first.second, corners.first.first, corners.second.second, corners.second.first].map { point($0, in: rect) }
    func near(_ corner: CGPoint, toward end: CGPoint) -> CGPoint {
      let dx = end.x - corner.x
      let dy = end.y - corner.y
      let share = Self.round / max(hypot(dx, dy), 1)
      return CGPoint(x: corner.x + dx * share, y: corner.y + dy * share)
    }
    return Path { path in
      for (at, corner) in points.enumerated() {
        let start = near(corner, toward: points[(at + 3) % 4])
        if at == 0 { path.move(to: start) } else { path.addLine(to: start) }
        path.addQuadCurve(to: near(corner, toward: points[(at + 1) % 4]), control: corner)
      }
      path.closeSubpath()
    }
  }
}

// What was read of a tile, from its right, as `readEdge` cuts it on the web. It reaches past the tile on the other sides, which cut it themselves, so no light line is left along them.
struct ReadShare: Shape {
  var outline: TileOutline
  let share: CGFloat
  private var lean: CGFloat

  init(outline: TileOutline, share: CGFloat) {
    self.outline = outline
    self.share = share
    let (top, foot) = (outline.corners.first, outline.corners.second)
    lean = (top.first.first + top.second.first < foot.first.first + foot.second.first ? -0.28 : 0.28) * share * (1 - share)
  }

  var animatableData: AnimatablePair<TileOutline.AnimatableData, CGFloat> {
    get { AnimatablePair(outline.animatableData, lean) }
    set { (outline.animatableData, lean) = (newValue.first, newValue.second) }
  }

  func path(in rect: CGRect) -> Path {
    if share >= 1 { return Path(rect) }
    func along(_ from: TileOutline.Corner, _ to: TileOutline.Corner, _ part: CGFloat) -> CGPoint {
      CGPoint(x: from.first + (to.first - from.first) * part, y: from.second + (to.second - from.second) * part)
    }
    // Less of a side that is higher is as much of the tile.
    let right = outline.corners.second.first.second - outline.corners.first.second.second
    let left = outline.corners.second.second.second - outline.corners.first.first.second
    let middle = share - share * (1 - share) * (right - left) / (right + left)
    let top = along(outline.corners.first.second, outline.corners.first.first, middle - lean)
    let foot = along(outline.corners.second.first, outline.corners.second.second, middle + lean)
    func across(_ y: CGFloat) -> CGFloat { rect.minX + (top.x + (foot.x - top.x) * (y - top.y) / (foot.y - top.y)) * rect.width }
    return Path { path in
      path.addLines([
        CGPoint(x: across(0), y: rect.minY), CGPoint(x: rect.maxX + rect.width, y: rect.minY),
        CGPoint(x: rect.maxX + rect.width, y: rect.maxY), CGPoint(x: across(1), y: rect.maxY)
      ])
      path.closeSubpath()
    }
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
