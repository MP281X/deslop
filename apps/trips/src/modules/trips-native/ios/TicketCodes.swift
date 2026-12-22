import CoreImage
import PDFKit
import UIKit
import Vision

// The codes on a ticket, each cut out as printed with the text of its page, which tells whose it is.
struct TicketCodes {
  struct Found {
    let png: Data
    let text: String
  }

  static let pages = 8

  // Every code in reading order: page by page, then down and across each page. A page that cannot be drawn leaves out only its own.
  static func read(_ data: Data, pdf: Bool) -> [Found] {
    guard let detector = CIDetector(
      ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])
    else { return [] }
    guard pdf else { return UIImage(data: data).map { codes(on: $0, text: "", detector: detector) } ?? [] }
    guard let document = PDFDocument(data: data), !document.isLocked else { return [] }
    return (0..<min(document.pageCount, pages)).flatMap { index in
      autoreleasepool {
        guard let page = document.page(at: index) else { return [Found]() }
        let image = page.thumbnail(of: CGSize(width: 1800, height: 1800), for: .cropBox)
        return codes(on: image, text: page.string ?? "", detector: detector)
      }
    }
  }

  private static func codes(on image: UIImage, text: String, detector: CIDetector) -> [Found] {
    guard let source = CIImage(image: image)?.oriented(CGImagePropertyOrientation(image.imageOrientation)) else { return [] }
    let context = CIContext()
    let codes = detector.features(in: source).compactMap { $0 as? CIQRCodeFeature }
    // A photo or a scan prints its names only as a picture, read here so each code still finds its traveller.
    let text = codes.isEmpty || !text.isEmpty ? text : words(on: source)
    return codes
      // Core Image counts up from the foot of the page. Two codes on one line can sit a little apart.
      .sorted { one, other in
        abs(one.bounds.midY - other.bounds.midY) > min(one.bounds.height, other.bounds.height) / 2
          ? one.bounds.midY > other.bounds.midY : one.bounds.minX < other.bounds.minX
      }
      .compactMap { code in
        // Keep the original symbol, including binary payloads. Straighten its four corners, then add a white quiet zone.
        let upright = source.applyingFilter("CIPerspectiveCorrection", parameters: [
          "inputTopLeft": CIVector(cgPoint: code.topLeft), "inputTopRight": CIVector(cgPoint: code.topRight),
          "inputBottomLeft": CIVector(cgPoint: code.bottomLeft), "inputBottomRight": CIVector(cgPoint: code.bottomRight),
        ])
        let margin = max(upright.extent.width, upright.extent.height) / 24
        let white = CIImage(color: .white).cropped(to: upright.extent.insetBy(dx: -margin, dy: -margin))
        return context.pngRepresentation(
          of: upright.composited(over: white), format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB()
        ).map { Found(png: $0, text: text) }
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

private extension CGImagePropertyOrientation {
  init(_ orientation: UIImage.Orientation) {
    self = switch orientation {
    case .up: .up
    case .down: .down
    case .left: .left
    case .right: .right
    case .upMirrored: .upMirrored
    case .downMirrored: .downMirrored
    case .leftMirrored: .leftMirrored
    case .rightMirrored: .rightMirrored
    @unknown default: .up
    }
  }
}
