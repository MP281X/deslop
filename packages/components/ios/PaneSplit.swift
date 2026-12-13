import ExpoModulesCore
import ExpoUI
import SwiftUI

final class PaneSplitProps: UIBaseViewProps {
  @Field var beside = false
}

// A screen's one split, its first child the list and its second the detail. Folded, the system's split collapses to a stack: the list, the detail pushed over it. Open, both columns keep their identity as the hinge bends.
struct PaneSplitView: ExpoSwiftUI.View {
  @ObservedObject var props: PaneSplitProps
  @State private var bent = false
  @State private var searching = false

  init(props: PaneSplitProps) {
    self.props = props
  }

  var body: some View {
#if canImport(SwiftUICore, _version: 8.0.85)
    if #available(iOS 27.1, *), props.beside {
      // Restricting ArrangementView to one axis hides the detail in flat portrait.
      GeometryReader { bounds in
        let stacked = bent && bounds.size.height > bounds.size.width
        let layout = stacked ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
        layout {
          NavigationStack { list }.contentMargins(.top, 16, for: .scrollContent)
          NavigationStack { column(1) }.contentMargins(.top, 16, for: .scrollContent)
        }
      }
      .onHingeChange { _, context in
        bent = context.hinge?.status == .partiallyOpen
      }
    } else {
      columns
    }
#else
    columns
#endif
  }

  private var list: some View {
    column(0).modifier(ListSearchFocus(searching: $searching, beside: props.beside, props: props))
  }

  private var columns: some View {
    NavigationSplitView {
      list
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

// The two arrangements host the same search in different navigation stacks.
// Remember focus outside those stacks and ignore the outgoing field's blur.
private struct ListSearchFocus: ViewModifier {
  @Binding var searching: Bool
  let beside: Bool
  let props: PaneSplitProps
  @FocusState private var focused: Bool

  func body(content: Content) -> some View {
    content
      .searchFocused($focused)
      .task {
        guard searching else { return }
        // Wait for the new navigation bar to attach its search field.
        try? await Task.sleep(for: .milliseconds(200))
        if !Task.isCancelled { focused = true }
      }
      .onChange(of: focused) {
        if focused { searching = true }
      }
      .task(id: focused) {
        guard !focused, searching else { return }
        // A fold blurs the old field before the new window dimensions arrive.
        try? await Task.sleep(for: .milliseconds(350))
        if !Task.isCancelled && props.beside == beside { searching = false }
      }
  }
}
