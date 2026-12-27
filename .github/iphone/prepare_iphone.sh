prepare_iphone() {
  local workspaces
  TIMEFORMAT='Expo prebuild: %3Rs'
  time vp exec deslop-iphone prepare
  # Expo reads its factory from the scene delegate, on the same actor as UIKit.
  sed -i "" "s/, ExpoReactNativeFactoryProvider/, @MainActor ExpoReactNativeFactoryProvider/" ios/*/AppDelegate.swift
  # Expo discovers inline modules, not their background URLSession subscribers. Register before launch returns, even on a background wake.
  if [[ -d src/targets/share ]] && ! grep -q 'registerSubscriber(ShareSubscriber())' ios/*/AppDelegate.swift; then
    sed -i "" '1i\
internal import ExpoModulesCore
/return super.application(application, didFinishLaunchingWithOptions:/i\
    ExpoAppDelegateSubscriberRepository.registerSubscriber(ShareSubscriber())
' ios/*/AppDelegate.swift
    grep -q 'registerSubscriber(ShareSubscriber())' ios/*/AppDelegate.swift
  fi
  # CocoaPods knows both the app (including every extension) and the modules we build from this checkout.
  grep -q '^post_integrate do |installer| # Deslop Swift' ios/Podfile || cat >> ios/Podfile <<'RUBY'

post_integrate do |installer| # Deslop Swift
  names = Dir.glob('../../../packages/*/ios/*.podspec', base: __dir__).map { |file| File.basename(file, '.podspec') }
  (installer.aggregate_targets.map(&:user_project).uniq + [installer.pods_project]).each do |project|
    project.targets.each do |target|
      next if project == installer.pods_project && !names.include?(target.name)
      target.build_configurations.each do |config|
        config.build_settings['SWIFT_VERSION'] = '6.0'
        config.build_settings['SWIFT_TREAT_WARNINGS_AS_ERRORS'] = 'YES'
        # Imported Expo and React headers are Clang's diagnostics, not our Swift's.
        flags = Array(config.build_settings.fetch('OTHER_SWIFT_FLAGS', '$(inherited)'))
        config.build_settings['OTHER_SWIFT_FLAGS'] = flags + ['-Xcc', '-w'] unless flags.last(2) == ['-Xcc', '-w']
      end
    end
    project.save
  end
end
RUBY
  TIMEFORMAT='CocoaPods install: %3Rs'
  time (cd ios && pod install)
  workspaces=(ios/*.xcworkspace)
  workspace=${workspaces[0]}
  scheme=$(basename "$workspace" .xcworkspace)
}
