import DeslopComponents
import SwiftUI

// A trip on the line as the screen sends it: one row, and its rides while it stands open.
struct Stop: Decodable, Equatable, Identifiable {
  struct Clock: Decodable, Equatable {
    var tone: String?
    var value: String
  }

  struct Lead: Decodable, Equatable {
    var label: String
    var tone: String?
    var value: String
  }

  struct Change: Decodable, Equatable {
    var text: String
    var tone: String?
  }

  struct Post: Decodable, Equatable {
    var label: String
    var seenAt: String?
    var tone: String?
    var value: String
  }

  struct Cell: Decodable, Equatable {
    var label: String
    var value: String
  }

  struct Act: Decodable, Equatable, Identifiable {
    var destructive: Bool
    var id: String
    var label: String
    var symbol: String
  }

  struct Opens: Decodable, Equatable {
    var id: String
    var label: String
  }

  struct Code: Decodable, Equatable {
    var seat: String?
    var src: String

    var spoken: String { ["Code", seat].compactMap(\.self).joined(separator: ", ") }
  }

  struct Ride: Decodable, Equatable, Identifiable {
    var actions: [Act]
    var arrives: Clock
    var booking: String?
    var cells: [Cell]
    var change: Change?
    var coach: String?
    var codes: [Code]
    var departs: Clock
    var duration: String
    var facts: String
    var failed: String?
    var from: String
    var id: String
    var label: String
    var number: String
    var opens: Opens?
    var past: Bool
    var post: Post?
    var reading: Bool
    var seat: String?
    var symbol: String
    var to: String

    // Where to go for it: its platform, when that was last seen, or that it will not run.
    var stand: String? {
      failed?.lowercased() ?? post.map { "\($0.label.lowercased()) \($0.value)" + ($0.seenAt.map { " at \($0)" } ?? "") }
    }
  }

  struct Trip: Decodable, Equatable {
    var at: String
    var lead: Lead?
    var rides: [Ride]
  }

  var alert: String?
  var date: String
  var id: String
  var label: String
  var past: Bool
  var symbol: String
  var time: String
  var title: String
  // Where today falls on the line.
  var today: Bool
  var trip: Trip?

  var item: SidebarItem {
    let parts = date.split(separator: " ").map(String.init)
    return SidebarItem(
      id: id, top: parts.first ?? "", bottom: parts.dropFirst().first ?? "", title: title, label: label, dimmed: past, tone: alert)
  }
}

// What a ride or a row asks of the page.
struct LineActions {
  var act: (String) -> Void
  var code: (Stop.Ride, Int) -> Void
  // Opens the trip where it stands, or folds it again.
  var open: (Stop) -> Void
  var fold: (Stop) -> Void
  // Leads the line to the trip and opens it alone.
  var jump: (String) -> Void
  // Puts a ride's ticket beside the line.
  var show: (Stop, Stop.Ride) -> Void
}

// The columns every row of the line shares: when, the line, what.
private struct LineRow<When: View, What: View>: View {
  let rail: Rail
  var alignment = VerticalAlignment.top
  @ViewBuilder let when: When
  @ViewBuilder let what: What
  @ScaledMetric(relativeTo: .title3) private var column: CGFloat = 62

  var body: some View {
    HStack(alignment: alignment, spacing: 0) {
      when.lineLimit(1).fixedSize().frame(width: column, alignment: .trailing)
      Color.clear.frame(width: 44, height: 1)
      what.frame(maxWidth: .infinity, alignment: .leading)
    }
    .background(alignment: .leading) { rail.frame(width: 44).padding(.leading, column) }
  }
}

// The line beside a row: solid along a ride, dotted wherever nothing runs, with a ring where a ride starts or ends.
private struct Rail: View {
  enum Part: Equatable {
    case none, dots
    case ride(Color)
  }

  var above = Part.dots
  var below = Part.dots
  // How far down its ring stands.
  var ring: CGFloat?

