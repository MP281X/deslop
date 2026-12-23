import SwiftUI

// One item of the sidebar and what it opens.
public struct SidebarItem: Decodable, Equatable, Identifiable {
  public let id: String
  let mark: ItemMark
  let title: String
  // What VoiceOver reads; the title by default.
  var label: String?
  // How many of something wait here, such as failures.
  var count: Int?
  var dimmed: Bool?
  // A state that needs a look, as a dot in its ink; it colours the count where there is one.
  var tone: String?

  // What VoiceOver adds to the item: how many wait, and the state its dot shows.
  var waiting: String {
    let state = switch tone {
    case "error": "Failed"
    case "warning": "Needs a look"
    default: tone?.capitalized
    }
    return [count.flatMap { $0 > 0 ? "\($0)" : nil }, state].compactMap { $0 }.joined(separator: ", ")
  }

  // Two short lines, such as a day over its month.
  public init(id: String, top: String, bottom: String, title: String, label: String, dimmed: Bool, tone: String?) {
    self.id = id
    mark = .words(top, over: bottom)
    self.title = title
    self.label = label
    self.dimmed = dimmed
    self.tone = tone
  }
}

// The sidebar's items, each decoded only once it is on screen, so thousands cost what the few in view do.
@MainActor
final class SidebarItems: @MainActor Equatable {
  let ids: [String]
  private let rows: [RowRef]
  private var decoded: [String: SidebarItem]
  private let places: [String: Int]
  private static let decoder = JSONDecoder()

  init(rows: [RowRef]) {
    self.rows = rows
    ids = rows.map(\.id)
    decoded = [:]
    places = Dictionary(ids.enumerated().map { ($1, $0) }, uniquingKeysWith: { first, _ in first })
  }

  init(_ items: [SidebarItem]) {
    ids = items.map(\.id)
    rows = []
    decoded = Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    places = Dictionary(ids.enumerated().map { ($1, $0) }, uniquingKeysWith: { first, _ in first })
  }

  static func == (one: SidebarItems, other: SidebarItems) -> Bool {
    one === other || one.ids == other.ids && one.rows == other.rows && (!one.rows.isEmpty || one.decoded == other.decoded)
  }

  func place(_ id: String) -> Int? { places[id] }

  func item(_ id: String) -> SidebarItem? {
    if let known = decoded[id] { return known }
    guard let at = places[id], rows.indices.contains(at),
      let item = try? Self.decoder.decode(SidebarItem.self, from: Data(rows[at].source.utf8))
    else { return nil }
    decoded[id] = item
    return item
  }
}

// A control of the page in the sidebar, under the account: a button such as Delete, or a menu such as the range or a filter.
public struct SidebarControl: Decodable, Hashable, Identifiable, Sendable {
  struct Choice: Decodable, Hashable, Identifiable, Sendable {
    let id: String
    let label: String
    var symbol: String?
    // One of the menu's exclusive choices, and whether it is the one chosen; none on a command.
    var checked: Bool?
    var destructive: Bool?
    var disabled: Bool?
  }

  public let id: String
  let label: String
  var symbol: String?
  // A few letters drawn instead of a symbol, such as the range shown.
  var text: String?
  // Narrowed to something, so its symbol takes the app's tint.
  var active: Bool?
  var destructive: Bool?
  var disabled: Bool?
  // A menu's choices; a button has none.
  var items: [Choice]?
}

extension EnvironmentValues {
  // How the page that holds this view stands; none outside a `SidebarPage`.
  @Entry public var pagePose: PagePose? = nil
  // Counts the taps on the item already open, which lead back to its top, as a tab's does.
  @Entry public var pageReturns = 0
}

public struct SidebarAccount: Decodable, Hashable {
  let avatar: String?
  let initial: String?
  let name: String?
  let signingOut: Bool
  let signsOut: Bool
}

// An app of one page on the iPhone: the page itself, and in the Duo's sidebar the account and the items it opens. With no sidebar at the side, the items lie along the top, beside the account.
public struct SidebarPage<Content: View>: View {
  let account: SidebarAccount?
  let controls: [SidebarControl]
  let items: SidebarItems
  let selected: String?
  let undo: UndoOffer?
  let inks: AppInks
  let reading: RailReading?
  let open: (String) -> Void
  let act: (String) -> Void
  let bringBack: (Int) -> Void
  let signOut: () -> Void
  let content: (PagePose) -> Content
  @Environment(\.horizontalSizeClass) private var width
  @State private var face = AccountFace()
  // The item the person chose last, lit at once while its page is on the way.
  @State private var wanted: String?
  // The items asked of the app for it and not answered yet. A slide passes several faster than they open, and one asked for before the last has answered would be dropped.
  @State private var asked: [String] = []
  @State private var top = TopRail()
  @Environment(\.itemPictures) private var pictures
  @Environment(\.itemWants) private var wants
  @Environment(\.itemLost) private var lost

