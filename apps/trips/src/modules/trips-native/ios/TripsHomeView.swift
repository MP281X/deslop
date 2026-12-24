import DeslopComponents
import ExpoModulesCore
import SwiftUI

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
  var notice: String?
  var problem: Problem?
  var reading: String?
  // Every ride in the order it is travelled, one of them open.
  var rides: [Ride]
  var shares: [Share]
  var ticket: Ticket?

  var opened: Int? { rides.firstIndex { $0.open != nil } }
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
  var onOpenRide = EventDispatcher()
  var onCloseTicket = EventDispatcher()
  var onReload = EventDispatcher()
  var onSettleShare = EventDispatcher()
  var onSignOut = EventDispatcher()
}

// A code opened over the whole screen, and the seat it is for.
private struct OpenCode: Identifiable {
  let id: String
  let ride: String
  let seat: String?
}

struct TripsHomeView: ExpoSwiftUI.View {
  @ObservedObject var props: TripsHomeProps
  // The last page that decoded, so a value cut short never blanks the rides.
  @State private var page: TripsPage?
  // The ride that opened last and the one before it, whose tiles grow and shrink where they are; any other that changes place dissolves, so none slides over another.
  @State private var steady: [String] = []
  @State private var code: OpenCode?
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
    SidebarPage(account: page?.account, accent: inks.accent, signOut: { props.onSignOut([:]) }, content: content)
    .onChange(of: props.page, initial: true) { _, value in
      guard let next = try? JSONDecoder().decode(TripsPage.self, from: Data(value.utf8)) else { return }
      withAnimation(page == nil ? nil : reduceMotion ? .easeOut(duration: 0.2) : .spring(duration: 0.45, bounce: 0.1)) {
        steady = opening(to: next.opened.map { next.rides[$0].id })
        page = next
      }
      if let code, !next.rides.contains(where: { $0.id == code.ride && $0.open?.codes.contains(code.id) == true }) { self.code = nil }
    }
    .sensoryFeedback(trigger: props.writeCount) { _, _ in props.writeFeedback == "error" ? .error : .success }
    .fullScreenCover(item: $code) { open in
      BrightCode(code: open.id, seat: open.seat).navigationTransition(.zoom(sourceID: open.id, in: zoom))
    }
    .fullScreenCover(isPresented: Binding(get: { page?.ticket != nil }, set: { if !$0 { props.onCloseTicket([:]) } })) {
      if let ticket = page?.ticket { TicketSheet(ticket: ticket) { props.onCloseTicket([:]) }.tint(.primary) }
    }
  }

  // MARK: The page

  @ViewBuilder
  private func content(_ pose: PagePose) -> some View {
    Group {
      if let page, let opened = page.opened {
        RidesPage(
          page: page, opened: opened, pose: pose, steady: steady, inks: inks, zoom: zoom, actions: actions, settle: settle, reload: reload)
      } else if let page, let problem = page.problem {
        // As wide as the page even without a card, or the scroll view shrinks to nothing and squeezes the words over it.
        ScrollView { ToldCards(page: page, inks: inks, settle: settle).padding(.horizontal, 16).frame(maxWidth: .infinity) }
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
        RidesBones(pose: pose)
      }
    }
    .background(Color(uiColor: .systemGroupedBackground))
  }

  // MARK: What the page asks of the screen

  private var actions: RideActions {
    RideActions(
      act: { props.onAct(["id": $0]) },
      code: { code in
        if let ride = page?.rides.first(where: { $0.open != nil }) { self.code = OpenCode(id: code, ride: ride.id, seat: ride.open?.seat) }
      },
      open: { ride in
        // It only takes another identity, so nothing may show.
        var unseen = Transaction()
        unseen.disablesAnimations = true
        withTransaction(unseen) { steady = opening(to: ride.id) }
        props.onOpenRide(["id": ride.id])
      })
  }

  // With reduced motion none grows: each dissolves.
  private func opening(to ride: String?) -> [String] {
    if reduceMotion { return [] }
    return ride.map { $0 == steady.last ? steady : steady.suffix(1) + [$0] } ?? steady
  }

  private func settle(_ share: TripsPage.Share, retry: Bool) { props.onSettleShare(["id": share.id, "retry": retry]) }

  // The board streams its own changes, so a pull only asks again and lets the spinner be seen to land.
  private func reload() async {
    props.onReload([:])
    try? await Task.sleep(for: .milliseconds(600))
  }
}

// How the rides share the window. Open in portrait the bar lies along the top; anywhere else they start at the screen's edge.
private struct RidesRoom {
  static let margins = EdgeInsets(top: 16, leading: 10, bottom: 16, trailing: 10)

