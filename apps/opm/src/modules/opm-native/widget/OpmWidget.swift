import SwiftUI
import WidgetKit

// The first covers of the shelf as a manga page, read from the right.
@main struct OpmWidget: Widget {
  var body: some WidgetConfiguration {
    homeWidget("The chapters to read next.") { (scene: PicturesScene, data) in
      if scene.pictures.isEmpty { WidgetNotice(text: "No chapters") } else { Page(scene: scene, data: data) }
    }
  }
}

// A row of panels: how far down the page it ends at its left and right side, and its cuts from the right, each where it starts and ends across the page.
private struct Row {
  let ends: (CGFloat, CGFloat)
  let cuts: [(CGFloat, CGFloat)]
}

private struct Page: View {
  let scene: PicturesScene
  let data: [String: Data]
  @Environment(\.widgetFamily) private var family
  @Environment(\.widgetRenderingMode) private var mode

  // Few covers fill the page with the rows they need, the last one as wide as what is left of its row.
  private var rows: [Row] {
    var (rows, left) = ([Row](), scene.shown(family).count)
    for row in page where left > 0 {
      rows.append(Row(ends: row.ends, cuts: Array(row.cuts.prefix(left - 1))))
      left -= row.cuts.count + 1
    }
    guard family != .systemSmall, let end = rows.last?.ends else { return page }
    let tall = 2 / (end.0 + end.1)
    return rows.dropLast().map { Row(ends: ($0.ends.0 * tall, $0.ends.1 * tall), cuts: $0.cuts) } + [Row(ends: (1, 1), cuts: rows[rows.count - 1].cuts)]
  }

  // The first panel is the largest.
  private var page: [Row] {
    switch family {
    case .systemMedium: [Row(ends: (0.58, 0.46), cuts: [(0.56, 0.6), (0.3, 0.24)]), Row(ends: (1, 1), cuts: [(0.7, 0.66), (0.32, 0.38)])]
    case .systemLarge:
      [
        Row(ends: (0.34, 0.42), cuts: [(0.45, 0.37)]), Row(ends: (0.7, 0.64), cuts: [(0.64, 0.7), (0.3, 0.34)]),
        Row(ends: (1, 1), cuts: [(0.76, 0.72), (0.5, 0.54), (0.27, 0.22)]),
      ]
    case .systemExtraLargePortrait:
      [
        Row(ends: (0.27, 0.32), cuts: [(0.45, 0.38)]), Row(ends: (0.54, 0.5), cuts: [(0.62, 0.68), (0.3, 0.34)]),
        Row(ends: (0.75, 0.78), cuts: [(0.7, 0.64), (0.36, 0.3)]), Row(ends: (1, 1), cuts: [(0.74, 0.78), (0.52, 0.48), (0.24, 0.28)]),
      ]
    default: [Row(ends: (0.515, 0.635), cuts: [(0.45, 0.325)]), Row(ends: (1, 1), cuts: [(0.318, 0.222)])]
    }
  }

  // Each panel's corners, half a gutter from the lines around it but not from the page's own sides.
  private func panels(in size: CGSize) -> [[CGPoint]] {
    let half: CGFloat = 2.8
    var above: (CGFloat, CGFloat) = (0, 0)
    return rows.flatMap { row in
      let (top, bottom) = (above, row.ends)
      above = bottom
      func point(_ across: CGFloat, _ aside: CGFloat, _ edge: (CGFloat, CGFloat), _ down: CGFloat) -> CGPoint {
        let inner = edge.0 > 0 && edge.0 < 1
        return CGPoint(x: across * size.width + aside, y: (edge.0 + (edge.1 - edge.0) * across) * size.height + (inner ? down : 0))
      }
      let sides = [(1, 1)] + row.cuts + [(0, 0)]
      return zip(sides, sides.dropFirst()).enumerated().map { at, pair in
        let (right, left) = pair
        let fromRight = at == 0 ? 0 : -half
        let fromLeft = at == row.cuts.count ? 0 : half
        return [
          point(left.0, fromLeft, top, half), point(right.0, fromRight, top, half), point(right.1, fromRight, bottom, -half),
          point(left.1, fromLeft, bottom, -half),
        ]
      }
    }
  }

  // By its area, as the middle of its box can lie well beside it.
  private func middle(of panel: [CGPoint]) -> CGPoint {
    let sides = zip(panel, panel.dropFirst() + panel.prefix(1)).map { (x: $0.x + $1.x, y: $0.y + $1.y, area: $0.x * $1.y - $1.x * $0.y) }
    let area = sides.reduce(0) { $0 + $1.area } * 3
    return CGPoint(x: sides.reduce(0) { $0 + $1.x * $1.area } / area, y: sides.reduce(0) { $0 + $1.y * $1.area } / area)
  }

  var body: some View {
    GeometryReader { space in
      ForEach(Array(zip(scene.shown(family), panels(in: space.size)).enumerated()), id: \.offset) { _, shown in
        let panel = Path { path in
          path.addLines(shown.1)
          path.closeSubpath()
        }
        let box = panel.boundingRect
        PictureView(picture: shown.0, data: shown.0.path.flatMap { data[$0] }, centre: middle(of: shown.1).applying(CGAffineTransform(translationX: -box.minX, y: -box.minY)))
          // The paper is white in dark mode too.
          .foregroundStyle(mode == .fullColor ? Color.black : .primary)
          .frame(width: box.width, height: box.height)
          .clipShape(panel.offsetBy(dx: -box.minX, dy: -box.minY))
          .overlay { if mode == .fullColor { panel.offsetBy(dx: -box.minX, dy: -box.minY).stroke(.black, lineWidth: 2) } }
          .offset(x: box.minX, y: box.minY)
      }
    }
    // A tinted Home Screen would paint paper and pictures one colour, so its glass shows between them.
    .background { if mode == .fullColor { Color.white } }
  }
}