  var body: some View {
    Canvas { context, size in
      let middle = size.width / 2
      let split = ring ?? size.height / 2
      // A point over each edge, so two rows never show a seam.
      draw(above, from: 0, to: split + (ring == nil ? 0.5 : 0), at: middle, in: context)
      draw(below, from: split, to: size.height, at: middle, in: context)
      if let ring {
        let circle = Path(ellipseIn: CGRect(x: middle - 7, y: ring - 7, width: 14, height: 14))
        context.fill(circle, with: .color(Color(uiColor: .systemBackground)))
        context.stroke(circle, with: .color(.primary), lineWidth: 4)
      }
    }
    .accessibilityHidden(true)
  }

  private func draw(_ part: Part, from top: CGFloat, to foot: CGFloat, at x: CGFloat, in context: GraphicsContext) {
    guard foot > top else { return }
    var path = Path()
    path.move(to: CGPoint(x: x, y: top))
    path.addLine(to: CGPoint(x: x, y: foot))
    switch part {
    case .none: break
    case .dots:
      // Whole dots with half a gap at each end, so the next row's go on in step.
      let step = (foot - top) / max(1, ((foot - top) / 9).rounded())
      let style = StrokeStyle(lineWidth: 3, dash: [4, step - 4], dashPhase: step - (step - 4) / 2)
      context.stroke(path, with: .color(Color(uiColor: .systemGray3)), style: style)
    case .ride(let color): context.stroke(path, with: .color(color), lineWidth: 6)
    }
  }
}

// One trip of the line. Redrawn only when it changed, however long the line is.
struct StopView: View, Equatable {
  let stop: Stop
  // What is wrong with the whole line, said beside its lead.
  var notice: String?
  // It is the trip on show, so the ride it is at takes the app's ink.
  let shown: Bool
  // The tickets stand beside the line, so no code does.
  let ticketed: Bool
  let inks: AppInks
  let zoom: Namespace.ID
  let actions: LineActions

  nonisolated static func == (one: StopView, other: StopView) -> Bool {
    one.stop == other.stop && one.notice == other.notice && one.shown == other.shown && one.ticketed == other.ticketed && one.inks == other.inks
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let lead = stop.trip?.lead { LeadView(lead: lead, notice: notice, inks: inks).padding(.bottom, 14) } else { row }
      if let trip = stop.trip {
        ForEach(trip.rides) { ride in
          if let change = ride.change {
            LineRow(rail: Rail()) { Text("") } what: {
              Text(change.text).font(.subheadline).foregroundStyle(inks.style(change.tone, else: .secondary)).padding(.vertical, 6)
            }
          }
          RideView(
            ride: ride, now: ride.id == trip.at, shown: shown, starts: trip.lead != nil && ride.id == trip.rides.first?.id,
            ticketed: ticketed, inks: inks, zoom: zoom, actions: actions
          ) { actions.show(stop, ride) }
          .id(ride.id == trip.rides.first?.id ? AnyHashable(FirstRide(trip: stop.id)) : AnyHashable(ride.id))
        }
        .transition(.opacity)
      }
    }
    .opacity(stop.past && stop.trip == nil ? 0.5 : 1)
  }

  private var row: some View {
    Button {
      // Beside the tickets, an open trip that is not on show comes back on show first.
      if stop.trip == nil || (ticketed && !shown) { actions.open(stop) } else { actions.fold(stop) }
    } label: {
      LineRow(rail: Rail(), alignment: .firstTextBaseline) {
        Text(stop.date).font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
      } what: {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Image(systemName: stop.symbol).font(.subheadline).foregroundStyle(.secondary).frame(width: 22, alignment: .leading)
          Text(stop.title).multilineTextAlignment(.leading)
          Spacer(minLength: 8)
          // Its first stop says it while it stands open.
          if stop.trip == nil { Text(stop.time).foregroundStyle(inks.style(stop.alert, else: .secondary)) }
        }
        .padding(.vertical, 11)
      }
      .monospacedDigit()
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(stop.label)
    .accessibilityValue(stop.trip == nil ? "Closed" : "Open")
  }
}