  public init(
    account: SidebarAccount?, items: [SidebarItem], selected: String?, inks: AppInks, open: @escaping (String) -> Void,
    signOut: @escaping () -> Void, controls: [SidebarControl] = [], act: @escaping (String) -> Void = { _ in },
    undo: UndoOffer? = nil, bringBack: @escaping (Int) -> Void = { _ in }, reading: RailReading? = nil,
    @ViewBuilder content: @escaping (PagePose) -> Content
  ) {
    self.init(
      account: account, controls: controls, items: SidebarItems(items), selected: selected, undo: undo, inks: inks,
      reading: reading, open: open, act: act, bringBack: bringBack, signOut: signOut, content: content)
  }

  init(
    account: SidebarAccount?, controls: [SidebarControl], items: SidebarItems, selected: String?, undo: UndoOffer?, inks: AppInks,
    reading: RailReading? = nil, open: @escaping (String) -> Void, act: @escaping (String) -> Void, bringBack: @escaping (Int) -> Void,
    signOut: @escaping () -> Void, @ViewBuilder content: @escaping (PagePose) -> Content
  ) {
    self.account = account
    self.controls = controls
    self.items = items
    self.selected = selected
    self.undo = undo
    self.inks = inks
    self.reading = reading
    self.open = open
    self.act = act
    self.bringBack = bringBack
    self.signOut = signOut
    self.content = content
  }

  private var hasAccount: Bool { account.map { $0.name != nil || $0.signsOut } ?? false }

  public var body: some View {
    GeometryReader { bounds in
      let pose = PagePose(bounds, open: width == .regular)
      ZStack {
        NavigationStack {
          content(pose)
            .environment(\.pagePose, pose)
            .undoBar(undo, inks: inks, undo: bringBack)
            .navigationBarTitleDisplayMode(.inline)
            // Rows fade out under the bar rather than end at a line.
            .scrollEdgeEffectStyle(.soft, for: .top)
            .toolbar {
              along(pose)
              profile(pose.window)
              actions(pose.window)
              // With no button at all the bar goes and the page moves up, to jump down when the account arrives.
              if !hasAccount, controls.isEmpty {
                ToolbarItem(placement: .topBarTrailing) { Button {} label: { Image(systemName: "circle").opacity(0) }.disabled(true).accessibilityHidden(true) }
                  .sharedBackgroundVisibility(.hidden)
              }
            }
        }
        if items.ids.count > 1 {
          // The items alone measure from the screen's edges; the page keeps its safe area, which a stack that pushes over it would not give back.
          GeometryReader { screen in
            let strip = pose.strip(screen, controls: controls.count + (hasAccount ? 1 : 0))
            if pose.across {
              // They stand in the top bar itself, and only this view can tell their room.
              Color.clear.onChange(
                of: TopRail.Shown(
                  items: items, free: strip.width, selected: wanted ?? selected, accent: inks.accent, pictures: pictures, window: pose.window),
                initial: true
              ) {
                top.rail = SidebarRail.room(items.ids.count, in: strip.width, most: 1) == nil ? nil : AnyView(
                  rail(pose, free: strip.width) { [weak top] in top?.choose($0) }
                    .environment(\.itemPictures, pictures).environment(\.itemWants, wants).environment(\.itemLost, lost)
                )
              }
            } else {
              rail(pose, free: strip.height, open: choose)
                .frame(width: strip.width, height: strip.height, alignment: .bottom)
                .position(x: strip.midX, y: strip.midY)
            }
          }
          .ignoresSafeArea()
        }
      }
    }
    .tint(inks.accent)
    .task(id: account?.avatar) { await face.load(account?.avatar) }
    // An answer leads on to the last item chosen; any other page shown meanwhile, such as by Back or a link, is newer than the choice.
    .onChange(of: selected) {
      let answered = asked.firstIndex { $0 == selected }
      if let answered { asked.removeSubrange(...answered) }
      settle(on: answered != nil && wanted != selected)
    }
    .onChange(of: top.chosen) { if let chosen = $1 { choose(chosen.id) } }
    .task(id: asked) {
      // One the app will not open is let go.
      try? await Task.sleep(for: .seconds(1))
      if !Task.isCancelled, !asked.isEmpty { settle(on: wanted != asked.last) }
    }
  }

  @ViewBuilder
  private func rail(_ pose: PagePose, free: CGFloat, open: @escaping (String) -> Void) -> some View {
    if let room = SidebarRail.room(items.ids.count, in: free, most: pose.open ? 9 : 7) {
      SidebarRail(
        now: .init(items: items, room: room), free: free, selected: wanted ?? selected ?? "", window: pose.window,
        across: pose.across, inks: inks, reading: reading, open: open)
    }
  }

  // Along the top the items are the bar's own, since a bar lies over the page and takes the touches of all it covers.
  private func along(_ pose: PagePose) -> some ToolbarContent {
    // One that comes to the bar with nothing to show can stay empty there, so it comes with its items.
    ForEach(pose.across && items.ids.count > 1 && top.rail != nil ? [pose.window] : [], id: \.self) { _ in
      ToolbarItem(placement: .topBarLeading) { TopRailView(top: top) }.sharedBackgroundVisibility(.hidden)
    }
  }

