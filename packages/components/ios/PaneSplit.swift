import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

// One of the app's sections, declared once in its SECTIONS: its name, its symbol and its live line, such as `20 running · 1 restarting`.
struct PaneSection: Record {
  @Field var id: String = ""
  @Field var label: String = ""
  @Field var symbol: String = ""
  @Field var summary: String = ""
}

final class PaneSplitProps: UIBaseViewProps {
  @Field var scopedSearch = false
  // The app's sections in the system's tab bar, folded or open, and the one shown.
  @Field var sections: [PaneSection] = []
  @Field var section = ""
  // The account, behind the bar's pinned Account button: its name, its GitHub picture and the letter drawn without one, and whether its session can end here and is ending.
  @Field var accountName = ""
  @Field var accountAvatar = ""
  @Field var accountInitial = ""
  @Field var signsOut = false
  @Field var signingOut = false
  // Search, where the app has it, is a button that grows into the field in place and searches every section.
  @Field var search = false
  @Field var query = ""
  @Field var prompt = ""
  var onSection = EventDispatcher()
  var onSignOut = EventDispatcher()
  var onSearchText = EventDispatcher()
  // What the last delete took away, while Undo can bring it back.
  @Field var undo = ""
  var onUndo = EventDispatcher()
  @Field var single = false
  @Field var listWidth: Double = 300
  @Field var compactDetail = false
  // What each column shows, so a split mounted in this one's place resumes
  // only the columns that still show the same thing.
  @Field var listPlace = ""
  @Field var detailPlace = ""
  // The app's muted tint as `#rrggbb`, only on the section shown; empty, the label colour.
  @Field var accent = ""
}

// The split owns both reading positions. A rebuilt List can restore the same row
// even when the new width changes every preceding row's height.
@MainActor
final class ReadingPosition {
  // The row at the top of what the reader sees, and how far into it the
  // line under the bar falls.
  typealias Place = (index: IndexPath, fraction: CGFloat, row: RowPlaces.Row?)

  // Where a list that knows its rows has each one, so a place holds its row when a fold gives a grid more columns or shows other sections.
  var rows: RowPlaces?

  private weak var list: UICollectionView?
  private var top: Place?
  // Where the reader last left the list. By the time a replaced split
  // disappears its list has already left the window and reset to the top.
  private var read: Place?
  private var observation: NSKeyValueObservation?
  private var sizeObservation: NSKeyValueObservation?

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

  // Sends the list to its top, whatever stands first there, so a fold brings back no earlier place.
  func start(animated: Bool) {
    top = nil
    read = nil
    forgotten += 1
    starting = true
    // Once the rows it shows now are laid out.
    DispatchQueue.main.async { [weak self] in
      guard let list = self?.list else { return }
      let near = list.bounds.height - list.adjustedContentInset.top
      if animated, list.contentOffset.y > near {
        // Rows measured on the way up push the list back from its top, so it measures the first ones and glides over the last screen alone.
        for y in [-list.adjustedContentInset.top, near] {
          list.setContentOffset(CGPoint(x: list.contentOffset.x, y: y), animated: false)
          list.layoutIfNeeded()
        }
      }
      list.setContentOffset(CGPoint(x: list.contentOffset.x, y: -list.adjustedContentInset.top), animated: animated)
      if !animated { self?.starting = false }
    }
  }

  // On its way to the top, until it lands or the reader takes the list.
  private var starting = false

  // Counts the jumps to the top, so a restore still on its way gives up.
  private var forgotten = 0

  // Give this split's place to the split that replaces it.
  func handOff() {
    // Where the reader left the list, else where it stands now, as a tab switch leaves it still in the window.
    let read = starting ? nil : read ?? list.flatMap(place(of:))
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
    // A fold on the way to the top lands there rather than halfway.
    if starting { return start(animated: false) }
    top = read ?? list.flatMap(place(of:))
  }

  // The line under whatever covers the list's top, in the list's own
  // coordinates: the navigation bar's bottom edge, whether it shows a large
  // title, an inline one or none, or the safe area's top, which a bar under
  // the title, such as a range picker, extends past the navigation bar.
  private static func visibleTop(of list: UIScrollView) -> CGFloat {
    let safe = list.contentOffset.y + list.safeAreaInsets.top
    var responder: UIResponder? = list
    while let current = responder, !(current is UIViewController) {
      responder = current.next
    }
    guard let bar = (responder as? UIViewController)?.navigationController?.navigationBar,
      bar.window != nil, !bar.isHidden, bar.alpha > 0 else { return safe }
    return max(safe, bar.convert(CGPoint(x: 0, y: bar.bounds.maxY), to: list).y)
  }

