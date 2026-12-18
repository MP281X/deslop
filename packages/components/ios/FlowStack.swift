import ExpoModulesCore
import ExpoUI
import SwiftUI

final class FlowStackProps: UIBaseViewProps {
  @Field var spacing: Double = 6
  @Field var lineSpacing: Double = 6
}

// Views side by side that wrap onto as many lines as the width needs, such as a save's tags: none is cut short or scrolled out of sight.
struct FlowStackView: ExpoSwiftUI.View {
  @ObservedObject var props: FlowStackProps

  init(props: FlowStackProps) {
    self.props = props
  }

  var body: some View {
    FlowLayout(spacing: props.spacing, lineSpacing: props.lineSpacing) {
      ForEach(props.children ?? [], id: \.childIdentity) { child in
        let view: any View = child.childView
        AnyView(view)
      }
    }
  }
}

// Each view at its own size, leading to trailing, a new line when the next would pass the width. A view wider than a line takes the line alone, at the line's width.
struct FlowLayout: Layout {
  var spacing: CGFloat
  var lineSpacing: CGFloat

  private struct Placed {
    var origin: CGPoint
    var size: CGSize
  }

  private func arrange(_ width: CGFloat?, _ subviews: Subviews) -> (placed: [Placed], size: CGSize) {
    let limit = width ?? .infinity
    var placed: [Placed] = []
    var x: CGFloat = 0
    var y: CGFloat = 0
    var line: CGFloat = 0
    var widest: CGFloat = 0
    for subview in subviews {
      let ideal = subview.sizeThatFits(.unspecified)
      let size = ideal.width > limit ? subview.sizeThatFits(ProposedViewSize(width: limit, height: nil)) : ideal
      if x > 0, x + size.width > limit {
        x = 0
        y += line + lineSpacing
        line = 0
      }
      placed.append(Placed(origin: CGPoint(x: x, y: y), size: size))
      x += size.width + spacing
      line = max(line, size.height)
      widest = max(widest, x - spacing)
    }
    return (placed, CGSize(width: widest, height: subviews.isEmpty ? 0 : y + line))
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    arrange(proposal.width, subviews).size
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for (subview, found) in zip(subviews, arrange(bounds.width, subviews).placed) {
      subview.place(
        at: CGPoint(x: bounds.minX + found.origin.x, y: bounds.minY + found.origin.y), anchor: .topLeading,
        proposal: ProposedViewSize(found.size))
    }
  }
}
