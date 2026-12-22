import SwiftUI

// One item of the sidebar and what it opens.
public struct SidebarItem: Decodable, Equatable, Identifiable {
  public let id: String
  let mark: ItemMark
  // Said beside the thumb while it rests here.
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

// An app of one page on the iPhone: the page itself, and in the Duo's sidebar the account and the items it opens. With no sidebar at the side, the items lie across the foot, under the thumb.
public struct SidebarPage<Content: View>: View {
  let account: SidebarAccount?
  let controls: [SidebarControl]
  let items: SidebarItems
  let selected: String?
  let undo: UndoOffer?
  let inks: AppInks
  let open: (String) -> Void
  let act: (String) -> Void
  let bringBack: (Int) -> Void
  let signOut: () -> Void
  let content: (PagePose) -> Content
  @Environment(\.horizontalSizeClass) private var width
  @State private var face = AccountFace()

  public init(
    account: SidebarAccount?, items: [SidebarItem], selected: String?, inks: AppInks, open: @escaping (String) -> Void,
    signOut: @escaping () -> Void, controls: [SidebarControl] = [], act: @escaping (String) -> Void = { _ in },
    undo: UndoOffer? = nil, bringBack: @escaping (Int) -> Void = { _ in }, @ViewBuilder content: @escaping (PagePose) -> Content
  ) {
    self.init(
      account: account, controls: controls, items: SidebarItems(items), selected: selected, undo: undo, inks: inks, open: open,
      act: act, bringBack: bringBack, signOut: signOut, content: content)
  }

  init(
    account: SidebarAccount?, controls: [SidebarControl], items: SidebarItems, selected: String?, undo: UndoOffer?, inks: AppInks,
    open: @escaping (String) -> Void, act: @escaping (String) -> Void, bringBack: @escaping (Int) -> Void,
    signOut: @escaping () -> Void, @ViewBuilder content: @escaping (PagePose) -> Content
  ) {
    self.account = account
    self.controls = controls
    self.items = items
    self.selected = selected
    self.undo = undo
    self.inks = inks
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
            .undoBar(undo, inks: inks, foot: pose.across ? pose.foot : 12, undo: bringBack)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
              profile(pose.window)
              actions(pose.window)
            }
        }
        if items.ids.count > 1 {
          SidebarRail(
            items: items, selected: selected ?? "", window: pose.window, across: pose.across,
            room: pose.railRoom(controls: controls.count + (hasAccount ? 1 : 0)), inks: inks, open: open)
            .padding(.bottom, pose.railFoot)
            .offset(x: pose.railOffset)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: pose.across ? .bottom : pose.leading ? .bottomLeading : .bottomTrailing)
            // The items alone measure from the screen's edges; the page keeps its safe area, which a stack that pushes over it would not give back.
            .ignoresSafeArea(edges: pose.across ? .bottom : .vertical)
        }
      }
    }
    .tint(inks.accent)
    .task(id: account?.avatar) { await face.load(account?.avatar) }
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
  // With no strip at the side, the items lie across the foot; a page keeps this much clear for them.
  public var foot: CGFloat { across ? 84 : 20 }
  // The window's shape, and the side its strip is on.
  let window: String
  let across: Bool
  // The sidebar's strip is on the leading side, such as with the Duo turned over.
  let leading: Bool
  private let room: CGFloat
  // Folded and turned on its side, the window is too short for the items to keep clear of the controls by themselves.
  private let short: CGFloat?
  let railOffset: CGFloat

  init(_ bounds: GeometryProxy, open: Bool) {
    let insets = bounds.safeAreaInsets
    let strip = max(insets.leading, insets.trailing)
    let height = bounds.size.height + insets.top + insets.bottom
    self.open = open
    wide = open && bounds.size.width > bounds.size.height
    leading = insets.leading > insets.trailing
    across = strip < 40 || (open && !wide)
    // The strip's upper part is the system's: its clock, the account, and a Live Activity that pushes them down.
    short = !across && height < 500 ? height : nil
    // With the safe area added back, a keyboard leaves it as it is.
    window = "\(Int((bounds.size.width + insets.leading + insets.trailing).rounded()))x\(Int(height.rounded())) \(leading)"
    room = across ? min(SidebarRail.length(9), bounds.size.width - 40) : SidebarRail.length(open ? 9 : 7)
    railOffset = across ? 0 : (leading ? -1 : 1) * (strip / 2 + SidebarRail.breadth / 2 - 5)
  }

  // Folded on its side with the strip trailing, the Duo has its camera at the strip's foot; the items end over it.
  var railFoot: CGFloat { across ? 14 : short != nil && !leading ? 74 : 20 }

  // Each control beside the account takes its height from the items below it.
  func railRoom(controls: Int) -> CGFloat {
    if let short {
      // The system's strip starts 82 points down there, under the camera, or 24 with the camera at the foot; 52 to a control. Whole stops fill what is left over the foot.
      let left = short - (leading ? 82 : 24) - CGFloat(controls) * 52 - railFoot
      return SidebarRail.length(max(Int((left - SidebarRail.length(0)) / SidebarRail.step), 2))
    }
    return across ? room : room - CGFloat(max(controls - 1, 0)) * SidebarRail.step
  }
}

