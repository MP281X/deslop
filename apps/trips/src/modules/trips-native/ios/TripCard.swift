import SwiftUI
#if canImport(DeslopComponents)
  import DeslopComponents
#endif

// A trip as Trips and its server describe it, decoded once and drawn by the same card in the app and in the share sheet.
struct TripCard: Decodable, Equatable, Sendable {
  struct Moved: Decodable, Equatable, Sendable {
    var tone: String?
    var value: String
    var was: String?
  }

  struct Lead: Decodable, Equatable, Sendable {
    var note: String
    var noteTone: String?
    var tone: String?
    var value: String
  }

  struct Change: Decodable, Equatable, Sendable {
    var text: String
    var tone: String?
  }

  struct Post: Decodable, Equatable, Sendable {
    var label: String
    var seenAt: String?
    var tone: String?
    var value: String
    var was: String?
  }

  struct Act: Decodable, Equatable, Identifiable, Sendable {
    var destructive: Bool
    var id: String
    var label: String
    var symbol: String
  }

  struct Tile: Decodable, Equatable, Sendable {
    var code: String?
    var name: String?
    var seat: String?

    var spoken: String { [seat.map { "Seat \($0)" }, name].compactMap { $0 }.joined(separator: ", ") }
  }

  struct Leg: Decodable, Equatable, Identifiable, Sendable {
    var actions: [Act]
    var arrives: Moved
    var booking: String?
    var change: Change?
    var departs: Moved
    var failed: String?
    var from: String
    var id: String
    var label: String
    var number: String
    var past: Bool
    var places: String
    var post: Post?
    var reading: Bool
    var symbol: String
    var tiles: [Tile]
    var to: String
    var wallet: String?
  }

  var id: String
  var lead: Lead
  var legs: [Leg]
}

// What the page opens with: the one thing to know, large, and what it leads to.
struct TripLead: View {
  let lead: TripCard.Lead
  let inks: AppInks

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(lead.value)
        .font(.largeTitle.bold())
        .monospacedDigit()
        .contentTransition(.numericText())
        .foregroundStyle(inks.style(lead.tone))
        .accessibilityAddTraits(.isHeader)
      Text(lead.note)
        .font(.subheadline)
        .foregroundStyle(inks.style(lead.noteTone, else: .secondary))
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

// The time to change trains, between the two cards it stands between.
struct TripChange: View {
  let change: TripCard.Change
  let inks: AppInks

  var body: some View {
    HStack(spacing: 10) {
      Image(systemName: change.tone == "error" ? "exclamationmark.triangle.fill" : "figure.walk").accessibilityHidden(true)
      Text(change.text)
    }
      .font(.subheadline.weight(.semibold))
      .foregroundStyle(inks.style(change.tone, else: .secondary))
  }
}

// One leg: the service and where to stand, when it leaves and arrives, and every traveller's code side by side.
struct LegCard: View {
  let leg: TripCard.Leg
  let inks: AppInks
  // The picture a tile's code names; the app's are drawn already, the share sheet's are its own.
  let image: (String) -> UIImage?
  // Beside another in a narrow row, where the platform always takes its own line, so the two line up.
  var narrow = false
  var zoom: Namespace.ID?
  var open: ((Int) -> Void)?
  var act: ((String) -> Void)?
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      VStack(alignment: .leading, spacing: 14) {
        header
        times
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(leg.label)
      seats
    }
    .padding(.vertical, 8)
    .opacity(leg.past ? 0.6 : 1)
  }

