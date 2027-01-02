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
  @State private var face = AccountFace()
  // The item the person chose last, lit at once while its page is on the way.
  @State private var wanted: String?
  // The items asked of the app for it and not answered yet. A slide passes several faster than they open, and one asked for before the last has answered would be dropped.
  @State private var asked: [String] = []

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

  public var body: some View {
    GeometryReader { bounds in
      let pose = PagePose(bounds, open: width == .regular, tabletop: Crease.horizontal(in: bounds, open: width == .regular) != nil)
      let rail = items.count > 1 ? SidebarRail(items: items, selected: wanted ?? selected, accent: accent, open: choose) : nil
      NavigationStack {
        content(pose)
          .environment(\.pagePose, pose)
          .navigationBarTitleDisplayMode(.inline)
          // Rows fade out under the bar rather than end at a line.
          .scrollEdgeEffectStyle(.soft, for: .top)
          .overlay { if let rail, !pose.across { SideRail(rail: rail).ignoresSafeArea() } }
          .toolbar {
            if pose.across { warning(pose, at: .topBarLeading) }
            profile(pose.window)
            button(pose.window)
            // Another one than along the top, or iOS stands it before the account once the phone turns.
            if !pose.across { warning(pose, at: .topBarTrailing) }
          }
      }
      .overlay(alignment: .topLeading) { if let rail, pose.across { TopRail(rail: rail) } }
    }
    .tint(accent)
    .task(id: account?.avatar) { await face.load(account?.avatar) }
    // An answer leads on to the last item chosen; any other page shown meanwhile, such as by Back or a link, is newer than the choice.
    .onChange(of: selected) {
      let answered = asked.firstIndex { $0 == selected }
      if let answered { asked.removeSubrange(...answered) }
      settle(on: answered != nil && wanted != selected)
    }
    .task(id: asked) {
      // One the app will not open is let go.
      try? await Task.sleep(for: .seconds(1))
      if !Task.isCancelled, !asked.isEmpty { settle(on: wanted != asked.last) }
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

  // An image alone, so on the Duo iOS stands it in the sidebar with the system's own buttons.
  private func profile(_ window: String) -> some ToolbarContent {
    ForEach([Drawn(shown: account, ink: accent, window: window)], id: \.self) { drawn in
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
  private func warning(_ pose: PagePose, at place: ToolbarItemPlacement) -> some ToolbarContent {
    ForEach([warned].compactMap(\.self).map { Drawn(shown: $0, ink: accent, window: pose.window) }, id: \.self) { drawn in
      ToolbarItem(placement: place) { told(drawn.shown) }.axisBehavior(.verticalPreferred)
    }
  }

  private func told(_ warning: Warning) -> some View {
    Menu {
      Section(warning.notice) {
        Button("Retry", systemImage: "arrow.clockwise", action: retry)
        if warning.signsIn { signInButton }
      }
    } label: {
      warningSign
    }
    .accessibilityLabel(warning.notice)
  }

  private var signInButton: some View { Button("Sign In", systemImage: "person.crop.circle", action: signIn) }

  // Its words are the menu's title, as on the web's bar.
  private var warningSign: some View { Image(systemName: "exclamationmark.triangle").foregroundStyle(Color.odd) }

  // A person until the server says who it is, as on the web's bar.
  private func menu(_ account: SidebarAccount?) -> some View {
    let name = account?.name.map { "@\($0)" }
    return Menu {
      if account?.signsIn == true {
        Section(name ?? "") { signInButton }
      } else if account?.signsOut == true {
        Section(name ?? "") {
          Button("Sign Out", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive, action: signOut)
            .disabled(account?.signingOut == true)
        }
      } else {
        // Known by its device, it has no session to end; a menu with no row would never open.
        Text(name ?? "")
      }
    } label: {
      AccountPicture(face: face, initial: account?.initial)
    }
    .disabled(name == nil && account?.signsIn != true && account?.signsOut != true)
    .accessibilityLabel(name.map { "Account, \($0)" } ?? "Account")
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
}

// The picture of who is signed in. The page holds it, so the button a fold makes anew has it from its first frame and a sign-out lets it go.
@MainActor
@Observable
private final class AccountFace {
  private(set) var picture: UIImage?

  func load(_ avatar: String?) async {
    picture = nil
    guard let url = avatar.flatMap(URL.init) else { return }
    let loaded = await PictureLoad.avatar(url)
    if !Task.isCancelled { picture = loaded }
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
