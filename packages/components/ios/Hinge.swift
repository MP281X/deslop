import SwiftUI
import UIKit

// Where the active horizontal hinge divides a view when the Duo stands half open on a table: the room above it, the crease itself and the room below.
// Uses UIKit/SwiftUI's active `.division` reserved region directly (never raw hinge angles), so vertical folds and devices without a hinge never trigger a split.
public struct Crease: Equatable, Sendable {
  public let top: CGFloat
  public let gap: CGFloat
  public let bottom: CGFloat

  // Clear of the crease, only while the inner screen is open and the system reports an active horizontal division across the view.
  public static func horizontal(in room: GeometryProxy, open: Bool = true) -> Crease? {
    guard open, room.size.height > 200 else { return nil }
    guard let region = room.reservedRegions(kind: .division).first,
      region.frame.width > region.frame.height
    else { return nil }
    let band = max(region.frame.height, 12)
    let top = max(min(region.frame.minY, region.frame.midY - band / 2), 0)
    let foot = min(max(region.frame.maxY, region.frame.midY + band / 2), room.size.height)
    let bottom = max(room.size.height - foot, 0)
    guard top >= 100, bottom >= 100 else { return nil }
    return Crease(top: top, gap: max(room.size.height - top - bottom, 0), bottom: bottom)
  }
}

public extension GeometryProxy {
  // Where the Duo folds down the middle of a view, from its leading edge, however far it is open. Asked only for the active one, iOS says nothing while the phone lies flat.
  var fold: CGFloat? {
    reservedRegions(kind: .division, options: .includeInactive).map(\.frame).first { $0.height > $0.width }?.midX
  }
}

// Cuts a half only at the hinge, so a list still runs under the bars at the screen's own edges.
private struct CreaseClip: Shape {
  let edge: VerticalEdge

  func path(in rect: CGRect) -> Path {
    Path(CGRect(x: rect.minX - 1000, y: edge == .top ? rect.minY : rect.minY - 1000, width: rect.width + 2000, height: rect.height + 1000))
  }
}

// One shared tabletop layout: half open on a table, one big thing stands above the hinge and the rest below it, with nothing across the crease.
// Always uses one GeometryReader so vertical folds keep view identity and never rebuild the page.
public struct HingeStage<Stage: View, Rest: View, Regular: View>: View {
  @ViewBuilder let stage: () -> Stage
  @ViewBuilder let rest: () -> Rest
  @ViewBuilder let regular: () -> Regular
  // Where a page that may stand beside the screen is divided, as it could not tell itself.
  private let given: Crease??
  @Environment(\.horizontalSizeClass) private var width

  public init(
    at crease: Crease?? = nil,
    @ViewBuilder stage: @escaping () -> Stage,
    @ViewBuilder rest: @escaping () -> Rest,
    @ViewBuilder regular: @escaping () -> Regular
  ) {
    self.stage = stage
    self.rest = rest
    self.regular = regular
    given = crease
  }

  public var body: some View {
    GeometryReader { room in
      if let crease = given ?? Crease.horizontal(in: room, open: width == .regular) {
        VStack(spacing: 0) {
          stage()
            .frame(width: room.size.width, height: crease.top)
            .clipShape(CreaseClip(edge: .bottom))
          Color.clear
            .frame(height: crease.gap)
          rest()
            .frame(width: room.size.width, height: crease.bottom)
            .clipShape(CreaseClip(edge: .top))
        }
        .frame(width: room.size.width, height: room.size.height)
      } else {
        regular()
          .frame(width: room.size.width, height: room.size.height)
      }
    }
  }
}

// How far the Duo's hinge is open, from 0 (just off the cover screen) to 1 (open to a reading angle, flat, closed, or no hinge).
// Attached once at window level so pushed pages and full-screen covers never lose updates, and read only in leaf modifiers so nothing re-lays out per degree.
@MainActor
@Observable
public final class HingeMotion {
  public static let shared = HingeMotion()
  public private(set) var openness: CGFloat = 1
  // Only whether it is on its way, for what need not follow every degree.
  public private(set) var slides = false
  // Degrees over which the second half slides in: from just before the inner screen wakes (61°) until it can be read, so nothing is cut at the angle of a held book.
  static let start: Double = 55
  static let end: Double = 105
  // A Duo held in the hand is never quite still; ignore sub-half-degree noise except at the endpoints.
  private static let deadband: Double = 0.5

  @ObservationIgnored private var lastDegrees: Double?
  @ObservationIgnored private(set) weak var watched: UIWindow?
  // Told every degree, wherever the hinge stands.
  @ObservationIgnored var turned: ((Double) -> Void)?
  @ObservationIgnored private var interaction: UIHingeInteraction?

