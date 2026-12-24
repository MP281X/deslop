archive_iphone() {
  prepare_iphone
  # Prebuild writes the config's version into Info.plist. The archive's version settings apply to the app and its extensions alike.
  plutil -replace CFBundleShortVersionString -string '$(MARKETING_VERSION)' ios/*/Info.plist
  plutil -replace CFBundleVersion -string '$(CURRENT_PROJECT_VERSION)' ios/*/Info.plist
  TIMEFORMAT='Xcode archive: %3Rs'
  time xcodebuild_cached archive -workspace "$workspace" -scheme "$scheme" -configuration Release -destination 'generic/platform=iOS' \
    -archivePath "$1" "DEVELOPMENT_TEAM=$APPLE_TEAM_ID" CODE_SIGN_IDENTITY=- AD_HOC_CODE_SIGNING_ALLOWED=YES \
    "MARKETING_VERSION=0.1.$RELEASE_NUMBER" "CURRENT_PROJECT_VERSION=$RELEASE_NUMBER"
  keep_jsi_slice
}
