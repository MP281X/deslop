import ExpoModulesCore
import ExpoUI
import SwiftUI

final class PaneSplitProps: UIBaseViewProps {}

// A screen's one split, its first child the list and its second the detail. Expo UI's split starts at the system's automatic columns, which hide the list on the open Duo; this one starts with both and then leaves them to the person. Half open, the list stands above the hinge and the detail lies below it.
struct PaneSplitView: ExpoSwiftUI.View {
  @ObservedObject var props: PaneSplitProps
  @State private var visibility: NavigationSplitViewVisibility = .all
  @State private var halfOpen = false

  init(props: PaneSplitProps) {
    self.props = props
  }

  var body: some View {
    arranged.modifier(HalfOpenWatch(halfOpen: $halfOpen))
  }

  @ViewBuilder
  private var arranged: some View {
#if canImport(SwiftUICore, _version: 8.0.85)
    if #available(iOS 27.1, *), halfOpen {
      ArrangementView {
        NavigationStack { column(0) }
      } secondary: {
        NavigationStack { column(1) }
      }
      .arrangementViewStyle(.split)
    } else {
      columns
    }
#else
    columns
#endif
  }

  private var columns: some View {
    NavigationSplitView(columnVisibility: $visibility) {
      column(0)
    } detail: {
      column(1)
    }
    .navigationSplitViewStyle(.balanced)
  }

  @ViewBuilder
  private func column(_ index: Int) -> some View {
    if let children = props.children, index < children.count {
      let view: any View = children[index].childView
      AnyView(view)
    }
  }
}

// Whether the Duo stands half open, from the hinge SwiftUI reports.
private struct HalfOpenWatch: ViewModifier {
  @Binding var halfOpen: Bool

  func body(content: Content) -> some View {
#if canImport(SwiftUI, _version: 8.0.85)
    if #available(iOS 27.1, *) {
      content.onHingeChange { _, context in
        halfOpen = context.hinge?.status == .partiallyOpen
      }
    } else {
      content
    }
#else
    content
#endif
  }
}
