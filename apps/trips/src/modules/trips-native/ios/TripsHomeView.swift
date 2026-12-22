import DeslopComponents
import ExpoModulesCore
import SwiftUI

// Everything the page shows, decoded from the one value the screen sends.
struct TripsPage: Decodable, Equatable {
  struct Asked: Decodable, Equatable {
    var message: String
    var title: String
  }

  struct Day: Decodable, Equatable, Identifiable {
    var alert: String?
    var date: String
    var id: String
    var label: String
    var past: Bool
    var symbol: String
    var time: String
    var title: String

    var stop: SidebarItem {
      let parts = date.split(separator: " ").map(String.init)
      return SidebarItem(
        id: id, top: parts.first ?? "", bottom: parts.dropFirst().first ?? "", title: title, label: label, dimmed: past,
        tone: alert)
    }
  }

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

  struct Words: Decodable, Equatable {
    var coming: String
    var travelled: String
  }

  var account: SidebarAccount
  var asked: Asked?
  var coming: [Day]
  var loading: Bool
  var notice: String?
  var problem: Problem?
  var reading: String?
  var shares: [Share]
  var sidebar: [Day]
  var ticket: Ticket?
  var travelled: [Day]
  var trip: TripCard?
  var words: Words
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
  var onOpenDay = EventDispatcher()
  var onCloseTicket = EventDispatcher()
  var onConfirm = EventDispatcher()
  var onDismiss = EventDispatcher()
  var onReload = EventDispatcher()
  var onSettleShare = EventDispatcher()
  var onSignOut = EventDispatcher()
}

// The pictures of the codes on show, each decoded once however often its card is drawn.
@MainActor
private enum CodePictures {
  private static let cache = NSCache<NSString, UIImage>()

  static func picture(_ code: String) -> UIImage? {
    if let known = cache.object(forKey: code as NSString) { return known }
    guard let data = Data(base64Encoded: code), let image = UIImage(data: data) else { return nil }
    cache.setObject(image, forKey: code as NSString)
    return image
  }
}

// A leg's codes opened over the whole screen, on the one that was tapped.
private struct OpenCode: Identifiable {
  let leg: String
  let index: Int
  var id: String { "\(leg):\(index)" }
}

struct TripsHomeView: ExpoSwiftUI.View {
  @ObservedObject var props: TripsHomeProps
  // The last page that decoded, so a value cut short never blanks the trip.
  @State private var page: TripsPage?
  // The trip chosen in the sidebar, lit at once while its page is on the way.
  @State private var chosen: String?
  // Counts the taps on the trip already open, which lead back to its top, as a tab's does.
  @State private var returns = 0
  @State private var code: OpenCode?
  @State private var confirming = false
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize
  @Namespace private var zoom

