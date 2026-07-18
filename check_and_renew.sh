#!/bin/bash

# ================= 配置区域 =================
# 1. 你的 WDA 项目目录 (包含 WebDriverAgent.xcodeproj 的目录)
WDA_PROJECT_DIR="/Users/sunxg/projects/WebDriverAgent"

# 2. 描述文件路径 (可以是单独的 mobileprovision，也可以是 Payload/xxx.app/embedded.mobileprovision)
MOBILE_PROVISION="/Users/sunxg/Library/Developer/Xcode/UserData/Provisioning Profiles/0022f308-e7f5-4ae0-b5f0-eeef9681f046.mobileprovision"

# 3. 你的重新签名/打包脚本的路径 (即上一轮回答中我们写的那个 sign_and_package.sh)
RESIGN_SCRIPT_PATH="./sign_and_package.sh"
# ============================================
echo "⏳ 正在检查证书签名有效期..."

# 1. 检查描述文件是否存在
if [ ! -f "$MOBILE_PROVISION" ]; then
    echo "⚠️ 描述文件不存在: $MOBILE_PROVISION"
    echo "将直接触发重新生成流程..."
    NEEDS_RENEW=true
else
    # 2. 尝试提取 ExpirationDate
    # 屏蔽错误输出，如果解析出包含 "Error" 字样，说明解析失败
    EXP_DATE_STRING=$(security cms -D -i "$MOBILE_PROVISION" 2>/dev/null | /usr/libexec/PlistBuddy -c "Print :ExpirationDate" /dev/stdin 2>&1)
    
    if [[ "$EXP_DATE_STRING" == *"Error"* ]] || [ -z "$EXP_DATE_STRING" ]; then
        echo "❌ 无法解析描述文件日期。文件可能已损坏。将直接触发重新生成..."
        NEEDS_RENEW=true
    else
        # 将苹果的日期格式转换为 Unix 时间戳
        EXP_TIMESTAMP=$(date -j -f "%a %b %d %T %Z %Y" "$EXP_DATE_STRING" "+%s" 2>/dev/null)
        
        if [ -z "$EXP_TIMESTAMP" ]; then
            echo "❌ 日期格式转换失败，原始数据为: $EXP_DATE_STRING。触发重新生成..."
            NEEDS_RENEW=true
        else
            NOW_TIMESTAMP=$(date "+%s")
            # 计算剩余时间 (秒)
            TIME_LEFT=$((EXP_TIMESTAMP - NOW_TIMESTAMP))
            DAYS_LEFT=$((TIME_LEFT / 86400))
            HOURS_LEFT=$(((TIME_LEFT % 86400) / 3600))
            
            echo "📅 到期时间: $EXP_DATE_STRING"
            
            # 如果剩余时间小于 24 小时 (86400秒) 或者已经过期 (负数)，则需要更新
            if [ $TIME_LEFT -lt 86400 ]; then
                echo "⚠️ 签名已过期或即将在 24 小时内过期！(剩余 ${DAYS_LEFT}天 ${HOURS_LEFT}小时)"
                NEEDS_RENEW=true
            else
                echo "✅ 签名有效。距离过期还有: ${DAYS_LEFT} 天 ${HOURS_LEFT} 小时。"
                NEEDS_RENEW=false
            fi
        fi
    fi
fi

# ================= 触发自动更新逻辑 =================
if [ "$NEEDS_RENEW" = true ]; then
    echo "🔄 开始自动重新生成签名与描述文件..."
    
    if [ ! -d "$WDA_PROJECT_DIR" ]; then
        echo "❌ 找不到 WDA 项目目录: $WDA_PROJECT_DIR"
        exit 1
    fi
    
    cd "$WDA_PROJECT_DIR" || exit
    
    echo "🔨 正在调用 xcodebuild 获取最新描述文件并编译..."
    echo "📜 编译日志将保存在: $WDA_PROJECT_DIR/xcodebuild_log.txt"
    
    # 移除 > /dev/null，将日志重定向到文件以便排查错误
    xcodebuild build-for-testing \
      -project /Users/sunxg/projects/WebDriverAgent/WebDriverAgent.xcodeproj \
      -scheme WebDriverAgentRunner \
      -destination "generic/platform=iOS" \
      -allowProvisioningUpdates \
      DEVELOPMENT_TEAM="SAA2P77873" \
      CODE_SIGN_IDENTITY="Apple Development" \
      > xcodebuild_log.txt 2>&1
      
    if [ $? -eq 0 ]; then
        echo "✅ xcodebuild 构建并更新描述文件成功！"
        
        # 获取最新下发的描述文件
        LATEST_PROVISION=$(ls -t ~/Library/MobileDevice/Provisioning\ Profiles/*.mobileprovision 2>/dev/null | head -n 1)
        
        if [ -n "$LATEST_PROVISION" ]; then
            cp "$LATEST_PROVISION" "$MOBILE_PROVISION"
            echo "📄 已提取最新的描述文件。"
        else
            echo "⚠️ 未在系统中找到新生成的 .mobileprovision 文件，可能会导致打包使用旧文件。"
        fi
        
        # 触发你的重签名和打包脚本
        echo "⚙️ 正在执行打包脚本..."
        bash "$RESIGN_SCRIPT_PATH"
    else
        echo "❌ xcodebuild 自动更新失败！"
        echo "🔍 以下是导致失败的具体原因 (截取最后20行日志)："
        echo "---------------------------------------------------"
        tail -n 20 xcodebuild_log.txt
        echo "---------------------------------------------------"
        echo "💡 提示：请根据上述报错检查是否 TeamID 填错、Xcode 未登录账号，或者项目 Bundle ID 冲突。"
        exit 1
    fi
else
    echo "🚀 签名仍在使用期内，无需更新。可直接安装。"
fi