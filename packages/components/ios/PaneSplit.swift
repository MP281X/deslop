import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

// One page of the app's tab bar.
struct PaneTab: Record {
  @Field var id: String = ""
  @Field var label: String = ""
  @Field var symbol: String = ""
  // A count the page waits on, such as sign-ins to approve; none at 0.
  @Field var badge: Int = 0
}

final class PaneSplitProps: UIBaseViewProps {
  @Field var scopedSearch = false
  // The app's pages as a Liquid Glass tab bar under the list, folded or open, and the one shown.
  @Field var tabs: [PaneTab] = []
  @Field var tab = ""
  // The bar ends with search: its tab searches the page shown, the field taking the bar's place.
  @Field var search = false
  @Field var query = ""
  @Field var prompt = ""
  var onTab = EventDispatcher()
  var onSearchText = EventDispatcher()
  @Field var single = false
  @Field var listWidth: Double = 300
  @Field var compactDetail = false
  // What each column shows, so a split mounted in this one's place resumes
  // only the columns that still show the same thing.
  @Field var listPlace = ""
  @Field var detailPlace = ""
}

// The split owns both reading positions. A rebuilt List can restore the same row
// even when the new width changes every preceding row's height.
@MainActor
final class ReadingPosition {
  // The row at the top of what the reader sees, and how far into it the
  // line under the bar falls.
  typealias Place = (index: IndexPath, fraction: CGFloat)

  private weak var list: UICollectionView?
  private var top: Place?
  // Where the reader last left the list. By the time a replaced split
  // disappears its list has already left the window and reset to the top.
  private var read: Place?
  private var observation: NSKeyValueObservation?

  // What the column shows, such as its title. Only a column showing the same
  // thing takes over a place, so another screen or item opens at its own top.
  var key = ""

  // React mounts a new split when the tree above it changes, such as OPM
  // pushing its reader. The old split hands its place to a list already
  // showing the same thing, or leaves it for the next one to attach.
  private static let live = NSHashTable<ReadingPosition>.weakObjects()
  private static var carried: [String: Place] = [:]

  init() {
    Self.live.add(self)
  }

  // Give this split's place to the split that replaces it.
  func handOff() {
    guard let read, !key.isEmpty else { return }
    let shown = Self.live.allObjects.filter { $0 !== self && $0.key == key && $0.list != nil }
    if shown.isEmpty { Self.carried[key] = read }
    for next in shown {
      next.top = read
      next.restore()
    }
  }

  // A place waits to be restored, or a restore has not landed yet.
  var resuming: Bool { top != nil || restoring > 0 }
  // The reader left this list scrolled, or a place waits to be restored.
  var placed: Bool { resuming || read != nil }
  // A fold passes through a bent hinge, so a second restore can start before
  // the first lands; only the last to land lets a held title go.
  private var restoring = 0
  // Called once every restore has landed, so a title held over the list can let go.
  var settled: (() -> Void)?

  // A list the reader has not scrolled since its restore keeps the place it
  // was given, so a display too short to reach it, such as the cover at the
  // end of a list, does not move it on the way back.
  func save() {
    top = read ?? list.flatMap(Self.place(of:))
  }

  // The line under whatever covers the list's top, in the list's own
  // coordinates: the navigation bar's bottom edge, whether it shows a large
  // title, an inline one or none, or the safe area's top without a bar.
  private static func visibleTop(of list: UIScrollView) -> CGFloat {
    let safe = list.contentOffset.y + list.safeAreaInsets.top
    var responder: UIResponder? = list
    while let current = responder, !(current is UIViewController) {
      responder = current.next
    }
    guard let bar = (responder as? UIViewController)?.navigationController?.navigationBar,
      bar.window != nil, !bar.isHidden, bar.alpha > 0 else { return safe }
    return max(list.contentOffset.y, bar.convert(CGPoint(x: 0, y: bar.bounds.maxY), to: list).y)
  }

  // Expo builds a List with a ForEach of its own child identities. The id on
  // a nested label is invisible to ScrollViewReader, so use the visible cell.
  private static func place(of list: UICollectionView) -> Place? {
    guard list.contentOffset.y + list.adjustedContentInset.top > 1 else { return nil }
    let visible = visibleTop(of: list)
    guard let index = list.indexPathsForVisibleItems.filter({
      (list.layoutAttributesForItem(at: $0)?.frame.maxY ?? 0) > visible
    }).min(), let frame = list.layoutAttributesForItem(at: index)?.frame, frame.height > 0 else { return nil }
    return (index, (visible - frame.minY) / frame.height)
  }

