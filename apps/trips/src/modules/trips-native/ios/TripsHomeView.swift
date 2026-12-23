import DeslopComponents
import ExpoModulesCore
import SwiftUI
import Synchronization

// Everything the page shows, decoded from the one value the screen sends.
struct TripsPage: Decodable, Equatable {
  struct Problem: Decodable, Equatable {
    var cause: String
    var retry: Bool
    var title: String
  }

  struct Share: Decodable, Equatable, Identifiable {
    var cause: String
    var id: String
    var retry: Bool
    var title: String
  }

  struct Ticket: Decodable, Equatable {
    var error: String?
    var id: String
    var label: String
    var uri: String?
  }

  var account: SidebarAccount
  // Every trip in the order it is travelled.
  var line: [Stop]
  var notice: String?
  // Whether the Live Activity asked for the trip and its ticket.
  var linked: Bool
  // The trip a link or a tap opened, none while the next one is on show by itself.
  var opened: String?
  var problem: Problem?
  var reading: String?
  var selected: String?
  var shares: [Share]
  var ticket: Ticket?
  var undo: UndoOffer?

  func trains(_ trip: String?) -> [String] { line.first { $0.id == trip }?.trip?.rides.map(\.id) ?? [] }

  func ride(_ id: String) -> Stop.Ride? {
    line.lazy.compactMap { $0.trip?.rides.first { $0.id == id } }.first
  }
}

final class TripsHomeProps: ExpoSwiftUI.ViewProps {
  @Field var page = ""
  // The app's inks as `#rrggbb`, from its tokens.
  @Field var accent = ""
  @Field var warning = ""
  @Field var error = ""
  // Each completed write as one haptic: the count grows by one per write, the feedback says how the last one ended.
  @Field var writeCount = 0
  @Field var writeFeedback = "success"
  var onAct = EventDispatcher()
  var onOpenTrip = EventDispatcher()
  var onFoldTrip = EventDispatcher()
  var onCloseTicket = EventDispatcher()
  var onReload = EventDispatcher()
  var onSettleShare = EventDispatcher()
  var onSignOut = EventDispatcher()
  var onUndo = EventDispatcher()
}

// A ride's codes opened over the whole screen, on the one that was tapped.
private struct OpenCode: Identifiable {
  let ride: String
  let index: Int
  var id: String { "\(ride):\(index)" }
}

// What leads the line to the trip on show: its date in the sidebar, or a link. Another trip is there at once, as a tab's page is, so a thumb sliding along the dates never outruns the line; the one on show glides back to its top.
private struct Lead: Equatable {
  let count: Int
  let glides: Bool

  func next(glides: Bool) -> Lead { Lead(count: count + 1, glides: glides) }
}

struct TripsHomeView: ExpoSwiftUI.View {
  @ObservedObject var props: TripsHomeProps
  // The last page that decoded, so a value cut short never blanks the line.
  @State private var page: TripsPage?
  // The trips taps on the line are opening, in turn, each of which stays where it was tapped.
  @State private var tapped: [String] = []
  @State private var lead = Lead(count: 0, glides: false)
  // The closed trip a tap just opened, whose first ride comes into view.
  @State private var reveals: String?
  // The ride whose ticket was asked for beside the line; the one the trip is at until then.
  @State private var ridden: String?
  @State private var code: OpenCode?
  // What the line has in view, and today, for its dates in the sidebar.
  @State private var reading = RailReading()
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Namespace private var zoom

  init(props: TripsHomeProps) {
    self.props = props
  }

  private var inks: AppInks {
    AppInks(
      accent: Color(token: props.accent) ?? .primary, error: Color(token: props.error) ?? .red,
      warning: Color(token: props.warning) ?? .orange)
  }

