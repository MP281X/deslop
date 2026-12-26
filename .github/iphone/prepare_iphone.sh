prepare_iphone() {
  local workspaces
  TIMEFORMAT='Expo prebuild: %3Rs'
  time vp exec deslop-iphone prepare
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