  private static let lead = "lead"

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
      account: page?.account, items: page?.sidebar.map(\.stop) ?? [], selected: chosen ?? page?.trip?.id, inks: inks,
      open: open, signOut: { props.onSignOut([:]) }, content: content)
    .onChange(of: props.page, initial: true) { _, value in
      guard let next = try? JSONDecoder().decode(TripsPage.self, from: Data(value.utf8)) else { return }
      withAnimation(reduceMotion || page == nil ? nil : .smooth(duration: 0.3)) { page = next }
      if chosen == next.trip?.id { chosen = nil }
    }
    .sensoryFeedback(trigger: props.writeCount) { _, _ in props.writeFeedback == "error" ? .error : .success }
    .fullScreenCover(item: $code) { open in
      if let leg = page?.trip?.legs.first(where: { $0.id == open.leg }) {
        BrightCodes(leg: leg, index: open.index)
          .navigationTransition(.zoom(sourceID: open.id, in: zoom))
      }
    }
    .fullScreenCover(isPresented: Binding(get: { page?.ticket != nil }, set: { if !$0 { props.onCloseTicket([:]) } })) {
      if let ticket = page?.ticket { TicketSheet(ticket: ticket) { props.onCloseTicket([:]) }.tint(.primary) }
    }
  }

  // MARK: The page

  @ViewBuilder
  private func content(_ pose: PagePose) -> some View {
    if let page, let trip = page.trip {
      ScrollViewReader { reader in
        List {
          told(page)
          Section {
            VStack(alignment: .leading, spacing: 6) {
              HStack(alignment: .bottom, spacing: 14) {
                TripLead(lead: trip.lead, inks: inks)
                // Beside the lead, over the second card it leads to.
                if pose.open, trip.legs.count == 2, let change = trip.legs[1].change {
                  TripChange(change: change, inks: inks).frame(maxWidth: .infinity, alignment: .leading)
                }
              }
              if let notice = page.notice {
                HStack(spacing: 6) {
                  Image(systemName: "wifi.exclamationmark").accessibilityHidden(true)
                  Text(notice)
                }
                .font(.footnote)
                .foregroundStyle(.secondary)
              }
            }
            // Clear of the corners iOS rounds off a section, which would cut the first letters.
            .padding(.horizontal, 12)
            .bare()
            .id(Self.lead)
          }
          legs(trip, pose)
          others(page.words.coming, page.coming)
          others(page.words.travelled, page.travelled)
        }
        .listStyle(.insetGrouped)
        .listSectionSpacing(12)
        .contentMargins(.top, 0, for: .scrollContent)
        .contentMargins(.bottom, pose.foot, for: .scrollContent)
        .scrollIndicators(.hidden)
        .refreshable { await reload() }
        .confirmationDialog(
          page.asked?.title ?? "", isPresented: Binding(get: { page.asked != nil }, set: { if !$0 { closeQuestion() } }),
          titleVisibility: .visible
        ) {
          Button("Delete", role: .destructive) {
            confirming = true
            props.onConfirm([:])
          }
        } message: {
          Text(page.asked?.message ?? "")
        }
        // Another trip starts at its lead, however far down the list it was picked from.
        .onChange(of: "\(trip.id) \(returns)") {
          withAnimation(reduceMotion ? nil : .smooth(duration: 0.3)) { reader.scrollTo(Self.lead, anchor: .top) }
        }
      }
    } else if let page, let problem = page.problem {
      List { told(page) }
        .listStyle(.insetGrouped)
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
      List {
        Section { TripLead(lead: Self.waiting.lead, inks: inks).padding(.horizontal, 12).bare() }
        ForEach(Self.waiting.legs) { leg in Section { LegCard(leg: leg, inks: inks, image: { _ in nil }) } }
      }
      .listStyle(.insetGrouped)
      .contentMargins(.top, 0, for: .scrollContent)
      .redacted(reason: .placeholder)
      .scrollDisabled(true)
      .accessibilityLabel("Loading trips")
    }
  }

  // Bookings shared from other apps: how many are being read, then each that did not simply land, with why and its way out.
  @ViewBuilder
  private func told(_ page: TripsPage) -> some View {
    if page.reading != nil || !page.shares.isEmpty {
      Section {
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
                  Button("Send Again") { settle(share, retry: true) }.buttonStyle(.borderedProminent)
                    .foregroundStyle(.background)
                }
                Button(share.retry ? "Discard" : "Dismiss") { settle(share, retry: false) }.buttonStyle(.bordered)
              }
              .padding(.top, 8)
            }
          }
          .padding(.vertical, 4)
        }
      }
    }
  }

  // Folded, each leg is a card of its own under the change that leads to it; with room for two they stand side by side.
  @ViewBuilder
  private func legs(_ trip: TripCard, _ pose: PagePose) -> some View {
    if pose.open {
      ForEach(pairs(trip.legs), id: \.first?.id) { pair in
        Section {
          HStack(alignment: .top, spacing: 14) {
            ForEach(pair) { leg in
              VStack(alignment: .leading, spacing: 10) {
                if let change = leg.change, trip.legs.count > 2 {
                  TripChange(change: change, inks: inks).padding(.leading, 16)
                }
                card(leg, narrow: !pose.wide && pair.count == 2)
                  .padding(.horizontal, 16)
                  .padding(.vertical, 8)
                  .background(Color(uiColor: .secondarySystemGroupedBackground), in: .rect(cornerRadius: 26))
                  .contentShape(.contextMenuPreview, .rect(cornerRadius: 26))
                  .contextMenu { menu(leg) }
              }
              .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
            }
          }
          .frame(maxWidth: trip.legs.count == 1 ? 560 : .infinity)
          .bare()
        }
      }
    } else {
      ForEach(trip.legs) { leg in
        if let change = leg.change {
          Section { TripChange(change: change, inks: inks).padding(.leading, 12).bare() }
        }
        Section {
          card(leg)
            .contextMenu { menu(leg) }
            .swipeActions(edge: .trailing) {
              ForEach(leg.actions.filter(\.destructive)) { action in
                // Not the destructive role: that would take the row away before its question is answered.
                Button("Delete", systemImage: action.symbol) { act(action.id) }.tint(.red)
              }
              if let ticket = leg.actions.first(where: { $0.id.contains(":ticket:") }) {
                Button("Ticket", systemImage: ticket.symbol) { act(ticket.id) }.tint(Color(uiColor: .systemGray))
              }
            }
        }
      }
    }
  }

  private func pairs(_ legs: [TripCard.Leg]) -> [[TripCard.Leg]] {
    stride(from: 0, to: legs.count, by: 2).map { Array(legs[$0..<min($0 + 2, legs.count)]) }
  }

  private func card(_ leg: TripCard.Leg, narrow: Bool = false) -> some View {
    LegCard(
      leg: leg, inks: inks, image: CodePictures.picture, narrow: narrow, zoom: zoom,
      open: { code = OpenCode(leg: leg.id, index: $0) }, act: act)
  }

  @ViewBuilder
  private func menu(_ leg: TripCard.Leg) -> some View {
    Section(leg.booking ?? "") {
      ForEach(leg.actions.filter { !$0.destructive }) { action in
        Button(action.label, systemImage: action.symbol) { act(action.id) }
      }
    }
    ForEach(leg.actions.filter(\.destructive)) { action in
      Button(action.label, systemImage: action.symbol, role: .destructive) { act(action.id) }.tint(.red)
    }
  }

  @ViewBuilder
  private func others(_ title: String, _ days: [TripsPage.Day]) -> some View {
    if !days.isEmpty {
      Section(title) {
        ForEach(days) { day in
          Button {
            open(day.id)
          } label: {
            Group {
              if typeSize.isAccessibilitySize {
                VStack(alignment: .leading) {
                  Text(day.title)
                  Text("\(day.date), \(day.time)").foregroundStyle(inks.style(day.alert, else: .secondary))
                }
                .frame(maxWidth: .infinity, alignment: .leading)
              } else {
                HStack(spacing: 12) {
                  Text(day.date).foregroundStyle(.secondary).frame(minWidth: 58, alignment: .leading)
                  Image(systemName: day.symbol).foregroundStyle(inks.accent).accessibilityHidden(true)
                  Text(day.title).lineLimit(1)
                  Spacer(minLength: 8)
                  Text(day.time).foregroundStyle(inks.style(day.alert, else: .secondary))
                }
              }
            }
            .monospacedDigit()
            .contentShape(.rect)
          }
          .buttonStyle(.plain)
          .opacity(day.past ? 0.6 : 1)
          .accessibilityLabel(day.label)
        }
      }
    }
  }

  // MARK: What the page asks of the screen

  private func open(_ day: String) {
    if day == chosen ?? page?.trip?.id { return returns += 1 }
    chosen = day
    props.onOpenDay(["id": day])
  }

  private func act(_ id: String) { props.onAct(["id": id]) }

  private func settle(_ share: TripsPage.Share, retry: Bool) { props.onSettleShare(["id": share.id, "retry": retry]) }

  // The dialog closes on either answer; only one left unanswered is a dismissal.
  private func closeQuestion() {
    if !confirming { props.onDismiss([:]) }
    confirming = false
  }

  // The board streams its own changes, so a pull only asks again and lets the spinner be seen to land.
  private func reload() async {
    props.onReload([:])
    try? await Task.sleep(for: .milliseconds(600))
  }

  // The shape of a trip while the first one loads.
  private static let waiting: TripCard = {
    let time = TripCard.Moved(tone: nil, value: "00:00", was: nil)
    let leg = TripCard.Leg(
      actions: [], arrives: time, booking: nil, change: nil, departs: time, failed: nil, from: "Departure", id: "1",
      label: "", number: "FR 0000", past: false, places: "Coach 0",
      post: .init(label: "Platform", seenAt: nil, tone: nil, value: "0", was: nil), reading: false, symbol: "tram.fill",
      tiles: [], to: "Arrival", wallet: nil)
    return TripCard(id: "", lead: .init(note: "to a city, 00:00", noteTone: nil, tone: nil, value: "00 min"), legs: [leg])
  }()
}