  // The key window hears the hinge under pushed pages and full-screen covers too.
  // The hinge may move unheard while the app is away, so coming back it is watched afresh, which tells where it stands.
  private init() {
    for name in [UIWindow.didBecomeKeyNotification, UIApplication.didBecomeActiveNotification] {
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
        MainActor.assumeIsolated { Self.shared.attach(afresh: name == UIApplication.didBecomeActiveNotification) }
      }
    }
  }

  func attach(afresh: Bool) {
    let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
    guard let window = windows.first(where: \.isKeyWindow), afresh || window !== watched else { return }
    if let interaction { watched?.removeInteraction(interaction) }
    let interaction = UIHingeInteraction { [weak self] _, update in self?.update(update.hinge) }
    window.addInteraction(interaction)
    self.watched = window
    self.interaction = interaction
  }

  private func update(_ hinge: UIHinge?) {
    let degrees = hinge.map { $0.angle * 180 / .pi }
    if let degrees { turned?(degrees) }
    guard let degrees, hinge?.status == .partiallyOpen else {
      lastDegrees = nil
      return stand(1)
    }
    let open = min(max(CGFloat((degrees - Self.start) / (Self.end - Self.start)), 0), 1)
    if open > 0, open < 1, let last = lastDegrees, abs(degrees - last) < Self.deadband { return }
    lastDegrees = degrees
    stand(open)
  }

  private func stand(_ open: CGFloat) {
    if openness != open { openness = open }
    if slides != (open < 1) { slides = open < 1 }
  }
}

// Clips only sideways while actively sliding (stopping before any side strip inset); leaves the view unclipped at rest so soft scroll-edge fades stay intact.
private struct HingeClip: Shape {
  let sliding: Bool
  var leading: CGFloat = 0
  var trailing: CGFloat = 0

  func path(in rect: CGRect) -> Path {
    sliding
      ? Path(CGRect(
        x: rect.minX + leading,
        y: rect.minY - 4000,
        width: max(rect.width - leading - trailing, 0),
        height: rect.height + 8000
      ))
      : Path(rect.insetBy(dx: -4000, dy: -4000))
  }
}

// Slides a second-half view in from the trailing edge following the hinge, and back as it closes.
// No conditional branch on `active`, so toggling it across folds never changes view identity; observes Reduce Motion live.
private struct HingeSlideModifier: ViewModifier {
  let active: Bool
  @Environment(\.accessibilityReduceMotion) private var still

  func body(content: Content) -> some View {
    let open = active && !still ? HingeMotion.shared.openness : 1
    let sliding = active && !still && open < 1
    content
      .visualEffect { view, proxy in
        view.offset(x: sliding ? (1 - open) * proxy.size.width : 0)
      }
      .clipShape(HingeClip(sliding: sliding))
      .transaction(value: open) { $0.animation = nil }
  }
}

private extension EnvironmentValues {
  // Where the page folds, from its leading edge, while it is open sideways.
  @Entry var pageFold: CGFloat?
}

// Slides a tile standing past the fold in from the trailing edge following the hinge; tiles on or before it stay still.
private struct HingeHalfModifier: ViewModifier {
  let byMiddle: Bool
  @Environment(\.pageFold) private var fold
  @Environment(\.accessibilityReduceMotion) private var still

  func body(content: Content) -> some View {
    let open = fold != nil && !still ? HingeMotion.shared.openness : 1
    content
      .visualEffect { [fold, byMiddle] view, proxy in
        let place = proxy.frame(in: .named("hingePage"))
        guard open < 1, let fold, let page = proxy.bounds(of: .named("hingePage")), (byMiddle ? place.midX : place.minX) >= fold else {
          return view.offset(x: 0)
        }
        return view.offset(x: (1 - open) * (page.width - fold))
      }
      .transaction(value: open) { $0.animation = nil }
  }
}

private struct HingePageModifier: ViewModifier {
  let fold: CGFloat?
  let leading: CGFloat
  let trailing: CGFloat
  @Environment(\.accessibilityReduceMotion) private var still

  func body(content: Content) -> some View {
    let sliding = fold != nil && !still && HingeMotion.shared.slides
    content
      .environment(\.pageFold, fold.map { $0 + leading })
      .coordinateSpace(name: "hingePage")
      .clipShape(HingeClip(sliding: sliding, leading: leading, trailing: trailing))
  }
}

public extension View {
  // Marks a second-half pane (such as Trips' following days or an opened tile) so it follows the hinge as the Duo opens and closes.
  func hingeSlide(active: Bool) -> some View {
    modifier(HingeSlideModifier(active: active))
  }

  // Names the coordinate space of a full-width grid whose tiles past `PagePose.fold` follow the hinge, clipping sideways only while sliding. `leading` and `trailing` are how far it reaches past the page.
  func hingePage(fold: CGFloat?, leading: CGFloat = 0, trailing: CGFloat = 0) -> some View {
    modifier(HingePageModifier(fold: fold, leading: leading, trailing: trailing))
  }

  // Marks one tile inside a `hingePage(fold:)` so it follows the hinge when it stands past the fold. One of a list may reach a little over it, so there its middle counts.
  func hingeSecondHalf(byMiddle: Bool = false) -> some View {
    modifier(HingeHalfModifier(byMiddle: byMiddle))
  }
}
