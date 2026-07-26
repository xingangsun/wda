#!/bin/bash

# ================= 配置区域 =================
# 1. 你通过 xcodebuild 产生的 .app 文件路径
APP_PATH="WebDriverAgentRunner-Runner.app"                                  

# 2. 输出的 .ipa 文件名称或路径
IPA_NAME="WebDriverAgentRunner-Runner.ipa"                                

# 3. 你的个人证书名称（在“钥匙串访问”中可以找到完整名称）
CERT_NAME="Apple Development: xsuns@qq.com (U3V2W9AVBA)" 

# 4. 你的个人描述文件路径 (.mobileprovision)
MOBILE_PROVISION="/Users/sunxg/Library/Developer/Xcode/UserData/Provisioning Profiles/d5d79cbb-f0bf-416d-b25d-3cb7f4cecc12.mobileprovision"              
# ============================================
echo "🚀 开始执行 WDA 深度打包和签名流程..."

# 1. 准备 Payload 目录
rm -rf Payload
mkdir Payload
cp -R "$APP_PATH" Payload/

APP_NAME=$(basename "$APP_PATH")
TARGET_APP="Payload/$APP_NAME"

# 2. 解析描述文件，提取权限和 Bundle ID
echo "🔐 提取 Entitlements 权限信息..."
security cms -D -i "$MOBILE_PROVISION" > temp_profile.plist
/usr/libexec/PlistBuddy -x -c 'Print :Entitlements' temp_profile.plist > entitlements.plist

# 从描述文件中提取 TeamID.BundleID
APP_ID_PREFIX=$(/usr/libexec/PlistBuddy -c 'Print :Entitlements:application-identifier' temp_profile.plist)
# 剥离 TeamID，获取纯净的 Bundle ID
BUNDLE_ID=$(echo "$APP_ID_PREFIX" | cut -d'.' -f2-)
echo "🔍 描述文件绑定的 Bundle ID 为: $BUNDLE_ID"

# 3. 强制修改 Info.plist 中的 Bundle ID，使其与描述文件完全对齐
echo "📝 对齐 Info.plist 中的 Bundle ID..."
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier $BUNDLE_ID" "$TARGET_APP/Info.plist"

# 4. 注入描述文件
echo "📄 注入 embedded.mobileprovision..."
cp "$MOBILE_PROVISION" "$TARGET_APP/embedded.mobileprovision"

# 5. 深度递归签名 (专门针对 WDA 内部的 XCTest 和 Frameworks)
# 必须从内向外签名：先签名动态库和插件，最后签名主程序
echo "✍️  深度递归签名内部组件 (Frameworks, PlugIns, dylibs)..."
# 查找所有需要签名的内部组件（忽略符号链接，防止死循环）
find -d "$TARGET_APP" \( -name "*.framework" -o -name "*.dylib" -o -name "*.appex" -o -name "*.xctest" \) -type d -o -type f | while read file; do
    if [ -e "$file" ]; then
        echo "   -> 签名: $(basename "$file")"
        codesign -f -s "$CERT_NAME" "$file"
    fi
done

# 6. 签名主应用程序 (带上 Entitlements)
echo "✍️  签名主应用程序..."
codesign -f -s "$CERT_NAME" --entitlements entitlements.plist "$TARGET_APP"

# 7. 验证签名结果
echo "🔎 验证主程序签名..."
codesign -v --strict "$TARGET_APP"
if [ $? -ne 0 ]; then
    echo "❌ 签名验证失败，请检查证书或文件！"
    exit 1
fi

# 8. 打包成 .ipa 压缩包
echo "📦 正在打包为 $IPA_NAME..."
zip -qr "$IPA_NAME" Payload

# 9. 清理临时文件
echo "🧹 清理临时文件..."
rm -rf Payload temp_profile.plist entitlements.plist

echo "✅ 打包并签名完成！成功生成: $IPA_NAME"