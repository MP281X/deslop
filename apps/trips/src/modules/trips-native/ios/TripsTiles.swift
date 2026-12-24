import DeslopComponents
import SwiftUI

// A ride as the screen sends it: what its tile says closed, and all of it while it stands open.
struct Ride: Decodable, Equatable, Identifiable {
  // A figure and the words under it.
  struct Said: Decodable, Equatable {
    var figure: String
    // What moved, on a line of its own.
    var note: String?
    var tone: String?
    var words: String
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

  struct Post: Decodable, Equatable {
    var label: String
    // Only last seen there, so it stands back.
    var seen: Bool
    var tone: String?
    var value: String
  }

  struct Open: Decodable, Equatable {
    var actions: [Act]
    var booking: String?
    var coach: String?
    // The pictures of the codes it is boarded with, in base64.
    var codes: [String]
    var figure: String
    // A later arrival.
    var late: String?
    // Where it goes, when and from where, under the time left.
    var line: String?
    var opens: Opens?
    var post: Post?
    var reading: Bool
    var seat: String?
    var tone: String?
    var words: String
  }

  var closed: Said
  var id: String
  var label: String
  var open: Open?
  var past: Bool
  var symbol: String
}

// What a tile asks of the page.
struct RideActions {
  var act: (String) -> Void
  var code: (String) -> Void
  var open: (Ride) -> Void
}

private func ink(_ tone: String?) -> Color {
  switch tone {
  case "error": .broken
  case "warning": .odd
  default: .primary
  }
}

// The ground a ride stands on, as on every wall. It stays as the ride opens and closes, so it grows and shrinks while what it says changes on it.
struct TileGround<Face: View>: View {
  let pressed: Bool
  @ViewBuilder let face: Face

  var body: some View {
    ZStack { face }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(Color(uiColor: .secondarySystemGroupedBackground))
      .clipShape(.rect(cornerRadius: 26, style: .continuous))
      .geometryGroup()
      .scaleEffect(pressed ? 0.965 : 1)
      .animation(.spring(duration: 0.25, bounce: 0.3), value: pressed)
  }
}

// Tells the ground under a tile that a finger is on it, so all of it gives.
private struct Pressing: ButtonStyle {
  @Binding var pressed: Bool

  func makeBody(configuration: Configuration) -> some View {
    configuration.label.onChange(of: configuration.isPressed) { pressed = $1 }
  }
}

// Where each tile lies: rows of small ones, the last of them sharing its width, and the open ride across them all between what came before it and what follows.
struct RidePlan: Equatable {
  struct Place: Hashable {
    var row: Int
    var column: Int
    // How many share its row.
    var among: Int
  }

  let places: [Place]
  let rows: Int
  // Where the open ride lies, none while it stands beside the rest.
  let opened: Int?

  init(before: Int, opened: Bool, after: Int, columns: Int) {
    var places: [Place] = []
    var row = 0
    for (count, across) in [(before, columns), (opened ? 1 : 0, 1), (after, columns)] {
      for start in stride(from: 0, to: count, by: across) {
        let among = min(across, count - start)
        for column in 0..<among { places.append(Place(row: row, column: column, among: among)) }
        row += 1
      }
    }
    self.places = places
    self.opened = opened ? before : nil
    rows = row
  }
}

// The tiles where their plan puts them. The open one fills its room, or more where its codes need it.
struct RideLayout: Layout {
  static let gap: CGFloat = 8

  let plan: RidePlan
  let tile: CGFloat
  let room: CGFloat

  private func heights(_ width: CGFloat, _ subviews: Subviews) -> [CGFloat] {
    (0..<plan.rows).map { row in
      guard let opened = plan.opened, opened < subviews.count, plan.places[opened].row == row else { return tile }
      return max(room, subviews[opened].sizeThatFits(ProposedViewSize(width: width, height: room)).height)
    }
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.width ?? 0
    return CGSize(width: width, height: heights(width, subviews).reduce(0, +) + Self.gap * CGFloat(max(0, plan.rows - 1)))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let heights = heights(bounds.width, subviews)
    let tops = heights.reduce(into: [bounds.minY]) { $0.append($0[$0.count - 1] + $1 + Self.gap) }
    for (subview, place) in zip(subviews, plan.places) {
      let width = (bounds.width - Self.gap * CGFloat(place.among - 1)) / CGFloat(place.among)
      subview.place(
        at: CGPoint(x: bounds.minX + CGFloat(place.column) * (width + Self.gap), y: tops[place.row]),
        proposal: ProposedViewSize(width: width, height: heights[place.row]))
    }
  }
}

// A closed ride: what runs, and its day and where it goes. A press opens it where it stands.
struct RideTile: View {
  let ride: Ride
  let accent: Color
  @Binding var pressed: Bool
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      GeometryReader { bounds in
        let size = bounds.size
        VStack(spacing: 6) {
          Image(systemName: ride.symbol).font(.system(size: 24)).foregroundStyle(ride.past ? AnyShapeStyle(.secondary) : AnyShapeStyle(accent))
          Text(ride.closed.figure)
            .font(.system(size: min(size.width * 1.3 / CGFloat(max(2, ride.closed.figure.count)), size.height * 0.3), weight: .semibold))
            .tracking(-1)
            .monospacedDigit()
            .fixedSize()
            .contentTransition(.numericText())
            .foregroundStyle(ride.past ? .secondary : ink(ride.closed.tone))
          // Room for a long name, so the figures of a row stand on one line.
          VStack(spacing: 0) {
            Text(ride.closed.words).lineLimit(ride.closed.note == nil ? 2 : 1, reservesSpace: true)
            if let note = ride.closed.note { Text(note).lineLimit(1) }
          }
          .font(.footnote.weight(.semibold))
          .multilineTextAlignment(.center)
          .minimumScaleFactor(0.7)
          .foregroundStyle(ride.closed.tone == nil ? .secondary : ink(ride.closed.tone))
        }
        .padding(8)
        .frame(width: size.width, height: size.height)
      }
      .contentShape(.rect)
    }
    .buttonStyle(Pressing(pressed: $pressed))
    .onDisappear { pressed = false }
    // A tile has room for no larger words; held at the largest sizes, it shows them in the middle of the screen.
    .dynamicTypeSize(...DynamicTypeSize.xLarge)
    .accessibilityShowsLargeContentViewer { Label([ride.closed.figure, ride.closed.words, ride.closed.note].compactMap(\.self).joined(separator: " "), systemImage: ride.symbol) }
    .accessibilityLabel(ride.label)
  }
}

