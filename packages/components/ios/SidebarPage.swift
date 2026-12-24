import SwiftUI

// One item of the sidebar and what it opens.
struct SidebarItem: Decodable, Equatable, Identifiable {
  let id: String
  let symbol: String
  // What VoiceOver reads.
  let title: String
  // How many of something wait here, such as new chapters.
  let count: Int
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
  let items: [SidebarItem]
  let selected: String?
  let accent: Color
  let open: (String) -> Void
  let signOut: () -> Void
  let content: (PagePose) -> Content
  @Environment(\.horizontalSizeClass) private var width
  @Environment(\.accessibilityReduceTransparency) private var solid
  @State private var face = AccountFace()
  // The item the person chose last, lit at once while its page is on the way.
  @State private var wanted: String?
  // The items asked of the app for it and not answered yet. A slide passes several faster than they open, and one asked for before the last has answered would be dropped.
  @State private var asked: [String] = []
  @State private var top = TopRail()

  // A page with nothing to choose beside it but the account.
  public init(
    account: SidebarAccount?, accent: Color, signOut: @escaping () -> Void, @ViewBuilder content: @escaping (PagePose) -> Content
  ) {
    self.init(account: account, items: [], selected: nil, accent: accent, open: { _ in }, signOut: signOut, content: content)
  }

  init(
    account: SidebarAccount?, items: [SidebarItem], selected: String?, accent: Color, open: @escaping (String) -> Void,
    signOut: @escaping () -> Void, @ViewBuilder content: @escaping (PagePose) -> Content
  ) {
    self.account = account
    self.items = items
    self.selected = selected
    self.accent = accent
    self.open = open
    self.signOut = signOut
    self.content = content
  }

  private var hasAccount: Bool { account.map { $0.name != nil || $0.signsOut } ?? false }

  public var body: some View {
    GeometryReader { bounds in
      let pose = PagePose(bounds, open: width == .regular)
      // With Reduce Transparency iOS lays a solid strip over the items as soon as its bar holds a button there, so the account stands with them.
      let apart = solid && !pose.across && items.count > 1
      ZStack {
        NavigationStack {
          content(pose)
            .environment(\.pagePose, pose)
            // What an empty bar leaves above the page.
            .safeAreaPadding(.top, apart ? 24 : 0)
            .navigationBarTitleDisplayMode(.inline)
            // Rows fade out under the bar rather than end at a line.
            .scrollEdgeEffectStyle(.soft, for: .top)
            .toolbar {
              along(pose)
              if !apart { profile(pose.window) }
              // With nothing in it the bar goes and the page moves up, to jump down when the account arrives. The space stands where the account will, at the side where there is a strip, or the page would move as well.
              if !hasAccount, !apart {
                ToolbarItem(placement: .topBarTrailing) { Color.clear.frame(width: 44, height: 44).accessibilityHidden(true) }
                  .axisBehavior(.verticalPreferred)
                  .sharedBackgroundVisibility(.hidden)
              }
            }
        }
        if items.count > 1 {
          // The items alone measure from the screen's edges; the page keeps its safe area, which a stack that pushes over it would not give back.
          GeometryReader { screen in
            let strip = pose.strip(screen, account: hasAccount)
            if pose.across {
              // They stand in the top bar itself, and only this view can tell their room.
              Color.clear.onChange(
                of: TopRail.Shown(
                  items: items, free: strip.width, selected: wanted ?? selected, accent: accent, window: pose.window),
                initial: true
              ) {
                top.rail = SidebarRail.room(items.count, in: strip.width, most: 1) == nil
                  ? nil : AnyView(rail(pose, free: strip.width) { [weak top] in top?.choose($0) })
              }
            } else {
              rail(pose, free: strip.height, open: choose)
                .frame(width: strip.width, height: strip.height, alignment: .bottom)
                .position(x: strip.midX, y: strip.midY)
              if apart, hasAccount, let account {
                menu(account, size: 48).glassEffect(.regular.interactive(), in: .circle)
                  .position(x: strip.midX, y: strip.minY - 40)
              }
            }
          }
          .ignoresSafeArea()
        }
      }
    }
    .tint(accent)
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
    if let room = SidebarRail.room(items.count, in: free, most: pose.open ? 9 : 7) {
      SidebarRail(
        now: .init(items: items, room: room), free: free, selected: wanted ?? selected ?? "", window: pose.window,
        across: pose.across, accent: accent, open: open)
    }
  }