// What leads the line: the time left, large, under what it counts to.
struct LeadView: View {
  let lead: Stop.Lead
  let notice: String?
  let inks: AppInks
  @ScaledMetric(relativeTo: .largeTitle) private var size: CGFloat = 46

  private var label: some View { Text(lead.label).font(.subheadline.weight(.semibold)) }
  private var said: some View { notice.map { Text($0).font(.footnote) } }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      // On one line, so a notice that comes and goes on a start never pushes the time down; stacked only where they don't fit.
      ViewThatFits(in: .horizontal) {
        HStack(alignment: .firstTextBaseline, spacing: 8) { label; Spacer(minLength: 0); said }
        VStack(alignment: .leading, spacing: 2) { label; said }
      }
      .foregroundStyle(.secondary)
      Text(lead.value)
        .font(.system(size: size, weight: .bold))
        .lineLimit(1)
        .minimumScaleFactor(0.5)
        .monospacedDigit()
        .contentTransition(.numericText())
        .foregroundStyle(inks.style(lead.tone))
    }
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }
}

// One ride between its two stops: where to board, what runs, where to sit, and its codes where no ticket stands beside the line.
private struct RideView: View {
  let ride: Stop.Ride
  // The ride its trip is at.
  let now: Bool
  let shown: Bool
  let starts: Bool
  let ticketed: Bool
  let inks: AppInks
  let zoom: Namespace.ID
  let actions: LineActions
  let show: () -> Void
  @Environment(\.dynamicTypeSize) private var typeSize
  @ScaledMetric(relativeTo: .title3) private var ring: CGFloat = 18

