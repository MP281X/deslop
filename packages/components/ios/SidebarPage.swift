import SwiftUI

// One item of the sidebar and what it opens.
struct SidebarItem: Decodable, Equatable, Identifiable {
  let id, symbol: String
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
  let avatar, initial: String?
  public let name: String?
  let signingOut: Bool
  // Whether the page stands on what this iPhone kept until someone signs in.
  let signsIn, signsOut: Bool
}

// One more switch in the bar, under the account.
public struct SidebarTool {
  let title, symbol: String
  let on: Bool
  let act: () -> Void

  public init(title: String, symbol: String, on: Bool, act: @escaping () -> Void) {
    self.title = title
    self.symbol = symbol
    self.on = on
    self.act = act
  }
}

// An app of one page on the iPhone: the page itself, and in the Duo's sidebar the account and the items it opens. With no sidebar at the side, the items lie along the top, beside the account.
public struct SidebarPage<Content: View>: View {
  let account: SidebarAccount?
  // Why the page may be out of date.
  let notice: String?
  let tool: SidebarTool?
  let items: [SidebarItem]
  let selected: String?
  let accent: Color
  let open: (String) -> Void
  let retry: () -> Void
  let signIn: () -> Void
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
    account: SidebarAccount?, notice: String?, tool: SidebarTool?, accent: Color, retry: @escaping () -> Void,
    signIn: @escaping () -> Void, signOut: @escaping () -> Void, @ViewBuilder content: @escaping (PagePose) -> Content
  ) {
    self.init(
      account: account, notice: notice, tool: tool, items: [], selected: nil, accent: accent, open: { _ in }, retry: retry,
      signIn: signIn, signOut: signOut, content: content)
  }

  init(
    account: SidebarAccount?, notice: String?, tool: SidebarTool? = nil, items: [SidebarItem], selected: String?, accent: Color,
    open: @escaping (String) -> Void, retry: @escaping () -> Void, signIn: @escaping () -> Void, signOut: @escaping () -> Void,
    @ViewBuilder content: @escaping (PagePose) -> Content
  ) {
    self.account = account
    self.notice = notice
    self.tool = tool
    self.items = items
    self.selected = selected
    self.accent = accent
    self.open = open
    self.retry = retry
    self.signIn = signIn
    self.signOut = signOut
    self.content = content
  }

  private var hasAccount: Bool { account.map { $0.name != nil || $0.signsIn || $0.signsOut } ?? false }

  public var body: some View {
    GeometryReader { bounds in
      let pose = PagePose(bounds, open: width == .regular, tabletop: Crease.horizontal(in: bounds, open: width == .regular) != nil)
      // With Reduce Transparency iOS lays a solid strip over all that stands at the side as soon as its bar holds a button there, so the bar's own stand there by themselves.
      let apart = solid && !pose.across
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
              // With nothing in it the bar goes and the page moves up, to jump down when the account arrives. The space stands where the account will, at the side where there is a strip, or the page would move as well, and on one ground with the button after it, which moves otherwise.
              if !hasAccount, !apart {
                if tool == nil { space.sharedBackgroundVisibility(.hidden) } else { space }
              }
              if !apart { button(pose.window) }
              if !apart { warning(pose) }
            }
        }
        if items.count > 1 || apart {
          if pose.across {
            // They stand in the top bar itself.
            Color.clear.onChange(
              of: TopRail.Shown(items: items, selected: wanted ?? selected, accent: accent, window: pose.window), initial: true
            ) { [top] in
              top.rail = AnyView(rail(pose) { [weak top] in top?.choose($0) })
            }
          } else {
            // The items alone measure from the screen's edges; the page keeps its safe area, which a stack that pushes over it would not give back.
            GeometryReader { screen in
              let strip = pose.strip(screen, account: hasAccount || apart)
              if items.count > 1 {
                rail(pose, open: choose)
                  .frame(width: strip.width, height: strip.height, alignment: .bottom)
                  .position(x: strip.midX, y: strip.midY)
              }
              if apart, hasAccount, let account {
                menu(account, size: 48).glassEffect(.regular.interactive(), in: .circle)
                  .position(x: strip.midX, y: strip.minY - 40)
              }
              if apart, let tool {
                Button(action: tool.act) {
                  VStack(spacing: 1) {
                    Image(systemName: tool.symbol).font(.beside(17))
                    Text(tool.title).font(.figure(10)).multilineTextAlignment(.center).lineLimit(2)
                  }
                  .foregroundStyle(tool.on ? Color(.systemBackground) : .primary)
                  .frame(width: 64, height: 64).contentShape(.circle)
                }
                // Lit as iOS lights the switch in its bar.
                .buttonStyle(.plain).glassEffect(.regular.tint(tool.on ? accent : nil).interactive(), in: .circle)
                .accessibilityAddTraits(tool.on ? .isSelected : [])
                .position(x: strip.midX, y: strip.minY + 24)
              }
              if apart, let warned {
                told(warned, size: 48).glassEffect(.regular.interactive(), in: .circle)
                  .position(x: strip.midX, y: strip.minY + (tool == nil ? 16 : 88))
              }
            }
            .ignoresSafeArea()
          }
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

  private func rail(_ pose: PagePose, open: @escaping (String) -> Void) -> some View {
    SidebarRail(
      now: items, selected: wanted ?? selected ?? "", window: pose.window, across: pose.across, accent: accent, open: open)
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

  private struct Warning: Hashable {
    let notice: String
    let signsIn: Bool
  }

  private var warned: Warning? { notice.map { Warning(notice: $0, signsIn: account?.signsIn == true) } }

  private var space: some ToolbarContent {
    ToolbarItem(placement: .topBarTrailing) { Color.clear.frame(width: 32, height: 32).accessibilityHidden(true) }
      .axisBehavior(.verticalPreferred)
  }

  // An image alone, so on the Duo iOS stands it in the sidebar with the system's own buttons.
  private func profile(_ window: String) -> some ToolbarContent {
    ForEach((hasAccount ? [account].compactMap(\.self) : []).map { Drawn(shown: $0, ink: accent, window: window) }, id: \.self) { drawn in
      ToolbarItem(placement: .topBarTrailing) { menu(drawn.shown) }
    }
  }

  // A switch, which iOS lights in place. On and off are two, as the bar keeps an item as it first drew it.
  private func button(_ window: String) -> some ToolbarContent {
    ForEach([tool].compactMap(\.self).map { (tool: $0, key: Drawn(shown: $0.on, ink: accent, window: window)) }, id: \.key) { drawn in
      ToolbarItem(placement: .topBarTrailing) {
        Toggle(drawn.tool.title, systemImage: drawn.tool.symbol, isOn: Binding(get: { drawn.tool.on }, set: { _ in drawn.tool.act() }))
          .tint(drawn.tool.on ? accent : .primary)
      }
      .axisBehavior(.verticalPreferred)
    }
  }

  // Why the page may be out of date stands among the bar's items, after all others where there is a strip and across from it along the top, so neither the page nor another item moves as it comes and goes.
  private func warning(_ pose: PagePose) -> some ToolbarContent {
    ForEach([warned].compactMap(\.self).map { Drawn(shown: $0, ink: accent, window: pose.window) }, id: \.self) { drawn in
      ToolbarItem(placement: pose.across ? .topBarLeading : .topBarTrailing) { told(drawn.shown) }.axisBehavior(.verticalPreferred)
    }
  }

  private func told(_ warning: Warning, size: CGFloat? = nil) -> some View {
    Menu {
      Section(warning.notice) {
        Button("Retry", systemImage: "arrow.clockwise", action: retry)
        if warning.signsIn { signInButton }
      }
    } label: {
      warningSign.frame(width: size, height: size).contentShape(.rect)
    }
    .accessibilityLabel(warning.notice)
  }

  private var signInButton: some View { Button("Sign In", systemImage: "person.crop.circle", action: signIn) }

  // Its words are the menu's title, as on the web's bar.
  private var warningSign: some View { Image(systemName: "exclamationmark.triangle").foregroundStyle(Color.odd) }

  // All of `size` takes the tap; in a bar iOS sees to that.
  private func menu(_ account: SidebarAccount, size: CGFloat? = nil) -> some View {
    Menu {
      if account.signsIn {
        Section(account.name.map { "@\($0)" } ?? "") { signInButton }
      } else if account.signsOut {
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

extension EdgeInsets {
  // The strip a screen keeps beside the page, which a margin is too narrow to be.
  public var strip: CGFloat? { [leading, trailing].filter { $0 >= 40 }.max() }
}

// How the window stands: folded, open landscape or open portrait, and where that leaves room for the sidebar.
public struct PagePose {
  public let open: Bool
  // Open and wider than tall.
  public let wide: Bool
  // Where the phone folds, from the page's leading edge beside its strip, while it is open sideways.
  public let fold: CGFloat?
  // Half open on a table, with the hinge running across the middle.
  public let tabletop: Bool
  // The window's shape, and the side its strip is on.
  let window: String
  // With its strip.
  var width: CGFloat { size.width }
  var height: CGFloat { size.height }
  // How wide the strip at the side is that the screen keeps for its clock. With none the items lie along the top.
  public let strip: CGFloat?
  var across: Bool { strip == nil }
  // The sidebar's strip is on the leading side, such as with the Duo turned over.
  private let leading: Bool
  private let size: CGSize
  let insets: EdgeInsets

  init(_ bounds: GeometryProxy, open: Bool, tabletop: Bool = false) {
    let insets = bounds.safeAreaInsets
    // With the safe area added back, a keyboard leaves it as it is.
    let size = CGSize(
      width: bounds.size.width + insets.leading + insets.trailing, height: bounds.size.height + insets.top + insets.bottom)
    self.open = open
    self.tabletop = tabletop
    self.size = size
    self.insets = insets
    wide = open && bounds.size.width > bounds.size.height
    fold = wide ? bounds.fold : nil
    leading = insets.leading > insets.trailing
    strip = open && !wide ? nil : insets.strip
    window = "\(Int(size.width.rounded()))x\(Int(size.height.rounded())) \(leading)"
  }

  // Where the items lie at the side, on the whole screen: what the system and the account leave of the strip.
  func strip(_ screen: GeometryProxy, account: Bool) -> CGRect {
    let gap: CGFloat = 12
    // What the system draws there: its clock, the camera and a Live Activity, which pushes the controls along. Only a view that reaches under them is told.
    let taken = screen.reservedRegions(kind: .occlusion).map(\.frame)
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

// The items under the thumb. A tap opens one, and a slide opens each it comes to, at once, with a tick.
private struct SidebarRail: View {
  nonisolated static let breadth: CGFloat = 60
  private static let step: CGFloat = 43
  // How far beside the list the thumb still holds an item.
  private static let reach: CGFloat = 60
  private static let margin: CGFloat = 4

  let now: [SidebarItem]
  let selected, window: String
  let across: Bool
  let accent: Color
  let open: (String) -> Void
  // The list as a slide began on it, kept until the thumb lifts: the pages it opens may bring other controls or items.
  @State private var held: [SidebarItem]?
  // Where a sliding thumb is along the list; none once it lifts, leaves the list or the system takes the touch away.
  @State private var thumb: CGFloat?
  // The item this slide opened last.
  @State private var slid: String?
  @GestureState private var sliding = false

  private static func length(_ count: Int) -> CGFloat { CGFloat(count) * step + margin * 2 }

  private var items: [SidebarItem] { held ?? now }
  private var length: CGFloat { Self.length(items.count) }

  private func index(of id: String) -> Int? { items.firstIndex { $0.id == id } }

  // The item under a point along the list.
  private func at(_ point: CGFloat) -> Int { min(max(Int(point / Self.step), 0), items.count - 1) }

  // The item in the light: the one under the thumb, else the one on show.
  private var lit: String { thumb.map { items[at($0)].id } ?? selected }

  private func closeness(_ id: String) -> CGFloat {
    guard let thumb, !Motion.still, let found = index(of: id) else { return 0 }
    return max(0, 1 - abs(thumb / Self.step - CGFloat(found) - 0.5) / 2.2)
  }

  var body: some View {
    list.highPriorityGesture(slide).padding(across ? .horizontal : .vertical, Self.margin)
    .id(window)
    // A fold or the system can take the touch away without an end.
    .onChange(of: sliding) { if !$1 { ended() } }
    .onChange(of: window) { ended() }
    .frame(width: across ? length : 48, height: across ? 48 : length)
    .clipShape(.capsule)
    .glassEffect(.regular.interactive(), in: .capsule)
    // Under the thumb the light is where the thumb is; it moves by itself to where the thumb lands and to where it lifts.
    .animation(Motion.press, value: thumb == nil ? selected : nil)
    .sensoryFeedback(.selection, trigger: lit)
  }

  // The thumb slides as soon as it moves, before an item takes it for a tap: a tap may lift further off than the next item.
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
    guard (-4...(length + 4)).contains(along), (-Self.reach...(48 + Self.reach)).contains(beside) else { return thumb = nil }
    thumb = along
    if held == nil { held = now }
    let id = items[self.at(along)].id
    guard id != slid ?? selected else { return }
    slid = id
    open(id)
  }

  private func ended() {
    thumb = nil
    slid = nil
    held = nil
  }

  private func tapped(_ point: CGPoint) {
    open(items[at(across ? point.x : point.y)].id)
  }

  private var list: some View {
    let stack = across ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
    return stack { ForEach(items) { stop($0) } }
    .background(alignment: across ? .leading : .top) {
      if let at = index(of: lit) {
        let start = min(max((thumb ?? (CGFloat(at) + 0.5) * Self.step) - 21, 0), CGFloat(items.count) * Self.step - 42)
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
    // A bar draws its symbols larger, so the size is said here for both places.
    Image(systemName: item.symbol).font(.system(size: 26 * 0.68, weight: .regular)).imageScale(.medium).frame(width: 26, height: 26)
      .foregroundStyle(item.id == lit ? AnyShapeStyle(accent) : AnyShapeStyle(.primary))
      .overlay(alignment: .topTrailing) {
        if item.count > 0 {
          let many = item.count > 99
          Text(many ? "99+" : "\(item.count)")
            .font(.system(size: many ? 10 : 11, weight: .bold))
            .foregroundStyle(.white)
            .padding(.horizontal, 4.5)
            .frame(minWidth: 16, minHeight: many ? 14 : 16)
            // As a style of any kind: the glass along the top makes a bare system colour see-through, and the symbol shows.
            .background(AnyShapeStyle(Color(uiColor: .systemRed)), in: .capsule)
            .fixedSize()
            // Three signs would cover half of the symbol, so they stand over it.
            .offset(x: many ? 3 : 7, y: many ? -9 : -5)
        }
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
    guard let url = avatar.flatMap(URL.init) else { return }
    let asked = KeptPictures.cleared
    // Without an answer, such as offline, it is asked for again.
    while !Task.isCancelled, KeptPictures.cleared == asked {
      if let (data, _) = try? await KeptPictures.data(from: url, asked: asked) {
        if !Task.isCancelled, KeptPictures.cleared == asked { picture = UIImage(data: data) }
        return
      }
      try? await Task.sleep(for: .seconds(10))
    }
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