  private func choose(_ id: String) {
    // One that left the list while a slide still held it opens nothing.
    guard items.place(id) != nil else { return }
    // The item already open leads back to its top; one still on its way needs no second ask.
    if wanted == nil, id == selected { return open(id) }
    wanted = id
    if asked.isEmpty { ask(id) }
  }

  private func ask(_ id: String) {
    asked.append(id)
    open(id)
  }

  private func settle(on: Bool) {
    if on, let wanted, items.place(wanted) != nil { return ask(wanted) }
    wanted = nil
    asked = []
  }

  // The bar keeps an item as it first drew it, so one that changed is another item, as is one in another ink, such as after a switch to light.
  // Each shape of the window has items of its own, so the bar going out in a fold and the one coming in share no view. Each is keyed itself: a group that starts empty can stay empty until its key changes.
  private struct Drawn<Shown: Hashable>: Hashable {
    let shown: Shown
    let ink: Color
    let window: String
  }

  // Each an image alone, for the same reason as the account's.
  private func actions(_ window: String) -> some ToolbarContent {
    ForEach(controls.map { Drawn(shown: $0, ink: ink($0), window: window) }, id: \.self) { drawn in
      let control = drawn.shown
      ToolbarItem(placement: .topBarTrailing) {
        if let items = control.items {
          Menu {
            ForEach(items) { item in choice(item) }
          } label: {
            face(control)
          }
          .accessibilityLabel(control.label)
          .tint(ink(control))
          .disabled(control.disabled == true)
        } else {
          Button(role: control.destructive == true ? .destructive : nil) { act(control.id) } label: { face(control) }
            .accessibilityLabel(control.label)
            .tint(ink(control))
            .disabled(control.disabled == true)
        }
      }
    }
  }

  @ViewBuilder
  private func choice(_ item: SidebarControl.Choice) -> some View {
    if let checked = item.checked {
      Toggle(isOn: Binding(get: { checked }, set: { _ in act(item.id) })) { named(item) }.disabled(item.disabled == true)
    } else {
      Button(role: item.destructive == true ? .destructive : nil) { act(item.id) } label: { named(item) }
        .disabled(item.disabled == true)
    }
  }

  @ViewBuilder
  private func named(_ item: SidebarControl.Choice) -> some View {
    if let symbol = item.symbol { Label(item.label, systemImage: symbol) } else { Text(item.label) }
  }

  @ViewBuilder
  private func face(_ control: SidebarControl) -> some View {
    if let text = control.text {
      Image(uiImage: SidebarLetters.picture(text)).foregroundStyle(ink(control))
    } else {
      Image(systemName: control.symbol ?? "ellipsis").foregroundStyle(ink(control))
    }
  }

  // The app's tint says a filter is on; what only offers something stays in the words' ink.
  private func ink(_ control: SidebarControl) -> Color {
    control.destructive == true ? inks.error : control.active == true ? inks.accent : Color(uiColor: .label)
  }

  // An image alone, so on the Duo iOS stands it in the sidebar with the system's own buttons.
  private func profile(_ window: String) -> some ToolbarContent {
    ForEach((hasAccount ? [account].compactMap(\.self) : []).map { Drawn(shown: $0, ink: inks.accent, window: window) }, id: \.self) { drawn in
      let account = drawn.shown
      ToolbarItem(placement: .topBarTrailing) {
        Menu {
          if account.signsOut {
            Section(account.name.map { "@\($0)" } ?? "") {
              Button("Sign Out", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive, action: signOut)
                .disabled(account.signingOut)
            }
          } else {
            // Known by its device, it has no session to end; a menu with no row would never open.
            Text(account.name.map { "@\($0)" } ?? "")
          }
        } label: {
          AccountPicture(face: face, initial: account.initial)
        }
        .accessibilityLabel(account.name.map { "Account, @\($0)" } ?? "Account")
      }
    }
  }
}

// How the window stands: folded, open landscape or open portrait, and where that leaves room for the sidebar.
public struct PagePose {
  public let open: Bool
  // Open and wider than tall.
  public let wide: Bool
  // How much a page keeps clear under its last line.
  public let foot: CGFloat = 20
  // The window's shape, and the side its strip is on.
  let window: String
  // With no strip at the side, the items lie along the top.
  let across: Bool
  // The sidebar's strip is on the leading side, such as with the Duo turned over.
  private let leading: Bool
  private let size: CGSize
  private let insets: EdgeInsets

  init(_ bounds: GeometryProxy, open: Bool) {
    let insets = bounds.safeAreaInsets
    // With the safe area added back, a keyboard leaves it as it is.
    let size = CGSize(
      width: bounds.size.width + insets.leading + insets.trailing, height: bounds.size.height + insets.top + insets.bottom)
    self.open = open
    self.size = size
    self.insets = insets
    wide = open && bounds.size.width > bounds.size.height
    leading = insets.leading > insets.trailing
    across = max(insets.leading, insets.trailing) < 40 || (open && !wide)
    window = "\(Int(size.width.rounded()))x\(Int(size.height.rounded())) \(leading)"
  }