  // Expo builds a List with a ForEach of its own child identities. The id on
  // a nested label is invisible to ScrollViewReader, so use the visible cell.
  private func place(of list: UICollectionView) -> Place? {
    guard list.contentOffset.y + list.adjustedContentInset.top > 1 else { return nil }
    let visible = Self.visibleTop(of: list)
    guard let index = list.indexPathsForVisibleItems.filter({
      (list.layoutAttributesForItem(at: $0)?.frame.maxY ?? 0) > visible
    }).min(), let frame = list.layoutAttributesForItem(at: index)?.frame, frame.height > 0 else { return nil }
    return (index, (visible - frame.minY) / frame.height, rows?.row(at: index))
  }

  // Each column finds its list again now, such as before a tab switch takes it away.
  static let refind = Notification.Name("DeslopRefindList")

  // A list's bar collapsed or grew back: a detail waiting to be pushed over it
  // reads `barCollapsed` again.
  static let barChanged = Notification.Name("DeslopBarCollapsed")
  private static var collapsed = false
  private static func noteBar() {
    guard let now = barCollapsed(below: collapsedBar), now != collapsed else { return }
    collapsed = now
    NotificationCenter.default.post(name: barChanged, object: nil)
  }
  // Taller than an inline bar, shorter than one showing its large title.
  static let collapsedBar: CGFloat = 70
  private static let waitingLimit = 30

  // Whether the list on screen sits under a bar collapsed below `height`, as a
  // scrolled list's is, so a column that waits off screen knows it before it
  // shows; none while no list is on screen, such as between two notes.
  static func barCollapsed(below height: CGFloat) -> Bool? {
    let bars = live.allObjects.compactMap { position -> UINavigationBar? in
      guard let list = position.list, list.window != nil else { return nil }
      var responder: UIResponder? = list
      while let current = responder, !(current is UIViewController) {
        responder = current.next
      }
      guard let bar = (responder as? UIViewController)?.navigationController?.navigationBar,
        bar.window != nil, !bar.isHidden else { return nil }
      return bar
    }
    return bars.isEmpty ? nil : bars.contains { $0.frame.height < height }
  }

  // A list mounted with a tab or a fold can lay out before its rows arrive; a place waiting for them is tried again on its next layouts, a few times at most.
  private var waitingTries = 0

  func attach(_ scroll: UIScrollView?) {
    guard let view = scroll as? UICollectionView else { return }
    if view === list {
      if top != nil { restore() }
      return
    }
    list = view
    waitingTries = 0
    read = nil
    if top == nil, !key.isEmpty { top = Self.carried.removeValue(forKey: key) }
    // Only the reader's own scrolling moves the place; a list torn down or
    // rebuilt moves its offset without being read there.
    observation = view.observe(\.contentOffset) { [weak self] list, _ in
      MainActor.assumeIsolated {
        Self.noteBar()
        if list.isTracking || list.contentOffset.y <= -list.adjustedContentInset.top { self?.starting = false }
        guard list.isTracking || list.isDecelerating else { return }
        // The reader took the list: a place still waiting for its rows gives way.
        self?.top = nil
        self?.read = self?.place(of: list)
      }
    }
    // Rows arriving grow the list: a place waiting for them lands then.
    sizeObservation = view.observe(\.contentSize) { [weak self] list, _ in
      MainActor.assumeIsolated {
        guard let self, self.list === list, self.top != nil else { return }
        self.restore()
      }
    }
    restore()
  }