  // A list's bar collapsed or grew back: a detail waiting to be pushed over it
  // reads `barCollapsed` again.
  static let barChanged = Notification.Name("DeslopBarCollapsed")
  private static var collapsed = false
  private static func noteBar() {
    let now = barCollapsed(below: collapsedBar)
    guard now != collapsed else { return }
    collapsed = now
    NotificationCenter.default.post(name: barChanged, object: nil)
  }
  // Taller than an inline bar, shorter than one showing its large title.
  static let collapsedBar: CGFloat = 70

  // Whether a list on screen sits under a bar collapsed below `height`, as a
  // scrolled list's is, so a column about to be pushed over it knows before
  // its own list exists.
  static func barCollapsed(below height: CGFloat) -> Bool {
    live.allObjects.contains { position in
      guard let list = position.list, list.window != nil else { return false }
      var responder: UIResponder? = list
      while let current = responder, !(current is UIViewController) {
        responder = current.next
      }
      guard let bar = (responder as? UIViewController)?.navigationController?.navigationBar,
        bar.window != nil, !bar.isHidden else { return false }
      return bar.frame.height < height
    }
  }

  func attach(_ scroll: UIScrollView?) {
    guard let view = scroll as? UICollectionView, view !== list else { return }
    list = view
    read = nil
    if top == nil, !key.isEmpty { top = Self.carried.removeValue(forKey: key) }
    // Only the reader's own scrolling moves the place; a list torn down or
    // rebuilt moves its offset without being read there.
    observation = view.observe(\.contentOffset) { [weak self] list, _ in
      MainActor.assumeIsolated {
        Self.noteBar()
        guard list.isTracking || list.isDecelerating else { return }
        self?.read = Self.place(of: list)
      }
    }
    restore()
  }

  func restore() {
    guard let top, let view = list else { return }
    self.top = nil
    read = top
    restoring += 1
    // Read the new cell sizes and bar after layout. Never interrupt a drag or its momentum.
    DispatchQueue.main.async { [weak self, weak view] in
      defer {
        if let self {
          restoring -= 1
          if restoring == 0 { settled?() }
        }
      }
      guard let view, self?.list === view, !view.isTracking, !view.isDecelerating,
        top.index.section < view.numberOfSections,
        top.index.item < view.numberOfItems(inSection: top.index.section) else { return }
      // Resolve estimated heights up to the saved cell before reading its frame.
      view.scrollToItem(at: top.index, at: .top, animated: false)
      view.layoutIfNeeded()
      guard let frame = view.layoutAttributesForItem(at: top.index)?.frame else { return }
      let inset = view.adjustedContentInset
      let covered = Self.visibleTop(of: view) - view.contentOffset.y
      let offset = frame.minY + frame.height * top.fraction - covered
      let end = view.contentSize.height + inset.bottom - view.bounds.height
      view.contentOffset.y = max(-inset.top, min(offset, end))
    }
  }
}

extension EnvironmentValues {
  @Entry var detailColumn: Binding<NavigationSplitViewColumn>? = nil
  @Entry var readingPosition: ReadingPosition? = nil
  // Both columns show side by side.
  @Entry var paneBeside = false
  // Folded, this column is pushed over the list: the detail of a split.
  @Entry var paneCovers = false
  // The list beside the detail: a sidebar, whose rows have no lines between them and whose selection is its fill.
  @Entry var paneSidebar = false
  // The selection tags of the rows the list selects.
  @Entry var paneSelected: Set<String> = []
}

// A list's style: plain and edge to edge, as the web's rows. The system's sidebar style draws cards on iPhone, so beside the detail the rows draw the sidebar's rounded selection themselves.
struct PaneList: ViewModifier, Record {
  @Field var selected: [String] = []

  func body(content: Content) -> some View {
    content.listStyle(.plain)
      .environment(\.paneSelected, Set(selected))
  }
}

struct RowAnchor: ViewModifier, Record {
  @Field var key = ""
  @Field var selects: String?
  @Environment(\.paneSidebar) private var sidebar
  @Environment(\.paneSelected) private var selected

