internal import DeslopComponents
internal import ExpoModulesCore
import SwiftUI

// Everything the page shows, decoded from the one value the screen sends.
struct TripsPage: Decodable, Equatable {
  struct Ticket: Decodable, Equatable {
    var code: String?
    var linked: Bool
    var error: String?
    var id: String
    var label: String
    var uri: String?
  }

  struct Past: Decodable, Equatable {
    var any: Bool
    var shown: Bool
  }

  var account: SidebarAccount
  // The ride shown beside the trips travelled while none of them is open.
  var beside: LineRide?
  // Every travel day on show, a line each.
  var lines: [TripLine]
  var notice: String?
  // Whether there are trips travelled, and whether they are the ones on show.
  var past: Past
  var loading: Bool
  var ticket: Ticket?

  var opened: LineRide? { lines.lazy.flatMap(\.rides).first { $0.open != nil } }
  // The ride that stands beside the lines, where there is room.
  var shown: LineRide? { opened ?? beside }
  // The ride so many after one on its day.
  func beside(_ ride: LineRide, _ step: Int) -> LineRide? {
    lines.lazy.compactMap { line in
      line.rides.firstIndex { $0.id == ride.id }.flatMap { line.rides.indices.contains($0 + step) ? line.rides[$0 + step] : nil }
    }.first
  }
  // Beside a ride the first day says its name as well, though it be today.
  var named: [TripLine] {
    var days = lines
    if !days.isEmpty, days[0].date == nil { days[0].date = "Today" }
    return days
  }

  // A ride with its day's date and the rides it changes from and to.
  struct Staged {
    var date: String?
    var ride: LineRide
    var before: LineRide?
    var next: LineRide?
  }

  // The ride shown large above the hinge on a half-open Duo, with its day's date.
  var staged: Staged? {
    var day: String?
    var first: Staged?
    for line in lines {
      if let d = line.date { day = d }
      for (at, ride) in line.rides.enumerated() where first == nil || ride.open != nil {
        let found = Staged(
          date: day, ride: ride, before: at == 0 ? nil : line.rides[at - 1], next: at + 1 < line.rides.count ? line.rides[at + 1] : nil)
        if ride.open != nil { return found }
        first = found
      }
    }
    return first
  }

  // All other rides below the hinge, grouped by day, splitting any line around the staged ride so no false transfer bends across it.
  func others(excluding id: String) -> [[TripLine]] {
    var date: String?
    return lines.reduce(into: [[]]) { days, line in
      if let day = line.date {
        date = day
        days.append([])
      }
      for (part, rides) in line.rides.split(whereSeparator: { $0.id == id }).enumerated() {
        days[days.count - 1].append(TripLine(date: date, id: part == 0 ? line.id : "\(line.id)#\(part)", rides: Array(rides)))
        date = nil
      }
    }
    .filter { !$0.isEmpty }
  }
}

final class TripsHomeProps: ExpoSwiftUI.ViewProps {
  // The signs trains carry, which never change.
  @Field var marks = ""
  @Field var page = ""
  // The app's tint as `#rrggbb`, from its tokens.
  @Field var accent = ""
  // Each completed write as one haptic: the count grows by one per write, the feedback says how the last one ended.
  @Field var writeCount = 0
  @Field var writeFeedback = "success"
  var onAct = EventDispatcher()
  var onLook = EventDispatcher()
  var onOpenRide = EventDispatcher()
  var onCloseTicket = EventDispatcher()
  var onReload = EventDispatcher()
  var onSignIn = EventDispatcher()
  var onSignOut = EventDispatcher()
}

struct TripsHomeView: ExpoSwiftUI.View {
  @ObservedObject var props: TripsHomeProps
  // The last page that decoded, so a value cut short never blanks the rides.
  @State private var page: TripsPage?
  @State private var ticket: TripsPage.Ticket?
  // Where the trips to come and the ones travelled were left, in each shape of the page.
  @State private var left: [String: LinesPlace] = [:]
  // Its codes stand over the whole screen.
  @State private var scanning = false
  @State private var bookings = SharedBookings()
  @State private var returns = 0
  // A tap asked for another ride or for the other trips, which come with the next page that has them.
  @State private var asked = false
  // The ride a tap asked to delete.
  @State private var leaving: String?
  // Whether the page on show came from either.
  @State private var answers = false
  @Namespace private var zoom

  init(props: TripsHomeProps) {
    self.props = props
  }