  var body: some View {
    SidebarPage(
      account: page?.account, items: page?.line.map(\.item) ?? [], selected: page?.selected, inks: inks,
      open: jump, signOut: { props.onSignOut([:]) }, undo: page?.undo, bringBack: { props.onUndo(["attempt": $0]) },
      reading: reading, content: content)
    .onChange(of: props.page, initial: true) { _, value in
      guard let next = try? JSONDecoder().decode(TripsPage.self, from: Data(value.utf8)) else { return }
      // Another trip opened from anywhere but the line; one that only lost a train is still the same.
      let moved = next.opened != page?.opened
      let answered = tapped.firstIndex { $0 == next.opened }
      let led = next.linked && page?.linked != true
        || moved && next.opened != nil && answered == nil
          && Set(next.trains(next.opened)).isDisjoint(with: page?.trains(page?.opened) ?? [])
      let shown = page?.selected
      let opens = moved && answered != nil && page?.trains(next.opened).isEmpty == true
      withAnimation(reduceMotion || page == nil || led ? nil : .smooth(duration: 0.3)) { page = next }
      reading.pinned = next.line.first(where: \.today)?.id
      if led { lead = lead.next(glides: false) }
      reveals = opens ? next.opened : nil
      // One answer can stand for the taps before it; any other trip is newer than them all, and a trip that folds answers none.
      if moved, next.opened != nil { tapped.removeFirst(answered.map { $0 + 1 } ?? tapped.count) }
      // A trip left and opened again shows the ticket it is at, not the one last asked for.
      if let ridden, !next.trains(next.selected).contains(ridden), next.selected != shown { self.ridden = nil }
      if let code, next.ride(code.ride)?.codes.indices.contains(code.index) != true { self.code = nil }
    }
    .sensoryFeedback(trigger: props.writeCount) { _, _ in props.writeFeedback == "error" ? .error : .success }
    .fullScreenCover(item: $code) { open in
      if let ride = page?.ride(open.ride) {
        BrightCodes(codes: ride.codes, index: open.index).navigationTransition(.zoom(sourceID: open.id, in: zoom))
      }
    }
    .fullScreenCover(isPresented: Binding(get: { page?.ticket != nil }, set: { if !$0 { props.onCloseTicket([:]) } })) {
      if let ticket = page?.ticket { TicketSheet(ticket: ticket) { props.onCloseTicket([:]) }.tint(.primary) }
    }
  }

  // MARK: The page

  @ViewBuilder
  private func content(_ pose: PagePose) -> some View {
    if let page, !page.line.isEmpty {
      LinePage(
        page: page, pose: pose, lead: lead, reveals: reveals, ridden: ridden, inks: inks, reading: reading, zoom: zoom,
        actions: actions, settle: settle, reload: reload)
    } else if let page, let problem = page.problem {
      ScrollView { ToldCards(page: page, inks: inks, settle: settle).padding(.horizontal, 16) }
        .refreshable { await reload() }
        .overlay {
          ContentUnavailableView {
            Label(problem.title, systemImage: problem.retry ? "wifi.exclamationmark" : "tram.fill")
          } description: {
            Text(problem.cause)
          } actions: {
            if problem.retry { Button("Retry") { props.onReload([:]) }.buttonStyle(.glass) }
          }
        }
    } else {
      StopView(stop: Self.waiting, shown: true, ticketed: pose.open, inks: inks, zoom: zoom, actions: actions)
        .padding(.leading, LinePage.margin)
        .padding(.trailing, 11)
        .padding(.top, 16)
        .ignoresSafeArea(.container, edges: pose.open && !pose.wide ? [] : .top)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .redacted(reason: .placeholder)
        .allowsHitTesting(false)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading trips")
    }
  }

  // MARK: What the page asks of the screen

  private var actions: LineActions {
    LineActions(
      act: { props.onAct(["id": $0]) },
      code: { code = OpenCode(ride: $0.id, index: $1) },
      open: { stop in
        tapped.append(stop.id)
        open(stop.id, alone: false)
      },
      fold: { props.onFoldTrip(["id": $0.id]) },
      show: { stop, ride in
        withAnimation(reduceMotion ? nil : .smooth(duration: 0.3)) { ridden = ride.id }
        guard stop.id != page?.selected else { return }
        tapped.append(stop.id)
        open(stop.id, alone: false)
      })
  }