  // Where the items may lie on the whole screen: what the system and the controls it stands beside the account leave of the strip.
  func strip(_ screen: GeometryProxy, controls: Int) -> CGRect {
    let gap: CGFloat = 12
    // What the system draws there: its clock, the camera and a Live Activity, which pushes the controls along. Only a view that reaches under them is told.
    let taken = screen.reservedRegions(kind: .occlusion).map(\.frame)
    if across {
      // The bar is 58 points tall, its controls 48 and at most 60 apart, and they end where the clock begins.
      let end = taken.filter { $0.minY < insets.top && $0.midX > size.width / 2 }.map(\.minX).min() ?? size.width - 16
      // With less than 28 between them the bar puts the last control away in a menu.
      let room = end - CGFloat(controls) * 60 - 28 - 20
      return CGRect(x: 20, y: max(insets.top - 58, 0), width: max(room, 0), height: 48)
    }
    // The controls stand 52 apart from under the clock, or from the top with the clock and the camera at the foot.
    let middle = size.height / 2
    let beside = taken.filter { leading ? $0.minX < insets.leading : $0.maxX > size.width - insets.trailing }
    let top = beside.filter { $0.midY < middle }.map(\.maxY).max() ?? 24
    let foot = beside.filter { $0.midY >= middle }.map(\.minY).min() ?? size.height - 20
    let start = top + CGFloat(controls) * 52 + gap
    let center = max(insets.leading, insets.trailing) - 36
    return CGRect(
      x: (leading ? center : size.width - center) - SidebarRail.breadth / 2, y: start, width: SidebarRail.breadth,
      height: max(foot - start, 0))
  }
}

// The items along the top. The bar keeps an item as it first drew it, so its view reads what changed here itself, and says here which one was chosen: the page it was drawn from may be an older one.
@MainActor
@Observable
private final class TopRail {
  @MainActor
  struct Shown: @MainActor Equatable {
    let items: SidebarItems
    let free: CGFloat
    let selected: String?
    let accent: Color
    let pictures: [String: String]
    let window: String
  }

  struct Choice: Equatable {
    let id: String
    // The same one chosen again is another choice.
    let count: Int
  }

  var rail: AnyView?
  private(set) var chosen: Choice?

  func choose(_ id: String) { chosen = Choice(id: id, count: (chosen?.count ?? 0) + 1) }
}

private struct TopRailView: View {
  let top: TopRail

  var body: some View { top.rail }
}

// The items under the thumb. A tap opens one, and a slide opens each it comes to, at once, with a tick. Only a list too long for its room scrolls, on a flick or after the page's own list; there a slide starts from a thumb that rests.
private struct SidebarRail: View {
  static let breadth: CGFloat = 60
  private static let step: CGFloat = 43
  // How far beside the list the thumb still holds an item.
  private static let reach: CGFloat = 60
  private static let margin: CGFloat = 4
  // What parts the pinned item from the ones beside it.
  private static let gap: CGFloat = 17

  // The end of the bar the pinned item stands at once its own place is out of view.
  private enum Side { case start, end }

  struct List {
    let items: SidebarItems
    let room: CGFloat
  }

  let now: List
  // How long the strip is, which may be less than a slide still holds.
  let free: CGFloat
  let selected: String
  let window: String
  let across: Bool
  let inks: AppInks
  // The page's list, which the bar follows; none where it stands still.
  let reading: RailReading?
  let open: (String) -> Void
  // The list as a slide began on it, kept until the thumb lifts: the pages it opens may bring other controls or items.
  @State private var held: List?
  // Where a sliding thumb is along the list; none once it lifts, leaves the list or the system takes the touch away.
  @State private var thumb: CGFloat?
  // The item this slide opened last.
  @State private var slid: String?
  @GestureState private var sliding = false
  @State private var scrolled: CGFloat = 0
  @State private var place = ScrollPosition()
  // Where a glide takes the list, until it gets there, stops or a finger takes over.
  @State private var bound: CGFloat?
  // A finger has the list, or it still runs from one.
  @State private var touched = false
  // The item VoiceOver rests on in the list.
  @AccessibilityFocusState private var heard: String?
  // The pinned item VoiceOver just pressed, until its own place comes back.
  @State private var led: String?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private static func length(_ count: Int) -> CGFloat { CGFloat(count) * step + margin * 2 }

  // Every item where they all fit, else whole stops of them, `most` at the most; none where not one fits.
  static func room(_ count: Int, in free: CGFloat, most: Int) -> CGFloat? {
    let stops = Int((free - margin * 2) / step)
    return stops < 1 ? nil : length(count <= stops ? count : min(stops, most))
  }