  var body: some View {
    SidebarPage(
      account: page?.account, notice: page?.notice, tool: page.flatMap(look), accent: Color(token: props.accent) ?? .primary,
      retry: { props.onReload([:]) }, signIn: { props.onSignIn([:]) }, signOut: { props.onSignOut([:]) }, content: content
    )
    .onChange(of: props.page, initial: true) { _, value in
      Signs.read(props.marks)
      guard let next = TripsPage(prop: value) else { return }
      if next.shown?.id != page?.shown?.id || next.shown?.open?.codes.isEmpty != false { scanning = false }
      let turns = next.opened?.id != page?.opened?.id || next.past.shown != page?.past.shown
      let gone = leaving.map { id in !next.lines.contains { $0.rides.contains { $0.id == id } } } ?? false
      answers = asked && turns || gone
      if turns || gone { (asked, leaving) = (false, nil) }
      // Only the scroll moves. The rides change height together so none can cover another.
      Motion.change(moves: false) { page = next }
      var presentation = Transaction.seen()
      if next.ticket?.linked == true {
        scanning = false
        presentation.disablesAnimations = true
      }
      withTransaction(presentation) { ticket = next.ticket }
    }
    .sensoryFeedback(trigger: props.writeCount) { _, _ in props.writeFeedback == "error" ? .error : .success }
    .sensoryFeedback(.success, trigger: bookings.landed)
    .sensoryFeedback(.error, trigger: bookings.failed)
    // On opening and on each return; SharePending isolates rows strictly to the Gateway-confirmed owner.
    .task(id: returns) {
      await bookings.watch()
    }
    .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in returns += 1 }
    .onReceive(NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)) { _ in
      // Under a ticket or a code nobody saw them.
      if !scanning, ticket == nil { Task { await bookings.left() } }
    }
    .fullScreenCover(isPresented: Binding(get: { scanning || ticket != nil }, set: { if !$0 { closeBoarding() } })) {
      if let ticket {
        if let code = ticket.code, let ride = page?.shown {
          BrightCodes(codes: [code], number: ride.number, place: ride.open?.place).closes { closeBoarding() }
        } else {
          TicketSheet(ticket: ticket, close: closeBoarding).tint(.primary)
        }
      } else if let ride = page?.shown, let open = ride.open {
        BrightCodes(codes: open.codes, number: ride.number, place: open.place).navigationTransition(.zoom(sourceID: "codes", in: zoom))
          .closes { closeBoarding() }
      }
    }
  }

  private func closeBoarding() {
    scanning = false
    if ticket != nil { props.onCloseTicket([:]) }
  }

  // MARK: The page

  @ViewBuilder
  private func content(_ pose: PagePose) -> some View {
    Group {
      if let page, !page.lines.isEmpty {
        let shape = "\(page.past.shown) \(pose.open) \(pose.wide)"
        let place = left[shape]
        LinesPage(
          page: page, pose: pose, zoom: zoom, answers: answers, bookings: bookings, actions: actions, reload: reload,
          left: place?.shown == page.shown?.id ? place : nil, leaves: { left[shape] = $0 }
        )
        .id(page.past.shown)
      } else if let page, !page.loading {
        // As wide as the page even without a card, or the scroll view shrinks to nothing and squeezes the words over it.
        ScrollView { Color.clear.frame(height: 1).frame(maxWidth: .infinity) }
          .refreshable { await reload() }
          .overlay {
            HingeStage { Children() } rest: { Color.clear } regular: { Children() }
          }
      } else {
        HingeStage { Children() } rest: { Color.clear } regular: { Children() }
          .accessibilityElement(children: .ignore).accessibilityLabel("Loading trips")
          .modifier(Late(waits: true))
      }
    }
    // Over the line, which never moves for it, beside the button under the thumb.
    .overlay {
      GeometryReader { bounds in
        SharedTray(bookings: bookings, pose: pose, open: actions.open)
          .padding(.leading, 16)
          .padding(.trailing, pose.strip == nil ? BoardButton.size + 28 : 16)
          .padding(.bottom, 12)
          .offset(y: bounds.safeAreaInsets.bottom / 2)
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
      }
    }
    .background(Color(light: "#ffffff", dark: "#000000"))
  }

  // Shows the trips that are over, and is lit while they show.
  private func look(_ page: TripsPage) -> SidebarTool? {
    guard page.past.any || page.past.shown else { return nil }
    let turn = {
      asked = true
      props.onLook([:])
    }
    return SidebarTool(title: "Past trips", symbol: "clock.arrow.circlepath", on: page.past.shown, act: turn)
  }

  // MARK: What the page asks of the screen

  private var actions: RideActions {
    RideActions(
      act: { id in
        if let ride = page?.shown, ride.open?.actions.contains(where: { $0.id == id && $0.destructive }) == true { leaving = ride.id }
        props.onAct(["id": id])
      },
      open: {
        asked = page?.opened?.id != $0
        props.onOpenRide(["id": $0])
      },
      board: {
        guard let open = page?.shown?.open else { return }
        if let opens = open.opens { return props.onAct(["id": opens.id]) }
        scanning = !open.codes.isEmpty
      })
  }

  // The board streams its own changes, so a pull only asks again and lets the spinner be seen to land.
  private func reload() async {
    props.onReload([:])
    try? await Task.sleep(for: .milliseconds(600))
  }
}

