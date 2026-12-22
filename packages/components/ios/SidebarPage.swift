import SwiftUI

// One stop of the sidebar: two short lines, such as a day over its month, and what it opens.
public struct SidebarItem: Equatable, Identifiable {
  public let id: String
  let top: String
  let bottom: String
  // Said beside the thumb while it rests here.
  let title: String
  let label: String
  let dimmed: Bool
  // A state that needs a look, as a dot in its ink.
  let tone: String?

  public init(id: String, top: String, bottom: String, title: String, label: String, dimmed: Bool, tone: String?) {
    self.id = id
    self.top = top
    self.bottom = bottom
    self.title = title
    self.label = label
    self.dimmed = dimmed
    self.tone = tone
  }
}

public struct SidebarAccount: Decodable, Equatable {
  let avatar: String?
  let initial: String?
  let name: String?
  let signingOut: Bool
  let signsOut: Bool
}

// An app of one page on the iPhone: the page itself, and in the Duo's sidebar the account and the items it opens. With no sidebar at the side, the items lie across the foot, under the thumb.
public struct SidebarPage<Content: View>: View {
  let account: SidebarAccount?
  let items: [SidebarItem]
  let selected: String?
  let inks: AppInks
  let open: (String) -> Void
  let signOut: () -> Void
  let content: (PagePose) -> Content
  @Environment(\.horizontalSizeClass) private var width

  public init(
    account: SidebarAccount?, items: [SidebarItem], selected: String?, inks: AppInks, open: @escaping (String) -> Void,
    signOut: @escaping () -> Void, @ViewBuilder content: @escaping (PagePose) -> Content
  ) {
    self.account = account
    self.items = items
    self.selected = selected
    self.inks = inks
    self.open = open
    self.signOut = signOut
    self.content = content
  }

  public var body: some View {
    GeometryReader { bounds in
      let pose = PagePose(bounds, open: width == .regular)
      ZStack(alignment: pose.across ? .bottom : pose.leading ? .bottomLeading : .bottomTrailing) {
        NavigationStack {
          content(pose)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { profile }
        }
        if items.count > 1 {
          SidebarRail(items: items, selected: selected ?? "", across: pose.across, room: pose.railRoom, inks: inks, open: open)
            .padding(.bottom, pose.across ? 14 : 20)
            .offset(x: pose.railOffset)
        }
      }
      .ignoresSafeArea(edges: pose.across ? .bottom : .vertical)
    }
    .tint(inks.accent)
  }

