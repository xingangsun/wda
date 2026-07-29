security find-identity -v -p codesigning
# 86B425E28B6C3026BC6CF481806F43D7ADCAEC04 "Apple Development: xsuns@qq.com (U3V2W9AVBA)"

# 如果是工作空间(.xcworkspace)，将 -project 换成 -workspace
# Automatic Manual 30747952-4cf1-4e0a-b327-f40d6b0e93c8
xcodebuild archive \
  -project /Users/sunxg/projects/WebDriverAgent/WebDriverAgent.xcodeproj \
  -scheme WebDriverAgentRunner \
  -configuration Debug \
  -archivePath ./build/MyApp.xcarchive \
  DEVELOPMENT_TEAM="SAA2P77873" \
  CODE_SIGN_STYLE="Automatic" \
  PROVISIONING_PROFILE_SPECIFIER="" \
  CODE_SIGN_IDENTITY="Apple Development" \
  -allowProvisioningUpdates


xcodebuild archive \
  -project /Users/sunxg/projects/WebDriverAgent/WebDriverAgent.xcodeproj \
  -scheme WebDriverAgentRunner \
  -configuration Debug \
  -archivePath ./build/MyApp.xcarchive \
  DEVELOPMENT_TEAM="SAA2P77873" \
  CODE_SIGN_STYLE="Automatic" \
  CODE_SIGN_IDENTITY="Apple Development" \
  -allowProvisioningUpdates


xcodebuild archive \
  -project /Users/sunxg/projects/WebDriverAgent/WebDriverAgent.xcodeproj \
  -scheme WebDriverAgentRunner \
  -configuration Debug \
  -archivePath ./build/MyApp.xcarchive \
  DEVELOPMENT_TEAM="SAA2P77873" \
  CODE_SIGN_STYLE="Automatic" \
  CODE_SIGN_IDENTITY="Apple Development" \
  -allowProvisioningUpdates

# com.temu.WebDriverAgentRunner.xctrunner

# xcrun devicectl device install app --device 00008150-001241D83480401C  /Users/sunxg/Library/Developer/Xcode/DerivedData/WebDriverAgent-etlbumadmeccnahhqvfaheflnoob/Build/Intermediates.noindex/ArchiveIntermediates/WebDriverAgentRunner/BuildProductsPath/Debug-iphoneos/WebDriverAgentRunner-Runner.app
# xcrun devicectl device install app --device 00008150-001241D83480401C  /Users/sunxg/projects/WebDriverAgent/wdaBuild/Build/Products/Debug-iphoneos/WebDriverAgentRunner-Runner.app
# xcrun devicectl device install app --device 00008150-001241D83480401C /Users/sunxg/Downloads/prebuilt/WebDriverAgentRunner-Runner.app
xcrun devicectl device install app --device 00008150-001241D83480401C /Users/sunxg/Downloads/WebDriverAgentRunner-Runner1.ipa


xcodebuild clean build-for-testing \
  -project /Users/sunxg/projects/WebDriverAgent/WebDriverAgent.xcodeproj \
  -derivedDataPath ./DerivedData \
  -scheme WebDriverAgentRunner \
  -destination "generic/platform=iOS" \
  CODE_SIGNING_ALLOWED=NO ARCHS=arm64