extension VerticalAlignment {
  private enum OpenRide: AlignmentID {
    static func defaultValue(in ride: ViewDimensions) -> CGFloat { ride[.top] }
  }
  private enum OpenDay: AlignmentID {
    static func defaultValue(in ride: ViewDimensions) -> CGFloat { ride[.top] }
  }
  private enum OpenFoot: AlignmentID {
    static func defaultValue(in ride: ViewDimensions) -> CGFloat { ride[.bottom] }
  }
  // Where the open ride starts on its page, where its day's date does, and where the ride ends.
  static let openRide = VerticalAlignment(OpenRide.self)
  static let openDay = VerticalAlignment(OpenDay.self)
  static let openFoot = VerticalAlignment(OpenFoot.self)
}

// The lines, and over them the place the page stands at for the open ride: its day's date while the ride ends in sight under it, else the ride itself, clear of the date held over it. It can stand there whatever comes after it, and nothing scrolls further than that.
private struct OpenStand: Layout {
  static let id = "stand"

  // How much of the page is in sight, and how much of it a date takes.
  let room: CGFloat
  let date: CGFloat
  // Whether the page ends with its last line all the same.
  let ends: Bool

  private func stand(_ lines: ViewDimensions) -> CGFloat {
    guard let ride = lines[explicit: .openRide], let day = lines[explicit: .openDay] else { return lines[explicit: .openRide] ?? 0 }
    return lines[.openFoot] - day <= room ? day : max(day, ride - date)
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let lines = subviews[0].dimensions(in: ProposedViewSize(width: proposal.width, height: nil))
    return CGSize(width: lines.width, height: ends ? lines.height : max(lines.height, stand(lines) + room))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let size = ProposedViewSize(width: bounds.width, height: nil)
    subviews[0].place(at: bounds.origin, proposal: size)
    subviews[1].place(at: CGPoint(x: bounds.minX, y: bounds.minY + stand(subviews[0].dimensions(in: size))), proposal: .zero)
  }
}

// What a ride asks of the page.
struct RideActions {
  var act: (String) -> Void
  var open: (String) -> Void
  // Shows what the open ride is boarded with: its codes, or its ticket.
  var board: () -> Void
}

// Where the lines stood, with what at the top, and the ride shown then.
struct LinesPlace {
  var down: CGFloat
  var shown: String?
  var stood: String?
  var top: String?
}

// Every day's line, one under another, starting at the ride that stands open. Open and wide they stand up to the fold and keep still, and that ride stands beside them.
private struct LinesPage: View {
  let page: TripsPage
  let pose: PagePose
  let zoom: Namespace.ID
  let answers: Bool
  let bookings: SharedBookings
  let actions: RideActions
  let reload: () async -> Void
  // Where it was left, while the ride shown is still the one it was, and what to do with where it is left.
  let left: LinesPlace?
  let leaves: (LinesPlace?) -> Void
  // Where it stands: the ride at the top, which a fold keeps there.
  @State private var place = ScrollPosition(idType: String.self)
  // Independent scroll position for the lower half on a half-open Duo.
  @State private var restPlace = ScrollPosition(idType: String.self)
  // What is in sight, the ride looked at when the lines last changed, and how far down the page is.
  @State private var seen: [String] = []
  @State private var looked: String?
  @State private var down: CGFloat = 0
  // The open ride a wide page was last brought to, which stays its place whatever is opened after it.
  @State private var stood: String?
  // What was at the top where it was left, which a place gone back to does not say.
  @State private var topmost: String?
  // The ride tapped last, lit until the page answers.
  @State private var tapped: String?
  // The ride a tap opened, and how far the ride that closed over it would have it jump: held off by that, it stands where it was tapped and leaves from there.
  @State private var going: String?
  @State private var lift: CGFloat = 0
  @Environment(\.dynamicTypeSize) private var type
  @ScaledMetric private var row = SharedTray.row
  // A line of a date, which stands 24 clear of what is around it.
  @ScaledMetric(relativeTo: .title3) private var date: CGFloat = 25

  var body: some View {
    HingeStage {
      tabletopStage
    } rest: {
      tabletopRest
    } regular: {
      regularPage
    }
    // On two halves nothing is on its way: a ride is only lit, and the other half is the ride's at once.
    .transaction(value: page) { if pose.wide || pose.tabletop { $0 = .still } }
    .onAppear {
      guard let left else { return }
      (stood, topmost) = (left.stood, left.top)
      place.scrollTo(y: left.down)
    }
    // One that stands at its open ride starts there again.
    .onDisappear { leaves(stands && !pose.wide ? nil : LinesPlace(down: down, shown: page.shown?.id, stood: stood, top: top)) }
    .onChange(of: page) { tapped = nil }
    .onChange(of: page.opened, initial: true) { before, opened in
      // The first place is where it starts, not a way there.
      let first = before == opened
      guard let opened, first ? left == nil : before?.id != opened.id && !pose.wide else { return }
      // Whoever reads another one is left there when the next ride opens by itself.
      if !first, !answers, !stands, let before, !seen.contains(before.id) { return }
      stood = opened.id
      if answers, !first { return going = opened.id }
      Motion.change(moves: false) { place.scrollTo(id: OpenStand.id, anchor: .top) }
    }
    .task(id: going) {
      guard going != nil, (try? await Task.sleep(for: .milliseconds(20))) != nil else { return }
      Motion.change(moves: true) {
        (going, lift) = (nil, 0)
        place.scrollTo(id: OpenStand.id, anchor: .top)
      }
    }
    // It may stand open already, out of sight.
    .onChange(of: bookings.sought) { _, sought in
      if let sought { Motion.change(moves: true) { place.scrollTo(id: !pose.wide && sought.ride == page.opened?.id ? OpenStand.id : sought.ride, anchor: .top) } }
    }
  }