  func restore() {
    guard let top, let view = list else { return }
    self.top = nil
    read = top
    restoring += 1
    let asked = forgotten
    // Read the new cell sizes and bar after layout. Never interrupt a drag or its momentum.
    DispatchQueue.main.async { [weak self, weak view] in
      defer {
        if let self {
          restoring -= 1
          if restoring == 0 { settled?() }
        }
      }
      guard let view, let self, self.list === view, asked == forgotten, !view.isTracking, !view.isDecelerating else { return }
      let index = top.row.flatMap { self.rows?.index(of: $0) } ?? top.index
      guard index.section < view.numberOfSections, index.item < view.numberOfItems(inSection: index.section) else {
        // The rows have not arrived yet: wait for them on the list's next layouts.
        if self.top == nil, self.waitingTries < Self.waitingLimit {
          self.waitingTries += 1
          self.top = top
        }
        return
      }
      // Resolve estimated heights up to the saved cell before reading its frame.
      view.scrollToItem(at: index, at: .top, animated: false)
      view.layoutIfNeeded()
      guard let frame = view.layoutAttributesForItem(at: index)?.frame else { return }
      let inset = view.adjustedContentInset
      let covered = Self.visibleTop(of: view) - view.contentOffset.y
      let offset = frame.minY + frame.height * top.fraction - covered
      let end = view.contentSize.height + inset.bottom - view.bounds.height
      view.contentOffset.y = max(-inset.top, min(offset, end))
    }
  }
}

// Which rows each line of a list holds, by section: one, or a grid's tiles; none on a line the app drew itself.
final class RowPlaces {
  // A row may stand in two sections, such as a note that needs a look and is also found by a search.
  struct Row {
    let section: String
    let id: String
  }

  typealias Section = (id: String, lines: [[String]])

  // Worked out only once a place is asked for, so a change to thousands of rows costs nothing here.
  private lazy var sections = read()
  private let read: () -> [Section]

  init(_ read: @escaping () -> [Section]) { self.read = read }

  func row(at index: IndexPath) -> Row? {
    guard sections.indices.contains(index.section), sections[index.section].lines.indices.contains(index.item) else { return nil }
    let section = sections[index.section]
    return section.lines[index.item].first.map { Row(section: section.id, id: $0) }
  }

  // Where it stands now: in its own section, else wherever else it is.
  func index(of row: Row) -> IndexPath? {
    let found = sections.enumerated().compactMap { at, section in
      section.lines.firstIndex { $0.contains(row.id) }.map { (own: section.id == row.section, index: IndexPath(item: $0, section: at)) }
    }
    return (found.first(where: \.own) ?? found.first)?.index
  }
}

extension EnvironmentValues {
  @Entry var detailColumn: Binding<NavigationSplitViewColumn>? = nil
  @Entry var readingPosition: ReadingPosition? = nil
  // Both columns show side by side.
  @Entry var paneBeside = false
  // Folded, the detail is pushed over the list, so each column waits off screen while the other shows.
  @Entry var paneStacked = false
  // The list beside the detail: a sidebar, whose rows have no lines between them and whose selection is its fill.
  @Entry var paneSidebar = false
  // The list draws Apple's inset groups.
  @Entry var paneGrouped = false
  // The selection tags of the rows the list selects.
  @Entry var paneSelected: Set<String> = []
  // The open portrait drawer's visibility: the list choosing another row closes it over the detail the row opens.
  @Entry var paneDrawer: Binding<NavigationSplitViewVisibility>? = nil
  // Which column a folded split shows, for a list whose rows are its own buttons: opening one pushes its detail, Back closes it.
  @Entry var paneShown: Binding<NavigationSplitViewColumn>? = nil
}

// A list's style: plain and edge to edge, as the web's rows, or Apple's inset groups on the black canvas. The system's sidebar style draws cards on iPhone, so a plain list beside the detail draws the sidebar's rounded selection itself.
struct PaneList: ViewModifier, Record {
  @Field var selected: [String] = []
  @Field var grouped = false
  @Environment(\.paneDrawer) private var drawer

  func body(content: Content) -> some View {
    styled(content).onChange(of: selected) {
      // The screen chose another row: the portrait drawer closes over the detail it opens. A filter or a fact chooses nothing and leaves it open.
      drawer?.wrappedValue = .detailOnly
    }
  }

  @ViewBuilder
  private func styled(_ content: Content) -> some View {
    if grouped {
      content.listStyle(.insetGrouped)
        .listSectionSpacing(.compact)
        .environment(\.paneSelected, Set(selected))
        .environment(\.paneGrouped, true)
    } else {
      content.listStyle(.plain)
        .environment(\.paneSelected, Set(selected))
    }
  }
}

struct RowAnchor: ViewModifier, Record {
  @Field var key = ""
  @Field var selects: String?
  @Environment(\.paneSidebar) private var sidebar
  @Environment(\.paneGrouped) private var grouped
  @Environment(\.paneSelected) private var selected