  private var items: SidebarItems { (held ?? now).items }
  private var room: CGFloat { (held ?? now).room }
  private var scrolls: Bool { Self.length(items.ids.count) > room }
  private var length: CGFloat { min(Self.length(items.ids.count), room) }
  private var visible: CGFloat { min(length, free) }

  // How many whole stops the bar holds.
  private var holds: Int { Int((length - Self.margin * 2) / Self.step) }
  private var pin: Int? { scrolls && holds > 1 ? reading?.pinned.flatMap(items.place) : nil }
  // Beside a pinned item one stop fewer fits, for the room between them; where only two do, there is none.
  private var gap: CGFloat { holds > 2 ? Self.gap : 0 }
  private var spare: CGFloat { holds > 2 ? Self.step - Self.gap : 0 }
  // So the last item clears that room too.
  private var tail: CGFloat { holds > 2 && pin.map { $0 < items.ids.count - holds } == true ? Self.step : 0 }

  private func side(at start: CGFloat) -> Side? {
    guard let pin else { return nil }
    let place = CGFloat(pin) * Self.step - start
    if place < -Self.margin - 1 { return .start }
    return place > CGFloat(holds - 1) * Self.step + Self.margin + 1 ? .end : nil
  }

  // The items wholly in view with the list there, but for the pinned one.
  private func shown(at start: CGFloat) -> ClosedRange<Int> {
    let first = Int(((start - Self.margin - 1) / Self.step).rounded(.up))
    let last = Int(((start + Self.margin + 1) / Self.step).rounded(.down)) + holds - 1
    let beside = max(holds - 2, 1)
    return switch side(at: start) {
    case .start: first + 1...first + beside
    case .end: first...first + beside - 1
    case nil: first...max(first, last)
    }
  }

  // How far the items move along to make the room beside the pinned one.
  private var shift: CGFloat {
    switch side(at: scrolled) {
    case .start: gap
    case .end: spare
    case nil: 0
    }
  }

  // How much of an item shows beside the pinned one: it fades out before it comes to the line between them, or to the room left at the other end. Cut there instead, it would lose its dimming to the glass.
  private func showing(_ index: Int) -> CGFloat {
    guard let side = side(at: scrolled) else { return 1 }
    let middle = Self.margin + (CGFloat(index) + 0.5) * Self.step + shift - scrolled
    let (near, far) = side == .start ? (middle, length - middle) : (length - middle, middle)
    let room = min(near - Self.margin - Self.step - gap / 2, holds > 2 ? far - Self.margin - spare : far)
    return min(max((room - 6) / 12, 0), 1)
  }

  // The item under a point along the list.
  private func at(_ point: CGFloat) -> Int {
    let place = min(max(Int(point / Self.step), 0), items.ids.count - 1)
    guard let pin, let side = side(at: scrolled) else { return place }
    let along = point + shift - scrolled
    let edge = Self.margin + Self.step + gap / 2
    if side == .start ? along < edge : along > length - edge { return pin }
    // Between two whole stops, one half out of view still answers for itself.
    if showing(place) >= 0.5 { return place }
    let shown = shown(at: scrolled)
    // Pulled past its start or its end, the bar has room where no item is.
    return min(max(place, shown.lowerBound, 0), max(shown.upperBound, 0), items.ids.count - 1)
  }

  // The item in the light: the one under the thumb, else the one on show.
  private var lit: String { thumb.map { items.ids[at($0)] } ?? selected }

  private func closeness(_ id: String) -> CGFloat {
    guard let thumb, !reduceMotion, let index = items.place(id) else { return 0 }
    return max(0, 1 - abs(thumb / Self.step - CGFloat(index) - 0.5) / 2.2)
  }

  var body: some View {
    Group {
      if scrolls { scroller } else { list.highPriorityGesture(slide).padding(across ? .horizontal : .vertical, Self.margin) }
    }
    // Turned or folded, a list that scrolls starts again at the item on show.
    .id(scrolls ? "\(window) \(room)" : window)
    // A fold or the system can take the touch away without an end.
    .onChange(of: sliding) { if !$1 { ended() } }
    .onChange(of: window) { ended() }
    .frame(width: across ? length : 48, height: across ? 48 : length)
    .frame(width: across ? visible : 48, height: across ? 48 : visible, alignment: across ? .leading : .bottom)
    .clipShape(.capsule)
    .glassEffect(.regular.interactive(), in: .capsule)
    .animation(reduceMotion ? nil : .snappy(duration: 0.2), value: thumb)
    .animation(reduceMotion ? nil : .snappy(duration: 0.25), value: selected)
    .sensoryFeedback(.selection, trigger: lit)
  }

