internal import DeslopComponents
import SwiftUI

// How a save lies on the page it has, as `packed.ts` of the components packs it on the web: its picture large over the first columns, and the blocks of what it
// says down each column in turn, closing up around it.
struct SavePack {
  // Between two blocks, both ways, and around the page.
  static let gap: CGFloat = 16
  // The most of the screen's height the large picture takes, so that what it is stays in sight.
  private static let alone: CGFloat = 0.6
  private static let beside: CGFloat = 0.82
  // How much taller or shorter than itself the large picture may be cut, to leave less empty.
  private static let cuts: [CGFloat] = [1, 0.96, 0.92, 0.88, 0.84, 1.04]
  // The least of a tall picture that a page with few words shows, to fill what they leave.
  private static let shown: CGFloat = 0.5
  // What the large picture may leave empty beside a column before it grows.
  private static let empty: CGFloat = 160

  // `least` and `most` are how high a block may stand, where it ends with pictures. A wide one takes two columns where there are two.
  struct Block {
    let height, least, most: CGFloat
    let wide: Bool
  }

  // The page under the clock and over the buttons, and how far the picture reaches over it, up to the screen's own edge.
  struct Room: Equatable {
    let size: CGSize
    var over: CGFloat = 0
    // The narrowest column a line reads well in, at the size of its letters.
    let least: CGFloat
  }

  // `height` is the large picture's, and `span` how many columns it is wide.
  struct Stand {
    var columns: Int
    var height: CGFloat
    var span: Int
    var width: CGFloat
  }

  let stand: Stand
  let columns: [Int]
  let tops, heights: [CGFloat]
  let length: CGFloat
  // What is left over the columns, between them and down to the foot of the screen, and how far the picture is from its own shape besides.
  private let left, uneven: CGFloat

  // How many columns a page has, and how large its picture stands in them; never more than it has to say. A wide picture takes more of them.
  static func stand(_ room: Room, shape: CGFloat?, blocks: Int) -> Stand {
    let fits = max(1, Int((room.size.width - gap) / (room.least + gap)))
    func width(_ columns: Int) -> CGFloat { (room.size.width - gap) / CGFloat(columns) - gap }
    guard let shape else {
      let columns = max(min(blocks, fits), 1)
      return Stand(columns: columns, height: 0, span: 0, width: width(columns))
    }
    let tallest = (room.size.height + room.over) * (fits == 1 ? alone : beside)
    // Half of a page, and on one of two columns all of it for a wide one.
    let most = fits == 2 && shape > 1.2 ? 2 : (fits + 1) / 2
    let span = (1...most).last { CGFloat($0) * (width(fits) + gap) / shape <= tallest } ?? 1
    let columns = min(fits, span + blocks)
    return Stand(columns: columns, height: min(CGFloat(span) * (width(columns) + gap) / shape, tallest), span: span, width: width(columns))
  }

  // Where each block stands, and how large the picture is for them to close up around it. Where a few words would leave the screen empty, it
  // grows into what they leave, but not while more are on the way.
  static func page(_ room: Room, shape: CGFloat?, blocks: [Block], whole: Bool, _ stand: Stand) -> SavePack {
    guard whole else { return SavePack(room, stand, blocks, natural: stand.height) }
    let first = cut(stand, blocks, room)
    guard let shape, first.length <= room.size.height, first.left >= empty, stand.span < stand.columns else { return first }
    let words = SavePack(room, Stand(columns: stand.columns, height: 0, span: 0, width: stand.width), blocks, natural: 0).length
    return (stand.span...stand.columns).reduce(first) { best, span in
      let own = CGFloat(span) * (stand.width + gap) / shape
      let height = min(own, room.size.height + room.over - (span == stand.columns ? words : 0))
      guard height >= own * shown else { return best }
      let larger = cut(Stand(columns: stand.columns, height: height, span: span, width: stand.width), blocks, room)
      return larger.left < best.left - (span > stand.span ? empty / 2 : 0) ? larger : best
    }
  }

  // The page as it stands with its picture cut a little where that leaves less empty.
  private static func cut(_ stand: Stand, _ blocks: [Block], _ room: Room) -> SavePack {
    let pages = (stand.span > 0 && stand.span < stand.columns ? cuts : [1]).map { by in
      var cut = stand
      cut.height = (stand.height * by).rounded()
      return SavePack(room, cut, blocks, natural: stand.height)
    }
    return pages.min { $0.uneven < $1.uneven }!
  }

  private init(_ room: Room, _ stand: Stand, _ blocks: [Block], natural: CGFloat) {
    // About a screen at a time, and so much of it that the columns end level. Some of it always fits.
    let screen = max(room.size.height, 200)
    let seats = (4...24).map { Seats(blocks, stand, top: max(stand.height - room.over, 0) + Self.gap, screen: screen * CGFloat($0) / 16) }
      .min { $0.score < $1.score }!
    let (columns, tops, ends) = (seats.columns, seats.tops, seats.ends)
    // Pictures at the foot of a column give or take a little, so that all end on one line.
    let last = blocks.indices.map { !blocks[$0].wide && ends[columns[$0]] == tops[$0] + blocks[$0].height + Self.gap }
    var spare = ends
    for at in blocks.indices where last[at] { spare[columns[at]] = tops[at] + blocks[at].least + Self.gap }
    let length = spare.max() ?? 0
    heights = blocks.indices.map { last[$0] ? min(max(length - Self.gap - tops[$0], blocks[$0].least), blocks[$0].most) : blocks[$0].height }
    let grown = heights.reduce(0, +) - blocks.reduce(0) { $0 + $1.height }
    left = max(length, room.size.height) * CGFloat(stand.columns) - ends.reduce(0, +) - grown + seats.over
    // Columns that all end within the screen are level already.
    let foot = room.size.height
    uneven = left + max(ends.max() ?? 0, foot) - max(ends.min() ?? 0, foot) + abs(stand.height - natural) / 2
    self.stand = stand
    self.columns = columns
    self.tops = tops
    self.length = max(length, stand.height - room.over)
  }