  func body(content: Content) -> some View {
    // Measure both separator guides on the full row, even for a single short label.
    let anchored = content.id(key)
      .listRowSeparator(sidebar ? .hidden : .automatic)
      // No line under the column's title: lines only part rows.
      .listSectionSeparator(.hidden, edges: .top)
      .frame(maxWidth: .infinity, alignment: .leading)
      .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
      .alignmentGuide(.listRowSeparatorTrailing) { $0.width }
    if sidebar {
      // A row background replaces the system's edge-to-edge selection.
      anchored.listRowBackground(
        RoundedRectangle(cornerRadius: 12, style: .continuous)
          .fill(selects.map(selected.contains) == true ? Color(uiColor: .tertiarySystemFill) : .clear)
          .padding(.horizontal, 8)
      )
    } else {
      anchored
    }
  }
}

// Each stop draws to its own edges, so a wrapping label lengthens the line between stops.
// The route is drawn in the label inks: colour on a timeline belongs to state, which its rows carry.
struct TimelineMark: ViewModifier, Record {
  @Field var inset: Double = 0
  @Field var first = false
  @Field var last = false
  @Field var stop = true

  func body(content: Content) -> some View {
    content.frame(maxWidth: .infinity, minHeight: stop ? 60 : 36, alignment: .leading)
      .padding(.vertical, 3)
      .background(alignment: .leading) {
        Canvas { context, size in
          let middle = size.height / 2
          let gap: CGFloat = stop ? 4 : 0
          var line = Path()
          if !first {
            line.move(to: CGPoint(x: inset, y: 0))
            line.addLine(to: CGPoint(x: inset, y: middle - gap))
          }
          if !last {
            line.move(to: CGPoint(x: inset, y: middle + gap))
            line.addLine(to: CGPoint(x: inset, y: size.height))
          }
          context.stroke(line, with: .color(Color(uiColor: .tertiaryLabel)), lineWidth: 1.5)
          if stop {
            let ring = CGRect(x: inset - gap, y: middle - gap, width: 2 * gap, height: 2 * gap)
            context.stroke(Path(ellipseIn: ring), with: .color(Color(uiColor: .label)), lineWidth: 2)
          }
        }
        .accessibilityHidden(true)
      }
  }
}

struct PaneSplitView: ExpoSwiftUI.View {
  @ObservedObject var props: PaneSplitProps
  @State private var preferredColumn: NavigationSplitViewColumn = .sidebar
  @State private var bent = false
  @Environment(\.horizontalSizeClass) private var width
  @State private var portrait = false
  @State private var listPosition = ReadingPosition()
  @State private var detailPosition = ReadingPosition()
  @FocusState private var searching: Bool
  @State private var refocus = false
  // The tab the reader chose, which leads the screen's own until the screen catches up; search is only ever local.
  @State private var chosen = ""
  @State private var text = ""
  // The field's edits on their way to the screen, oldest first: each comes back as the screen's query, and only a query none of them explains is the screen's own.
  @State private var inFlight: [String] = []

  private static let searchTab = "search"
  // The narrowest a tab keeps its word under its symbol; narrower, the bar shows symbols alone so no two words collide.
  private static let labelledTab: CGFloat = 64

  init(props: PaneSplitProps) {
    self.props = props
  }