  // A date of the sidebar leads the line to its trip, which opens alone; the one on show leads back to its top, as a tab's does.
  private func jump(_ trip: String) {
    if trip == page?.selected { return lead = lead.next(glides: true) }
    tapped = []
    open(trip, alone: true)
  }

  private func open(_ trip: String, alone: Bool) { props.onOpenTrip(["id": trip, "alone": alone]) }

  private func settle(_ share: TripsPage.Share, retry: Bool) { props.onSettleShare(["id": share.id, "retry": retry]) }

  // The board streams its own changes, so a pull only asks again and lets the spinner be seen to land.
  private func reload() async {
    props.onReload([:])
    try? await Task.sleep(for: .milliseconds(600))
  }

  // The shape of a trip while the first one loads.
  private static let waiting: Stop = {
    let time = Stop.Clock(tone: nil, value: "00:00")
    let ride = Stop.Ride(
      actions: [], arrives: time, booking: nil, cells: [], change: nil, coach: "0", codes: [], departs: time, duration: "0 h 00", facts: "",
      failed: nil, from: "Departure", id: "", label: "", number: "FR 0000", opens: nil, past: false,
      post: .init(label: "Platform", seenAt: nil, tone: nil, value: "0"), reading: false, seat: "00", symbol: "tram.fill", to: "Arrival")
    return Stop(
      alert: nil, date: "", id: "", label: "", past: false, symbol: "", time: "", title: "", today: false,
      trip: .init(at: "", lead: .init(label: "Leaves in", tone: nil, value: "00 min"), rides: [ride]))
  }()
}

// The line, and beside it on an open iPhone the ticket of the ride it is at. It starts at the next trip, with the past ones above it.
private struct LinePage: View {
  static let margin: CGFloat = 23

  let page: TripsPage
  let pose: PagePose
  let lead: Lead
  let reveals: String?
  let ridden: String?
  let inks: AppInks
  let reading: RailReading
  let zoom: Namespace.ID
  let actions: LineActions
  let settle: (TripsPage.Share, Bool) -> Void
  let reload: () async -> Void
  @State private var place: ScrollPosition
  @State private var tops = LineTops()
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  init(
    page: TripsPage, pose: PagePose, lead: Lead, reveals: String?, ridden: String?, inks: AppInks, reading: RailReading, zoom: Namespace.ID,
    actions: LineActions, settle: @escaping (TripsPage.Share, Bool) -> Void, reload: @escaping () async -> Void
  ) {
    self.page = page
    self.pose = pose
    self.lead = lead
    self.reveals = reveals
    self.ridden = ridden
    self.inks = inks
    self.reading = reading
    self.zoom = zoom
    self.actions = actions
    self.settle = settle
    self.reload = reload
    _place = State(initialValue: page.selected.map { ScrollPosition(id: $0, anchor: .top) } ?? ScrollPosition(edge: .top))
  }

  // Open in portrait the bar lies along the top; anywhere else the line starts at the screen's edge.
  private var tall: Bool { pose.open && !pose.wide }
  private var top: CGFloat { tall ? 8 : 16 }

  private var shown: Stop? { page.line.first { $0.id == page.selected } }

  var body: some View {
    GeometryReader { bounds in
      HStack(alignment: .top, spacing: 0) {
        line(bounds.size.height + (tall ? 0 : bounds.safeAreaInsets.top)).ignoresSafeArea(.container, edges: tall ? [] : .top)
        if pose.open {
          ticket.frame(width: min(348, (bounds.size.width - Self.margin) * 0.43)).padding(.trailing, pose.wide ? 8 : 16)
        }
      }
    }
  }

