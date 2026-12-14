import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

final class PaneSplitProps: UIBaseViewProps {
  @Field var scopedSearch = false
}

// The split owns both reading positions. A rebuilt List can restore the same row
// even when the new width changes every preceding row's height.
@MainActor
final class ReadingPosition {
  typealias Place = (index: IndexPath, fraction: CGFloat)

  private weak var list: UICollectionView?
  private var top: Place?
  // Where the reader last left the list. By the time a replaced split
  // disappears its list has already left the window and reset to the top.
  private var read: Place?
  private var observation: NSKeyValueObservation?

  let isSidebar: Bool

  // React mounts a new split when the tree above it changes, such as OPM
  // pushing its reader. The old split hands its place to a list already
  // showing, or leaves it for the next list to attach.
  private static let live = NSHashTable<ReadingPosition>.weakObjects()
  private static var carried: [Bool: Place] = [:]

  init(isSidebar: Bool) {
    self.isSidebar = isSidebar
    Self.live.add(self)
  }

  // Give this split's place to the split that replaces it.
  func handOff() {
    guard let read else { return }
    let shown = Self.live.allObjects.filter { $0 !== self && $0.isSidebar == isSidebar && $0.list != nil }
    if shown.isEmpty { Self.carried[isSidebar] = read }
    for next in shown {
      next.top = read
      next.restore()
    }
  }

  var resuming: Bool { top != nil }

  func save(cover: Bool = false) {
    top = list.flatMap { Self.place(of: $0, cover: cover) }
  }

  // Expo builds a List with a ForEach of its own child identities. The id on
  // a nested label is invisible to ScrollViewReader, so use the visible cell.
  private static func place(of list: UICollectionView, cover: Bool) -> Place? {
    let edge = list.contentOffset.y + list.adjustedContentInset.top
    guard edge > 1 else { return nil }
    // A collapsed cover title scrolls away with the list. Only a fixed bar
    // obscures the top inset while reading.
    let visible = cover ? max(0, list.contentOffset.y) : edge
    guard let index = list.indexPathsForVisibleItems.filter({
      (list.layoutAttributesForItem(at: $0)?.frame.maxY ?? 0) > visible
    }).min(), let frame = list.layoutAttributesForItem(at: index)?.frame, frame.height > 0 else { return nil }
    return (index, (visible - frame.minY) / frame.height)
  }

  func attach(_ scroll: UIScrollView?) {
    guard let view = scroll as? UICollectionView, view !== list else { return }
    list = view
    read = nil
    if top == nil { top = Self.carried.removeValue(forKey: isSidebar) }
    // Only the reader's own scrolling moves the place; a list torn down or
    // rebuilt moves its offset without being read there.
    observation = view.observe(\.contentOffset) { [weak self] list, _ in
      MainActor.assumeIsolated {
        guard list.isTracking || list.isDecelerating else { return }
        self?.read = Self.place(of: list, cover: false)
      }
    }
    restore()
  }

  func restore() {
    guard let top, let view = list else { return }
    self.top = nil
    read = top
    // Read the new cell sizes after layout. Never interrupt a drag or its momentum.
    DispatchQueue.main.async { [weak self, weak view] in
      guard let view, self?.list === view, !view.isTracking, !view.isDecelerating,
        top.index.section < view.numberOfSections,
        top.index.item < view.numberOfItems(inSection: top.index.section) else { return }
      // Resolve estimated heights up to the saved cell before reading its frame.
      view.scrollToItem(at: top.index, at: .top, animated: false)
      view.layoutIfNeeded()
      guard let frame = view.layoutAttributesForItem(at: top.index)?.frame else { return }
      let inset = view.adjustedContentInset
      let offset = frame.minY + frame.height * top.fraction - inset.top
      let end = view.contentSize.height + inset.bottom - view.bounds.height
      view.contentOffset.y = max(-inset.top, min(offset, end))
    }
  }
}

extension EnvironmentValues {
  @Entry var readingPosition: ReadingPosition? = nil
  // Both columns show side by side, so neither title is large.
  @Entry var paneBeside = false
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
  @State private var listPosition = ReadingPosition(isSidebar: true)
  @State private var detailPosition = ReadingPosition(isSidebar: false)
  @FocusState private var searching: Bool
  @State private var refocus = false

  init(props: PaneSplitProps) {
    self.props = props
  }

  var body: some View {
    split.onChange(of: width) { previous, _ in
      listPosition.save(cover: previous == .compact)
      detailPosition.save()
      // The outgoing search field can lose focus before the new bar attaches.
      if searching || refocus {
        refocus = true
        DispatchQueue.main.async { searching = true }
      }
    }
    .onChange(of: searching) { _, focused in
      refocus = focused
    }
    .onDisappear {
      listPosition.handOff()
      detailPosition.handOff()
    }
  }

  @ViewBuilder
  private var split: some View {
#if canImport(SwiftUICore, _version: 8.0.85)
    if #available(iOS 27.1, *) {
      columns.onHingeChange { _, context in
        let next = context.hinge?.status == .partiallyOpen
        guard width == .regular, next != bent else { return }
        listPosition.save()
        detailPosition.save()
        bent = next
      }
      .onChange(of: bent) {
        listPosition.restore()
        detailPosition.restore()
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
            // Regular-width search scopes extend beyond a narrow column.
            .environment(\.horizontalSizeClass, props.scopedSearch ? .compact : .regular)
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
        .environment(\.paneBeside, width == .regular)
    }
  }
}