  // The blocks down each column in turn, beside the picture first and then under it, so that they are read in their order. Where the last
  // column is full they go on under the one that ends highest.
  private struct Seats {
    var columns: [Int] = []
    var tops: [CGFloat] = []
    var ends: [CGFloat]
    // What wide blocks leave empty over them.
    var over: CGFloat = 0
    private var band = 1

    // How far apart the columns end.
    var uneven: CGFloat { (ends.max() ?? 0) - (ends.min() ?? 0) }
    // Long columns count the most, then how level they end, then that few are begun anew.
    var score: CGFloat {
      let long = ends.reduce(0) { $0 + pow($1, 4) }
      return pow(long, 0.25) + uneven / 2 + over / 4 + CGFloat(band) * 100
    }

    init(_ blocks: [Block], _ stand: Stand, top: CGFloat, screen: CGFloat) {
      let count = stand.columns
      ends = (0..<count).map { $0 < stand.span ? top : SavePack.gap }
      var order = (0..<count).map { ($0 + stand.span) % count }
      var at = 0
      for block in blocks {
        let wide = block.wide && count > 1
        while true {
          let first = wide ? min(order[at], count - 2) : order[at]
          let under = first...(wide ? first + 1 : first)
          let top = ends[under].max() ?? 0
          let end = top + block.height + SavePack.gap
          if end <= screen * CGFloat(band) || count == 1 {
            for column in under {
              over += top - ends[column]
              ends[column] = end
            }
            columns.append(first)
            tops.append(top)
            break
          }
          at += 1
          guard at == count else { continue }
          at = 0
          band += 1
          order = (0..<count).sorted { (ends[$0], $0) < (ends[$1], $1) }
        }
      }
    }
  }
}

// Where the facts and each block stand, as they were placed last, for a fold to find again what was read. Nothing is drawn from it.
final class SavePlaces: @unchecked Sendable {
  var frames: [CGRect] = []
}

// The large picture where there is one, the facts, then each block of what the save says, in the order they are read.
struct SaveLayout: Layout {
  let room: SavePack.Room
  // Width over height of the large picture, which then comes first.
  let shape: CGFloat?
  let whole: Bool
  // How far the picture reaches past the page's start.
  let bleed: CGFloat
  let places: SavePlaces

  struct Plan {
    var room: SavePack.Room?
    var whole = false
    var page: SavePack?
  }

  func makeCache(subviews: Subviews) -> Plan { Plan() }

  func updateCache(_ cache: inout Plan, subviews: Subviews) { cache = Plan() }

  private func page(_ parts: Subviews, _ cache: inout Plan) -> SavePack {
    if let page = cache.page, cache.room == room, cache.whole == whole { return page }
    let blocks = shape == nil ? parts[...] : parts.dropFirst()
    let stand = SavePack.stand(room, shape: shape, blocks: blocks.count)
    let page = SavePack.page(
      room, shape: shape,
      blocks: blocks.map { part in
        let wide = part[WideCell.self]
        let width = wide && stand.columns > 1 ? 2 * stand.width + SavePack.gap : stand.width
        func height(_ room: CGFloat?) -> CGFloat { part.sizeThatFits(ProposedViewSize(width: width, height: room)).height.rounded(.up) }
        let own = height(nil)
        guard part[GrowingCell.self] else { return SavePack.Block(height: own, least: own, most: own, wide: wide) }
        return SavePack.Block(height: own, least: height(0), most: height(.infinity), wide: wide)
      },
      whole: whole, stand)
    cache = Plan(room: room, whole: whole, page: page)
    return page
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Plan) -> CGSize {
    CGSize(width: room.size.width, height: page(subviews, &cache).length)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout Plan) {
    let page = page(subviews, &cache)
    let (stand, gap) = (page.stand, SavePack.gap)
    let step = stand.width + gap
    var blocks = subviews[...]
    if shape != nil, let picture = blocks.popFirst() {
      let width = CGFloat(stand.span) * step + (stand.span == stand.columns ? gap : 0) + bleed
      picture.place(
        at: CGPoint(x: bounds.minX - bleed, y: bounds.minY - room.over), proposal: ProposedViewSize(width: width, height: stand.height))
    }
    var frames: [CGRect] = []
    for (at, block) in blocks.enumerated() {
      let wide = block[WideCell.self] && stand.columns > 1
      let frame = CGRect(
        x: gap + CGFloat(page.columns[at]) * step, y: page.tops[at], width: wide ? 2 * stand.width + gap : stand.width, height: page.heights[at])
      block.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
      frames.append(frame)
    }
    places.frames = frames
  }
}