  // Above the hinge on a half-open Duo: the open ride large with its date, and its scannable codes beside it when it has any.
  @ViewBuilder
  private var tabletopStage: some View {
    if let staged = page.staged {
      GeometryReader { bounds in
        let ride = staged.ride
        let codes = ride.open?.shows == true
        let width = codes ? bounds.size.width * 2 / 3 : min(bounds.size.width, 620)
        HStack(spacing: 0) {
          ScrollView {
            VStack(alignment: .leading, spacing: 0) {
              if let date = staged.date { dated(date) }
              stretch(ride, RideStretch(ride: ride, before: staged.before, next: staged.next, last: true, staged: true), width)
            }
            .frame(width: width, alignment: .leading)
          }
          .scrollIndicators(.hidden)
          .scrollBounceBehavior(.basedOnSize)
          if codes, let open = ride.open {
            RideCodes(open: open, zoom: zoom, scan: actions.board)
              .padding(16)
              .frame(maxWidth: .infinity, maxHeight: .infinity)
          }
        }
        .frame(width: bounds.size.width, height: bounds.size.height, alignment: .topLeading)
      }
    }
  }

  // Below the hinge on a half-open Duo: the rest of the days and rides, tapping any opens it above.
  private var tabletopRest: some View {
    GeometryReader { bounds in
      let rest = page.staged.map { page.others(excluding: $0.ride.id) } ?? []
      let least: CGFloat = rest.joined().contains { $0.rides.count > 1 } ? 400 : 250
      let foot = 96 + SharedTray.over(bookings.shares.count, row: row, pose: pose)
      grid(rest, bounds.size.width, least)
        .scrollPosition($restPlace, anchor: .top)
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.always)
        .contentMargins(.bottom, foot, for: .scrollContent)
        .refreshable { await reload() }
        .overlay(alignment: .bottomTrailing) {
          if let ride = page.opened, let open = ride.open, !open.shows, !open.bare {
            BoardButton(ride: ride, open: open, away: false, zoom: zoom, board: actions.board).offset(thumb(bounds)).padding(.bottom, 12)
          }
        }
    }
  }

  private var regularPage: some View {
    GeometryReader { bounds in
      let size = bounds.size
      // Open upright no strip stands at the side, so the button under the thumb has a margin of its own.
      let width = pose.fold ?? min(size.width - (pose.open ? 84 : 0), 620)
      let foot = 96 + SharedTray.over(bookings.shares.count, row: row, pose: pose)
      HStack(spacing: 0) {
        ScrollView {
          // Wide it ends with its last day, or opening a ride there would move its end.
          OpenStand(room: size.height - foot, date: date + 24, ends: pose.wide) {
            VStack(spacing: 0) {
              days(pose.wide ? page.named : page.lines, width, holds: true, beside: pose.wide ? page.shown?.id ?? "" : nil)
            }
            .coordinateSpace(.named("lines"))
            .scrollTargetLayout()
            Color.clear.id(OpenStand.id)
          }
          .frame(width: width)
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(width: pose.wide ? width : nil)
        .scrollPosition($place, anchor: .top)
        .onScrollTargetVisibilityChange(idType: String.self) { seen = $0 }
        .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.y + $0.contentInsets.top } action: { down = $1 }
        .scrollBounceBehavior(.always)
        .refreshable { await reload() }
        if pose.wide, let ride = page.shown {
          RideBeside(ride: ride, before: page.beside(ride, -1), next: page.beside(ride, 1), zoom: zoom, actions: actions).hingeSlide(active: true)
        }
      }
      .scrollIndicators(.hidden)
      // Clear of what lies over its foot.
      .contentMargins(.bottom, foot, for: .scrollContent)
      // What lies above takes more or fewer rows at another width, so the page goes back to the open ride, or to the one at the top when that is out of sight.
      .onAppear { if left == nil { settle() } }
      .onChange(of: "\(size.width) \(width)") { settle() }
      .onChange(of: page.lines.first?.id) { if stands { settle() } }
      .onChange(of: page.lines) { looked = seen.first { $0 == page.opened?.id } ?? seen.first { !$0.contains(" ") } }
      .overlay(alignment: .bottomTrailing) {
        if let ride = pose.wide ? page.shown : page.opened, let open = ride.open, !open.bare, !(pose.wide && open.shows) {
          BoardButton(ride: ride, open: open, away: !pose.wide && !seen.isEmpty && !seen.contains(ride.id), zoom: zoom, board: actions.board)
            .offset(thumb(bounds)).padding(.bottom, 12)
        }
      }
      // A fold swaps the words a ride has here for those it has there at once.
      .transaction(value: pose.wide) { $0 = .still }
    }
  }

  // Whether it still is where the open ride brought it.
  private var stands: Bool { place.viewID(type: String.self) == OpenStand.id }

  private var top: String? { place.viewID(type: String.self) ?? topmost }

  private func settle() {
    let open = page.opened?.id
    // A date is known by its first ride.
    let top = top.flatMap { top in page.lines.contains { $0.rides.contains { top.hasPrefix($0.id) } } ? top : nil }
    if let top, open.map(seen.contains) != true { return place.scrollTo(id: top, anchor: .top) }
    // Wide it stays where it stands while that ride is on it.
    if !pose.wide || !page.lines.contains(where: { $0.rides.contains { $0.id == stood } }) { stood = open }
    place.scrollTo(id: OpenStand.id, anchor: .top)
  }

  // The days side by side, as many as fit.
  private func grid(_ days: [[TripLine]], _ width: CGFloat, _ least: CGFloat) -> some View {
    let columns = type.isAccessibilitySize ? 1 : max(1, min(Int(width / least), days.count))
    return ScrollView {
      LazyVGrid(columns: Array(repeating: GridItem(spacing: 0, alignment: .top), count: columns), spacing: 40) {
        // One day after another, not the row across.
        ForEach(days, id: \.first?.id) { day in
          VStack(spacing: 0) {
            // Only today has no date, and beside other days it says so.
            if day.first?.date == nil { dated("Today") }
            self.days(day, width / CGFloat(columns))
          }
          .accessibilityElement(children: .contain)
          .id("\(day[0].id) day")
        }
      }
      .scrollTargetLayout()
    }
  }

  // The line that says a ride's date: its own, or that of another booking of the same day.
  private static func day(of ride: String?, _ lines: [TripLine]) -> TripLine? {
    let open = lines.firstIndex { $0.rides.contains { $0.id == ride } }
    return open.flatMap { lines[...$0].last { $0.date != nil } }
  }

  private static let ground = Color(light: "#ffffff", dark: "#000000")
  // What a date is scrolled to by.
  private static func date(_ line: TripLine) -> String { "\(line.id) date" }

  private func dated(_ day: String) -> some View {
    Text(day).font(.title3.weight(.semibold)).foregroundStyle(.secondary)
      .accessibilityAddTraits(.isHeader)
      .padding(.leading, 16)
      .padding(.top, 8)
      .padding(.bottom, 16)
      .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func held(_ date: some View, _ holds: Bool) -> some View {
    date
      .visualEffect { drawn, place in
        let above = -place.frame(in: .scrollView(axis: .vertical)).minY
        return drawn.offset(y: holds ? max(0, above) : 0)
      }
      // From the gap over its day down to where it stands now, or what passed under it would show again above it.
      .background {
        if holds {
          Self.ground.visualEffect { drawn, place in
            let above = -place.frame(in: .scrollView(axis: .vertical)).minY - 40
            return drawn.scaleEffect(y: 1 + max(0, above) / place.size.height, anchor: .top)
          }
          .padding(.top, -40)
        }
      }
  }

  // Lines one under another. The gap between two goes with the later one. A date that `holds` stays at the top until the next one covers it. With a ride `beside` them they only light it.
  private func days(_ lines: [TripLine], _ width: CGFloat, holds: Bool = false, beside: String? = nil) -> some View {
    let place = beside == nil ? page.opened?.id : stood
    let day = Self.day(of: place, lines)?.id
    return ForEach(lines) { line in
      let gapAbove: CGFloat = line.id == lines.first?.id ? 0 : 40
      ForEach(Array(line.rides.enumerated()), id: \.element.id) { at, ride in
        let lifted: CGFloat = ride.id == going ? lift : 0
        // Its day's date stays with it.
        let dates: Bool = at == 0 && line.date != nil
        let above: CGFloat = at == 0 && !dates ? gapAbove : 0
        if at == 0, let date = line.date {
          held(dated(date), holds)
            .alignmentGuide(line.id == day ? .openDay : .top) { $0[.top] }
            .padding(.top, gapAbove + lifted)
            .zIndex(1)
            .id(Self.date(line))
        }
        let drawn = RideStretch(
          ride: ride, before: at == 0 ? nil : line.rides[at - 1], next: at + 1 < line.rides.count ? line.rides[at + 1] : nil,
          last: at == line.rides.count - 1, beside: beside, pressed: ride.id == tapped)
        stretch(ride, drawn, width)
        // Rows that go or come above the ride looked at leave it where it was.
        .onGeometryChange(for: CGRect.self) { holds ? $0.frame(in: .named("lines")) : .zero } action: {
          guard $0.width == $1.width else { return }
          if let going {
            if ride.id == going, lift == 0 { lift = max(0, $0.minY - $1.minY) }
          } else if ride.id == looked, !stands, $0.minY != $1.minY {
            self.place.scrollTo(y: down + $1.minY - $0.minY)
          }
        }
        .alignmentGuide(ride.id == place ? .openRide : .top) { $0[.top] }
        .alignmentGuide(ride.id == place ? .openFoot : .bottom) { $0[.bottom] }
        .padding(.top, dates ? 0 : lifted)
        .overlay(alignment: .top) { if at > 0 { between(lifted) } }
        .padding(.top, above)
        .id(ride.id)
      }
    }
  }

  // The line stays whole over a ride held off.
  private func between(_ height: CGFloat) -> some View {
    Track.solid(Ink.track).line.frame(height: height).padding(.leading, Rail.x - Rail.thick / 2).frame(maxWidth: .infinity, alignment: .leading)
  }

  // From the page's foot at its trailing side to the button's place under the thumb: onto the strip where there is one, on either side, else clear of the edge.
  private func thumb(_ bounds: GeometryProxy) -> CGSize {
    guard let strip = pose.strip else { return CGSize(width: -16, height: 0) }
    let insets = bounds.safeAreaInsets
    let center = strip - 36
    return CGSize(
      width: insets.leading > insets.trailing ? BoardButton.size / 2 - 36 - bounds.size.width : BoardButton.size / 2 + insets.trailing - center,
      height: insets.bottom / 2)
  }

  private func stretch(_ ride: LineRide, _ drawn: RideStretch, _ width: CGFloat) -> some View {
    Button {
      if ride.open == nil {
        tapped = ride.id
        actions.open(ride.id)
      } else {
        actions.board()
      }
    } label: { drawn }
      .buttonStyle(RidePress(drawn: drawn))
      .contextMenu {
        // Held, it is the ride itself that lifts: another drawing of it would fade across it.
        if let open = ride.open { RideMenu(open: open, act: actions.act) }
      }
      .accessibilityLabel(ride.label)
      .accessibilityAddTraits(ride.open == nil ? [] : .isHeader)
      .accessibilityRemoveTraits(ride.open.map { $0.opens == nil && $0.codes.isEmpty } == true ? .isButton : [])
      .accessibilityActions { if let open = ride.open { RideMenu(open: open, act: actions.act) } }
  }
}

