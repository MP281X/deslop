prepare_iphone() {
  local workspaces
  TIMEFORMAT='Expo prebuild: %3Rs'
  time vp exec deslop-iphone prepare
  # Expo reads its factory from the scene delegate, on the same actor as UIKit.
  sed -i "" "s/, ExpoReactNativeFactoryProvider/, @MainActor ExpoReactNativeFactoryProvider/" ios/*/AppDelegate.swift
  # CocoaPods knows both the app (including every extension) and the modules we build from this checkout.
  grep -q '^post_integrate do |installer| # Deslop Swift' ios/Podfile || cat >> ios/Podfile <<'RUBY'

post_integrate do |installer| # Deslop Swift
  names = Dir.glob(['../../../packages/*/ios/*.podspec', '../src/modules/*/ios/*.podspec'], base: __dir__).map { |file| File.basename(file, '.podspec') }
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
  pods_cache
  TIMEFORMAT='CocoaPods install: %3Rs'
  time (cd ios && CP_CACHE_DIR=$pods pod install)
  workspaces=(ios/*.xcworkspace)
  workspace=${workspaces[0]}
  scheme=$(basename "$workspace" .xcworkspace)
  # Xcode keys each compilation by its inputs' content and its compiler, with the app's folders mapped out of the key,
  # so every app and later run on this Xcode shares the store. A changed input misses.
  # The whole checkout is mapped too: replaying a Swift warning crashes Xcode when one batch mixes mapped and unmapped files, such as ios and src/modules.
  cache=(COMPILATION_CACHE_ENABLE_CACHING=YES "COMPILATION_CACHE_CAS_PATH=$RUNNER_TEMP/native-cache/cas" COMPILATION_CACHE_LIMIT_SIZE=4G
    CLANG_ENABLE_PREFIX_MAPPING=YES CLANG_ENABLE_PROJECT_PREFIX_MAPPING=YES SWIFT_ENABLE_PREFIX_MAPPING=YES SWIFT_ENABLE_PROJECT_PREFIX_MAPPING=YES
    "SWIFT_OTHER_PREFIX_MAPPINGS=$DESLOP_ROOT=/^repo" COMPILATION_CACHE_ENABLE_DIAGNOSTIC_REMARKS=YES)
  reuse_jsi_slice
}