  private var scroller: some View {
    let side = side(at: scrolled)
    return ScrollView(across ? .horizontal : .vertical) {
      list.padding(across ? .trailing : .bottom, tail).gesture(RestingSlide(moved: moved, ended: ended))
        .offset(x: across ? shift : 0, y: across ? 0 : shift)
    }
    .scrollIndicators(.hidden)
    .contentMargins(Self.margin, for: .scrollContent)
    .scrollPosition($place)
    .onScrollGeometryChange(for: CGFloat.self) { across ? $0.contentOffset.x : $0.contentOffset.y } action: {
      scrolled = $1
      if let bound, abs(bound - $1) <= Self.margin + 1 { self.bound = nil }
    }
    .onScrollPhaseChange { _, phase in
      if phase != .animating { bound = nil }
      touched = phase != .animating && phase != .idle
    }
    .scrollTargetBehavior(WholeStops(step: Self.step, across: across))
    // Up to two stops before the one on show, so the next ones have the room.
    .onAppear {
      let start = CGFloat((items.place(selected) ?? 0) - min(2, holds - 1)) * Self.step
      scroll(to: reading?.seen.flatMap(beside) ?? revealing(selected, from: start))
    }
    .onChange(of: Shown(items: items, selected: selected)) { before, _ in follow(before) }
    .onChange(of: reading?.seen) { _, seen in
      guard thumb == nil, !touched, let seen, let start = beside(seen), start != bound ?? scrolled else { return }
      scroll(to: start, gliding: seen.glides && !reduceMotion)
    }
    .overlay(alignment: side == .end ? .bottomTrailing : .topLeading) { if let side, let pin { pinned(items.ids[pin], at: side) } }
    .animation(reduceMotion ? nil : .snappy(duration: 0.2), value: side)
    // VoiceOver goes with it to its own place once the bar rests there; by itself it would stay where the pinned one stood, on another item.
    .task(id: led) {
      guard let led else { return }
      try? await Task.sleep(for: .milliseconds(600))
      guard !Task.isCancelled else { return }
      heard = led
      self.led = nil
    }
    // Moved on to another item before then, it stays there.
    .onChange(of: heard) { if heard != nil { led = nil } }
  }

  // A touch goes through it to the list, which knows what is under it, so a flick or a slide may start here too.
  private func pinned(_ id: String, at side: Side) -> some View {
    let stack = across ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
    let line = Rectangle().fill(Color(uiColor: .tertiaryLabel)).frame(width: across ? 1 : 28, height: across ? 28 : 1)
      .frame(width: across ? gap : 48, height: across ? 48 : gap)
    return stack {
      if side == .end { line }
      stop(id).background { if id == lit { Capsule().fill(.fill).frame(width: 42, height: 42) } }
      if side == .start { line }
    }
    .padding(across ? .horizontal : .vertical, Self.margin)
    .allowsHitTesting(false)
    .transition(.identity)
  }

  // Where the bar stands beside what the page's list has in view: from its first item on, and at the end of both, up to the last.
  private func beside(_ seen: RailReading.Seen) -> CGFloat? {
    guard let first = items.place(seen.first), let last = items.place(seen.last) else { return nil }
    let few = pin == nil ? holds : max(holds - 2, 1)
    let from = first + max(0, last - first + 1 - few - (items.ids.count - 1 - last))
    // The pinned item takes the first stop.
    return limited(CGFloat(pin.map { $0 < from } == true ? from - 1 : from) * Self.step)
  }

  // Where they all fit nothing scrolls, so the thumb slides as soon as it moves, before an item takes it for a tap: a tap may lift further off than the next item.
  private var slide: some Gesture {
    DragGesture(minimumDistance: 6).updating($sliding) { _, on, _ in on = true }.onChanged { moved($0.location) }
      // A fast thumb lifts further along than it was last seen.
      .onEnded {
        moved($0.location)
        ended()
      }
  }

  private func moved(_ at: CGPoint) {
    let (along, beside) = across ? (at.x, at.y) : (at.y, at.x)
    let from = (scrolls ? scrolled - shift : 0) + (across ? 0 : length - visible)
    let seen = (from - 4)...(from + visible + 4)
    guard seen.contains(along), (-Self.reach...(48 + Self.reach)).contains(beside) else { return thumb = nil }
    thumb = along
    if held == nil { held = now }
    let id = items.ids[self.at(along)]
    guard id != slid ?? selected else { return }
    slid = id
    open(id)
  }

  private func ended() {
    // The list stood still under the thumb; the item it stopped on comes in view now.
    if scrolls, let slid {
      let from = bound ?? scrolled
      let start = revealing(slid, from: from)
      if start != from { scroll(to: start, gliding: !reduceMotion) }
    }
    thumb = nil
    slid = nil
    held = nil
  }

  private func limited(_ start: CGFloat) -> CGFloat { min(max(start, 0), max(Self.length(items.ids.count) + tail - length, 0)) }

  private func scroll(to start: CGFloat, gliding: Bool = false) {
    let start = limited(start)
    bound = gliding && abs(start - scrolled) > Self.margin + 1 ? start : nil
    withAnimation(gliding ? .snappy : nil) { if across { place.scrollTo(x: start) } else { place.scrollTo(y: start) } }
  }