// The ride lit on the line, and what it is boarded with.
private struct RideBeside: View {
  let ride: LineRide
  // The rides it changes from and to.
  let before: LineRide?
  let next: LineRide?
  let zoom: Namespace.ID
  let actions: RideActions

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 24) {
        VStack(alignment: .leading, spacing: 6) {
          if let step = ride.step { StepBlock(ride: ride, step: step, before: before, next: next) }
          if !ride.aboard {
            RideName(ride: ride, size: 24).padding(.top, 12)
            RideFacts(facts: ride.facts)
          }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ride.label)
        .contentShape(.rect)
        .contextMenu { if let open = ride.open { RideMenu(open: open, act: actions.act) } }
        if let open = ride.open, open.shows { RideCodes(open: open, across: 2, zoom: zoom, scan: actions.board) }
      }
      .padding(.leading, 24)
      .padding(.trailing, Rail.edge)
      .padding(.top, 8)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .scrollBounceBehavior(.basedOnSize)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

// What the open ride is boarded with, under the thumb wherever the page stands.
private struct BoardButton: View {
  static let size: CGFloat = 64

  let ride: LineRide
  let open: LineRide.Open
  // Out of sight, where its number says whose this is.
  let away: Bool
  let zoom: Namespace.ID
  let board: () -> Void