  let wide: Bool
  let tall: Bool
  let width: CGFloat
  let height: CGFloat

  init(_ bounds: GeometryProxy, _ pose: PagePose) {
    wide = pose.wide
    tall = pose.open && !pose.wide
    width = bounds.size.width - Self.margins.leading - Self.margins.trailing
    height = bounds.size.height + bounds.safeAreaInsets.bottom + (tall ? 0 : bounds.safeAreaInsets.top) - Self.margins.top - Self.margins.bottom
  }

  // The tiles reach the edges no bar lies along.
  var edges: Edge.Set { tall ? .bottom : .vertical }
  var columns: Int { wide ? 2 : 3 }
  var tile: CGFloat { min(max(height * 0.22, 112), 176) }
  // How wide the open ride is.
  var open: CGFloat { wide ? (width * 0.6).rounded() : width }
}

// Every ride as a tile, the open one large. It starts at the open one, with the ones before it above; where the window is wide the open one stands beside the rest.
private struct RidesPage: View {
  let page: TripsPage
  let opened: Int
  let pose: PagePose
  let steady: [String]
  let inks: AppInks
  let zoom: Namespace.ID
  let actions: RideActions
  let settle: (TripsPage.Share, Bool) -> Void
  let reload: () async -> Void
  @State private var pressed: String?
  // The ride the list was scrolled to, kept through a fold until another opens.
  @State private var looked: String?

  private struct Tile: Identifiable {
    let id: AnyHashable
    let ride: Ride
  }

  // Any but a steady tile dissolves to its new place.
  private let dissolve = AnyTransition.opacity.animation(.easeInOut(duration: 0.2))

  var body: some View {
    GeometryReader { bounds in
      let room = RidesRoom(bounds, pose)
      Group {
        if room.wide {
          HStack(spacing: RideLayout.gap) {
            RideList(starts: [], at: page.rides[opened].id, looked: .constant(nil), reload: reload) {
              RideLayout(plan: RidePlan(before: 0, opened: true, after: 0, columns: 1), tile: 0, room: room.height) {
                rideView(page.rides[opened], room).id(page.rides[opened].id).transition(dissolve)
              }
            }
            .frame(width: room.open)
            rest(room)
          }
        } else {
          let after = page.rides.count - opened - 1
          let plan = RidePlan(before: opened, opened: true, after: after, columns: room.columns)
          let open = after == 0 ? room.height : room.height - room.tile - RideLayout.gap
          RideList(starts: starts(page.rides, plan, tile: room.tile, open: open), at: page.rides[opened].id, looked: $looked, reload: reload) {
            RideLayout(plan: plan, tile: room.tile, room: open) {
              tiles(page.rides, plan, room)
            }
          }
        }
      }
      .padding(.horizontal, RidesRoom.margins.leading)
      .ignoresSafeArea(.container, edges: room.edges)
    }
    .onChange(of: page.rides[opened].id) { looked = nil }
  }

  // Where each ride's row starts.
  private func starts(_ rides: [Ride], _ plan: RidePlan, tile: CGFloat, open: CGFloat) -> [RideStart] {
    zip(rides, plan.places).map { ride, place in
      let grown = plan.opened.map { plan.places[$0].row < place.row } ?? false
      return RideStart(ride: ride.id, down: CGFloat(place.row) * (tile + RideLayout.gap) + (grown ? open - tile : 0))
    }
  }

  // What stands beside the open ride fills the height, and starts at the next one.
  @ViewBuilder
  private func rest(_ room: RidesRoom) -> some View {
    let rides = page.rides.filter { $0.open == nil }
    let plan = RidePlan(before: opened, opened: false, after: rides.count - opened, columns: room.columns)
    let fill = (room.height - RideLayout.gap * CGFloat(max(0, plan.rows - 1))) / CGFloat(max(1, plan.rows))
    let tile = max(room.tile, fill)
    if !rides.isEmpty {
      RideList(starts: starts(rides, plan, tile: tile, open: tile), at: rides[min(opened, rides.count - 1)].id, looked: $looked, reload: reload) {
        RideLayout(plan: plan, tile: tile, room: 0) { tiles(rides, plan, room) }
      }
    }
  }

  private func tiles(_ rides: [Ride], _ plan: RidePlan, _ room: RidesRoom) -> some View {
    let tiles = zip(rides, plan.places).map { ride, place in
      Tile(id: steady.contains(ride.id) ? AnyHashable(ride.id) : AnyHashable([AnyHashable(ride.id), AnyHashable(place.column), AnyHashable(place.among)]), ride: ride)
    }
    return ForEach(tiles) { tile in
      rideView(tile.ride, room)
        .zIndex(tile.ride.open == nil ? steady.contains(tile.ride.id) ? 1 : 0 : 2)
        .transition(dissolve)
    }
  }

