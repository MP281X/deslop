import QuartzCore
import SwiftUI

// How a fold went, told once the hinge rests: how long it took, its frames, how many came later than they were due, and the longest wait for one. Nothing runs between folds, and a hinge that moved without taking the app to the other screen says nothing.
@MainActor
final class FoldWatch {
  static var tell: (([String: Any]) -> Void)?

  private var link: CADisplayLink?
  private var began: CFTimeInterval = 0
  private var moved: CFTimeInterval = 0
  // When the last frame was shown and when the next one is due.
  private var shown: CFTimeInterval = 0
  private var due: CFTimeInterval = 0
  private var frames = 0
  private var late = 0
  private var longest: CFTimeInterval = 0
  // Whether the app stands open now, once the fold has taken it to the other screen.
  private var open: Bool?

  func turned() {
    moved = CACurrentMediaTime()
    guard link == nil else { return }
    (began, shown, due) = (moved, moved, .infinity)
    (frames, late, longest, open) = (0, 0, 0, nil)
    let link = CADisplayLink(target: self, selector: #selector(frame))
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  func landed(open: Bool) { self.open = open }

  @objc private func frame(_ link: CADisplayLink) {
    frames += 1
    if link.timestamp - due > link.duration / 2 { late += 1 }
    longest = max(longest, link.timestamp - shown)
    (shown, due) = (link.timestamp, link.targetTimestamp)
    guard shown - moved > 0.5 else { return }
    link.invalidate()
    self.link = nil
    guard let open else { return }
    #if targetEnvironment(simulator)
      let simulator = true
    #else
      let simulator = false
    #endif
    let attributes: [String: Any] = [
      "fold.frames": frames, "fold.late": late, "fold.longest": longest * 1000, "fold.open": open, "fold.simulator": simulator
    ]
    Self.tell?(["attributes": attributes, "lasted": (shown - began) * 1000])
  }
}