  @ViewBuilder
  func body(content: Content) -> some View {
    let chosen = selects.map(selected.contains) == true
    if grouped {
      // A group's rows keep the system's lines and cell fill; the row a detail shows takes a fill a step lighter, as a selected cell does.
      content.id(key)
        .frame(maxWidth: .infinity, alignment: .leading)
        .listRowBackground(chosen ? Color(uiColor: .systemGray4) : Color(uiColor: .secondarySystemGroupedBackground))
    } else {
      plain(content, chosen: chosen)
    }
  }

  @ViewBuilder
  private func plain(_ content: Content, chosen: Bool) -> some View {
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
          .fill(chosen ? Color(uiColor: .tertiarySystemFill) : .clear)
          .padding(.horizontal, 8)
      )
    } else {
      anchored
    }
  }
}

// Each stop draws to its own edges, so a wrapping label lengthens the line between stops.
// The dot sits on the row's first line of text, beside the time and the place it marks, however many lines follow; the line runs from dot to dot.
// The route is drawn in the label inks: colour on a timeline belongs to state, which its rows carry.
struct TimelineMark: ViewModifier, Record {
  @Field var inset: Double = 0
  @Field var first = false
  @Field var last = false
  @Field var stop = true
  // Half a capital letter of body text above its baseline, where the eye reads the line's middle.
  @ScaledMetric(relativeTo: .body) private var lift: CGFloat = 6

  func body(content: Content) -> some View {
    content.frame(maxWidth: .infinity, minHeight: stop ? 52 : 32, alignment: .topLeading)
      .padding(.vertical, 4)
      .overlay(alignment: Alignment(horizontal: .leading, vertical: .firstTextBaseline)) {
        Color.clear.frame(width: 1, height: 1)
          .alignmentGuide(.firstTextBaseline) { $0[.top] }
          .anchorPreference(key: TimelineBaseline.self, value: .top) { $0 }
      }
      .backgroundPreferenceValue(TimelineBaseline.self) { anchor in
        GeometryReader { proxy in
          let middle = anchor.map { proxy[$0].y - lift } ?? proxy.size.height / 2
          Canvas { context, size in
            let radius: CGFloat = stop ? 4.5 : 0
            var line = Path()
            if !first {
              line.move(to: CGPoint(x: inset, y: 0))
              line.addLine(to: CGPoint(x: inset, y: middle - radius))
            }
            if !last {
              line.move(to: CGPoint(x: inset, y: middle + radius))
              line.addLine(to: CGPoint(x: inset, y: size.height))
            }
            context.stroke(line, with: .color(Color(uiColor: .tertiaryLabel)), lineWidth: 1.5)
            if stop {
              let ring = CGRect(x: inset - radius, y: middle - radius, width: 2 * radius, height: 2 * radius)
              context.stroke(Path(ellipseIn: ring.insetBy(dx: 1, dy: 1)), with: .color(Color(uiColor: .label)), lineWidth: 2)
            }
          }
        }
        .accessibilityHidden(true)
      }
  }
}

// Where a timeline row's first line of text sits, so its dot meets that line.
private struct TimelineBaseline: PreferenceKey {
  static let defaultValue: Anchor<CGPoint>? = nil
  static func reduce(value: inout Anchor<CGPoint>?, nextValue: () -> Anchor<CGPoint>?) {
    value = value ?? nextValue()
  }
}

// One search per app at the bar's trailing end: the button grows into the field in place, and the query stays across sections and folds until cleared.
struct PaneSearch: ViewModifier {
  let enabled: Bool
  @Binding var text: String
  let prompt: String
  var searching: FocusState<Bool>.Binding

  func body(content: Content) -> some View {
    if enabled {
      content
        .searchable(text: $text, prompt: prompt.isEmpty ? Text("Search") : Text(prompt))
        .searchFocused(searching)
        .searchToolbarBehavior(.minimize)
    } else {
      content
    }
  }
}

