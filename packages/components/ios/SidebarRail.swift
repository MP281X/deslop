import SwiftUI

// The items as iOS's own tab bar, which draws its glass, lifts it under the thumb and lets it follow: in the strip beside the page, or along the top where the screen keeps none. A tap opens one, and a slide opens each it comes to, at once, with a tick.
struct SidebarRail {
  let items: [SidebarItem]
  let selected: String?
  let accent: Color
  let open: (String) -> Void
}

// Beside the page the system stands the bar itself, clear of the clock, the camera and the buttons over it.
struct SideRail: UIViewControllerRepresentable {
  let rail: SidebarRail

  func makeCoordinator() -> RailThumb { RailThumb(rail) }

  func makeUIViewController(context: Context) -> RailHolder {
    let holder = RailHolder()
    holder.tabs.delegate = context.coordinator
    context.coordinator.watch(holder.view, bar: holder.tabs)
    return holder
  }

  func updateUIViewController(_ holder: RailHolder, context: Context) { context.coordinator.show(rail) }
}

// Along the top it lies over the navigation bar, which would take the slide from anything under it.
struct TopRail: UIViewRepresentable {
  let rail: SidebarRail

  func makeCoordinator() -> RailThumb { RailThumb(rail) }

  func makeUIView(context: Context) -> UITabBar {
    let bar = UITabBar()
    bar.delegate = context.coordinator
    context.coordinator.watch(bar, bar: bar)
    return bar
  }

  func updateUIView(_ bar: UITabBar, context: Context) { context.coordinator.show(rail) }
}

// The system's tabs with nothing in them: the page under them is one, whichever is chosen, and takes every touch beside the bar.
final class RailHolder: UIViewController {
  let tabs = UITabBarController()

  private final class Passing: UIView {
    weak var tabs: UITabBarController?

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
      guard let hit = super.hitTest(point, with: event), tabs?.selectedViewController?.view.isDescendant(of: hit) == false else { return nil }
      return hit
    }
  }

  override func loadView() {
    let passing = Passing()
    passing.tabs = tabs
    view = passing
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    addChild(tabs)
    tabs.view.frame = view.bounds
    tabs.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    tabs.view.backgroundColor = .clear
    view.addSubview(tabs.view)
    tabs.didMove(toParent: self)
  }
}

// What the two have in common.
@MainActor
protocol RailBar: AnyObject {
  func stand(_ tabs: [UITabBarItem])
  var chosen: UITabBarItem? { get set }
}

extension UITabBar: RailBar {
  func stand(_ tabs: [UITabBarItem]) { items = tabs }

  var chosen: UITabBarItem? {
    get { selectedItem }
    set { selectedItem = newValue }
  }
}

extension UITabBarController: RailBar {
  func stand(_ tabs: [UITabBarItem]) {
    viewControllers = tabs.map { tab in
      let empty = UIViewController()
      empty.tabBarItem = tab
      return empty
    }
  }

  var chosen: UITabBarItem? {
    get { selectedViewController?.tabBarItem }
    set { selectedViewController = viewControllers?.first { $0.tabBarItem === newValue } }
  }
}

// The thumb on either bar. The system names an item only as the thumb lifts, so the ones a slide passes are seen here, beside the system's own touch.
@MainActor
final class RailThumb: NSObject, UITabBarDelegate, UITabBarControllerDelegate, UIGestureRecognizerDelegate {
  private var rail: SidebarRail
  private weak var bar: (any RailBar)?
  private var drawn: [(item: SidebarItem, tab: UITabBarItem)] = []
  // The bar stays as it is under a thumb: the pages a slide opens may bring other items.
  private var held = false
  // The item the thumb is on, and the one its slide opened last, which the system names once more as it lifts.
  private var under: String?
  private var slid: String?

  init(_ rail: SidebarRail) { self.rail = rail }

  func watch(_ view: UIView, bar: any RailBar) {
    self.bar = bar
    let touch = UILongPressGestureRecognizer(target: self, action: #selector(moved))
    touch.minimumPressDuration = 0
    touch.allowableMovement = .infinity
    touch.cancelsTouchesInView = false
    touch.delegate = self
    view.addGestureRecognizer(touch)
  }

  func show(_ rail: SidebarRail) {
    self.rail = rail
    guard let bar, !held else { return }
    if drawn.map({ [$0.item.id, $0.item.symbol, $0.item.title] }) != rail.items.map({ [$0.id, $0.symbol, $0.title] }) {
      drawn = rail.items.map { item in
        let tab = UITabBarItem(title: nil, image: UIImage(systemName: item.symbol), selectedImage: nil)
        tab.accessibilityLabel = item.title
        return (item, tab)
      }
      bar.stand(drawn.map(\.tab))
    }
    for (at, item) in rail.items.enumerated() {
      drawn[at].item = item
      let badge = item.count > 99 ? "99+" : item.count > 0 ? "\(item.count)" : nil
      if drawn[at].tab.badgeValue != badge { drawn[at].tab.badgeValue = badge }
    }
    let chosen = drawn.first { $0.item.id == rail.selected }?.tab
    if let chosen, bar.chosen !== chosen { bar.chosen = chosen }
  }

  @objc private func moved(_ touch: UILongPressGestureRecognizer) {
    switch touch.state {
    case .began:
      held = true
      slid = nil
      under = item(at: touch)
    case .changed:
      guard let item = item(at: touch), item != under else { return }
      under = item
      slid = item
      rail.open(item)
    default:
      held = false
      show(rail)
    }
  }

  private func item(at touch: UIGestureRecognizer) -> String? {
    guard let view = touch.view else { return nil }
    let thumb = touch.location(in: view)
    // Neighbours overlap, so the nearer one has it.
    func away(_ place: CGRect) -> CGFloat { hypot(place.midX - thumb.x, place.midY - thumb.y) }
    return drawn.compactMap { drawn in drawn.tab.frame(in: view).map { (id: drawn.item.id, place: $0) } }
      .filter { $0.place.contains(thumb) }.min { away($0.place) < away($1.place) }?.id
  }

  private func chose(_ tab: UITabBarItem) {
    guard let id = drawn.first(where: { $0.tab === tab })?.item.id, id != slid else { return }
    rail.open(id)
  }

  func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) { chose(item) }

  func tabBarController(_ tabBarController: UITabBarController, didSelect viewController: UIViewController) { chose(viewController.tabBarItem) }

  func gestureRecognizer(_ touch: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
}
