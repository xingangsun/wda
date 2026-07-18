const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

/**
 * 将 .app 文件签名并打包为 .ipa 文件
 * @param {string} appPath - .app 文件的路径
 * @param {string} outputIpaPath - 输出的 .ipa 文件路径
 * @param {string} signingIdentity - 签名证书的名称或SHA-1哈希值
 * @param {string} mobileProvisionPath - .mobileprovision 描述文件路径 (可选)
 */
function buildIpa(appPath, outputIpaPath, signingIdentity, mobileProvisionPath = null) {
    // 1. 检查输入文件是否存在
    if (!fs.existsSync(appPath)) {
        console.error(`错误: 找不到 .app 文件: ${appPath}`);
        process.exit(1);
    }

    // 2. 创建临时目录
    const tempDir = path.join(path.dirname(appPath), 'temp_ipa_build');
    const payloadDir = path.join(tempDir, 'Payload');
    const appName = path.basename(appPath);

    console.log(`📦 开始打包 ${appName} -> ${outputIpaPath}`);

    try {
        // 3. 清理并创建 Payload 目录
        if (fs.existsSync(tempDir)) {
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
        fs.mkdirSync(payloadDir, { recursive: true });

        // 4. 将 .app 复制到 Payload 目录
        console.log('📋 复制 .app 文件...');
        execSync(`cp -R "${appPath}" "${payloadDir}/"`, { stdio: 'inherit' });

        // 5. （可选）使用 .mobileprovision 文件签名
        if (mobileProvisionPath && fs.existsSync(mobileProvisionPath)) {
            console.log('📜 使用描述文件签名...');
            const provisionDest = path.join(payloadDir, appName, 'embedded.mobileprovision');
            execSync(`cp "${mobileProvisionPath}" "${provisionDest}"`, { stdio: 'inherit' });
        }

        // 6. 使用 codesign 对 .app 进行签名
        console.log(`🔐 使用证书 "${signingIdentity}" 签名...`);
        const appBundlePath = path.join(payloadDir, appName);
        // 注意: 如果使用描述文件，可能需要指定 --entitlements 参数
        let signCommand = `codesign -f -s "${signingIdentity}" "${appBundlePath}"`;
        if (mobileProvisionPath && fs.existsSync(mobileProvisionPath)) {
            // 可从 .mobileprovision 提取 entitlements，此处为简化，仅做基本签名
            // 实际项目中可能需要使用 security 命令解析出 entitlements.plist
        }
        execSync(signCommand, { stdio: 'inherit' });

        // 7. 将 Payload 文件夹压缩为 .ipa
        console.log('📦 打包为 IPA...');
        // 先进入 tempDir，确保 zip 包内直接包含 Payload 文件夹
        const zipCommand = `cd "${tempDir}" && zip -r "${path.basename(outputIpaPath)}" "Payload"`;
        execSync(zipCommand, { stdio: 'inherit' });

        // 8. 将生成的 IPA 移动到目标位置
        const tempIpaPath = path.join(tempDir, path.basename(outputIpaPath));
        if (fs.existsSync(tempIpaPath)) {
            fs.renameSync(tempIpaPath, outputIpaPath);
            console.log(`✅ 成功生成 IPA: ${outputIpaPath}`);
        }

        // 9. 清理临时目录
        fs.rmSync(tempDir, { recursive: true, force: true });

    } catch (error) {
        console.error('❌ 打包失败:', error.message);
        // 清理临时目录
        if (fs.existsSync(tempDir)) {
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
        process.exit(1);
    }
}

// --- 使用示例 ---
// 请根据你的实际情况修改以下参数
const appFilePath = '/Users/sunxg/Downloads/prebuilt/WebDriverAgentRunner-Runner.app';              // .app 文件路径
const ipaOutputPath = '/Users/sunxg/Downloads/prebuilt/WebDriverAgentRunner-Runner1.ipa';                 // 输出的 .ipa 路径
const certificate = 'Apple Development: xsuns@qq.com (U3V2W9AVBA)'; // 你的签名证书名称

// 如果有 .mobileprovision 文件，可以指定路径，否则设为 null
const provisionFile = '/Users/sunxg/Library/Developer/Xcode/UserData/Provisioning Profiles/30747952-4cf1-4e0a-b327-f40d6b0e93c8.mobileprovision';   

// 执行打包
buildIpa(appFilePath, ipaOutputPath, certificate, provisionFile);