  @MainActor
  private struct Shown: @MainActor Equatable {
    let items: SidebarItems
    let selected: String

    static func == (one: Shown, other: Shown) -> Bool { one.selected == other.selected && one.items == other.items }
  }

  // Items that come or go above leave the ones in view where they are. The one on show is brought in view when it was just chosen, comes back after Undo or was in view before it moved; one the reader scrolled away from is left there.
  private func follow(_ before: Shown) {
    let from = bound ?? scrolled
    var start = from
    let first = min(max(Int((from / Self.step).rounded()), 0), before.items.ids.count - 1)
    if before.items != items,
      let still = before.items.ids[max(first, 0)...].first(where: { items.place($0) != nil }),
      let was = before.items.place(still), let now = items.place(still)
    {
      start += CGFloat(now - was) * Self.step
    }
    let seen = before.items.place(selected).map { (from - Self.step...from + length).contains(CGFloat($0) * Self.step) }
    if thumb == nil, before.selected != selected || seen != false { start = revealing(selected, from: start) }
    guard start != from else { return }
    scroll(to: start, gliding: before.items == items && !reduceMotion)
  }

  // No further than it takes to have the item in view, with the one before or after it where there is room for two.
  private func revealing(_ id: String, from start: CGFloat) -> CGFloat {
    let seen = shown(at: start)
    guard let index = items.place(id), !seen.contains(index) else { return start }
    let toward = index < seen.lowerBound ? -1 : 1
    let next = min(max(index + toward, 0), items.ids.count - 1)
    var stop = (start / Self.step).rounded(toward < 0 ? .up : .down)
    // The first place that shows it, for a bar too short to show both once the pinned item takes its room.
    var alone: CGFloat?
    repeat {
      stop += CGFloat(toward)
      let found = shown(at: stop * Self.step)
      if found.contains(index) {
        if found.contains(next) { return stop * Self.step }
        alone = alone ?? stop
      }
    } while limited(stop * Self.step) == stop * Self.step
    return (alone ?? stop) * Self.step
  }

  private func tapped(_ point: CGPoint) {
    let id = items.ids[at(across ? point.x : point.y)]
    if items.item(id) != nil { press(id) }
  }

  // The pinned item comes back to its own place even when it is the one on show already, which changes nothing else.
  private func press(_ id: String) {
    led = id == pin.map { items.ids[$0] } && side(at: scrolled) != nil ? id : nil
    open(id)
    if scrolls, id == reading?.pinned { scroll(to: revealing(id, from: bound ?? scrolled), gliding: !reduceMotion) }
  }

  private var list: some View {
    let stack = across ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
    return Group {
      if items.ids.count > 24 {
        // Only the stops in view exist, however many there are.
        if across { LazyHStack(spacing: 0) { stops } } else { LazyVStack(spacing: 0) { stops } }
      } else {
        stack { stops }
      }
    }
    .background(alignment: across ? .leading : .top) {
      if let at = items.place(lit) {
        let start = CGFloat(at) * Self.step + (Self.step - 42) / 2
        Capsule().fill(.fill).frame(width: 42, height: 42).opacity(showing(at)).animation(nil, value: side(at: scrolled))
          .offset(x: across ? start : 0, y: across ? 0 : start)
      }
    }
    .contentShape(.rect)
    .onTapGesture { tapped($0) }
  }

  private var stops: some View {
    // One whose room the pinned item took is gone with it, and never shows through on its way out.
    ForEach(items.ids, id: \.self) { id in
      stop(id).accessibilityFocused($heard, equals: id)
        .opacity(Double(items.place(id).map(showing) ?? 1)).animation(nil, value: side(at: scrolled))
    }
  }

  @ViewBuilder
  private func stop(_ id: String) -> some View {
    if let item = items.item(id) {
      face(item)
        .environment(\.itemId, id)
        .scaleEffect(1 + closeness(id) * 0.3)
        .frame(width: across ? Self.step : 48, height: across ? 48 : Self.step)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(item.label ?? item.title)
        .accessibilityValue(item.waiting)
        .accessibilityAddTraits(id == selected ? [.isButton, .isSelected] : .isButton)
        .accessibilityAction { press(id) }
        // A thumb that rests on it at the largest text sizes reads its name in the middle of the screen, as on the system's own bars.
        .accessibilityShowsLargeContentViewer { Label { Text(item.title) } icon: { face(item) } }
    } else {
      // Data this build cannot read keeps its place.
      Color.clear.frame(width: across ? Self.step : 48, height: across ? 48 : Self.step)
    }
  }

