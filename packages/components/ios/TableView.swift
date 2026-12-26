import ExpoModulesCore
import ExpoUI
import SwiftUI

public extension EnvironmentValues {
  // How wide a page's words are, which a table among them fits or scrolls within.
  @Entry var wordsWidth: CGFloat = 0
}

final class TableProps: UIBaseViewProps {
  @Field var columns = 1
}

// A table of words, its cells row by row and the headings first. It fits the page where its columns can, their words wrapped; else it scrolls by itself, never the page.
struct TableView: ExpoSwiftUI.View {
  @ObservedObject var props: TableProps
  @Environment(\.wordsWidth) private var width

  init(props: TableProps) {
    self.props = props
  }

  var body: some View {
    ScrollView(.horizontal) {
      TableLayout(columns: max(props.columns, 1), width: width) {
        Children()
        ForEach(1..<max((props.children ?? []).count / max(props.columns, 1), 1), id: \.self) { _ in
          Divider().layoutValue(key: IsLine.self, value: true)
        }
      }
    }
    .scrollIndicators(.hidden)
    .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
    .frame(width: width)
  }
}

private struct IsLine: LayoutValueKey {
  static let defaultValue = false
}

// Each column as wide as its longest cell asks; short of room, the widest give way first. The lines stand between the rows.
private struct TableLayout: Layout {
  let columns: Int
  let width: CGFloat

  private static let gap = CGSize(width: 16, height: 8)
  private static let least: CGFloat = 96

  struct Plan {
    var asked = CGFloat.nan
    var widths: [CGFloat] = []
    var heights: [CGFloat] = []
  }

  func makeCache(subviews: Subviews) -> Plan { plan(subviews) }

  func updateCache(_ cache: inout Plan, subviews: Subviews) { cache = plan(subviews) }

  private func plan(_ parts: Subviews) -> Plan {
    let cells = parts.filter { !$0[IsLine.self] }
    let wide = (0..<columns).map { column in
      stride(from: column, to: cells.count, by: columns).map { cells[$0].sizeThatFits(.unspecified).width }.max() ?? 0
    }
    // No narrower than a few words, whatever the page has left; a table that then scrolls gives each twice that.
    let least = wide.map { min($0, Self.least) }
    let room = width - Self.gap.width * CGFloat(columns - 1)
    func fit(_ cap: CGFloat) -> [CGFloat] { zip(least, wide).map { max($0, min($1, cap)) } }
    let widths = fit(stride(from: max(room, Self.least), through: Self.least, by: -4).first { fit($0).reduce(0, +) <= room } ?? 2 * Self.least)
    let heights = stride(from: 0, to: cells.count, by: columns).map { row in
      (0..<columns).map { column in
        row + column < cells.count ? cells[row + column].sizeThatFits(ProposedViewSize(width: widths[column], height: nil)).height : 0
      }.max() ?? 0
    }
    return Plan(asked: width, widths: widths, heights: heights)
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Plan) -> CGSize {
    if cache.asked != width { cache = plan(subviews) }
    let words = cache.widths.reduce(0, +) + Self.gap.width * CGFloat(columns - 1)
    return CGSize(width: max(words, width), height: cache.heights.reduce(0, +) + Self.gap.height * 2 * CGFloat(max(cache.heights.count - 1, 0)))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout Plan) {
    let cells = subviews.filter { !$0[IsLine.self] }
    let lines = subviews.filter { $0[IsLine.self] }
    var y = bounds.minY
    for (row, height) in cache.heights.enumerated() {
      var x = bounds.minX
      for column in 0..<columns where row * columns + column < cells.count {
        cells[row * columns + column].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(width: cache.widths[column], height: height))
        x += cache.widths[column] + Self.gap.width
      }
      y += height + Self.gap.height
      if row < lines.count { lines[row].place(at: CGPoint(x: bounds.minX, y: y), proposal: ProposedViewSize(width: bounds.width, height: 1)) }
      y += Self.gap.height
    }
  }
}
