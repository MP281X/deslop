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

  // Between a tile and the next one down.
  let gap: CGFloat
  let frames: [CGRect]
  // How each stands in its frame where that is not the whole of it.
  let panels: [TileShape.Panel]

  var height: CGFloat { frames.map(\.maxY).max() ?? 0 }

  init(_ shape: TileShape, tiles: Int, width: CGFloat) {
    // A manga page, about a phone wide for each of its slabs.
    if let page = shape.pages?.min(by: { abs(width / CGFloat($0.slabs) - 440) < abs(width / CGFloat($1.slabs) - 440) }) {
      gap = 0
      panels = Array(page.panels.prefix(tiles))
      frames = panels.map { CGRect(x: $0.box.x * width, y: $0.box.y * width, width: $0.box.width * width, height: $0.box.height * width) }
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
  }

  private init(gap: CGFloat, frames: [CGRect], panels: [TileShape.Panel]) {
    self.gap = gap
    self.frames = frames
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
    return Path {
      let points = [corners.first.first, corners.first.second, corners.second.first, corners.second.second].map { point($0, in: rect) }
      $0.move(to: CGPoint(x: (points[3].x + points[0].x) / 2, y: (points[3].y + points[0].y) / 2))
      for (at, corner) in points.enumerated() { $0.addArc(tangent1End: corner, tangent2End: points[(at + 1) % 4], radius: Self.round) }
      $0.closeSubpath()
    }
  }

  // A strip along its foot, as long as a share of it, from the right as a manga's pages go. The share counts between its round corners, so the first pages show too, and a whole one covers all of it.
  func foot(_ share: CGFloat, height: CGFloat) -> some Shape {
    Foot(outline: self, share: share, height: height)
  }

  private struct Foot: Shape {
    let outline: TileOutline
    let share: CGFloat
    let height: CGFloat

    func path(in rect: CGRect) -> Path {
      let from = outline.point(outline.corners.second.first, in: rect)
      let end = outline.point(outline.corners.second.second, in: rect)
      let corner = TileOutline.round / max(hypot(end.x - from.x, end.y - from.y), 1)
      let along = share < 1 ? corner + (1 - 2 * corner) * share : 2
      let to = CGPoint(x: from.x + (end.x - from.x) * along, y: from.y + (end.y - from.y) * along)
      // Past both ends, where the outline cuts it.
      let start = CGPoint(x: from.x + rect.width, y: from.y + (from.y - end.y) / max(from.x - end.x, 1) * rect.width)
      return Path {
        $0.addLines([start, to, CGPoint(x: to.x, y: to.y - height), CGPoint(x: start.x, y: start.y - height)])
        $0.closeSubpath()
      }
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
