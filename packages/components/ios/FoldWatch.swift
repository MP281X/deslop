import QuartzCore
import UIKit

// How a fold went, told once the hinge rests: when, its frames, how many came later than they were due, and the longest wait for one. It watches the window, so any page is seen. Nothing runs between folds, and a hinge that moved without taking the app to the other screen says nothing.
@MainActor
final class FoldWatch: NSObject {
  private let tell: ([String: Any]) -> Void
  private let window: UIWindow
  private var hinge: UIHingeInteraction?
  private var link: CADisplayLink?
  // The hinge's angle in degrees when it last moved, or rested before that.
  private var angle: Double?
  private var began: CFTimeInterval = 0
  private var moved: CFTimeInterval = 0
  // When the last frame was shown and when the next one is due.
  private var shown: CFTimeInterval = 0
  private var due: CFTimeInterval = 0
  // How long the hinge has rested. A frame that kept everything waiting counts for little, as the hinge may have moved in it unheard.
  private var rested: CFTimeInterval = 0
  private var frames = 0
  private var late = 0
  private var longest: CFTimeInterval = 0
  private var size = CGSize.zero

  init(_ window: UIWindow, tell: @escaping ([String: Any]) -> Void) {
    (self.window, self.tell) = (window, tell)
    super.init()
    let hinge = UIHingeInteraction { [weak self] _, update in
      if let hinge = update.hinge { self?.turned(hinge.angle * 180 / .pi) }
    }
    window.addInteraction(hinge)
    self.hinge = hinge
  }

  func end() {
    stop()
    if let hinge { window.removeInteraction(hinge) }
  }

  // Away from the app no frame is drawn, so none is missed.
  func stop() {
    link?.invalidate()
    link = nil
  }

  private func turned(_ now: Double) {
    // A Duo held half open is never quite still.
    guard let angle, abs(now - angle) > (link == nil ? 5 : 1) else {
      if angle == nil { angle = now }
      return
    }
    self.angle = now
    (moved, rested) = (CACurrentMediaTime(), 0)
    guard link == nil else { return }
    (began, shown, due) = (moved, moved, .infinity)
    (frames, late, longest, size) = (0, 0, 0, window.bounds.size)
    let link = CADisplayLink(target: self, selector: #selector(frame))
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  @objc private func frame(_ link: CADisplayLink) {
    frames += 1
    if link.timestamp - due > link.duration / 2 { late += 1 }
    let wait = link.timestamp - shown
    longest = max(longest, wait)
    rested += min(wait, 0.1)
    (shown, due) = (link.timestamp, link.targetTimestamp)
    guard rested > 0.5 else { return }
    stop()
    guard window.bounds.size != size else { return }
    #if targetEnvironment(simulator)
      let simulator = true
    #else
      let simulator = false
    #endif
    tell([
      "attributes": [
        "fold.frames": frames, "fold.late": late, "fold.longest": longest * 1000, "fold.open": window.traitCollection.horizontalSizeClass == .regular,
        "fold.simulator": simulator
      ],
      "ended": Date.now.timeIntervalSince1970 * 1000 - (CACurrentMediaTime() - moved) * 1000, "lasted": (moved - began) * 1000
    ])
  }
}