  var body: some View {
    Button(action: board) {
      VStack(spacing: 2) {
        Image(systemName: open.opens == nil ? "qrcode" : "ticket").font(.figure(22))
        let words = away ? ride.number : open.opens == nil ? "Code" : "Ticket"
        Text(words).font(.figure(11)).lineLimit(1).minimumScaleFactor(0.6)
          .frame(maxWidth: BoardButton.size - 12)
          .id(words).transition(.opacity)
      }
      .animation(Motion.swap, value: away)
      .opacity(open.reading ? 0 : 1)
      .overlay { if open.reading { ProgressView() } }
      .accessibilityHidden(true)
      .frame(width: BoardButton.size, height: BoardButton.size)
      .contentShape(.circle)
    }
    .buttonStyle(.plain)
    .disabled(open.reading)
    .glassEffect(.regular.interactive(), in: .circle)
    .accessibilityLabel("\(open.reading ? "Reading ticket" : open.opens?.label ?? "Code"), \(ride.number)")
    .accessibilityShowsLargeContentViewer()
    .matchedTransitionSource(id: "codes", in: zoom)
  }
}

// The codes of the open ride, each on its own white.
private struct RideCodes: View {
  let open: LineRide.Open
  // How two of them stand; more always stand two in a row.
  var across = 1
  let zoom: Namespace.ID
  let scan: () -> Void