  private func rideView(_ ride: Ride, _ room: RidesRoom) -> some View {
    VStack(spacing: RideLayout.gap) {
      if ride.open != nil { ToldCards(page: page, inks: inks, settle: settle) }
      TileGround(pressed: pressed == ride.id) {
        if let open = ride.open {
          OpenRide(ride: ride, open: open, notice: page.notice, width: room.open - 48, height: room.height, zoom: zoom, actions: actions).transition(dissolve)
        } else {
          RideTile(ride: ride, accent: inks.accent, pressed: Binding { pressed == ride.id } set: { pressed = $0 ? ride.id : nil }) { actions.open(ride) }
            .transition(dissolve)
        }
      }
    }
  }
}

// How far down a list the row of a ride starts.
private struct RideStart: Equatable {
  let ride: String
  let down: CGFloat
}

// A list of tiles that starts at one of them, and comes back to it whenever another takes its place. A fold keeps the ride it was scrolled to.
private struct RideList<Tiles: View>: View {
  let starts: [RideStart]
  let at: String
  @Binding var looked: String?
  let reload: () async -> Void
  @ViewBuilder let tiles: Tiles
  @State private var place = ScrollPosition(edge: .top)
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private var start: RideStart? { starts.first { $0.ride == at } }

  var body: some View {
    ScrollView { tiles }
      .scrollPosition($place)
      .contentMargins(.top, RidesRoom.margins.top, for: .scrollContent)
      .contentMargins(.bottom, RidesRoom.margins.bottom, for: .scrollContent)
      .scrollIndicators(.hidden)
      .scrollBounceBehavior(.always)
      .refreshable { await reload() }
      .onScrollPhaseChange { before, phase, context in
        // Only a finger's own scroll says where someone looks.
        guard phase == .idle, before == .interacting || before == .decelerating else { return }
        let down = context.geometry.contentOffset.y + context.geometry.contentInsets.top
        // A tile mostly gone above no longer counts.
        let top = starts.last { $0.down <= down + 44 }?.down
        let ride = starts.first { $0.down == top }?.ride
        looked = top == start?.down ? nil : ride
      }
      // The open ride stands at the top from the first frame.
      .onAppear { settle() }
      // Turned upright, the bar comes over the list after it stands.
      .onScrollGeometryChange(for: CGFloat.self, of: \.contentInsets.top) { _, _ in settle() }
      .onChange(of: start) { before, start in
        guard let start else { return }
        if before?.ride == start.ride { return settle() }
        withAnimation(reduceMotion ? nil : .spring(duration: 0.45, bounce: 0.1)) { place.scrollTo(y: start.down) }
      }
  }

  private func settle() {
    if let start = starts.first(where: { $0.ride == looked }) ?? start { place.scrollTo(y: start.down) }
  }
}

// The rides before their first answer: the open one over a row of tiles.
private struct RidesBones: View {
  let pose: PagePose

  var body: some View {
    GeometryReader { bounds in
      let room = RidesRoom(bounds, pose)
      let bone = RoundedRectangle(cornerRadius: 26, style: .continuous).fill(Color(uiColor: .secondarySystemGroupedBackground))
      RideLayout(
        plan: RidePlan(before: 0, opened: true, after: room.wide ? 0 : 3, columns: 3), tile: room.tile,
        room: room.wide ? room.height : room.height - room.tile - RideLayout.gap
      ) {
        bone
        if !room.wide { ForEach(0..<3, id: \.self) { _ in bone } }
      }
      .frame(width: room.open)
      .padding(.horizontal, RidesRoom.margins.leading)
      .padding(.top, RidesRoom.margins.top)
      .ignoresSafeArea(.container, edges: room.edges)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Loading trips")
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
      .background(Color(uiColor: .secondarySystemGroupedBackground), in: .rect(cornerRadius: 26, style: .continuous))
    }
  }
}

// A ride's code over the whole screen, at full brightness for the scanner.
private struct BrightCode: View {
  let code: String
  let seat: String?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var phase
  @State private var previous: CGFloat?

  var body: some View {
    NavigationStack {
      VStack(spacing: 20) {
        if let image = CodePictures.picture(code) {
          Image(uiImage: image).interpolation(.none).resizable().scaledToFit().accessibilityLabel("Code")
        }
        if let seat { Text(seat).font(.title.bold()) }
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