  // Along the top the items are the bar's own, since a bar lies over the page and takes the touches of all it covers.
  private func along(_ pose: PagePose) -> some ToolbarContent {
    // One that comes to the bar with nothing to show can stay empty there, so it comes with its items.
    ForEach(pose.across && items.count > 1 && top.rail != nil ? [pose.window] : [], id: \.self) { _ in
      ToolbarItem(placement: .topBarLeading) { TopRailView(top: top) }.sharedBackgroundVisibility(.hidden)
    }
  }

  private func choose(_ id: String) {
    // One that left the list while a slide still held it opens nothing.
    guard items.contains(where: { $0.id == id }) else { return }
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
    if on, let wanted, items.contains(where: { $0.id == wanted }) { return ask(wanted) }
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

  // An image alone, so on the Duo iOS stands it in the sidebar with the system's own buttons.
  private func profile(_ window: String) -> some ToolbarContent {
    ForEach((hasAccount ? [account].compactMap(\.self) : []).map { Drawn(shown: $0, ink: accent, window: window) }, id: \.self) { drawn in
      ToolbarItem(placement: .topBarTrailing) { menu(drawn.shown) }
    }
  }

  // All of `size` takes the tap; in a bar iOS sees to that.
  private func menu(_ account: SidebarAccount, size: CGFloat? = nil) -> some View {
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
      AccountPicture(face: face, initial: account.initial).frame(width: size, height: size).contentShape(.rect)
    }
    .accessibilityLabel(account.name.map { "Account, @\($0)" } ?? "Account")
  }
}

// How the window stands: folded, open landscape or open portrait, and where that leaves room for the sidebar.
public struct PagePose {
  public let open: Bool
  // Open and wider than tall.
  public let wide: Bool
  // The window's shape, and the side its strip is on.
  let window: String
  // How wide the page is beside its strip.
  var room: CGFloat { size.width - insets.leading - insets.trailing }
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

  // How wide the round button under the thumb is.
  public static let thumbed: CGFloat = 64

  // From the page's foot at its trailing side to that button's place: onto the strip where there is one, else clear of the edge.
  public var thumb: CGSize {
    if across { return CGSize(width: -16, height: 0) }
    let center = max(insets.leading, insets.trailing) - 36
    return CGSize(width: leading ? -room + Self.thumbed / 2 - insets.leading + center : insets.trailing - center + Self.thumbed / 2, height: insets.bottom / 2)
  }

