Pod::Spec.new do |s|
  s.name           = 'DeslopShare'
  s.version        = '1.0.0'
  s.summary        = 'The queue behind the share sheets of the mobile apps that have one.'
  s.author         = 'mp281x'
  s.homepage       = 'https://github.com/MP281X/deslop'
  s.platforms      = {
    :ios => '27.1',
  }
  s.source         = { :path => '.' }
  s.static_framework = true

  s.dependency 'DeslopComponents'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }
  s.source_files = '**/*.swift'
end
