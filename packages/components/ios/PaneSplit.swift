import ExpoModulesCore
import ExpoUI
import SwiftUI

final class PaneSplitProps: UIBaseViewProps {
  @Field var beside = false
}

// A screen's one split, its first child the list and its second the detail. Folded, the system's split collapses to a stack: the list, the detail pushed over it. Open or half open, the system's arrangement gives the list and the detail a half each, on either side of the fold, where the split would hide the list behind a button.
struct PaneSplitView: ExpoSwiftUI.View {
  @ObservedObject var props: PaneSplitProps
  init(props: PaneSplitProps) {
    self.props = props
  }

  var body: some View {
#if canImport(SwiftUICore, _version: 8.0.85)
    if #available(iOS 27.1, *), props.beside {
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
    NavigationSplitView {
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
