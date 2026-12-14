Pod::Spec.new do |s|
  s.name = 'PortfolioNative'
  s.version = '1.0.0'
  s.summary = 'Portfolio prints its bundled CV.'
  s.author = 'mp281x'
  s.homepage = 'https://github.com/MP281X/deslop'
  s.platforms = { :ios => '26.0' }
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'UIKit'
  s.source_files = '*.swift'
end
