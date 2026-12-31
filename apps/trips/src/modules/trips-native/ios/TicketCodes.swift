import CoreImage
import PDFKit
import UIKit
import Vision

// The codes on a ticket, each drawn anew with the text of its page, which tells whose train it is.
struct TicketCodes {
  struct Found: Codable {
    // Under another name than the cut-outs kept before, so those are read again.
    let symbol: Data
    let text: String
  }

  // Keep the scan beside its immutable ticket, under the same sign-out and pruning rules.
  static func saved(_ url: URL) -> [Found] {
    let cache = url.appendingPathExtension("codes")
    if let data = try? Data(contentsOf: cache), let found = try? PropertyListDecoder().decode([Found].self, from: data) {
      return found
    }
    guard let data = try? Data(contentsOf: url) else { return [] }
    let found = read(data, pdf: url.pathExtension == "pdf")
    if !found.isEmpty, let bytes = try? PropertyListEncoder().encode(found) {
      try? bytes.write(to: cache, options: [.atomic, .completeFileProtection])
      // A sign-out or deletion may have overtaken the scanner.
      if !FileManager.default.fileExists(atPath: url.path) { try? FileManager.default.removeItem(at: cache) }
    }
    return found
  }

  static let pages = 8

  // Every code in reading order: page by page, then down and across each page. A page that cannot be drawn leaves out only its own.
  static func read(_ data: Data, pdf: Bool) -> [Found] {
    guard let detector = CIDetector(
      ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])
    else { return [] }
    guard pdf else { return CIImage(data: data, options: [.applyOrientationProperty: true]).map { codes(on: $0, text: "", detector: detector) } ?? [] }
    guard let document = PDFDocument(data: data), !document.isLocked else { return [] }
    return (0..<min(document.pageCount, pages)).flatMap { index in
      autoreleasepool {
        guard let page = document.page(at: index),
          let image = CIImage(image: page.thumbnail(of: CGSize(width: 1800, height: 1800), for: .cropBox))
        else { return [Found]() }
        return codes(on: image, text: page.string ?? "", detector: detector)
      }
    }
  }

  private static func codes(on source: CIImage, text: String, detector: CIDetector) -> [Found] {
    let context = CIContext()
    let codes = detector.features(in: source).compactMap { $0 as? CIQRCodeFeature }
    // A scan prints its words only as a picture, read here so each code still finds its train.
    let text = codes.isEmpty || !text.isEmpty ? text : words(on: source)
    return codes
      // Core Image counts up from the foot of the page. Two codes on one line can sit a little apart.
      .sorted { one, other in
        abs(one.bounds.midY - other.bounds.midY) > min(one.bounds.height, other.bounds.height) / 2
          ? one.bounds.midY > other.bounds.midY : one.bounds.minX < other.bounds.minX
      }
      .compactMap { code in
        // The same symbol drawn anew, a pixel to a square, whatever its payload: a page may leave pale seams between its squares. One without its description is cut out as printed, its four corners straightened.
        let upright = code.symbolDescriptor.flatMap {
          CIFilter(name: "CIBarcodeGenerator", parameters: ["inputBarcodeDescriptor": $0])?.outputImage
        } ?? source.applyingFilter("CIPerspectiveCorrection", parameters: [
          "inputTopLeft": CIVector(cgPoint: code.topLeft), "inputTopRight": CIVector(cgPoint: code.topRight),
          "inputBottomLeft": CIVector(cgPoint: code.bottomLeft), "inputBottomRight": CIVector(cgPoint: code.bottomRight),
        ])
        let margin = (max(upright.extent.width, upright.extent.height) / 24).rounded(.up)
        let white = CIImage(color: .white).cropped(to: upright.extent.insetBy(dx: -margin, dy: -margin))
        return context.pngRepresentation(
          of: upright.composited(over: white), format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB()
        ).map { Found(symbol: $0, text: text) }
      }
  }

  // What a picture says, line by line, each line from its left.
  private static func words(on image: CIImage) -> String {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    try? VNImageRequestHandler(ciImage: image).perform([request])
    return (request.results ?? [])
      .sorted { one, other in
        abs(one.boundingBox.midY - other.boundingBox.midY) > min(one.boundingBox.height, other.boundingBox.height) / 2
          ? one.boundingBox.midY > other.boundingBox.midY : one.boundingBox.minX < other.boundingBox.minX
      }
      .compactMap { $0.topCandidates(1).first?.string }
      .joined(separator: "\n")
  }
}
