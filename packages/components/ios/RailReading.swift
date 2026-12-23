import SwiftUI

// What a page's own list tells the bar of its items: which of them are in view, for the bar to follow, and the one that never leaves the bar, such as today.
@MainActor
@Observable
public final class RailReading {
  struct Seen: Equatable {
    var first: String
    var last: String
    // Each scroll of the list leads the bar anew, even one that brings no other item.
    var turn = 0
    // Brought by the scroll itself, and not by a fold, whose bar is new and stands where it should at once.
    var glides = false
  }

  // The item that stays in the bar when its place scrolls out of it.
  public var pinned: String?
  // What the person last scrolled to; none once the app led the list to an item, which the bar shows by itself.
  private(set) var seen: Seen?
  @ObservationIgnored private var now: Seen?
  // How tall the list stands, which a fold changes, in several steps before it settles.
  @ObservationIgnored private var height: CGFloat = 0
  @ObservationIgnored private var folded = ContinuousClock.now
  @ObservationIgnored private var follows = false
  @ObservationIgnored private var leading = false

  public init() {}

  // The items in view now, whoever scrolled there.
  public func see(first: String, last: String, height: CGFloat) {
    if self.height != height { folded = .now }
    now = Seen(first: first, last: last, turn: now?.turn ?? 0, glides: follows)
    self.height = height
    if follows || seen != nil && folded.duration(to: .now) < .seconds(1) { seen = now }
  }

  // The app leads the list somewhere: to an item, or `within` what is in view already, such as to show the whole of one just opened.
  public func lead(within: Bool, glides: Bool) {
    if !within { seen = nil }
    follows = false
    leading = glides
  }

  public func turn(_ phase: ScrollPhase) {
    switch phase {
    case .idle: (follows, leading) = (false, false)
    case .tracking, .interacting: begin()
    // The way up from a tap on the clock is the person's own too.
    case .animating: if !leading { begin() }
    default: break
    }
  }

  private func begin() {
    leading = false
    if follows { return }
    follows = true
    now?.turn += 1
    now?.glides = true
    seen = now
  }
}