  private var service: some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      Image(systemName: leg.symbol).foregroundStyle(inks.accent)
      Text(leg.number).fontWeight(.semibold)
      if !leg.places.isEmpty { Text(leg.places).foregroundStyle(.secondary) }
    }
  }

  @ViewBuilder
  private var post: some View {
    if let failed = leg.failed {
      Text(failed).font(.title3.bold()).foregroundStyle(inks.style("error"))
    } else if let post = leg.post {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        if let was = post.was { Text(was).strikethrough().foregroundStyle(.secondary) }
        if let seenAt = post.seenAt {
          Text("\(post.label) \(post.value) at \(seenAt)").foregroundStyle(.secondary)
        } else {
          Text("\(post.label) \(post.value)")
            .font(.title3.bold())
            .contentTransition(.numericText())
            .foregroundStyle(inks.style(post.tone))
        }
      }
    }
  }

  // One line where both fit whole, else the platform under the service, never either cut short.
  private var header: some View {
    ViewThatFits(in: .horizontal) {
      if !narrow {
        HStack(alignment: .firstTextBaseline) {
          service.fixedSize()
          Spacer(minLength: 8)
          post.fixedSize()
        }
      }
      VStack(alignment: .leading, spacing: 4) {
        service
        post
      }
    }
  }

  private func time(_ moved: TripCard.Moved, _ place: String, edge: HorizontalAlignment) -> some View {
    VStack(alignment: edge, spacing: 0) {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Text(moved.value)
          .font(.title.bold())
          .contentTransition(.numericText())
          .foregroundStyle(inks.style(moved.tone))
        if let was = moved.was { Text(was).font(.subheadline).strikethrough().foregroundStyle(.secondary) }
      }
      .lineLimit(1)
      Text(place).font(.footnote).foregroundStyle(.secondary)
        .multilineTextAlignment(edge == .leading ? .leading : .trailing)
    }
  }

  private var times: some View {
    Group {
      if typeSize.isAccessibilitySize {
        VStack(alignment: .leading, spacing: 8) {
          time(leg.departs, leg.from, edge: .leading)
          time(leg.arrives, leg.to, edge: .leading)
        }
      } else {
        HStack(alignment: .top) {
          time(leg.departs, leg.from, edge: .leading)
          Spacer(minLength: 12)
          time(leg.arrives, leg.to, edge: .trailing)
        }
      }
    }
    .monospacedDigit()
  }

  @ViewBuilder
  private var seats: some View {
    if leg.reading || leg.tiles.contains(where: { $0.code != nil }) {
      HStack(alignment: .top, spacing: 10) {
        ForEach(Array(leg.tiles.enumerated()), id: \.offset) { index, tile in
          CodeTile(tile: tile, image: tile.code.flatMap(image), zoom: zoom, id: "\(leg.id):\(index)")
            .onTapGesture { if tile.code != nil { open?(index) } }
            .accessibilityAddTraits(open == nil || tile.code == nil ? [] : .isButton)
        }
      }
      // One code alone keeps the size of one of two, so it never fills an open screen.
      .frame(maxWidth: leg.tiles.count < 2 ? 220 : 440)
      .frame(maxWidth: .infinity)
    } else if !leg.tiles.isEmpty {
      HStack(spacing: 16) {
        ForEach(Array(leg.tiles.enumerated()), id: \.offset) { _, tile in
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(tile.seat ?? "").font(.headline)
            Text(tile.name ?? "").font(.footnote).foregroundStyle(.secondary)
          }
          .accessibilityElement(children: .ignore)
          .accessibilityLabel(tile.spoken)
        }
      }
    }
    if let wallet = leg.wallet, let act {
      Button("Open in Wallet", systemImage: "wallet.pass") { act(wallet) }
        .buttonStyle(.bordered)
        .controlSize(.large)
    }
  }
}

// A code on its own white, its seat and name under it: always white, so a scanner reads it in the dark as in the light.
private struct CodeTile: View {
  let tile: TripCard.Tile
  let image: UIImage?
  let zoom: Namespace.ID?
  let id: String

  var body: some View {
    VStack(spacing: 6) {
      ZStack {
        Color.white
        if let image {
          Image(uiImage: image).interpolation(.none).resizable().scaledToFit()
        } else {
          ProgressView().tint(.gray)
        }
      }
      .aspectRatio(1, contentMode: .fit)
      if tile.seat != nil || tile.name != nil {
        HStack(alignment: .firstTextBaseline) {
          Text(tile.seat ?? "").font(.headline)
          Spacer(minLength: 4)
          Text(tile.name ?? "").font(.footnote).foregroundStyle(.black.opacity(0.6))
        }
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .foregroundStyle(.black)
      }
    }
    .padding(10)
    .background(.white, in: .rect(cornerRadius: 14))
    .modifier(ZoomSource(id: id, zoom: zoom))
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(["Code", tile.spoken].filter { !$0.isEmpty }.joined(separator: ", "))
  }
}

private struct ZoomSource: ViewModifier {
  let id: String
  let zoom: Namespace.ID?

  func body(content: Content) -> some View {
    if let zoom { content.matchedTransitionSource(id: id, in: zoom) } else { content }
  }
}