// The items under the thumb. A tap opens one and a flick scrolls them, as in any list; a thumb that rests and slides carries the light with it, a tick and its name at each, and opens the one it lets go of. Let go off the list, it opens none.
private struct SidebarRail: View {
  static let breadth: CGFloat = 60
  static let step: CGFloat = 43
  // How far beside the list the thumb still holds an item.
  private static let reach: CGFloat = 60
  private static let margin: CGFloat = 4

  let items: SidebarItems
  let selected: String
  let window: String
  let across: Bool
  let room: CGFloat
  let inks: AppInks
  let open: (String) -> Void
  // Where a resting thumb is along the list; none once it lifts, leaves the list or the system takes the touch away.
  @State private var thumb: CGFloat?
  @State private var scrolled: CGFloat = 0
  @State private var place = ScrollPosition()
  // Where a glide takes the list, until it gets there, stops or a finger takes over.
  @State private var bound: CGFloat?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  static func length(_ count: Int) -> CGFloat { CGFloat(count) * step + margin * 2 }

  private var length: CGFloat { min(Self.length(items.ids.count), room) }

  private func at(_ thumb: CGFloat) -> Int { min(max(Int(thumb / Self.step), 0), items.ids.count - 1) }

  // The item in the light: the one under the thumb, else the one on show.
  private var lit: String { thumb.map { items.ids[at($0)] } ?? selected }

  private func closeness(_ id: String) -> CGFloat {
    guard let thumb, !reduceMotion, let index = items.place(id) else { return 0 }
    return max(0, 1 - abs(thumb / Self.step - CGFloat(index) - 0.5) / 2.2)
  }

  var body: some View {
    ScrollView(across ? .horizontal : .vertical) { list }
      .scrollIndicators(.hidden)
      .scrollBounceBehavior(.basedOnSize)
      .contentMargins(Self.margin, for: .scrollContent)
      .scrollPosition($place)
      .onScrollGeometryChange(for: CGFloat.self) { across ? $0.contentOffset.x : $0.contentOffset.y } action: {
        scrolled = $1
        if let bound, abs(bound - $1) <= Self.margin + 1 { self.bound = nil }
      }
      .onScrollPhaseChange { _, phase in if phase != .animating { bound = nil } }
      .scrollTargetBehavior(WholeStops(step: Self.step, across: across))
      // Up to two stops before the one on show, so the next ones have the room.
      .onAppear { scroll(to: CGFloat((items.place(selected) ?? 0) - min(2, Int(length / Self.step) - 1)) * Self.step) }
      .onChange(of: Shown(items: items, selected: selected)) { before, _ in follow(before) }
      // Turned or folded, the list starts again at the item on show.
      .id("\(window) \(room)")
      .frame(width: across ? length : 48, height: across ? 48 : length)
      .clipShape(.capsule)
      .glassEffect(.regular.interactive(), in: .capsule)
      .overlay(alignment: across ? .topLeading : .topTrailing) { bubble }
      .animation(reduceMotion ? nil : .snappy(duration: 0.2), value: thumb)
      .animation(reduceMotion ? nil : .snappy(duration: 0.25), value: selected)
      .sensoryFeedback(.selection, trigger: lit)
      .frame(width: across ? nil : Self.breadth)
  }