  private func line(_ height: CGFloat) -> some View {
    ScrollViewReader { reader in
      ScrollView {
        LineStack(room: height - top - pose.foot, lead: page.line.firstIndex { $0.trip?.lead != nil } ?? 0, tops: tops) { stops }
          .scrollTargetLayout()
        .padding(.leading, Self.margin)
        .padding(.trailing, pose.wide ? 40 : pose.open ? 20 : 11)
      }
      .holdsSwipes()
      .scrollPosition($place, anchor: .top)
      .contentMargins(.top, top, for: .scrollContent)
      .contentMargins(.bottom, pose.foot, for: .scrollContent)
      .scrollIndicators(.hidden)
      .refreshable { await reload() }
      // The days of the trips in view, which the sidebar's follow.
      .onScrollGeometryChange(for: LineTops.Seen?.self) { [tops, top] seen in
        let from = seen.contentOffset.y + seen.contentInsets.top - top
        return tops.seen(from: from, to: from + height)
      } action: { _, seen in
        guard let seen, page.line.indices.contains(seen.last) else { return }
        reading.see(first: page.line[seen.first].id, last: page.line[seen.last].id, height: height)
      }
      .onScrollPhaseChange { reading.turn($1) }
      // The next trip stands at the top from the first frame.
      .onAppear { if let trip = page.selected { place.scrollTo(id: trip, anchor: .top) } }
      .onChange(of: lead) {
        if let trip = page.selected {
          reading.lead(within: false, glides: lead.glides && !reduceMotion)
          withAnimation(reduceMotion || !lead.glides ? nil : .smooth(duration: 0.3)) { reader.scrollTo(trip, anchor: .top) }
        }
      }
      .onChange(of: reveals) { _, trip in
        // Only as far as it needs: a ride in view moves nothing.
        if let trip {
          reading.lead(within: true, glides: !reduceMotion)
          withAnimation(reduceMotion ? nil : .smooth(duration: 0.3)) { reader.scrollTo(FirstRide(trip: trip)) }
        }
      }
    }
  }

  private var stops: some View {
    ForEach(page.line) { stop in
      VStack(alignment: .leading, spacing: 0) {
        if stop.trip?.lead != nil { ToldCards(page: page, inks: inks, settle: settle) }
        StopView(
          stop: stop, notice: stop.trip?.lead == nil ? nil : page.notice, shown: stop.id == page.selected, ticketed: pose.open, inks: inks, zoom: zoom, actions: actions
        ).equatable()
      }
      .id(stop.id)
    }
  }

  @ViewBuilder
  private var ticket: some View {
    if let trip = shown?.trip, let ride = trip.rides.first(where: { $0.id == ridden }) ?? trip.rides.first(where: { $0.id == trip.at }) {
      ScrollView {
        VStack(spacing: 14) {
          TicketCard(ride: ride, zoom: zoom, actions: actions).id(ride.id).transition(.opacity)
          if let stop = shown, let place = trip.rides.firstIndex(of: ride), trip.rides.indices.contains(place + 1) {
            let after = trip.rides[place + 1]
            Button {
              actions.show(stop, after)
            } label: {
              HStack(alignment: .firstTextBaseline) {
                Text("Next: " + [after.number, after.stand].compactMap(\.self).joined(separator: ", "))
                Spacer(minLength: 8)
                if after.failed == nil {
                  Text(after.departs.value).monospacedDigit().foregroundStyle(inks.style(after.departs.tone, else: .secondary))
                }
              }
              .foregroundStyle(.secondary)
              .padding(.horizontal, 4)
              .contentShape(.rect)
            }
            .buttonStyle(.plain)
          }
        }
      }
      .scrollBounceBehavior(.basedOnSize)
      .scrollIndicators(.hidden)
      .contentMargins(.top, 8, for: .scrollContent)
      .contentMargins(.bottom, pose.foot, for: .scrollContent)
    }
  }
}

// Names the first ride of a trip on the line, so a trip opened at the screen's edge can come into view.
struct FirstRide: Hashable {
  let trip: String
}

// Where each trip starts down the line, and where the last one ends, as they were last laid out: a scroll asks it on every frame, whatever the length of the line.
private final class LineTops: Sendable {
  struct Seen: Equatable {
    let first: Int
    let last: Int
  }

  private let edges = Mutex<[CGFloat]>([])

  func place(_ heights: [CGFloat]) {
    let placed = heights.reduce(into: [CGFloat(0)]) { $0.append($0[$0.count - 1] + $1) }
    edges.withLock { $0 = placed }
  }

