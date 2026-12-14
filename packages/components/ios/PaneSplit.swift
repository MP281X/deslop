import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

final class PaneSplitProps: UIBaseViewProps {}

// The split owns both reading positions. A rebuilt List can restore the same row
// even when the new width changes every preceding row's height.
@MainActor
final class ReadingPosition {
  private weak var list: UICollectionView?
  private var top: IndexPath?

  // Expo builds a List with a ForEach of its own child identities. The id on
  // a nested label is invisible to ScrollViewReader, so use the visible cell.
  func save() {
    top = nil
    guard let list else { return }
    let edge = list.contentOffset.y + list.adjustedContentInset.top
    guard edge > 1 else { return }
    top = list.indexPathsForVisibleItems.filter {
      (list.layoutAttributesForItem(at: $0)?.frame.maxY ?? 0) > edge
    }.min()
  }

  func attach(_ scroll: UIScrollView?) {
    guard let view = scroll as? UICollectionView, view !== list else { return }
    list = view
    guard let top else { return }
    self.top = nil
    // The new List has its final section counts after its first layout.
    DispatchQueue.main.async { [weak self, weak view] in
      guard let view, self?.list === view, !view.isTracking, top.section < view.numberOfSections,
        top.item < view.numberOfItems(inSection: top.section) else { return }
      view.scrollToItem(at: top, at: .top, animated: false)
    }
  }
}

extension EnvironmentValues {
  @Entry var readingPosition: ReadingPosition? = nil
}

struct RowAnchor: ViewModifier, Record {
  @Field var key = ""
  func body(content: Content) -> some View {
    content.id(key)
  }
}

struct PaneSplitView: ExpoSwiftUI.View {
  @ObservedObject var props: PaneSplitProps
  @State private var bent = false
  @Environment(\.horizontalSizeClass) private var width
  @State private var portrait = false
  @State private var listPosition = ReadingPosition()
  @State private var detailPosition = ReadingPosition()
  @FocusState private var searching: Bool

  init(props: PaneSplitProps) {
    self.props = props
  }

  var body: some View {
    split.onChange(of: width) { _, _ in
      listPosition.save()
      detailPosition.save()
    }
  }

  @ViewBuilder
  private var split: some View {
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

  // Keep both navigation stacks alive while the hinge moves. Changing only
  // their layout lets a drag or text entry continue through the bend.
  @ViewBuilder
  private var columns: some View {
    if width == .regular {
      let stacked = bent && portrait
      GeometryReader { bounds in
        let insets = bounds.safeAreaInsets
        let halfHeight = (bounds.size.height + insets.bottom - insets.top) / 2
        let halfWidth = (bounds.size.width + insets.trailing - insets.leading) / 2
        let layout = stacked
          ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
        layout {
          NavigationStack { list }
            .frame(width: stacked ? nil : (bent ? halfWidth : 300), height: stacked ? max(0, halfHeight) : nil)
          Divider()
          NavigationStack { detail }
        }
      }
      .ignoresSafeArea(stacked ? .keyboard : [])
      .background {
        // A keyboard can leave less height than width in portrait.
        Color.clear
          .onGeometryChange(for: Bool.self) { $0.size.height > $0.size.width } action: { portrait = $0 }
          .ignoresSafeArea(.keyboard)
      }
    } else {
      NavigationSplitView { list } detail: { detail }
    }
  }

  private var detail: some View {
    column(1, position: detailPosition)
  }

  private var list: some View {
    column(0, position: listPosition).searchFocused($searching)
  }

  @ViewBuilder
  private func column(_ index: Int, position: ReadingPosition) -> some View {
    if let children = props.children, index < children.count {
      let view: any View = children[index].childView
      AnyView(view)
        .environment(\.readingPosition, position)
    }
  }
}