  // An image alone, so on the Duo iOS stands it in the sidebar with the system's own buttons.
  @ToolbarContentBuilder
  private var profile: some ToolbarContent {
    if let account, account.name != nil || account.signsOut {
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
          AccountPicture(avatar: account.avatar.flatMap(URL.init), initial: account.initial)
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
  let across: Bool
  // The sidebar's strip is on the leading side, such as with the Duo turned over.
  let leading: Bool
  let railRoom: CGFloat
  let railOffset: CGFloat

  init(_ bounds: GeometryProxy, open: Bool) {
    let insets = bounds.safeAreaInsets
    let strip = max(insets.leading, insets.trailing)
    self.open = open
    wide = open && bounds.size.width > bounds.size.height
    leading = insets.leading > insets.trailing
    across = strip < 40 || (open && !wide)
    // The strip's upper part is the system's: its clock, the account, and a Live Activity that pushes them down.
    railRoom = across ? min(SidebarRail.length(9), bounds.size.width - 40) : SidebarRail.length(open ? 9 : 7)
    railOffset = across ? 0 : (leading ? -1 : 1) * (strip / 2 + SidebarRail.breadth / 2 - 5)
  }
}

// The items under the thumb. A tap opens one and a flick scrolls them, as in any list; a thumb that rests and slides carries the light with it, a tick and its name at each, and opens the one it lets go of. Let go off the list, it opens none.
private struct SidebarRail: View {
  static let breadth: CGFloat = 60
  private static let step: CGFloat = 43
  // How far beside the list the thumb still holds an item.
  private static let reach: CGFloat = 60

  let items: [SidebarItem]
  let selected: String
  let across: Bool
  let room: CGFloat
  let inks: AppInks
  let open: (String) -> Void
  // Where a resting thumb is along the list; none once it lifts, leaves the list or the system takes the touch away.
  @State private var thumb: CGFloat?
  @State private var scrolled: CGFloat = 0
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  static func length(_ count: Int) -> CGFloat { CGFloat(count) * step + 8 }

  private var length: CGFloat { min(Self.length(items.count), room) }

  private func place(_ thumb: CGFloat) -> Int { min(max(Int(thumb / Self.step), 0), items.count - 1) }

  // The item in the light: the one under the thumb, else the one on show.
  private var lit: String { thumb.map { items[place($0)].id } ?? selected }

  private func closeness(_ index: Int) -> CGFloat {
    guard let thumb, !reduceMotion else { return 0 }
    return max(0, 1 - abs(thumb / Self.step - CGFloat(index) - 0.5) / 2.2)
  }

  var body: some View {
    ScrollViewReader { reader in
      ScrollView(across ? .horizontal : .vertical) { list }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize)
        .contentMargins(4, for: .scrollContent)
        .onScrollGeometryChange(for: CGFloat.self) { across ? $0.contentOffset.x : $0.contentOffset.y } action: { scrolled = $1 }
        .scrollTargetBehavior(.viewAligned)
        // Two stops before the one on show, so the next ones have the room.
        .onChange(of: items.map(\.id), initial: true) {
          let first = max((items.firstIndex { $0.id == selected } ?? 0) - 2, 0)
          reader.scrollTo(items[first].id, anchor: across ? .leading : .top)
        }
        .onChange(of: selected) { withAnimation(reduceMotion ? nil : .snappy) { reader.scrollTo(selected) } }
    }
    // Turned or folded, the list starts again at the item on show.
    .id("\(across) \(room)")
    .frame(width: across ? length : 48, height: across ? 48 : length)
    .clipShape(.capsule)
    .glassEffect(.regular.interactive(), in: .capsule)
    .overlay(alignment: across ? .topLeading : .topTrailing) { bubble }
    .animation(reduceMotion ? nil : .snappy(duration: 0.2), value: thumb)
    .animation(reduceMotion ? nil : .snappy(duration: 0.25), value: selected)
    .sensoryFeedback(.selection, trigger: lit)
    .frame(width: across ? nil : Self.breadth)
  }

  private var list: some View {
    let stack = across ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
    return stack {
      ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
        face(item)
          .scaleEffect(1 + closeness(index) * 0.3)
          .frame(width: across ? Self.step : 48, height: across ? 48 : Self.step)
          .contentShape(.rect)
          .onTapGesture { open(item.id) }
          .accessibilityElement(children: .ignore)
          .accessibilityLabel(item.label)
          .accessibilityAddTraits(item.id == selected ? [.isButton, .isSelected] : .isButton)
          .accessibilityAction { open(item.id) }
          .id(item.id)
      }
    }
    .scrollTargetLayout()
    .background(alignment: across ? .leading : .top) {
      if let at = items.firstIndex(where: { $0.id == lit }) {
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
          if let thumb, items[place(thumb)].id != selected { open(items[place(thumb)].id) }
          thumb = nil
        },
        cancelled: { thumb = nil })
    )
  }

  private func face(_ item: SidebarItem) -> some View {
    VStack(spacing: -1) {
      Text(item.top).font(.system(size: 17, weight: .semibold))
      Text(item.bottom).font(.system(size: 10, weight: .medium)).foregroundStyle(.secondary)
    }
    .lineLimit(1)
    .foregroundStyle(item.id == lit ? AnyShapeStyle(inks.accent) : AnyShapeStyle(.primary))
    .opacity(item.dimmed && item.id != lit ? 0.45 : 1)
    .overlay(alignment: .topTrailing) {
      if let tone = item.tone { Circle().fill(inks.style(tone)).frame(width: 8, height: 8).offset(x: 9, y: 1) }
    }
  }

  @ViewBuilder
  private var bubble: some View {
    if let thumb {
      let at = thumb - scrolled
      Text(items[place(thumb)].title)
        .font(.headline)
        .lineLimit(1)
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

// The account's picture as one round image, which the Duo's sidebar takes as it takes the system's own symbols; its initial while the picture loads or offline.
private struct AccountPicture: View {
  let avatar: URL?
  let initial: String?
  @State private var picture: UIImage?

  var body: some View {
    Group {
      if picture != nil || initial != nil { Image(uiImage: round) } else { Image(systemName: "person.crop.circle") }
    }
    .task(id: avatar) {
      guard let avatar, let (data, _) = try? await URLSession.shared.data(from: avatar) else { return }
      picture = UIImage(data: data)
    }
  }

  // Drawn at one scale on every screen: the bar keeps a picture asked for while the Duo changes screens, which has none to draw at.
  private var round: UIImage {
    let bounds = CGRect(x: 0, y: 0, width: 32, height: 32)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 3
    return UIGraphicsImageRenderer(bounds: bounds, format: format).image { _ in
      UIBezierPath(ovalIn: bounds).addClip()
      if let picture {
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