struct PaneSplitView: ExpoSwiftUI.View {
  @ObservedObject var props: PaneSplitProps
  @State private var preferredColumn: NavigationSplitViewColumn = .sidebar
  // Open landscape, both columns always show. Open portrait, the detail takes the whole width and the list opens over it as a drawer from the bar's toggle.
  @State private var visibility: NavigationSplitViewVisibility = .all
  @State private var bent = false
  // The open window stands taller than wide: the Duo's open portrait.
  @State private var portrait = false
  // Counts pose changes, so a drawer pose that a fold only passes through never closes the list.
  @State private var poseGeneration = 0
  @Environment(\.horizontalSizeClass) private var width
  @State private var listPosition = ReadingPosition()
  @State private var detailPosition = ReadingPosition()
  @FocusState private var searching: Bool
  @State private var refocus = false
  // The section the reader chose, which leads the screen's own until the screen catches up.
  @State private var chosen = ""
  // The sections chosen on their way to the screen, oldest first: each comes back as the screen's section, and only one none of them explains is the screen's own.
  @State private var sentSections: [String] = []
  @State private var text = ""
  // The field's edits on their way to the screen, oldest first: each comes back as the screen's query, and only a query none of them explains is the screen's own.
  @State private var inFlight: [String] = []

  init(props: PaneSplitProps) {
    self.props = props
  }