  private var rail: Rail.Part { .ride(now && shown && ride.failed == nil ? inks.accent : Color(uiColor: ride.past ? .systemGray2 : .label).mix(with: Color(uiColor: .systemBackground), by: 0.15)) }
  private var beneath: Bool { ride.codes.count > 1 || typeSize.isAccessibilitySize }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      LineRow(rail: Rail(above: starts ? .none : .dots, below: rail, ring: ring)) {
        clock(ride.departs)
      } what: {
        HStack(alignment: .top, spacing: 8) {
          Text(ride.from).font(.title3.weight(.semibold)).padding(.vertical, 6).frame(maxWidth: .infinity, alignment: .leading)
          if let post = ride.post { sign(post).padding(.vertical, 2) }
        }
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(ride.label)
      .accessibilityAddTraits(ticketed ? .isButton : [])
      .accessibilityActions { RideMenu(ride: ride, act: actions.act) }
      LineRow(rail: Rail(above: rail, below: rail)) {
        Text(ride.duration).font(.footnote.weight(.semibold)).foregroundStyle(.secondary).padding(.top, 2)
      } what: {
        VStack(alignment: .leading, spacing: 10) {
          HStack(alignment: .top, spacing: 8) {
            about.frame(maxWidth: .infinity, alignment: .leading).accessibilityHidden(true)
            if !ticketed, !beneath { codes }
          }
          if !ticketed, beneath { codes }
        }
        .padding(.bottom, 14)
      }
      LineRow(rail: Rail(above: rail, below: .dots, ring: ring)) {
        clock(ride.arrives)
      } what: {
        Text(ride.to).font(.title3.weight(.semibold)).padding(.vertical, 6)
      }
      .accessibilityHidden(true)
    }
    .monospacedDigit()
    .foregroundStyle(ride.past ? .secondary : .primary)
    .contentShape(.rect)
    .onTapGesture { if ticketed { show() } }
    .contentShape(.contextMenuPreview, .rect(cornerRadius: 20))
    .contextMenu { RideMenu(ride: ride, act: actions.act) }
    .rideSwipes(ride, act: actions.act)
  }

  private func clock(_ time: Stop.Clock) -> some View {
    Text(time.value)
      .font(.title3.weight(.semibold))
      .contentTransition(.numericText())
      .foregroundStyle(inks.style(time.tone))
      .padding(.vertical, 6)
  }

  // The platform as a station's own sign, orange once it changed; one only last seen stands back.
  @ViewBuilder
  private func sign(_ post: Stop.Post) -> some View {
    if let seenAt = post.seenAt {
      HStack(spacing: 6) {
        // The ticket beside the line says when, so the name keeps its width.
        if !ticketed { Text("at \(seenAt)").font(.caption) }
        Text(post.value).font(.title3.bold()).padding(.horizontal, 8).padding(.vertical, 4)
          .frame(minWidth: 33)
          .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(.secondary) }
      }
      .fixedSize()
      .foregroundStyle(.secondary)
    } else {
      Text(post.value)
        .font(.title3.bold())
        .contentTransition(.numericText())
        .foregroundStyle(post.tone == nil ? Color(uiColor: .systemBackground) : .black)
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .frame(minWidth: 33)
        .background(inks.style(post.tone), in: .rect(cornerRadius: 8))
        .fixedSize()
    }
  }

  private var about: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Image(systemName: ride.symbol).frame(width: 22, alignment: .leading)
        Text(ride.number)
      }
      .font(.subheadline)
      .foregroundStyle(.secondary)
      if let failed = ride.failed { Text(failed).font(.subheadline.weight(.semibold)).foregroundStyle(inks.style("error")) }
      if ride.coach != nil || ride.seat != nil {
        HStack(alignment: .top, spacing: 20) {
          if let coach = ride.coach { place("Coach", coach) }
          if let seat = ride.seat { place("Seat", seat) }
        }
      }
      if !ride.facts.isEmpty { Text(ride.facts).font(.footnote).foregroundStyle(.secondary) }
    }
  }

  private func place(_ label: String, _ value: String) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(label).font(.footnote).foregroundStyle(.secondary)
      Text(value).font(.title2.bold()).fixedSize(horizontal: false, vertical: true)
    }
  }

  // The ride it is at has the larger code.
  @ViewBuilder
  private var codes: some View {
    let size: CGFloat = now ? 88 : 68
    if ride.reading {
      RideCode(code: nil, id: "", zoom: zoom).frame(width: size)
    } else if let opens = ride.opens {
      Button(opens.label) { actions.act(opens.id) }.buttonStyle(.bordered).tint(.primary)
    } else if ride.codes.count == 1 {
      CodeButton(ride: ride, index: 0, zoom: zoom, actions: actions).frame(width: size)
    } else if !ride.codes.isEmpty {
      LazyVGrid(columns: [GridItem(.adaptive(minimum: size, maximum: size), spacing: 8)], alignment: .leading, spacing: 8) {
        ForEach(ride.codes.indices, id: \.self) { CodeButton(ride: ride, index: $0, zoom: zoom, actions: actions) }
      }
    }
  }
}

private struct RideMenu: View {
  let ride: Stop.Ride
  let act: (String) -> Void

  var body: some View {
    Section(ride.booking ?? "") {
      ForEach(ride.actions.filter { !$0.destructive }) { action in
        Button(action.label, systemImage: action.symbol) { act(action.id) }
      }
    }
    ForEach(ride.actions.filter(\.destructive)) { action in
      Button(action.label, systemImage: action.symbol, role: .destructive) { act(action.id) }.tint(.red)
    }
  }
}

extension View {
  // A ride swiped aside offers its delete and its ticket, as a list's row does.
  @ViewBuilder
  fileprivate func rideSwipes(_ ride: Stop.Ride, act: @escaping (String) -> Void) -> some View {
    if #available(iOS 27, *) {
      swipeActions(edge: .trailing) {
        ForEach(ride.actions.filter(\.destructive)) { action in
          Button("Delete", systemImage: action.symbol, role: .destructive) { act(action.id) }.tint(.red)
        }
        if let ticket = ride.actions.first(where: { $0.id.contains(":ticket:") }) {
          Button("Ticket", systemImage: ticket.symbol) { act(ticket.id) }.tint(Color(uiColor: .systemGray))
        }
      }
    } else {
      self
    }
  }

  // One ride open for its actions at a time.
  @ViewBuilder
  func holdsSwipes() -> some View {
    if #available(iOS 27, *) { swipeActionsContainer() } else { self }
  }
}