  // The first and the last trip in view, each once half a row of it shows.
  func seen(from top: CGFloat, to foot: CGFloat) -> Seen? {
    edges.withLock { edges in
      let trips = edges.indices.dropLast()
      func half(_ trip: Int) -> CGFloat { min(20, (edges[trip + 1] - edges[trip]) / 2) }
      guard let first = trips.first(where: { edges[$0 + 1] - half($0) > top }),
        let last = trips.last(where: { edges[$0] + half($0) < foot }), first <= last
      else { return nil }
      return Seen(first: first, last: last)
    }
  }
}

// The trips under each other, with room enough after the next one for it to stand at the top, however little follows it.
private struct LineStack: Layout {
  let room: CGFloat
  let lead: Int
  let tops: LineTops

  private func heights(_ width: CGFloat?, _ subviews: Subviews) -> [CGFloat] {
    subviews.map { $0.sizeThatFits(ProposedViewSize(width: width, height: nil)).height }
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let heights = heights(proposal.width, subviews)
    let above = heights.prefix(lead).reduce(0, +)
    return CGSize(width: proposal.width ?? 0, height: max(heights.reduce(0, +), above + room))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let heights = heights(bounds.width, subviews)
    tops.place(heights)
    var y = bounds.minY
    for (subview, height) in zip(subviews, heights) {
      subview.place(at: CGPoint(x: bounds.minX, y: y), proposal: ProposedViewSize(width: bounds.width, height: nil))
      y += height
    }
  }
}

// Bookings shared from other apps: how many are being read, then each that did not simply land, with why and its way out.
private struct ToldCards: View {
  let page: TripsPage
  let inks: AppInks
  let settle: (TripsPage.Share, Bool) -> Void

  var body: some View {
    if page.reading != nil || !page.shares.isEmpty {
      VStack(alignment: .leading, spacing: 12) {
        if let reading = page.reading {
          HStack(spacing: 10) {
            ProgressView()
            Text(reading).font(.subheadline.weight(.medium)).contentTransition(.numericText())
          }
          .accessibilityElement(children: .combine)
        }
        ForEach(page.shares) { share in
          HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill").symbolRenderingMode(.hierarchical)
              .foregroundStyle(inks.style(share.retry ? "error" : "warning"))
              .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
              Text(share.title).font(.headline)
              Text(share.cause).font(.subheadline).foregroundStyle(.secondary)
              HStack {
                if share.retry {
                  Button("Send Again") { settle(share, true) }.buttonStyle(.borderedProminent).foregroundStyle(.background)
                }
                Button(share.retry ? "Discard" : "Dismiss") { settle(share, false) }.buttonStyle(.bordered)
              }
              .padding(.top, 8)
            }
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(16)
      .background(Color(uiColor: .secondarySystemBackground), in: .rect(cornerRadius: 22))
      .padding(.bottom, 16)
    }
  }
}

// A ride's codes one at a time over the whole screen, at full brightness for the scanner; a swipe goes to the next.
private struct BrightCodes: View {
  let codes: [Stop.Code]
  @State var index: Int
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var phase
  @State private var previous: CGFloat?

  var body: some View {
    NavigationStack {
      VStack(spacing: 20) {
        TabView(selection: $index) {
          ForEach(codes.indices, id: \.self) { place in
            if let image = CodePictures.picture(codes[place].src) {
              Image(uiImage: image).interpolation(.none).resizable().scaledToFit()
                .accessibilityLabel(codes[place].spoken)
                .tag(place)
            }
          }
        }
        .tabViewStyle(.page(indexDisplayMode: .never))
        if codes.indices.contains(index), let seat = codes[index].seat { Text(seat).font(.title.bold()) }
      }
      .padding(24)
      .frame(maxWidth: 520)
      .foregroundStyle(.black)
      .frame(maxWidth: .infinity)
      .background(.white)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Close", systemImage: "xmark") { dismiss() } }
      }
    }
    .environment(\.colorScheme, .light)
    .tint(.black)
    .onChange(of: phase, initial: true) { _, value in brighten(value == .active) }
    .onDisappear { brighten(false) }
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

  var body: some View {
    NavigationStack {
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
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close", systemImage: "xmark", action: close) } }
    }
  }
}
