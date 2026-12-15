import ExpoModulesCore
import ExpoUI
import SwiftUI

final class PaneRowProps: UIBaseViewProps {
  @Field var gap: Double = 12
  @Field var marked = false
  // The last part is the row's action, such as Retry or Deny and Approve,
  // instead of a value.
  @Field var acting = false
}

extension EnvironmentValues {
  // The column is narrower than the folded screen, such as the list beside
  // a detail, so a row's value would cut its name short.
  @Entry var paneNarrow = false
}

// A row's mark, its name over its line, and its value. In a narrow column the
// value moves under the text so a name keeps the width it has folded; every
// row of that list moves alike, so comparable rows keep one height.
struct PaneRowView: ExpoSwiftUI.View {
  @ObservedObject var props: PaneRowProps
  @Environment(\.paneNarrow) private var narrow

  init(props: PaneRowProps) {
    self.props = props
  }

  var body: some View {
    let parts = (props.children ?? []).map { child -> AnyView in
      let view: any View = child.childView
      return AnyView(view)
    }
    let mark = props.marked ? parts.first : nil
    let rest = Array(parts.dropFirst(props.marked ? 1 : 0))
    if props.acting, rest.count > 1 {
      ActionRowLayout(gap: props.gap, marked: mark != nil) {
        if let mark { mark }
        rest[0]
        rest[1]
      }
    } else if narrow {
      if rest.count > 1 {
        ActionRowLayout(gap: props.gap, marked: mark != nil) {
          if let mark { mark }
          rest[0]
          rest[1]
        }
      } else {
        HStack(spacing: props.gap) {
          mark
          rest.first.frame(maxWidth: .infinity, alignment: .leading)
        }
      }
    } else {
      LabeledContent {
        if rest.count > 1 { rest[1] }
      } label: {
        HStack(spacing: props.gap) {
          mark
          rest.first
        }
      }
    }
  }
}

// A row's mark, its name and its action. The action keeps its own width and
// stays trailing while the whole name fits beside it or keeps at least half of
// what follows the mark; a column too narrow for both, such as the list beside
// a detail, sets the action under the name, so a name is never shortened to its
// first letter. A small action, such as a ring or a disclosure, always fits.
struct ActionRowLayout: Layout {
  var gap: CGFloat
  var marked: Bool
  private let spacing: CGFloat = 8

  private struct Arrangement {
    var beside: Bool
    var lead: CGFloat
    var mark: CGSize
    var text: CGSize
    var action: CGSize
    var size: CGSize
  }

  private func arrange(_ width: CGFloat?, _ subviews: Subviews) -> Arrangement {
    let mark = marked ? subviews[0].sizeThatFits(.unspecified) : .zero
    let textView = subviews[marked ? 1 : 0]
    let action = subviews[marked ? 2 : 1].sizeThatFits(.unspecified)
    let lead = marked ? mark.width + gap : 0
    let whole = textView.sizeThatFits(.unspecified).width
    let room = (width ?? lead + whole + spacing + action.width) - lead
    let besideWidth = room - spacing - action.width
    let beside = whole <= besideWidth || besideWidth >= room / 2
    let text = textView.sizeThatFits(ProposedViewSize(width: max(0, beside ? besideWidth : room), height: nil))
    let height = beside
      ? max(mark.height, text.height, action.height)
      : max(mark.height, text.height + spacing + action.height)
    return Arrangement(
      beside: beside, lead: lead, mark: mark, text: text, action: action,
      size: CGSize(width: lead + room, height: height))
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    arrange(proposal.width, subviews).size
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let found = arrange(bounds.width, subviews)
    if marked {
      subviews[0].place(
        at: CGPoint(x: bounds.minX, y: bounds.midY), anchor: .leading, proposal: ProposedViewSize(found.mark))
    }
    let textView = subviews[marked ? 1 : 0]
    let actionView = subviews[marked ? 2 : 1]
    let textProposal = ProposedViewSize(width: found.text.width, height: nil)
    if found.beside {
      textView.place(at: CGPoint(x: bounds.minX + found.lead, y: bounds.midY), anchor: .leading, proposal: textProposal)
      actionView.place(
        at: CGPoint(x: bounds.maxX, y: bounds.midY), anchor: .trailing, proposal: ProposedViewSize(found.action))
    } else {
      let top = bounds.midY - (found.text.height + spacing + found.action.height) / 2
      textView.place(at: CGPoint(x: bounds.minX + found.lead, y: top), anchor: .topLeading, proposal: textProposal)
      actionView.place(
        at: CGPoint(x: bounds.minX + found.lead, y: top + found.text.height + spacing), anchor: .topLeading,
        proposal: ProposedViewSize(found.action))
    }
  }
}