  var body: some View {
    let codes = open.reading ? [nil] : open.codes.map(Optional.some)
    Button(action: scan) {
      if codes.count > 2 || codes.count == 2 && across == 2 {
        LazyVGrid(columns: [GridItem(spacing: 12), GridItem()], spacing: 12) { ForEach(codes, id: \.self) { RideCode(code: $0) } }
      } else {
        VStack(spacing: 12) { ForEach(codes, id: \.self) { RideCode(code: $0) } }
      }
    }
    .buttonStyle(.plain)
    // Not disabled, which would grey its white.
    .allowsHitTesting(!open.reading)
    .frame(maxWidth: 400)
    .matchedTransitionSource(id: "codes", in: zoom)
    .accessibilityLabel(open.reading ? "Reading ticket" : open.codes.count > 1 ? "Codes" : "Code")
  }
}

// A code on its own white, so a scanner reads it in the dark as in the light.
private struct RideCode: View {
  let code: String?

  var body: some View {
    Color.white.overlay {
      if let image = code.flatMap(CodePictures.picture) {
        Image(uiImage: image).interpolation(.none).resizable().scaledToFit().padding(10)
      } else {
        ProgressView().tint(.gray)
      }
    }
    .aspectRatio(1, contentMode: .fit)
    .clipShape(.tile)
  }
}

// The bookings shared from other apps, over the foot of the page wherever it stands: each keeps its row from its way in to the ride it became.
private struct SharedTray: View {
  static let row: CGFloat = 64

  let bookings: SharedBookings
  let pose: PagePose
  let open: (String) -> Void
  @State private var place = ScrollPosition(edge: .top)
  @ScaledMetric private var row = SharedTray.row
  @Environment(\.openURL) private var openURL

  // How much more of the page's foot it covers than the button beside it.
  static func over(_ shares: Int, row: CGFloat, pose: PagePose) -> CGFloat { max(0, CGFloat(min(shares, most(pose))) * row - BoardButton.size) }

  // Folded, the open ride needs the room.
  private static func most(_ pose: PagePose) -> Int { pose.open ? 3 : 2 }

  var body: some View {
    let shares = bookings.shares
    if !shares.isEmpty {
      ScrollView {
        VStack(spacing: 0) {
          ForEach(shares) { share in
            line(share).frame(minHeight: row)
              .overlay(alignment: .top) { if share.id != shares.first?.id { Divider().padding(.leading, 56) } }
          }
        }
        .scrollTargetLayout()
      }
      .scrollPosition($place)
      .onChange(of: shares.first?.id) { place.scrollTo(edge: .top) }
      // Never stands on half a row.
      .scrollTargetBehavior(.viewAligned)
      .scrollBounceBehavior(.basedOnSize)
      .scrollIndicatorsFlash(trigger: shares.count)
      .frame(maxWidth: 420, maxHeight: row * CGFloat(min(shares.count, Self.most(pose))))
      // The line runs behind it, as bright as its words.
      .glassEffect(.regular.tint(Color(uiColor: .secondarySystemBackground).opacity(0.6)), in: .opened)
      .clipShape(.opened)
      .transition(.opacity)
    }
  }