  private func face(_ item: SidebarItem) -> some View {
    let words = item.mark.kind == .words
    let marked = item.id == lit || item.id == reading?.pinned
    return ItemMarkView(mark: item.mark, size: item.mark.kind == .logo ? 28 : 26)
      .foregroundStyle(marked ? AnyShapeStyle(inks.accent) : AnyShapeStyle(.primary))
      .opacity(item.dimmed == true && !marked ? 0.45 : 1)
      .overlay(alignment: .topTrailing) {
        if let count = item.count, count > 0 {
          Text(count > 99 ? "99+" : "\(count)")
            .font(.system(size: 11, weight: .bold))
            .foregroundStyle(.white)
            .padding(.horizontal, 4.5)
            .frame(minWidth: 16, minHeight: 16)
            .background(item.tone.map { inks.style($0) } ?? AnyShapeStyle(Color(uiColor: .systemRed)), in: .capsule)
            .fixedSize()
            .offset(x: 7, y: -5)
        } else if let tone = item.tone {
          Circle().fill(inks.style(tone)).frame(width: 8, height: 8).offset(x: words ? 9 : 3, y: words ? 1 : -2)
        }
      }
  }
}

// A flick ends with whole stops in view.
private struct WholeStops: ScrollTargetBehavior {
  let step: CGFloat
  let across: Bool

  func updateTarget(_ target: inout ScrollTarget, context: TargetContext) {
    let end = across ? context.contentSize.width - context.containerSize.width : context.contentSize.height - context.containerSize.height
    let start = across ? target.rect.minX : target.rect.minY
    // The end itself is a place to rest, though it may cut the first stop.
    guard start > 0, start < end - step / 2 else { return }
    let whole = (start / step).rounded() * step
    if across { target.rect.origin.x = whole } else { target.rect.origin.y = whole }
  }
}

// A few letters as the image the Duo's sidebar takes, such as the range on show.
@MainActor
private enum SidebarLetters {
  private static var drawn: [String: UIImage] = [:]

  static func picture(_ text: String) -> UIImage {
    if let known = drawn[text] { return known }
    let words = NSAttributedString(
      string: text, attributes: [.font: UIFont.systemFont(ofSize: 17, weight: .semibold), .foregroundColor: UIColor.black])
    let size = CGSize(width: max(ceil(words.size().width), 32), height: 32)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 3
    let picture = UIGraphicsImageRenderer(size: size, format: format).image { _ in
      words.draw(at: CGPoint(x: (size.width - words.size().width) / 2, y: (size.height - words.size().height) / 2))
    }.withRenderingMode(.alwaysTemplate)
    drawn[text] = picture
    return picture
  }
}

// A thumb that rests before it moves, as the system's own index and context menus tell a hold from a scroll: a flick moves first and scrolls, and once this began the list no longer does.
private struct RestingSlide: UIGestureRecognizerRepresentable {
  let moved: (CGPoint) -> Void
  let ended: () -> Void

  func makeUIGestureRecognizer(context: Context) -> UILongPressGestureRecognizer {
    let hold = UILongPressGestureRecognizer()
    hold.minimumPressDuration = 0.14
    hold.allowableMovement = 8
    return hold
  }

  func handleUIGestureRecognizerAction(_ hold: UILongPressGestureRecognizer, context: Context) {
    switch hold.state {
    case .began, .changed: moved(context.converter.localLocation)
    case .ended:
      moved(context.converter.localLocation)
      ended()
    case .cancelled, .failed: ended()
    default: break
    }
  }
}

// The picture of who is signed in. The page holds it, so the button a fold makes anew has it from its first frame and a sign-out lets it go.
@MainActor
@Observable
private final class AccountFace {
  private(set) var picture: UIImage?

  func load(_ avatar: String?) async {
    picture = nil
    guard let url = avatar.flatMap(URL.init), let (data, _) = try? await URLSession.shared.data(from: url), !Task.isCancelled
    else { return }
    picture = UIImage(data: data)
  }
}

// The account's picture as one round image, which the Duo's sidebar takes as it takes the system's own symbols; its initial while the picture loads or offline.
private struct AccountPicture: View {
  let face: AccountFace
  let initial: String?

  var body: some View {
    if face.picture != nil || initial != nil { Image(uiImage: round) } else { Image(systemName: "person.crop.circle") }
  }

  // Drawn at one scale on every screen: the bar keeps a picture asked for while the Duo changes screens, which has none to draw at.
  private var round: UIImage {
    let bounds = CGRect(x: 0, y: 0, width: 32, height: 32)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 3
    return UIGraphicsImageRenderer(bounds: bounds, format: format).image { _ in
      UIBezierPath(ovalIn: bounds).addClip()
      if let picture = face.picture {
        let fill = max(bounds.width / picture.size.width, bounds.height / picture.size.height)
        let size = CGSize(width: picture.size.width * fill, height: picture.size.height * fill)
        picture.draw(in: CGRect(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2, width: size.width, height: size.height))
      } else {
        UIColor(white: 0.32, alpha: 1).setFill()
        UIRectFill(bounds)
        let letter = NSAttributedString(
          string: initial ?? "",
          attributes: [.font: UIFont.systemFont(ofSize: 15, weight: .semibold), .foregroundColor: UIColor.white])
        let size = letter.size()
        letter.draw(at: CGPoint(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2))
      }
    }.withRenderingMode(.alwaysOriginal)
  }
}
