const { execSync } = require('child_process');
const fs = require('fs-extra'); // 建议安装 npm i fs-extra 方便文件操作，或用原生 fs
const path = require('path');
const extract = require('extract-zip');
const archiver = require('archiver');

// ================= 配置参数 =================
const IPA_PATH = path.join(__dirname, 'input.ipa'); // 待签名的 IPA
const MOBILEPROVISION_PATH = path.join(__dirname, 'embedded.mobileprovision'); // 你的描述文件
const SIGNING_IDENTITY = 'Apple Development: Your Name (XXXXXX)'; // 证书名称 (可在 Keychain 中找到)
const OUTPUT_IPA = path.join(__dirname, 'output.ipa'); // 输出路径
const NEW_BUNDLE_ID = 'com.example.newbundleid'; // 可选：新 Bundle ID (不改传 null)
// ============================================

const TEMP_DIR = path.join(__dirname, 'temp_resign');

async function resign() {
    try {
        // 1. 清理并创建临时工作目录
        if (fs.existsSync(TEMP_DIR)) fs.removeSync(TEMP_DIR);
        fs.ensureDirSync(TEMP_DIR);

        console.log('1. 正在解压 IPA...');
        await extract(IPA_PATH, { dir: TEMP_DIR });

        // 寻找 .app 目录
        const payloadDir = path.join(TEMP_DIR, 'Payload');
        const apps = fs.readdirSync(payloadDir).filter(file => file.endsWith('.app'));
        if (apps.length === 0) throw new Error('未找到 .app 目录');
        const appPath = path.join(payloadDir, apps[0]);

        console.log(`找到 App: ${appPath}`);

        // 2. 移除旧的签名文件夹
        const codeSigPath = path.join(appPath, '_CodeSignature');
        if (fs.existsSync(codeSigPath)) fs.removeSync(codeSigPath);

        // 3. 替换 mobileprovision 描述文件
        console.log('2. 替换描述文件...');
        const targetProvision = path.join(appPath, 'embedded.mobileprovision');
        fs.copySync(MOBILEPROVISION_PATH, targetProvision);

        // 4. 生成新的 Entitlements.plist
        console.log('3. 提取 Entitlements...');
        const entitlementsPlist = path.join(TEMP_DIR, 'entitlements.plist');
        // 使用 security 命令从描述文件中提取 XML 格式的 entitlements
        execSync(`security cms -D -i "${targetProvision}" > "${TEMP_DIR}/provision_decoded.plist"`);
        execSync(`plutil -extract Entitlements xml1 -o "${entitlementsPlist}" "${TEMP_DIR}/provision_decoded.plist"`);

        // 5. 修改 Bundle ID (可选)
        if (NEW_BUNDLE_ID) {
            console.log(`修改 Bundle ID 为: ${NEW_BUNDLE_ID}`);
            const infoPlistPath = path.join(appPath, 'Info.plist');
            execSync(`plutil -replace CFBundleIdentifier -string "${NEW_BUNDLE_ID}" "${infoPlistPath}"`);
        }

        // 6. 重新签名内部组件 (Frameworks, dylibs 等)
        console.log('4. 签名内部 Frameworks & Plugins...');
        const frameworksPath = path.join(appPath, 'Frameworks');
        if (fs.existsSync(frameworksPath)) {
            const frameworks = fs.readdirSync(frameworksPath);
            for (const fw of frameworks) {
                const fwPath = path.join(frameworksPath, fw);
                // 内部的 framework 同样需要签名，且必须在主程序签名之前进行
                console.log(`-> 签名 Framework: ${fw}`);
                execSync(`codesign --force --sign "${SIGNING_IDENTITY}" "${fwPath}"`);
            }
        }

        // 7. 签名主程序
        console.log('5. 签名主程序...');
        execSync(`codesign --force --sign "${SIGNING_IDENTITY}" --entitlements "${entitlementsPlist}" "${appPath}"`);

        // 8. 重新打包成 IPA
        console.log('6. 正在打包成新 IPA...');
        await zipDirectory(TEMP_DIR, OUTPUT_IPA);

        console.log(`🎉 签名成功！新文件已输出至: ${OUTPUT_IPA}`);

    } catch (error) {
        console.error('签名失败:', error);
    } finally {
        // 清理临时文件
        if (fs.existsSync(TEMP_DIR)) fs.removeSync(TEMP_DIR);
    }
}

// 辅助函数：ZIP 压缩
function zipDirectory(sourceDir, outPath) {
    const archive = archiver('zip', { zlib: { level: 9 } });
    const stream = fs.createWriteStream(outPath);

    return new Promise((resolve, reject) => {
        archive
            .directory(sourceDir, false)
            .on('error', err => reject(err))
            .pipe(stream);

        stream.on('close', () => resolve());
        archive.finalize();
    });
}

resign();