  var body: some View {
    sectioned
    .onChange(of: props.section) { _, section in
      // An echo of an earlier choice leaves the later one standing.
      if let echo = sentSections.firstIndex(of: section) {
        sentSections.removeFirst(echo + 1)
        if !sentSections.isEmpty { return }
      } else {
        sentSections = []
      }
      chosen = section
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

  // The system's tab bar over the app's sections: Apple's own bar at the foot folded and in open portrait, its vertical rail in open landscape, each with its interactive glass lens. Only the section shown holds the split, so a section switch starts the next one's columns clean while each list keeps its place by its own key.
  @ViewBuilder
  private var sectioned: some View {
    if tabbed {
      TabView(selection: Binding(get: { current }, set: { choose($0) })) {
        ForEach(props.sections, id: \.id) { section in
          Tab(section.label, systemImage: section.symbol, value: section.id) {
            // The split stands once the screen shows this section, so a tab never draws the last section's rows under its name.
            if section.id == current && section.id == props.section {
              tinted
            } else {
              Color(uiColor: .systemGroupedBackground).ignoresSafeArea()
            }
          }
          .accessibilityValue(Text(section.summary))
        }
      }
      .tabViewStyle(.tabBarOnly)
      // Only the section shown takes the app's tint.
      .tint(accent)
    } else {
      tinted
    }
  }

  // Controls, the bar and Back draw in the text colour: colour belongs to state, and the app's tint marks only the section shown.
  private var tinted: some View {
    split.tint(Color(uiColor: .label))
      // Clear of the search at the foot.
      .undoBar(
        UndoOffer(props.undo), inks: AppInks(accent: accent), foot: props.search ? 68 : 12
      ) { props.onUndo(["attempt": $0]) }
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

  // One system split for both poses: folded it collapses to the list with the
  // detail pushed over it, open it stands the list beside the detail. The same
  // view across a fold keeps both navigation stacks, their scroll and focus.
  @ViewBuilder
  private var columns: some View {
    if props.single {
      NavigationStack { barred(list, account: true) }
    } else if props.compactDetail && width != .regular {
      NavigationStack { detail }
    } else {
      // During a fold the size class can change before the new window settles.
      // Keep the split sized to the current proposal.
      GeometryReader { bounds in
        NavigationSplitView(columnVisibility: $visibility, preferredCompactColumn: $preferredColumn) {
          barred(list, account: accountOnList)
            // Open, the list stands on the same black canvas as the detail, its groups the only surfaces.
            .containerBackground(Color(uiColor: .systemGroupedBackground), for: .navigation)
            // Regular-width search scopes extend beyond a narrow column.
            .environment(\.horizontalSizeClass, props.scopedSearch || width != .regular ? .compact : .regular)
            .navigationSplitViewColumnWidth(listWidth(in: bounds.size))
            // Open landscape, the list keeps its column: no toggle hides it beside the detail. Open portrait, the toggle opens it as a drawer.
            .toolbar(removing: portrait ? nil : ToolbarDefaultItemKind.sidebarToggle)
            .background(SplitTiles(overlay: portrait))
        } detail: {
          detail
        }
        .navigationSplitViewStyle(.balanced)
        .frame(width: bounds.size.width, height: bounds.size.height)
        .onChange(of: isPortrait(bounds.size), initial: true) { _, next in
          guard next != portrait else { return }
          listPosition.save()
          detailPosition.save()
          portrait = next
          poseGeneration += 1
          // A turn out of portrait stands the list beside the detail again at once.
          guard next else {
            visibility = .all
            return
          }
          // A turn into portrait gives the detail the whole width once the pose holds: a fold from landscape passes through a regular window taller than wide on its way to compact, and a split that collapses with its list hidden loses Back and the account.
          let generation = poseGeneration
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
            if generation == poseGeneration && portrait { visibility = .detailOnly }
          }
        }
        .onChange(of: visibility) { _, next in
          if !portrait && next != .all { visibility = .all }
        }
      }
    }
  }

  // Open, flat and taller than wide; folded, the split collapses and the bent pose keeps its halves.
  private func isPortrait(_ size: CGSize) -> Bool {
    width == .regular && !bent && size.height > size.width
  }

  // Beside the detail, the list keeps the width the app asks for, half the window while the hinge bends. As the portrait drawer it takes UIKit's own overlay width.
  private func listWidth(in size: CGSize) -> CGFloat {
    bent ? size.width / 2 : props.listWidth
  }

  // The section shown: the reader's choice until the screen's own catches up.
  private var current: String {
    chosen.isEmpty ? props.section : chosen
  }

  // Every choice reaches the screen, even one back to the section it still shows, so a quick A, B, A ends on A. The section left hands its reading position on by its key first, since its list leaves the window with its tab.
  private func choose(_ next: String) {
    guard next != current else { return }
    NotificationCenter.default.post(name: ReadingPosition.refind, object: nil)
    listPosition.handOff()
    detailPosition.handOff()
    chosen = next
    sentSections = Array((sentSections + [next]).suffix(8))
    props.onSection(["section": next])
  }

  private func query(_ value: String) {
    guard value != text else { return }
    text = value
    // A screen that never echoes its query keeps only the latest edits.
    inFlight = Array((inFlight + [value]).suffix(32))
    props.onSearchText(["value": value])
  }

  // Who is signed in, and Sign out where the session can end here, under the bar's pinned Account button.
  @ViewBuilder
  private var accountItems: some View {
    if !props.accountName.isEmpty {
      Label {
        Text(props.accountName)
        Text("Signed in with GitHub")
      } icon: {
        Image(systemName: "person.crop.circle")
      }
    }
    if props.signsOut {
      Button(role: .destructive) {
        props.onSignOut([:])
      } label: {
        Label("Sign out", systemImage: "rectangle.portrait.and.arrow.right")
      }
      .disabled(props.signingOut)
    }
  }

  private var hasAccount: Bool { !props.accountName.isEmpty || props.signsOut }

  // Two sections or more stand in the system's tab bar: a horizontal bar at the foot, or the Duo's vertical rail, with its glass selection lens. One section, or none, needs no bar at all.
  private var tabbed: Bool { props.sections.count > 1 }

  // The app's tint, or the label colour without one.
  private var accent: Color {
    let hex = props.accent.hasPrefix("#") ? String(props.accent.dropFirst()) : props.accent
    guard hex.count == 6, let value = UInt32(hex, radix: 16) else { return Color(uiColor: .label) }
    return Color(
      red: Double((value >> 16) & 0xFF) / 255,
      green: Double((value >> 8) & 0xFF) / 255,
      blue: Double(value & 0xFF) / 255
    )
  }

  // The account stays at the top-trailing corner of the window, never folded into an overflow beside other items.
  private static var accountPlacement: ToolbarItemPlacement {
#if compiler(>=6.4) // Xcode 27
    if #available(iOS 27.0, *) { return .topBarPinnedTrailing }
#endif
    return .topBarTrailing
  }

  // The window's top-trailing column carries the account: the list folded or alone, the detail beside it, alone or pushed over the folded list.
  private var accountOnList: Bool {
    props.single || (width != .regular && !props.compactDetail)
  }

  // The account's one button at the bar's trailing corner, opening who is signed in and Sign out.
  @ToolbarContentBuilder
  private var accountItem: some ToolbarContent {
    if hasAccount {
      ToolbarItem(placement: Self.accountPlacement) {
        Menu {
          accountItems
        } label: {
          AccountBadge(avatar: URL(string: props.accountAvatar), initial: props.accountInitial)
        }
        .accessibilityLabel(Text(props.accountName.isEmpty ? "Account" : "Account, @\(props.accountName)"))
      }
    }
  }

  // Search, where the app has it, as a button that grows into its field: at the foot where no tab bar stands, at the top beside the account where one does, so there is never a bar over the tab bar.
  @ToolbarContentBuilder
  private var searchItem: some ToolbarContent {
    if props.search {
      if tabbed {
        DefaultToolbarItem(kind: .search, placement: .topBarTrailing)
      } else {
        ToolbarSpacer(.flexible, placement: .bottomBar)
        DefaultToolbarItem(kind: .search, placement: .bottomBar)
      }
    }
  }

  // The list's bar: the account where the list holds the window's top-trailing corner, and search, where the app has it.
  private func barred(_ content: some View, account: Bool) -> some View {
    content
      .toolbar {
        if account { accountItem }
        searchItem
      }
      .modifier(
        PaneSearch(
          enabled: props.search,
          text: Binding(get: { text }, set: { query($0) }),
          prompt: props.prompt,
          searching: $searching
        )
      )
  }

  private var detail: some View {
    detailPosition.key = props.detailPlace.isEmpty ? "" : "detail:\(props.detailPlace)"
    return column(1, position: detailPosition)
      .environment(\.detailColumn, $preferredColumn)
      .toolbar {
        if !props.single { accountItem }
      }
  }

  private var list: some View {
    listPosition.key = props.listPlace.isEmpty ? "" : "list:\(props.listPlace)"
    return column(0, position: listPosition)
      // Choosing an item in the portrait drawer closes it over the detail the item opens.
      .environment(\.paneDrawer, portrait ? $visibility : nil)
      .environment(\.paneShown, props.single ? nil : $preferredColumn)
  }

  @ViewBuilder
  private func column(_ index: Int, position: ReadingPosition) -> some View {
    if let children = props.children, index < children.count {
      let view: any View = children[index].childView
      AnyView(view)
        .environment(\.readingPosition, position)
        .environment(\.paneBeside, width == .regular && !props.single)
        .environment(\.paneStacked, width != .regular && !props.single && !props.compactDetail)
        .environment(\.paneSidebar, index == 0 && width == .regular && !props.single)
        // The list beside the detail is narrower than the folded screen.
        .environment(\.paneNarrow, index == 0 && width == .regular && !props.single && !bent)
    }
  }
}

// The account's picture in the bar's Account circle: the GitHub picture, the account's initial while it loads or offline, and the person glyph before an account is read.
private struct AccountBadge: View {
  let avatar: URL?
  let initial: String
  @ScaledMetric(relativeTo: .body) private var size: CGFloat = 28

  var body: some View {
    AsyncImage(url: avatar) { phase in
      if let image = phase.image {
        image.renderingMode(.original).resizable().scaledToFill()
      } else if !initial.isEmpty {
        Text(initial)
          .font(.system(size: size * 0.46, weight: .semibold))
          .foregroundStyle(Color(uiColor: .label))
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .background(Color(uiColor: .tertiarySystemFill))
      } else {
        Image(systemName: "person.crop.circle")
          .resizable()
          .scaledToFit()
      }
    }
    .frame(width: size, height: size)
    .clipShape(Circle())
    .accessibilityHidden(true)
  }
}

// How the split stands its list: open landscape beside the detail, open portrait over it. UIKit settles a split launched straight into the open portrait window as an overlay though the balanced style asks for tiles, and the same window tiles after any fold or turn; the probe asks UIKit for the pose's own behaviour each time the split lays out at a new width or the pose changes.
private struct SplitTiles: UIViewRepresentable {
  let overlay: Bool

  final class Probe: UIView {
    var overlay = false
    private var asked: (width: CGFloat, overlay: Bool)?

    override func layoutSubviews() {
      super.layoutSubviews()
      settle()
    }

    func settle() {
      var responder: UIResponder? = self
      while let current = responder, !(current is UIViewController) { responder = current.next }
      guard let split = (responder as? UIViewController)?.splitViewController, !split.isCollapsed else { return }
      let width = split.view.bounds.width
      guard asked?.width != width || asked?.overlay != overlay else { return }
      asked = (width, overlay)
      let wanted: UISplitViewController.SplitBehavior = overlay ? .overlay : .tile
      guard split.splitBehavior != wanted || split.preferredSplitBehavior != wanted else { return }
      split.preferredSplitBehavior = .displace
      split.preferredSplitBehavior = wanted
    }
  }

  func makeUIView(context: Context) -> Probe {
    let view = Probe()
    view.isUserInteractionEnabled = false
    view.overlay = overlay
    return view
  }

  func updateUIView(_ view: Probe, context: Context) {
    guard view.overlay != overlay else { return }
    view.overlay = overlay
    view.setNeedsLayout()
  }
}