// The pictures of the codes on show, each decoded once however often it is drawn.
@MainActor
enum CodePictures {
  private static let cache = NSCache<NSString, UIImage>()

  static func picture(_ code: String) -> UIImage? {
    if let known = cache.object(forKey: code as NSString) { return known }
    guard let data = Data(base64Encoded: code), let image = UIImage(data: data) else { return nil }
    cache.setObject(image, forKey: code as NSString)
    return image
  }
}

struct CodeButton: View {
  let ride: Stop.Ride
  let index: Int
  let zoom: Namespace.ID
  let actions: LineActions

  var body: some View {
    Button { actions.code(ride, index) } label: {
      RideCode(code: ride.codes[index], seated: ride.codes.count > 1, id: "\(ride.id):\(index)", zoom: zoom)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(ride.codes[index].spoken)
  }
}

// A code on its own white, so a scanner reads it in the dark as in the light.
struct RideCode: View {
  let code: Stop.Code?
  // Beside others it says its seat.
  var seated = false
  let id: String
  let zoom: Namespace.ID

  var body: some View {
    VStack(spacing: 2) {
      Color.white.aspectRatio(1, contentMode: .fit).overlay {
        if let image = code.flatMap({ CodePictures.picture($0.src) }) {
          Image(uiImage: image).interpolation(.none).resizable().scaledToFit()
        } else {
          ProgressView().tint(.gray)
        }
      }
      if seated, let seat = code?.seat {
        Text(seat).font(.subheadline.bold()).foregroundStyle(.black).lineLimit(1).minimumScaleFactor(0.6)
      }
    }
    .padding(5)
    .background(.white, in: .rect(cornerRadius: 10))
    .matchedTransitionSource(id: id, in: zoom)
  }
}

// A ride's ticket beside the line on an open iPhone: where to board and sit, its codes, and what they are for.
struct TicketCard: View {
  let ride: Stop.Ride
  let zoom: Namespace.ID
  let actions: LineActions

  var body: some View {
    VStack(spacing: 18) {
      HStack(alignment: .top, spacing: 12) {
        ForEach(Array(ride.cells.enumerated()), id: \.offset) { place, cell in
          if place > 0 { Spacer(minLength: 0) }
          VStack(alignment: .leading, spacing: 0) {
            Text(cell.label).font(.footnote).foregroundStyle(.black.opacity(0.6)).lineLimit(1).minimumScaleFactor(0.7)
            Text(cell.value).font(.system(size: 44, weight: .bold)).lineLimit(1).minimumScaleFactor(0.4)
              .contentTransition(.numericText())
          }
        }
      }
      .monospacedDigit()
      .accessibilityElement(children: .combine)
      codes
      HStack(alignment: .firstTextBaseline) {
        Text(ride.number)
        Spacer(minLength: 8)
        Text(ride.failed ?? ride.departs.value).monospacedDigit()
      }
      .font(.headline)
      .accessibilityElement(children: .combine)
    }
    .padding(18)
    .foregroundStyle(.black)
    .background(.white, in: .rect(cornerRadius: 22))
    // Its edge on a page as white as itself.
    .overlay { RoundedRectangle(cornerRadius: 22).strokeBorder(.separator, lineWidth: 0.5) }
    .environment(\.colorScheme, .light)
  }

  @ViewBuilder
  private var codes: some View {
    if ride.reading {
      RideCode(code: nil, id: "", zoom: zoom).padding(.horizontal, 12)
    } else if let opens = ride.opens {
      Button(opens.label) { actions.act(opens.id) }.buttonStyle(.bordered).controlSize(.large).tint(.black)
    } else if ride.codes.count == 1 {
      CodeButton(ride: ride, index: 0, zoom: zoom, actions: actions).padding(.horizontal, 12)
    } else if !ride.codes.isEmpty {
      LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible())], spacing: 12) {
        ForEach(ride.codes.indices, id: \.self) { CodeButton(ride: ride, index: $0, zoom: zoom, actions: actions) }
      }
    }
  }
}
