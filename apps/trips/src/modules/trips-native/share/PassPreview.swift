import Compression
import CoreImage.CIFilterBuiltins
import UIKit

// A Wallet pass as the trip card draws it, read on the phone from the pass's own pass.json, so it is there before the
// server has read the booking: its service, times, coach and seat, and its code drawn again from what it encodes.
struct PassPreview {
  let leg: TripCard.Leg
  let codes: [TicketCodes.Found]

  init?(_ archive: Data) {
    guard let json = PassArchive.entry("pass.json", in: archive),
      let pass = try? JSONSerialization.jsonObject(with: json) as? [String: Any]
    else { return nil }
    let style = ["boardingPass", "eventTicket", "generic", "coupon", "storeCard"].lazy
      .compactMap { pass[$0] as? [String: Any] }.first ?? [:]
    let fields = ["headerFields", "primaryFields", "secondaryFields", "auxiliaryFields", "backFields"]
      .flatMap { style[$0] as? [[String: Any]] ?? [] }
    // Apple's semantic tags, typed by the issuer on the pass or on its fields.
    var tags = [String: Any]()
    for field in fields { tags.merge(field["semantics"] as? [String: Any] ?? [:]) { first, _ in first } }
    tags.merge(pass["semantics"] as? [String: Any] ?? [:]) { _, pass in pass }

    func text(_ value: Any?) -> String? {
      let string: String? = switch value {
      case let string as String: string
      case let number as NSNumber: number.stringValue
      default: nil
      }
      guard let trimmed = string?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
      return trimmed
    }
    // A printed field whose label holds one of these words, in the languages rail and air passes print.
    func printed(_ words: Set<String>) -> String? {
      fields.lazy.first { field in
        guard let label = text(field["label"])?.lowercased() else { return false }
        return !words.isDisjoint(with: label.split { !$0.isLetter }.map(String.init))
      }.flatMap { text($0["value"]) }
    }

    let primary = style["primaryFields"] as? [[String: Any]] ?? []
    let from = text(tags["departureStationName"]) ?? text(tags["departureAirportCode"])
      ?? text((tags["departureLocation"] as? [String: Any])?["name"]) ?? primary.first.flatMap { text($0["value"]) }
    let to = text(tags["destinationStationName"]) ?? text(tags["destinationAirportCode"])
      ?? text((tags["destinationLocation"] as? [String: Any])?["name"]) ?? primary.dropFirst().first.flatMap { text($0["value"]) }
    let flight = text(tags["airlineCode"]).flatMap { code in text(tags["flightNumber"]).map { "\(code) \($0)" } }
    let service = flight ?? text(tags["vehicleNumber"]) ?? text(tags["vehicleName"]) ?? text(pass["organizationName"])
    // A rescheduled pass shows its current time.
    let departs = text(tags["currentDepartureDate"]) ?? text(tags["originalDepartureDate"]) ?? text(pass["relevantDate"])
    let arrives = text(tags["currentArrivalDate"]) ?? text(tags["originalArrivalDate"])
    guard let service, let from, let to, let leaves = departs.flatMap(Self.clock) else { return nil }
    let seat = (tags["seats"] as? [[String: Any]])?.first.flatMap { seat in
      text(seat["seatIdentifier"])
        ?? text(seat["seatRow"]).flatMap { row in text(seat["seatNumber"]).map { $0.hasPrefix(row) ? $0 : row + $0 } }
        ?? text(seat["seatNumber"])
    } ?? printed(["seat", "platz", "posto", "asiento", "siège"])
    let coach = text(tags["carNumber"])
      ?? printed(["coach", "carriage", "wagen", "carrozza", "vettura", "voiture", "coche", "car"])
    let person = tags["passengerName"] as? [String: Any]
    // Only for telling whose code it is, never shown.
    let name = text(person?["givenName"]) ?? text(tags["passengerName"])
    let gate = text(tags["currentGate"]) ?? text(tags["departureGate"])
    let platform = text(tags["departurePlatform"])
    let picture = Self.code(((pass["barcodes"] as? [[String: Any]])?.first ?? pass["barcode"] as? [String: Any]) ?? [:])
    codes = picture.map { [TicketCodes.Found(png: $0, text: ([service, name ?? ""] + fields.compactMap { text($0["value"]) }).joined(separator: "\n"))] } ?? []
    leg = TripCard.Leg(
      actions: [], arrives: .init(tone: nil, value: arrives.flatMap(Self.clock) ?? "", was: nil), booking: nil, change: nil,
      departs: .init(tone: nil, value: leaves, was: nil), failed: nil, from: from, id: "pass",
      label: "\(service), \(from), \(leaves), \(to)", number: service, past: false, places: coach.map { "Coach \($0)" } ?? "",
      post: (gate.map { ("Gate", $0) } ?? platform.map { ("Platform", $0) })
        .map { .init(label: $0.0, seenAt: nil, tone: nil, value: $0.1, was: nil) },
      reading: false, symbol: style["transitType"] as? String == "PKTransitTypeAir" ? "airplane" : "tram.fill",
      tiles: seat != nil || picture != nil ? [.init(code: picture == nil ? nil : "0", count: nil, seat: seat)] : [], to: to,
      wallet: nil)
  }

