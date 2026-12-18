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
  // The app's sections in the glass Menu at the bar's leading end, folded or open, and the one shown. An app with one section still has the Menu, so the bar never changes between apps.
  @Field var sections: [PaneSection] = []
  @Field var section = ""
  // The account, the Menu's last group: its name, and whether its session can end here and is ending.
  @Field var accountName = ""
  @Field var signsOut = false
  @Field var signingOut = false
  // The bar's trailing end is search: the button grows into the field in place and searches every section.
  @Field var search = false
  @Field var query = ""
  @Field var prompt = ""
  var onSection = EventDispatcher()
  var onSignOut = EventDispatcher()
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
  @State private var bent = false
  @Environment(\.horizontalSizeClass) private var width
  @State private var portrait = false
  @State private var listPosition = ReadingPosition()
  @State private var detailPosition = ReadingPosition()
  @FocusState private var searching: Bool
  @State private var refocus = false
  // The section the reader chose, which leads the screen's own until the screen catches up.
  @State private var chosen = ""
  // The open pose's sidebar, floating over the list without narrowing it.
  @State private var sidebarShown = false
  @State private var text = ""
  // The field's edits on their way to the screen, oldest first: each comes back as the screen's query, and only a query none of them explains is the screen's own.
  @State private var inFlight: [String] = []

  init(props: PaneSplitProps) {
    self.props = props
  }

  var body: some View {
    split
    // Open, the sidebar floats over the list from its leading edge and never changes the list's width or scroll.
    .overlay(alignment: .topLeading) {
      if sidebarShown && width == .regular {
        ZStack(alignment: .topLeading) {
          // A tap beside the sidebar closes it, as a popover's would.
          Color.clear
            .contentShape(.rect)
            .onTapGesture { sidebarShown = false }
            .accessibilityHidden(true)
          sidebar
            .frame(width: 320)
            .padding(8)
            // VoiceOver's scrub and a keyboard's Escape close it too.
            .accessibilityAction(.escape) { sidebarShown = false }
        }
        .transition(.move(edge: .leading).combined(with: .opacity))
      }
    }
    .animation(.snappy, value: sidebarShown)
    // Controls, the bar and Back draw in the text colour: colour belongs to state.
    .tint(Color(uiColor: .label))
    .onChange(of: props.section) { _, section in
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
      NavigationStack { barred(list, sidebarToggle: width == .regular) }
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
          NavigationStack { barred(list, sidebarToggle: true) }
            // Regular-width search scopes extend beyond a narrow column.
            .environment(\.horizontalSizeClass, props.scopedSearch ? .compact : .regular)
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
        NavigationSplitView(preferredCompactColumn: $preferredColumn) { barred(list) } detail: { detail }
          .frame(width: bounds.size.width, height: bounds.size.height)
      }
    }
  }

  // The section shown: the reader's choice until the screen's own catches up.
  private var current: String {
    chosen.isEmpty ? props.section : chosen
  }

  private func choose(_ next: String) {
    guard next != current else { return }
    chosen = next
    if next != props.section { props.onSection(["section": next]) }
  }

  private func query(_ value: String) {
    guard value != text else { return }
    text = value
    // A screen that never echoes its query keeps only the latest edits.
    inFlight = Array((inFlight + [value]).suffix(32))
    props.onSearchText(["value": value])
  }

  private var shownSection: PaneSection? {
    props.sections.first { $0.id == current } ?? props.sections.first
  }

  // A section's row in the Menu and the sidebar: its name over its live line, with its symbol.
  private func sectionLabel(_ section: PaneSection) -> some View {
    Label {
      Text(section.label)
      if !section.summary.isEmpty { Text(section.summary) }
    } icon: {
      Image(systemName: section.symbol)
    }
  }

  // The Menu's last group: who is signed in, and Sign out where the session can end here.
  @ViewBuilder
  private var accountItems: some View {
    if !props.accountName.isEmpty || props.signsOut {
      Section {
        if !props.accountName.isEmpty {
          Label {
            Text(props.accountName)
            Text("Signed in with GitHub")
          } icon: {
            Image(systemName: "person.crop.circle")
          }
        }
        if props.signsOut {
          Button {
            props.onSignOut([:])
          } label: {
            Label("Sign out", systemImage: "rectangle.portrait.and.arrow.right")
          }
          .disabled(props.signingOut)
        }
      }
    }
  }

  // The glass Menu at the bar's leading end: its label says where the reader is, its items are the sections with their live lines and a checkmark, then the account.
  private var sectionMenu: some View {
    Menu {
      Picker("Section", selection: Binding(get: { current }, set: { choose($0) })) {
        ForEach(props.sections, id: \.id) { section in
          sectionLabel(section).tag(section.id)
        }
      }
      .pickerStyle(.inline)
      accountItems
    } label: {
      HStack(spacing: 6) {
        if let section = shownSection {
          Label(section.label, systemImage: section.symbol)
            .labelStyle(.titleAndIcon)
        }
        Image(systemName: "chevron.up.chevron.down")
          .imageScale(.small)
          .foregroundStyle(.secondary)
      }
      .accessibilityElement(children: .combine)
      .accessibilityLabel(Text("Section, \(shownSection?.label ?? "")"))
    }
    .sensoryFeedback(.selection, trigger: current)
  }

  // The open pose's sidebar: the same sections and account as the Menu, over the list in glass; choosing one closes it.
  private var sidebar: some View {
    List {
      Section {
        ForEach(props.sections, id: \.id) { section in
          Button {
            choose(section.id)
            sidebarShown = false
          } label: {
            HStack {
              sectionLabel(section)
              Spacer(minLength: 0)
              if section.id == current {
                Image(systemName: "checkmark").foregroundStyle(.secondary)
              }
            }
          }
          .buttonStyle(.plain)
        }
      }
      accountItems
    }
    .listStyle(.insetGrouped)
    .scrollContentBackground(.hidden)
    .glassEffect(.regular, in: .rect(cornerRadius: 28))
    .accessibilityAddTraits(.isModal)
  }

  // The list's bar, the same on every section of every app, folded and open: the section Menu leading, search trailing, and open the sidebar's toggle at the top.
  private func barred(_ content: some View, sidebarToggle: Bool = false) -> some View {
    content
      .toolbar {
        if sidebarToggle {
          ToolbarItem(placement: .topBarLeading) {
            Button {
              sidebarShown.toggle()
            } label: {
              Label("Sidebar", systemImage: "sidebar.left")
            }
          }
        }
        ToolbarItem(placement: .bottomBar) { sectionMenu }
        ToolbarSpacer(.flexible, placement: .bottomBar)
        if props.search {
          DefaultToolbarItem(kind: .search, placement: .bottomBar)
        }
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