private extension View {
  // A row with no card of its own, on the page's margin.
  func bare() -> some View {
    listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0)).listRowSeparator(.hidden)
  }
}

// A leg's codes one at a time over the whole screen, at full brightness for the scanner; a swipe goes to the next traveller's.
private struct BrightCodes: View {
  let leg: TripCard.Leg
  @State var index: Int
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var phase
  @State private var previous: CGFloat?

  var body: some View {
    NavigationStack {
      VStack(spacing: 20) {
        TabView(selection: $index) {
          ForEach(Array(leg.tiles.enumerated()), id: \.offset) { place, tile in
            if let image = tile.code.flatMap(CodePictures.picture) {
              Image(uiImage: image).interpolation(.none).resizable().scaledToFit()
                .accessibilityLabel("Code, \(tile.spoken)")
                .tag(place)
            }
          }
        }
        .tabViewStyle(.page(indexDisplayMode: .never))
        if leg.tiles.count > 1 {
          Picker("Traveller", selection: $index) {
            ForEach(Array(leg.tiles.enumerated()), id: \.offset) { place, tile in Text(name(tile)).tag(place) }
          }
          .pickerStyle(.segmented)
          .controlSize(.large)
        } else if let tile = leg.tiles.first {
          Text(name(tile)).font(.title.bold())
        }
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

  private func name(_ tile: TripCard.Tile) -> String { [tile.seat, tile.name].compactMap(\.self).joined(separator: " ") }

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
