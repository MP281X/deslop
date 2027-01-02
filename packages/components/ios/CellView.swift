import ExpoModulesCore
import ExpoUI
import SwiftUI

// Whether a cell takes two columns of its page where there are two.
public struct WideCell: LayoutValueKey {
  public static let defaultValue = false
}

// Whether a cell may stand a little higher or lower than it asks: one that ends with pictures.
public struct GrowingCell: LayoutValueKey {
  public static let defaultValue = false
}

final class CellProps: UIBaseViewProps {
  @Field var wide = false
  @Field var grows = false
}

// A block of a text, its parts one under the other. The last of one that grows takes what is left of the height it is given.
struct CellView: ExpoSwiftUI.View {
  @ObservedObject var props: CellProps

  init(props: CellProps) {
    self.props = props
  }

  var body: some View {
    CellLayout(grows: props.grows) { Children() }
      .textSelection(.enabled)
      .layoutValue(key: WideCell.self, value: props.wide)
      .layoutValue(key: GrowingCell.self, value: props.grows)
  }
}

private struct CellLayout: Layout {
  let grows: Bool
  private static let gap: CGFloat = 8

  private func heights(_ proposal: ProposedViewSize, _ parts: Subviews) -> [CGFloat] {
    var heights = parts.map { $0.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil)).height }
    if grows, let room = proposal.height, let last = parts.last {
      let others = heights.dropLast().reduce(0) { $0 + $1 + Self.gap }
      heights[heights.count - 1] = last.sizeThatFits(ProposedViewSize(width: proposal.width, height: max(room - others, 0))).height
    }
    return heights
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let heights = heights(proposal, subviews)
    let width = proposal.width ?? subviews.map { $0.sizeThatFits(.unspecified).width }.max() ?? 0
    return CGSize(width: width, height: heights.reduce(0, +) + Self.gap * CGFloat(max(heights.count - 1, 0)))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var y = bounds.minY
    for (part, height) in zip(subviews, heights(proposal, subviews)) {
      part.place(at: CGPoint(x: bounds.minX, y: y), proposal: ProposedViewSize(width: bounds.width, height: height))
      y += height + Self.gap
    }
  }
}