// The open ride: the time left, where to board, its codes and where to sit.
struct OpenRide: View {
  let ride: Ride
  let open: Ride.Open
  // What is wrong with the whole board.
  let notice: String?
  let width: CGFloat
  // How tall the window is, so on its side the code and the seat keep their place.
  let height: CGFloat
  let zoom: Namespace.ID
  let actions: RideActions
  @ScaledMetric(relativeTo: .title2) private var words: CGFloat = 24

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      VStack(alignment: .leading, spacing: 4) {
        HStack(alignment: .top, spacing: 12) {
          VStack(alignment: .leading, spacing: 0) {
            figure(open.figure, size: min(width * 0.3, width * 1.3 / CGFloat(max(2, open.figure.count)), 160, height * 0.24)).foregroundStyle(ink(open.tone))
            Text(open.words).font(.system(size: words, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.5).contentTransition(.numericText())
            if let notice { Text(notice).font(.footnote).foregroundStyle(.secondary).padding(.top, 4) }
          }
          Spacer(minLength: 0)
          if let post = open.post {
            VStack(alignment: .trailing, spacing: 2) {
              figure(post.value, size: min(width * 0.16, 88))
              Text(post.label).font(.subheadline.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.5)
            }
            .foregroundStyle(post.seen ? .secondary : ink(post.tone))
          }
        }
        if let line = open.line {
          Text(line).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary).lineLimit(2).minimumScaleFactor(0.7)
        }
        if let late = open.late {
          Text(late).font(.subheadline.weight(.semibold)).foregroundStyle(ink("warning")).lineLimit(2).minimumScaleFactor(0.7)
        }
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel((["\(open.figure) \(open.words)", ride.label] + [notice].compactMap(\.self)).joined(separator: ", "))
      .accessibilityAddTraits(.isHeader)
      .accessibilityActions { RideMenu(open: open, act: actions.act) }
      codes.frame(maxWidth: .infinity, maxHeight: .infinity)
      if open.coach != nil || open.seat != nil {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
          Text(open.coach ?? "")
          Spacer(minLength: 0)
          Text(open.seat ?? "")
        }
        .font(.system(size: words, weight: .semibold))
        .lineLimit(1)
        .minimumScaleFactor(0.5)
        .accessibilityHidden(true)
      }
    }
    .padding(24)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    // The menu lifts the ride with its ground.
    .background(Color(uiColor: .secondarySystemGroupedBackground))
    .contentShape(.contextMenuPreview, .rect(cornerRadius: 26, style: .continuous))
    .contextMenu { RideMenu(open: open, act: actions.act) }
  }

  private func figure(_ value: String, size: CGFloat) -> some View {
    Text(value)
      .font(.system(size: size, weight: .semibold))
      .tracking(-size * 0.04)
      .monospacedDigit()
      .lineLimit(1)
      .minimumScaleFactor(0.4)
      .contentTransition(.numericText())
  }

  @ViewBuilder
  private var codes: some View {
    if open.reading {
      RideCode(code: nil).frame(minHeight: 200, maxHeight: 440)
    } else if let opens = open.opens {
      Button(opens.label) { actions.act(opens.id) }.buttonStyle(.bordered).controlSize(.large).tint(.primary)
    } else if open.codes.count == 1, let code = open.codes.first {
      button(code, label: "Code").frame(minHeight: 200, maxHeight: 440)
    } else if !open.codes.isEmpty {
      Grid(horizontalSpacing: 8, verticalSpacing: 8) {
        ForEach(Array(stride(from: 0, to: open.codes.count, by: 2)), id: \.self) { start in
          GridRow {
            ForEach(start..<min(start + 2, open.codes.count), id: \.self) { at in
              button(open.codes[at], label: "Code \(at + 1) of \(open.codes.count)")
                .frame(minHeight: 140, maxHeight: 320)
                .gridCellColumns(at == start && start + 1 == open.codes.count ? 2 : 1)
            }
          }
        }
      }
    }
  }

  private func button(_ code: String, label: String) -> some View {
    Button { actions.code(code) } label: { RideCode(code: code).matchedTransitionSource(id: code, in: zoom) }
      .buttonStyle(.plain)
      .accessibilityLabel(label)
  }
}

// What the open ride offers beyond what it shows, under its booking reference: its ticket first, its delete last.
private struct RideMenu: View {
  let open: Ride.Open
  let act: (String) -> Void

  var body: some View {
    Section(open.booking ?? "") {
      ForEach(open.actions.filter { !$0.destructive }) { action in
        Button(action.label, systemImage: action.symbol) { act(action.id) }
      }
    }
    ForEach(open.actions.filter(\.destructive)) { action in
      Button(action.label, systemImage: action.symbol, role: .destructive) { act(action.id) }.tint(.red)
    }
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
    .clipShape(.rect(cornerRadius: 20, style: .continuous))
  }
}
