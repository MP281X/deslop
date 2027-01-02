import ExpoModulesCore
import ExpoUI
import SwiftUI

final class TableProps: UIBaseViewProps {
  @Field var columns = 1
}

// A table of words, its cells row by row and the headings first. It fits the width it has where its columns can, their words wrapped; else it scrolls by itself, never the page.
struct TableView: ExpoSwiftUI.View {
  @ObservedObject var props: TableProps

  init(props: TableProps) {
    self.props = props
  }

  var body: some View {
    ViewThatFits(in: .horizontal) {
      table(scrolls: false)
      ScrollView(.horizontal) { table(scrolls: true) }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
    }
  }

  private func table(scrolls: Bool) -> some View {
    TableLayout(columns: max(props.columns, 1), scrolls: scrolls) {
      Children()
      ForEach(1..<max((props.children ?? []).count / max(props.columns, 1), 1), id: \.self) { _ in
        Divider().layoutValue(key: IsLine.self, value: true)
      }
    }
  }
}

private struct IsLine: LayoutValueKey {
  static let defaultValue = false
}

// Each column as wide as its longest cell asks; short of room, the widest give way first. The lines stand between the rows. Asked without a width it says the least it fits in, or, where it scrolls, what it takes.
private struct TableLayout: Layout {
  let columns: Int
  let scrolls: Bool

  private static let gap = CGSize(width: 16, height: 8)
  private static let least: CGFloat = 80

  struct Plan {
    // What each column asks for, which no width changes.
    var wide: [CGFloat] = []
    var asked: CGFloat?
    var widths: [CGFloat] = []
    var heights: [CGFloat] = []
  }

  func makeCache(subviews: Subviews) -> Plan {
    let cells = subviews.filter { !$0[IsLine.self] }
    return Plan(wide: (0..<columns).map { column in
      stride(from: column, to: cells.count, by: columns).map { cells[$0].sizeThatFits(.unspecified).width }.max() ?? 0
    })
  }

  func updateCache(_ cache: inout Plan, subviews: Subviews) { cache = makeCache(subviews: subviews) }

  private func plan(_ width: CGFloat?, _ parts: Subviews, _ cache: inout Plan) {
    if !cache.widths.isEmpty, cache.asked == width { return }
    // No narrower than a few words, whatever the page has left; a table that scrolls gives each twice that.
    let least = cache.wide.map { min($0, Self.least) }
    let room = (width ?? 0) - Self.gap.width * CGFloat(columns - 1)
    func fit(_ cap: CGFloat) -> [CGFloat] { zip(least, cache.wide).map { max($0, min($1, cap)) } }
    cache.asked = width
    cache.widths =
      scrolls ? fit(2 * Self.least) : fit(stride(from: max(room, Self.least), through: Self.least, by: -4).first { fit($0).reduce(0, +) <= room } ?? Self.least)
    let cells = parts.filter { !$0[IsLine.self] }
    cache.heights = stride(from: 0, to: cells.count, by: columns).map { row in
      (0..<columns).map { column in
        row + column < cells.count ? cells[row + column].sizeThatFits(ProposedViewSize(width: cache.widths[column], height: nil)).height : 0
      }.max() ?? 0
    }
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Plan) -> CGSize {
    plan(proposal.width, subviews, &cache)
    let words = cache.widths.reduce(0, +) + Self.gap.width * CGFloat(columns - 1)
    return CGSize(width: max(words, proposal.width ?? 0), height: cache.heights.reduce(0, +) + Self.gap.height * 2 * CGFloat(max(cache.heights.count - 1, 0)))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout Plan) {
    plan(scrolls ? nil : bounds.width, subviews, &cache)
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