  private func scroll(to start: CGFloat, gliding: Bool = false) {
    let start = min(max(start, 0), max(Self.length(items.ids.count) - length, 0))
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
    if before.selected != selected || seen != false { start = revealing(selected, from: start) }
    guard start != from else { return }
    scroll(to: start, gliding: before.items == items && !reduceMotion)
  }

  // No further than it takes to have the item in view, with the one before or after it.
  private func revealing(_ id: String, from start: CGFloat) -> CGFloat {
    guard let index = items.place(id) else { return start }
    let top = CGFloat(index) * Self.step
    let foot = top + Self.step + Self.margin * 2
    if foot > start + length { return foot - length + Self.step }
    return top < start ? top - Self.step : start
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
        Capsule().fill(.fill).frame(width: 42, height: 42).offset(x: across ? start : 0, y: across ? 0 : start)
      }
    }
    .gesture(
      RestingSlide(
        moved: { at in
          let (along, beside) = across ? (at.x, at.y) : (at.y, at.x)
          let seen = (scrolled - 4)...(scrolled + length + 4)
          thumb = seen.contains(along) && (-Self.reach...(48 + Self.reach)).contains(beside) ? along : nil
        },
        ended: {
          if let thumb, items.ids[at(thumb)] != selected { open(items.ids[at(thumb)]) }
          thumb = nil
        },
        cancelled: { thumb = nil })
    )
  }

  private var stops: some View {
    ForEach(items.ids, id: \.self) { id in
      if let item = items.item(id) {
        face(item)
          .environment(\.itemId, id)
          .scaleEffect(1 + closeness(id) * 0.3)
          .frame(width: across ? Self.step : 48, height: across ? 48 : Self.step)
          .contentShape(.rect)
          .onTapGesture { open(id) }
          .accessibilityElement(children: .ignore)
          .accessibilityLabel(item.label ?? item.title)
          .accessibilityValue(item.waiting)
          .accessibilityAddTraits(id == selected ? [.isButton, .isSelected] : .isButton)
          .accessibilityAction { open(id) }
      } else {
        // Data this build cannot read keeps its place.
        Color.clear.frame(width: across ? Self.step : 48, height: across ? 48 : Self.step)
      }
    }
  }

  private func face(_ item: SidebarItem) -> some View {
    let words = item.mark.kind == .words
    return ItemMarkView(mark: item.mark, size: 26)
      .foregroundStyle(item.id == lit ? AnyShapeStyle(inks.accent) : AnyShapeStyle(.primary))
      .opacity(item.dimmed == true && item.id != lit ? 0.45 : 1)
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

  @ViewBuilder
  private var bubble: some View {
    if let thumb, let item = items.item(items.ids[at(thumb)]) {
      let at = thumb - scrolled
      Text(item.title)
        .font(.headline)
        .lineLimit(1)
        .frame(maxWidth: 300)
        .fixedSize()
        .padding(.horizontal, 18)
        .frame(height: 46)
        .glassEffect(.regular, in: .capsule)
        .alignmentGuide(across ? HorizontalAlignment.leading : .trailing) { across ? $0.width / 2 - at : $0[.trailing] }
        .offset(x: across ? 0 : -64, y: across ? -62 : min(max(at - 23, -6), length - 40))
        .transition(.scale(scale: 0.6, anchor: across ? .bottom : .trailing).combined(with: .opacity))
        .accessibilityHidden(true)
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
  let cancelled: () -> Void

  func makeUIGestureRecognizer(context: Context) -> UILongPressGestureRecognizer {
    let hold = UILongPressGestureRecognizer()
    hold.minimumPressDuration = 0.14
    hold.allowableMovement = 8
    return hold
  }

  func handleUIGestureRecognizerAction(_ hold: UILongPressGestureRecognizer, context: Context) {
    switch hold.state {
    case .began, .changed: moved(context.converter.localLocation)
    case .ended: ended()
    case .cancelled, .failed: cancelled()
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