  var body: some View {
    split
    // Controls, the tab bar and Back draw in the text colour: colour belongs to state.
    .tint(Color(uiColor: .label))
    .onChange(of: props.tab) { _, tab in
      if current != Self.searchTab { chosen = tab }
    }
    .onChange(of: props.query) { _, query in
      // An echo of the field's own edit, however late, leaves what the reader has typed since; a query the screen set itself, such as clearing it, reaches the field.
      if let echo = inFlight.firstIndex(of: query) {
        inFlight.removeFirst(echo + 1)
        return
      }
      inFlight = []
      text = query
    }
    .onChange(of: width) {
      listPosition.save()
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
    if props.single {
      GeometryReader { bounds in
        tabbed(AnyView(NavigationStack { list }), width: bounds.size.width)
      }
    } else if width == .regular {
      let stacked = bent && portrait
      GeometryReader { bounds in
        let insets = bounds.safeAreaInsets
        let halfHeight = (bounds.size.height + insets.bottom - insets.top) / 2
        let halfWidth = (bounds.size.width + insets.trailing - insets.leading) / 2
        let layout = stacked
          ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
        layout {
          let listWidth = stacked ? bounds.size.width : (bent ? halfWidth : props.listWidth)
          tabbed(
            AnyView(
              NavigationStack { list }
                // Regular-width search scopes extend beyond a narrow column.
                .environment(\.horizontalSizeClass, props.scopedSearch ? .compact : .regular)
            ),
            width: listWidth
          )
            .frame(width: stacked ? nil : listWidth, height: stacked ? max(0, halfHeight) : nil)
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
    } else if props.compactDetail {
      NavigationStack { detail }
    } else {
      // During a fold the size class can change before the new window settles.
      // Keep the compact navigation controller sized to the current proposal.
      GeometryReader { bounds in
        tabbed(
          AnyView(
            NavigationSplitView(preferredCompactColumn: $preferredColumn) { list } detail: { detail }
              .frame(width: bounds.size.width, height: bounds.size.height)
          ),
          width: bounds.size.width
        )
      }
    }
  }

  // The tab shown: the reader's choice until the screen's own catches up.
  private var current: String {
    chosen.isEmpty ? props.tab : chosen
  }

  private var selection: Binding<String> {
    Binding(
      get: { current },
      set: { next in
        guard next != current else { return }
        let leaving = current == Self.searchTab
        chosen = next
        if next == Self.searchTab {
          // The field takes the keyboard as its tab opens.
          DispatchQueue.main.async { searching = true }
          return
        }
        if leaving, !text.isEmpty { query("") }
        if next != props.tab { props.onTab(["tab": next]) }
      }
    )
  }

  private func query(_ value: String) {
    guard value != text else { return }
    text = value
    // A screen that never echoes its query keeps only the latest edits.
    inFlight = Array((inFlight + [value]).suffix(32))
    props.onSearchText(["value": value])
  }

  // The column under the app's tab bar: the page shown sits in its tab, every other tab is empty until chosen, and the search tab searches the page shown.
  @ViewBuilder
  private func tabbed(_ content: AnyView, width: CGFloat) -> some View {
    if props.tabs.isEmpty {
      content
    } else {
      let room = width - (props.search ? 64 : 0)
      let labelled = room / CGFloat(max(props.tabs.count, 1)) >= Self.labelledTab
      TabView(selection: selection) {
        ForEach(props.tabs, id: \.id) { page in
          Tab(value: page.id) {
            if current == page.id { content } else { Color.clear }
          } label: {
            if labelled {
              Label(page.label, systemImage: page.symbol)
            } else {
              Image(systemName: page.symbol).accessibilityLabel(Text(page.label))
            }
          }
          .badge(page.badge)
        }
        if props.search {
          Tab(value: Self.searchTab, role: .search) {
            if current == Self.searchTab {
              content
                .searchable(
                  text: Binding(get: { text }, set: { query($0) }),
                  prompt: props.prompt.isEmpty ? Text("Search") : Text(props.prompt)
                )
                .searchFocused($searching)
            } else {
              Color.clear
            }
          } label: {
            // Labelled with the other tabs or not at all, so the bar never mixes words and bare symbols.
            if labelled {
              Label("Search", systemImage: "magnifyingglass")
            } else {
              Image(systemName: "magnifyingglass").accessibilityLabel(Text("Search"))
            }
          }
        }
      }
      // The iPhone's bar at the foot of the column, never the regular width's floating top bar or sidebar.
      .tabViewStyle(.tabBarOnly)
    }
  }

  private var detail: some View {
    detailPosition.key = props.detailPlace.isEmpty ? "" : "detail:\(props.detailPlace)"
    return column(1, position: detailPosition)
      .environment(\.detailColumn, $preferredColumn)
  }

  private var list: some View {
    listPosition.key = props.listPlace.isEmpty ? "" : "list:\(props.listPlace)"
    return column(0, position: listPosition)
  }

  @ViewBuilder
  private func column(_ index: Int, position: ReadingPosition) -> some View {
    if let children = props.children, index < children.count {
      let view: any View = children[index].childView
      AnyView(view)
        .environment(\.readingPosition, position)
        .environment(\.paneBeside, width == .regular)
        .environment(\.paneCovers, index == 1 && width != .regular && !props.single && !props.compactDetail)
        .environment(\.paneSidebar, index == 0 && width == .regular && !props.single)
        // The list beside the detail is narrower than the folded screen.
        .environment(\.paneNarrow, index == 0 && width == .regular && !(bent && portrait))
    }
  }
}
