import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

private let pageSpace = "deslopPage"

extension EnvironmentValues {
  // Where the first line of a page's last part stands, for the page that holds it.
  @Entry var pageTail: Binding<CGFloat?>? = nil
}

// A scrolling page, such as a CV, as one column of parts. Room under its last part lets that part's first line reach the top, as every other part's can, so a jump to it lands there; the room is never more than that. A page whose place is its first line tells its column's title, which may then hold the page at its top under the whole large title.
struct PageRoom: ViewModifier, Record {
  @Field var atTop: Bool = false
  @State private var tail: CGFloat?
  @State private var height: CGFloat = 0
  @State private var visible: CGFloat = 0

  init() {}

  func body(content: Content) -> some View {
    content
      .environment(\.pageTail, $tail)
      .coordinateSpace(.named(pageSpace))
      .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
      .padding(.bottom, room)
      .background(alignment: .top) {
        Color.clear
          .containerRelativeFrame(.vertical)
          .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { visible = $0 }
          .background(PageTopProbe(atTop: atTop))
          .accessibilityHidden(true)
      }
  }

  private var room: CGFloat {
    guard let top = tail else { return 0 }
    return max(0, visible - (height - top))
  }
}

// The first line of a page's last part: it tells the page where it stands.
struct PageTail: ViewModifier {
  @Environment(\.pageTail) private var tail

  func body(content: Content) -> some View {
    content.onGeometryChange(for: CGFloat.self) { $0.frame(in: .named(pageSpace)).minY } action: { top in
      if let tail, tail.wrappedValue != top { tail.wrappedValue = top }
    }
  }
}

// Which page scroll views stand at their first line, so a title hold holds those alone, told as each changes.
@MainActor
enum PageTop {
  private static let pages = NSMapTable<UIScrollView, NSNumber>.weakToStrongObjects()

  // Posted with the page whose place moved to or from its first line.
  static let changed = Notification.Name("DeslopPageTopChanged")

  static func set(_ atTop: Bool, for page: UIScrollView) {
    guard opensAtTop(page) != atTop || pages.object(forKey: page) == nil else { return }
    pages.setObject(NSNumber(value: atTop), forKey: page)
    NotificationCenter.default.post(name: changed, object: page)
  }

  static func opensAtTop(_ scroll: UIScrollView) -> Bool {
    pages.object(forKey: scroll)?.boolValue == true
  }
}

private struct PageTopProbe: UIViewRepresentable {
  let atTop: Bool

  final class Probe: UIView {
    var atTop = false {
      didSet { mark() }
    }

    override func didMoveToWindow() {
      super.didMoveToWindow()
      mark()
    }

    private func mark() {
      var view = superview
      while let current = view, !(current is UIScrollView) {
        view = current.superview
      }
      if let page = view as? UIScrollView { PageTop.set(atTop, for: page) }
    }
  }

  func makeUIView(context: Context) -> Probe {
    let probe = Probe()
    probe.isUserInteractionEnabled = false
    return probe
  }

  func updateUIView(_ probe: Probe, context: Context) {
    probe.atTop = atTop
  }
}
