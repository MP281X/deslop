import SwiftUI
import WidgetKit

// The last 24 hours' runs, drawn on the monitor's own screen.
@main struct ScopeWidget: Widget {
  var body: some WidgetConfiguration {
    homeWidget("What the apps ran in 24 hours.") { (scene: FigureScene, _) in
      FigureView(scene: scene) { WidgetIcon { plot(scene, in: $0, $2) }.scaleEffect(1.2) }
    }
  }

  // The screen leans one pixel down for every two across.
  private func plot(_ scene: FigureScene, in context: CGContext, _ ink: (Color) -> CGColor) {
    context.setFillColor(CGColor(red: 0.07, green: 0.07, blue: 0.09, alpha: 1))
    context.addLines(between: [CGPoint(x: 18, y: 13.5), CGPoint(x: 42, y: 25.5), CGPoint(x: 42, y: 41), CGPoint(x: 18, y: 29)])
    context.fillPath()
    // Up or down from the hour before, so the day reads as one line.
    var before: Int?
    for (hour, beat) in scene.beats.enumerated() {
      let tall = Int((beat.much * 13).rounded())
      let from = before ?? tall
      context.setFillColor(ink(Color(health: beat.health, else: WidgetApp.tint)))
      context.fill(CGRect(x: 18 + hour, y: 27 + hour / 2 - max(tall, from), width: 1, height: max(1, abs(tall - from))))
      before = tall
    }
  }
}