  // `06:16` at the place it departs: the date's own offset, in 24-hour time.
  private static func clock(_ stamp: String) -> String? {
    let parser = ISO8601DateFormatter()
    let fractional = ISO8601DateFormatter()
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard parser.date(from: stamp) ?? fractional.date(from: stamp) != nil, let time = stamp.split(separator: "T").last else {
      return nil
    }
    return String(time.prefix(5))
  }

  // The pass prints no picture of its code, only what it says, so the same symbol is drawn from that.
  private static func code(_ barcode: [String: Any]) -> Data? {
    guard let message = barcode["message"] as? String,
      let data = message.data(using: barcode["messageEncoding"] as? String == "utf-8" ? .utf8 : .isoLatin1)
    else { return nil }
    let drawn: CIImage?
    switch barcode["format"] as? String {
    case "PKBarcodeFormatQR":
      let filter = CIFilter.qrCodeGenerator()
      filter.message = data
      drawn = filter.outputImage
    case "PKBarcodeFormatAztec":
      let filter = CIFilter.aztecCodeGenerator()
      filter.message = data
      drawn = filter.outputImage
    default: drawn = nil
    }
    guard let image = drawn?.transformed(by: CGAffineTransform(scaleX: 8, y: 8)) else { return nil }
    return CIContext().pngRepresentation(of: image, format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB())
  }
}

// The one entry the card needs from a pass's ZIP archive, stored or deflated, read without unpacking the rest.
private enum PassArchive {
  // The server refuses a larger pass.json; the card reads no more either.
  private static let largest = 240_000

  static func entry(_ name: String, in data: Data) -> Data? {
    let bytes = [UInt8](data)
    func u16(_ at: Int) -> Int? {
      guard at >= 0, at + 2 <= bytes.count else { return nil }
      return Int(bytes[at]) | Int(bytes[at + 1]) << 8
    }
    func u32(_ at: Int) -> Int? {
      guard let low = u16(at), let high = u16(at + 2) else { return nil }
      return low | high << 16
    }
    // The end-of-central-directory record, within the last 64 KB of comment it may carry.
    guard bytes.count >= 22 else { return nil }
    let floor = max(0, bytes.count - 22 - 65_535)
    guard let end = stride(from: bytes.count - 22, through: floor, by: -1).first(where: { u32($0) == 0x0605_4b50 }),
      let count = u16(end + 10), var at = u32(end + 16)
    else { return nil }
    for _ in 0..<count {
      guard u32(at) == 0x0201_4b50, let method = u16(at + 10), let packed = u32(at + 20), let size = u32(at + 24),
        let nameLength = u16(at + 28), let extra = u16(at + 30), let comment = u16(at + 32), let local = u32(at + 42),
        at + 46 + nameLength <= bytes.count
      else { return nil }
      if String(decoding: bytes[(at + 46)..<(at + 46 + nameLength)], as: UTF8.self) == name {
        guard size <= largest, packed <= largest, u32(local) == 0x0403_4b50, let localName = u16(local + 26),
          let localExtra = u16(local + 28)
        else { return nil }
        let start = local + 30 + localName + localExtra
        guard start + packed <= bytes.count else { return nil }
        let raw = Array(bytes[start..<(start + packed)])
        switch method {
        case 0: return Data(raw)
        case 8: return inflate(raw, size: size)
        default: return nil
        }
      }
      at += 46 + nameLength + extra + comment
    }
    return nil
  }

  // Compression's ZLIB is raw DEFLATE, as ZIP stores it.
  private static func inflate(_ raw: [UInt8], size: Int) -> Data? {
    guard size > 0 else { return Data() }
    var out = [UInt8](repeating: 0, count: size)
    let written = compression_decode_buffer(&out, size, raw, raw.count, nil, COMPRESSION_ZLIB)
    return written == size ? Data(out) : nil
  }
}
