import ExpoModulesCore
import ExpoUI
import SwiftUI

final class PaneSplitProps: UIBaseViewProps {}

// The split owns both reading positions. A rebuilt List can restore the same row
// even when the new width changes every preceding row's height.
private final class ReadingPosition {
  var key: String?
}

private extension EnvironmentValues {
  @Entry var readingPosition: ReadingPosition? = nil
}

struct RowAnchor: ViewModifier, Record {
  @Field var key = ""
  @Environment(\.readingPosition) private var position

  func body(content: Content) -> some View {
    content
      .id(key)
      .onGeometryChange(for: Bool.self) { geometry in
        let frame = geometry.frame(in: .scrollView(axis: .vertical))
        return frame.minY <= 1 && frame.maxY > 1
      } action: { atTop in
        if atTop { position?.key = key }
      }
  }
}

struct PaneSplitView: ExpoSwiftUI.View {
  @ObservedObject var props: PaneSplitProps
  @State private var bent = false
  @State private var listPosition = ReadingPosition()
  @State private var detailPosition = ReadingPosition()
  @FocusState private var searching: Bool

  init(props: PaneSplitProps) {
    self.props = props
  }

  @ViewBuilder
  var body: some View {
#if canImport(SwiftUICore, _version: 8.0.85)
    if #available(iOS 27.1, *) {
      columns.onHingeChange { _, context in
        bent = context.hinge?.status == .partiallyOpen
      }
    } else {
      columns
    }
#else
    columns
#endif
  }

  // Keep the detail in the same split through every fold. Only a horizontal
  // hinge moves the list from the sidebar to its own bar above the detail.
  private var columns: some View {
    GeometryReader { bounds in
      let insets = bounds.safeAreaInsets
      let stacked = bent && bounds.size.height > bounds.size.width
      let halfHeight = (bounds.size.height + insets.bottom - insets.top) / 2
      let halfWidth = (bounds.size.width + insets.trailing - insets.leading) / 2
      VStack(spacing: 0) {
        if stacked {
          NavigationStack { list }
            .frame(height: max(0, halfHeight))
          Divider()
        }
        NavigationSplitView(columnVisibility: .constant(stacked ? .detailOnly : .all)) {
          Group {
            if !stacked { list }
          }
          .toolbar(removing: .sidebarToggle)
          .navigationSplitViewColumnWidth(halfWidth)
        } detail: {
          column(1, position: detailPosition)
        }
        .navigationSplitViewStyle(.balanced)
      }
    }
  }

  private var list: some View {
    column(0, position: listPosition).searchFocused($searching)
  }

  @ViewBuilder
  private func column(_ index: Int, position: ReadingPosition) -> some View {
    if let children = props.children, index < children.count {
      let view: any View = children[index].childView
      let saved = position.key
      ScrollViewReader { reader in
        AnyView(view)
          .environment(\.readingPosition, position)
          .onScrollGeometryChange(for: Bool.self) { scroll in
            scroll.contentOffset.y <= -scroll.contentInsets.top
          } action: { _, atStart in
            // A chart or group header can precede the first anchored row.
            if atStart { position.key = nil }
          }
          .onAppear {
            if let saved { reader.scrollTo(saved, anchor: .top) }
          }
      }
    }
  }
}