  // Where the items may lie on the whole screen: what the system and the account leave of the strip.
  func strip(_ screen: GeometryProxy, account: Bool) -> CGRect {
    let gap: CGFloat = 12
    // What the system draws there: its clock, the camera and a Live Activity, which pushes the controls along. Only a view that reaches under them is told.
    let taken = screen.reservedRegions(kind: .occlusion).map(\.frame)
    if across {
      // The bar is 58 points tall, the account 48 and at most 60 with its gap, and it ends where the clock begins.
      let end = taken.filter { $0.minY < insets.top && $0.midX > size.width / 2 }.map(\.minX).min() ?? size.width - 16
      // With less than 28 between them the bar puts the account away in a menu.
      let room = end - (account ? 60 : 0) - 28 - 20
      return CGRect(x: 20, y: max(insets.top - 58, 0), width: max(room, 0), height: 48)
    }
    // The account takes 52 from under the clock, or from the top with the clock and the camera at the foot.
    let middle = size.height / 2
    let beside = taken.filter { leading ? $0.minX < insets.leading : $0.maxX > size.width - insets.trailing }
    let top = beside.filter { $0.midY < middle }.map(\.maxY).max() ?? 24
    let foot = beside.filter { $0.midY >= middle }.map(\.minY).min() ?? size.height - 20
    let start = top + (account ? 52 : 0) + gap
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
  struct Shown: Equatable {
    let items: [SidebarItem]
    let free: CGFloat
    let selected: String?
    let accent: Color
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

// The items under the thumb. A tap opens one, and a slide opens each it comes to, at once, with a tick. Only a list too long for its room scrolls, on a flick; there a slide starts from a thumb that rests.
private struct SidebarRail: View {
  static let breadth: CGFloat = 60
  private static let step: CGFloat = 43
  // How far beside the list the thumb still holds an item.
  private static let reach: CGFloat = 60
  private static let margin: CGFloat = 4

  struct List {
    let items: [SidebarItem]
    let room: CGFloat
  }

  let now: List
  // How long the strip is, which may be less than a slide still holds.
  let free: CGFloat
  let selected: String
  let window: String
  let across: Bool
  let accent: Color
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
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private static func length(_ count: Int) -> CGFloat { CGFloat(count) * step + margin * 2 }

  // Every item where they all fit, else whole stops of them, `most` at the most; none where not one fits.
  static func room(_ count: Int, in free: CGFloat, most: Int) -> CGFloat? {
    let stops = Int((free - margin * 2) / step)
    return stops < 1 ? nil : length(count <= stops ? count : min(stops, most))
  }

  private var items: [SidebarItem] { (held ?? now).items }
  private var room: CGFloat { (held ?? now).room }
  private var scrolls: Bool { Self.length(items.count) > room }
  private var length: CGFloat { min(Self.length(items.count), room) }
  private var visible: CGFloat { min(length, free) }

  // How many whole stops the bar holds.
  private var holds: Int { Int((length - Self.margin * 2) / Self.step) }

  // The items wholly in view with the list there.
  private func shown(at start: CGFloat) -> ClosedRange<Int> {
    let first = Int(((start - Self.margin - 1) / Self.step).rounded(.up))
    let last = Int(((start + Self.margin + 1) / Self.step).rounded(.down)) + holds - 1
    return first...max(first, last)
  }

  private func index(of id: String) -> Int? { items.firstIndex { $0.id == id } }

  // The item under a point along the list.
  private func at(_ point: CGFloat) -> Int { min(max(Int(point / Self.step), 0), items.count - 1) }

  // The item in the light: the one under the thumb, else the one on show.
  private var lit: String { thumb.map { items[at($0)].id } ?? selected }

  private func closeness(_ id: String) -> CGFloat {
    guard let thumb, !reduceMotion, let found = index(of: id) else { return 0 }
    return max(0, 1 - abs(thumb / Self.step - CGFloat(found) - 0.5) / 2.2)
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
    ScrollView(across ? .horizontal : .vertical) { list.gesture(RestingSlide(moved: moved, ended: ended)) }
    .scrollIndicators(.hidden)
    .contentMargins(Self.margin, for: .scrollContent)
    .scrollPosition($place)
    .onScrollGeometryChange(for: CGFloat.self) { across ? $0.contentOffset.x : $0.contentOffset.y } action: {
      scrolled = $1
      if let bound, abs(bound - $1) <= Self.margin + 1 { self.bound = nil }
    }
    .onScrollPhaseChange { _, phase in if phase != .animating { bound = nil } }
    .scrollTargetBehavior(WholeStops(step: Self.step, across: across))
    // Up to two stops before the one on show, so the next ones have the room.
    .onAppear {
      let start = CGFloat((index(of: selected) ?? 0) - min(2, holds - 1)) * Self.step
      scroll(to: revealing(selected, from: start))
    }
    .onChange(of: Shown(items: items, selected: selected)) { before, _ in follow(before) }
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
    let from = (scrolls ? scrolled : 0) + (across ? 0 : length - visible)
    let seen = (from - 4)...(from + visible + 4)
    guard seen.contains(along), (-Self.reach...(48 + Self.reach)).contains(beside) else { return thumb = nil }
    thumb = along
    if held == nil { held = now }
    let id = items[self.at(along)].id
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

  private func limited(_ start: CGFloat) -> CGFloat { min(max(start, 0), max(Self.length(items.count) - length, 0)) }

  private func scroll(to start: CGFloat, gliding: Bool = false) {
    let start = limited(start)
    bound = gliding && abs(start - scrolled) > Self.margin + 1 ? start : nil
    withAnimation(gliding ? .snappy : nil) { if across { place.scrollTo(x: start) } else { place.scrollTo(y: start) } }
  }

  private struct Shown: Equatable {
    let items: [SidebarItem]
    let selected: String
  }

  // Items that come or go above leave the ones in view where they are. The one on show is brought in view when it was just chosen or was in view before it moved; one the reader scrolled away from is left there.
  private func follow(_ before: Shown) {
    let from = bound ?? scrolled
    var start = from
    let first = min(max(Int((from / Self.step).rounded()), 0), before.items.count - 1)
    if before.items != items,
      let still = before.items[max(first, 0)...].first(where: { index(of: $0.id) != nil })?.id,
      let was = before.items.firstIndex(where: { $0.id == still }), let now = index(of: still)
    {
      start += CGFloat(now - was) * Self.step
    }
    let seen = before.items.firstIndex { $0.id == selected }.map { (from - Self.step...from + length).contains(CGFloat($0) * Self.step) }
    if thumb == nil, before.selected != selected || seen != false { start = revealing(selected, from: start) }
    guard start != from else { return }
    scroll(to: start, gliding: before.items == items && !reduceMotion)
  }

  // No further than it takes to have the item in view, with the one before or after it where there is room for two.
  private func revealing(_ id: String, from start: CGFloat) -> CGFloat {
    let seen = shown(at: start)
    guard let found = index(of: id), !seen.contains(found) else { return start }
    let toward = found < seen.lowerBound ? -1 : 1
    let next = min(max(found + toward, 0), items.count - 1)
    let shows = holds > 1 ? next : found
    return CGFloat(toward < 0 ? shows : shows - holds + 1) * Self.step
  }

  private func tapped(_ point: CGPoint) {
    open(items[at(across ? point.x : point.y)].id)
  }

  private var list: some View {
    let stack = across ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
    return stack { ForEach(items) { stop($0) } }
    .background(alignment: across ? .leading : .top) {
      if let at = index(of: lit) {
        let start = CGFloat(at) * Self.step + (Self.step - 42) / 2
        Capsule().fill(.fill).frame(width: 42, height: 42)
          .offset(x: across ? start : 0, y: across ? 0 : start)
      }
    }
    .contentShape(.rect)
    .onTapGesture { tapped($0) }
  }

  private func stop(_ item: SidebarItem) -> some View {
    face(item)
      .scaleEffect(1 + closeness(item.id) * 0.3)
      .frame(width: across ? Self.step : 48, height: across ? 48 : Self.step)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(item.title)
      .accessibilityValue(item.count > 0 ? "\(item.count)" : "")
      .accessibilityAddTraits(item.id == selected ? [.isButton, .isSelected] : .isButton)
      .accessibilityAction { open(item.id) }
      // A thumb that rests on it at the largest text sizes reads its name in the middle of the screen, as on the system's own bars.
      .accessibilityShowsLargeContentViewer { Label { Text(item.title) } icon: { face(item) } }
  }

  private func face(_ item: SidebarItem) -> some View {
    Image(systemName: item.symbol).font(.system(size: 26 * 0.68, weight: .medium)).frame(width: 26, height: 26)
      .foregroundStyle(item.id == lit ? AnyShapeStyle(accent) : AnyShapeStyle(.primary))
      .overlay(alignment: .topTrailing) {
        if item.count > 0 {
          Text(item.count > 99 ? "99+" : "\(item.count)")
            .font(.system(size: 11, weight: .bold))
            .foregroundStyle(.white)
            .padding(.horizontal, 4.5)
            .frame(minWidth: 16, minHeight: 16)
            // As a style of any kind: the glass along the top makes a bare system colour see-through, and the symbol shows.
            .background(AnyShapeStyle(Color(uiColor: .systemRed)), in: .capsule)
            .fixedSize()
            .offset(x: 7, y: -5)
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
