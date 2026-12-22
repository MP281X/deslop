import SwiftUI

// What Trips shows in the share sheet: the ticket while it is read, then the trip in its place.
struct ShareSheet: View {
  @State var share: SharedBooking
  let finish: (Bool) -> Void
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    ShareCard(
      phase: share.phase, reading: "Reading ticket", inks: .trips, undo: { await share.takeBack() },
      again: { await share.again() },
      close: {
        if share.close() { finish(share.kept) }
      }
    ) {
      ticket
    }
    .animation(reduceMotion ? nil : .smooth(duration: 0.3), value: share.picture)
    .animation(reduceMotion ? nil : .smooth(duration: 0.3), value: share.pass?.leg)
    .onChange(of: share.left) { finish(true) }
    .task { await share.show() }
    .task { await share.read() }
  }

  private var isReading: Bool {
    if case .reading = share.phase { true } else { false }
  }

  @ViewBuilder
  private var ticket: some View {
    if let trip = share.trip {
      VStack(alignment: .leading, spacing: 10) {
        ForEach(Array(trip.legs.enumerated()), id: \.element.id) { index, leg in
          if index > 0, let change = leg.change { TripChange(change: change, inks: .trips) }
          LegCard(leg: leg, inks: .trips, image: share.image)
        }
      }
      .transition(.blurReplace)
    } else if let pass = share.pass {
      LegCard(leg: pass.leg, inks: .trips, image: share.image).transition(.blurReplace)
    } else {
      SharedPaper(picture: share.picture, symbol: "ticket", reading: isReading, ink: AppInks.trips.accent)
        .transition(.blurReplace)
    }
  }
}
