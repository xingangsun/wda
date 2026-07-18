const { execSync } = require('child_process');
const fs = require('fs-extra'); // 建议安装: npm i fs-extra
const path = require('path');
const extract = require('extract-zip');
const {ZipArchive} = require('archiver');

const PREBUILT_DIR = '/Users/sunxg/Downloads/prebuilt';
// ================= 配置参数 =================
const SOUR_PATH = path.join(PREBUILT_DIR, 'WebDriverAgentRunner-Runner.app'); // 待签名的 .app 文件夹路径
const APP_PATH = path.join(PREBUILT_DIR, 'IPA/Payload/WebDriverAgentRunner-Runner.app'); //
const MOBILEPROVISION_PATH =
  '/Users/sunxg/Library/Developer/Xcode/UserData/Provisioning Profiles/30747952-4cf1-4e0a-b327-f40d6b0e93c8.mobileprovision'; // 描述文件
const SIGNING_IDENTITY = 'Apple Development: xsuns@qq.com (U3V2W9AVBA)'; // 证书名称或 Hash
const NEW_BUNDLE_ID = 'com.temu.WebDriverAgentRunner'; // 可选：新 Bundle ID (不改传 null)
// ============================================

const TEMP_DIR = path.join(PREBUILT_DIR, 'temp_entitlements');

fs.copySync(SOUR_PATH, APP_PATH);

// 辅助函数：ZIP 压缩
function zipDirectory(sourceDir, outPath) {
  const archive = new ZipArchive({ zlib: { level: 9 } });
  const stream = fs.createWriteStream(outPath);

  return new Promise((resolve, reject) => {
    archive
      .directory(sourceDir, false)
      .on('error', (err) => reject(err))
      .pipe(stream);

    stream.on('close', () => resolve());
    archive.finalize();
  });
}

async function resignAppFolder() {
  try {
    if (!fs.existsSync(APP_PATH)) {
      throw new Error(`未找到 .app 目录: ${APP_PATH}`);
    }

    fs.ensureDirSync(TEMP_DIR);
    console.log(`开始为 ${APP_PATH} 进行重签名...`);

    // 1. 移除旧的签名信息
    const codeSigPath = path.join(APP_PATH, '_CodeSignature');
    if (fs.existsSync(codeSigPath)) {
      console.log('清理旧签名文件...');
      fs.removeSync(codeSigPath);
    }

    // 2. 替换描述文件 (如果是 iOS App)
    const targetProvision = path.join(APP_PATH, 'embedded.mobileprovision');
    if (fs.existsSync(MOBILEPROVISION_PATH)) {
      console.log('替换描述文件 (embedded.mobileprovision)...');
      fs.copySync(MOBILEPROVISION_PATH, targetProvision);
    }

    // 3. 提取并生成新的 Entitlements.plist
    const entitlementsPlist = path.join(TEMP_DIR, 'entitlements.plist');
    if (fs.existsSync(targetProvision)) {
      console.log('提取 Entitlements...');
      execSync(`security cms -D -i "${targetProvision}" > "${TEMP_DIR}/provision_decoded.plist"`);
      execSync(
        `plutil -extract Entitlements xml1 -o "${entitlementsPlist}" "${TEMP_DIR}/provision_decoded.plist"`,
      );
    }

    // 4. 修改 Bundle ID (可选)
    if (NEW_BUNDLE_ID) {
      console.log(`修改 Bundle ID 为: ${NEW_BUNDLE_ID}`);
      const infoPlistPath = path.join(APP_PATH, 'Info.plist');
      execSync(`plutil -replace CFBundleIdentifier -string "${NEW_BUNDLE_ID}" "${infoPlistPath}"`);
    }

    // 5. 签名 App 内部的动态库、Framework、PlugIns (必须由内向外签名)
    // 我们需要找出所有需要签名的子包（.framework, .dylib, .appex）
    console.log('查找并签名内部组件...');

    // 常见的动态库及插件存放目录
    const subDirs = ['Frameworks', 'PlugIns', 'SharedSupport'];
    subDirs.forEach((subDir) => {
      const subDirPath = path.join(APP_PATH, subDir);
      if (fs.existsSync(subDirPath)) {
        const files = fs.readdirSync(subDirPath);
        files.forEach((file) => {
          const filePath = path.join(subDirPath, file);
          const ext = path.extname(file);

          // 过滤出需要签名的类型
          if (['.framework', '.dylib', '.appex', '.xpc'].includes(ext)) {
            console.log(`-> 签名子组件: ${subDir}/${file}`);
            // 子组件一般不需要特定的 entitlements，直接用证书硬签即可
            execSync(`codesign --force --sign "${SIGNING_IDENTITY}" "${filePath}"`);
          }
        });
      }
    });

    // 6. 签名主程序 (主程序需要带上刚刚提取的 entitlements)
    console.log('正在签名主程序...');
    let signCmd = `codesign --force --sign "${SIGNING_IDENTITY}"`;
    if (fs.existsSync(entitlementsPlist)) {
      signCmd += ` --entitlements "${entitlementsPlist}"`;
    }
    signCmd += ` "${APP_PATH}"`;

    execSync(signCmd);

    // 7. 验证签名是否成功
    console.log('验证签名状态...');
    const verifyResult = execSync(`codesign --verify --verbose "${APP_PATH}"`).toString();
    console.log(verifyResult || '签名验证通过！');

    // 8. 重新打包成 IPA
    console.log('6. 正在打包成新 IPA...');
    const IPA_DIR = path.join(TEMP_DIR, 'IPA');
    const OUTPUT_IPA = path.join(TEMP_DIR, 'WebDriverAgentRunner-Runner1.ipa');
    await zipDirectory(IPA_DIR, OUTPUT_IPA);

    console.log('🎉 .app 重签名完成！');
  } catch (error) {
    console.error('重签名失败:', error.message);
  } finally {
    // 清理临时生成的描述文件解析目录
    // if (fs.existsSync(TEMP_DIR)) fs.removeSync(TEMP_DIR);
  }
}

resignAppFolder();