  @ViewBuilder
  private func line(_ share: SharedBookings.Share) -> some View {
    switch share.state {
    case .landed(let rides):
      if let ride = rides.first {
        Button {
          open(ride.id)
          Task { await bookings.lead(to: ride, of: share) }
        } label: {
          words(Self.rides[ride.mode] ?? "tram.fill", ride.title, rides.count == 1 ? ride.place : "\(ride.place) +\(rides.count - 1)") {
            arrived
          }
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityHint("Shows it on the line")
        .onScrollVisibilityChange { if $0 { bookings.seen.insert(share.id) } }
      }
    case .sending, .waiting, .refused:
      words(Self.kinds[share.kind], share.name, share.cause ?? "Adding…", tone: share.refused ? .broken : .secondary) {
        if share.cause == nil {
          ProgressView().frame(width: 44, height: 44).transition(.identity)
        } else {
          if share.refused {
            // Where the booking's email is, to share from there.
            next("Mail") { if let mail = URL(string: "message://") { openURL(mail) } }
          } else {
            next("Retry") { Task { await bookings.retry(share) } }
          }
          Button("Discard", systemImage: "xmark") { Task { await bookings.drop(share) } }
            .labelStyle(.iconOnly).font(.body.weight(.semibold)).buttonStyle(.plain)
            .frame(width: 44, height: 44)
            .contentShape(.rect)
            .transition(.identity)
        }
      }
    }
  }

  // The same places in every state, so only the words and the end change.
  private func words(_ symbol: String?, _ name: String, _ said: String, tone: Color = .secondary, @ViewBuilder end: () -> some View) -> some View {
    HStack(spacing: 0) {
      Image(systemName: symbol ?? "photo").font(.body.weight(.medium)).foregroundStyle(tone).frame(width: 28).padding(.leading, 16).padding(.trailing, 12)
        .contentTransition(.symbolEffect(.replace))
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 0) {
        Text(name).font(.subheadline.weight(.semibold)).lineLimit(1).truncationMode(.middle)
        Text(said).font(.footnote).foregroundStyle(Color(uiColor: .secondaryLabel)).lineLimit(2).minimumScaleFactor(0.8)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      end()
    }
    .padding(.trailing, 8)
  }

  private var arrived: some View {
    Image(systemName: "checkmark.circle.fill").font(.title2).foregroundStyle(Color.healthy).frame(width: 44, height: 44)
  }

  private func next(_ word: String, act: @escaping () -> Void) -> some View {
    Button(word, action: act).font(.footnote.weight(.semibold)).buttonStyle(.bordered).buttonBorderShape(.capsule).tint(.primary)
      .fixedSize()
      .transition(.identity)
  }

  private static let kinds = ["pdf": "doc.text", "pkpass": "wallet.pass", "txt": "text.alignleft"]
  private static let rides = ["bus": "bus.fill", "flight": "airplane", "train": "tram.fill"]
}

// A ride's codes over the whole screen, one at a time so no scanner reads two, at full brightness.
private struct BrightCodes: View {
  let codes: [String]
  let number: String
  let place: String?
  @Environment(\.dismiss) private var dismiss
  @State private var previous: CGFloat?
  @State private var selected = 0
  // The system keeps the current dot white, also on this white page, and SwiftUI has no tint for it; the app has no other page control.
  private static let dots: Void = {
    UIPageControl.appearance().currentPageIndicatorTintColor = .black
    UIPageControl.appearance().pageIndicatorTintColor = .gray
  }()

  var body: some View {
    let _ = Self.dots
    NavigationStack {
      HingeStage {
        codePager(labels: false)
      } rest: {
        VStack(spacing: 6) {
          Text(number).font(.title.bold())
          if let place { Text(place).font(.title2.weight(.semibold)) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
      } regular: {
        codePager(labels: true)
      }
      .foregroundStyle(.black)
      .background(.white)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Close", systemImage: "xmark") { dismiss() } }
      }
    }
    .environment(\.colorScheme, .light)
    .tint(.black)
    .onAppear { brighten(UIApplication.shared.applicationState == .active) }
    .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in brighten(true) }
    .onReceive(NotificationCenter.default.publisher(for: UIApplication.willResignActiveNotification)) { _ in brighten(false) }
    .onDisappear { brighten(false) }
  }

  private func codePager(labels: Bool) -> some View {
    TabView(selection: $selected) {
      ForEach(Array(codes.enumerated()), id: \.element) { at, code in
        VStack(spacing: 20) {
          if let image = CodePictures.picture(code) {
            Image(uiImage: image).interpolation(.none).resizable().scaledToFit()
              .accessibilityLabel(codes.count == 1 ? "Code" : "Code \(at + 1) of \(codes.count)")
          }
          if labels {
            VStack(spacing: 4) {
              Text(number).font(.title.bold())
              if let place { Text(place).font(.title2.weight(.semibold)) }
            }
          }
        }
        .padding(24)
        .padding(.bottom, codes.count > 1 ? 24 : 0)
        .frame(maxWidth: 520)
        .tag(at)
      }
    }
    .tabViewStyle(.page(indexDisplayMode: codes.count > 1 ? .always : .never))
    .indexViewStyle(.page(backgroundDisplayMode: .always))
  }

  private func brighten(_ active: Bool) {
    guard let screen = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.screen }).first else { return }
    if active, previous == nil {
      previous = screen.brightness
      screen.brightness = 1
    } else if !active, let previous {
      screen.brightness = previous
      self.previous = nil
    }
  }
}

// The ticket as it was sent, with its pinch and pages, and the share sheet to send it on.
private struct TicketSheet: View {
  let ticket: TripsPage.Ticket
  let close: () -> Void
  @Environment(\.horizontalSizeClass) private var width

  var body: some View {
    NavigationStack {
      GeometryReader { room in
        let top = Crease.horizontal(in: room, open: width == .regular)?.top
        Group {
          if let url = ticket.uri.flatMap(URL.init), url.isFileURL {
            TicketPages(url: url, label: ticket.label).id(url)
              .toolbar { ToolbarItem(placement: .topBarTrailing) { ShareLink(item: url) } }
          } else if let error = ticket.error {
            ContentUnavailableView("Couldn’t open ticket", systemImage: "doc", description: Text(error))
          } else {
            ProgressView(ticket.label)
          }
        }
        .frame(width: room.size.width, height: top ?? room.size.height)
      }
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close", systemImage: "xmark", action: close) } }
    }
  }
}
