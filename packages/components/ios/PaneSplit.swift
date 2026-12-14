import ExpoModulesCore
import ExpoUI
import SwiftUI

final class PaneSplitProps: UIBaseViewProps {}

// A screen's one split, its first child the list and its second the detail. Folded, the system's split collapses to a stack: the list, the detail pushed over it. Open, the list and the detail take a half each, on either side of the hinge.
// The fold only collapses or expands the same split, so neither column is rebuilt: each keeps its scroll position, selection and search field.
struct PaneSplitView: ExpoSwiftUI.View {
  @ObservedObject var props: PaneSplitProps
  @State private var visibility = NavigationSplitViewVisibility.all

  init(props: PaneSplitProps) {
    self.props = props
  }

  var body: some View {
    GeometryReader { bounds in
      NavigationSplitView(columnVisibility: $visibility) {
        column(0)
          .toolbar(removing: .sidebarToggle)
          .navigationSplitViewColumnWidth(bounds.size.width / 2)
      } detail: {
        column(1)
      }
      .navigationSplitViewStyle(.balanced)
      // In portrait the system hides the list behind a button; keep both columns on screen.
      .onChange(of: visibility) {
        if visibility != .all { visibility = .all }
      }
    }
  }

  @ViewBuilder
  private func column(_ index: Int) -> some View {
    if let children = props.children, index < children.count {
      let view: any View = children[index].childView
      AnyView(view)
    }
  }
}
