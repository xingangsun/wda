import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

// 导入或实现一个简单的 plist 解析逻辑（可以使用第三方库如 plist，这里演示基础概念）
// 为了避免过度依赖，我们通过 macOS 自带的 security 命令和 plist 转换工具来处理

interface ProvisioningProfileInfo {
    isExpired: boolean;
    expireDate: Date;
    bundleId: string;
}

class WDASigner {
    // 基础配置
    private wdaProjectPath: string; // WebDriverAgent.xcodeproj 所在的目录
    private bundleId: string;       // 你为免费账号申请的唯一 WDA BundleID (如 com.yourname.wda)
    private teamId: string;         // 免费账号的 TeamID (可以在 Xcode 或生成的 Profile 中看到)
    private deviceUdid: string;     // 目标 iOS 设备的 UDID

    constructor(wdaPath: string, bundleId: string, teamId: string, udid: string) {
        this.wdaProjectPath = wdaPath;
        this.bundleId = bundleId;
        this.teamId = teamId;
        this.deviceUdid = udid;
    }

    /**
     * 核心执行流程
     */
    public async runAutoSignAndInstall() {
        console.log('🚀 开始检查 WDA 签名与安装状态...');

        // 1. 寻找本地的 mobileprovision 文件（通常在 ~/Library/MobileDevice/Provisioning Profiles/）
        const profilePath = this.findLocalProfile();

        let needRegenerate = false;

        if (!profilePath) {
            console.log('⚠️ 未找到对应的本地描述文件，将尝试自动触发生成...');
            needRegenerate = true;
        } else {
            // 2. 检查是否过期
            const profileInfo = this.parseProfile(profilePath);
            console.log(`📅 描述文件过期时间: ${profileInfo.expireDate.toLocaleString()}`);
            
            if (profileInfo.isExpired) {
                console.log('❌ 描述文件已过期！需要重新生成。');
                needRegenerate = true;
            } else {
                console.log('✅ 描述文件仍在有效期内。');
            }
        }

        // 3. 如果过期或不存在，触发 Xcode 自动更新/生成描述文件
        if (needRegenerate) {
            this.generateNewProfile();
        }

        // 4. 执行重签与编译打包
        this.buildAndSignWDA();

        // 5. 安装到设备 (需要安装有 tidevice 或 ios-deploy)
        this.installToDevice();
    }

    /**
     * 在本地检索属于当前 BundleId 的描述文件
     */
    private findLocalProfile(): string | null {
        const profileDir = path.join(process.env.HOME || '', 'Library/MobileDevice/Provisioning Profiles');
        if (!fs.existsSync(profileDir)) return null;

        const files = fs.readdirSync(profileDir);
        for (const file of files) {
            if (file.endsWith('.mobileprovision')) {
                const fullPath = path.join(profileDir, file);
                try {
                    const info = this.parseProfile(fullPath);
                    if (info.bundleId === this.bundleId || info.bundleId === '*') {
                        return fullPath;
                    }
                } catch (e) {
                    // 忽略解析失败的无关文件
                }
            }
        }
        return null;
    }

    /**
     * 解析描述文件（利用 macOS 的 security 和 plutil 命令）
     */
    private parseProfile(profilePath: string): ProvisioningProfileInfo {
        // 解密 CMS 格式的 mobileprovision 文件并转为 XML Plist 文本
        const xmlData = execSync(`security cms -D -i "${profilePath}"`, { stdio: 'pipe' }).toString();
        
        // 提取过期时间
        const expirationMatch = xmlData.match(/<key>ExpirationDate<\/key>\s*<date>([^<]+)<\/date>/);
        // 提取 Bundle ID
        const appIdMatch = xmlData.match(/<key>application-identifier<\/key>\s*<string>([^<]+)<\/string>/);

        if (!expirationMatch || !appIdMatch) {
            throw new Error('无法解析描述文件内容');
        }

        const expireDate = new Date(expirationMatch[1]);
        const fullAppId = appIdMatch[1]; // 格式通常为: TEAMID.com.domain.app
        const bundleId = fullAppId.substring(fullAppId.indexOf('.') + 1);

        // 提前 12 小时视作过期，防止临界点失效
        const isExpired = new Date().getTime() > (expireDate.getTime() - 12 * 60 * 60 * 1000);

        return {
            isExpired,
            expireDate,
            bundleId
        };
    }

    /**
     * 利用 xcodebuild 触发 Xcode 自动生成/刷新免费账号的描述文件
     */
    private generateNewProfile() {
        console.log('🔄 正在通过 xcodebuild 触发现代签名刷新 (这需要 Xcode 已登录你的 AppleID)...');
        try {
            // 通过 allowProvisioningUpdates 允许 Xcode 自动联机向苹果服务器申请更新免费签名
            // 同时指定我们的免费 TeamID 以及设备 UDID
            const cmd = `xcodebuild -project "${path.join(this.wdaProjectPath, 'WebDriverAgent.xcodeproj')}" \
                -scheme WebDriverAgentRunner \
                -destination "generic/platform=iOS,id=${this.deviceUdid}" \
                -allowProvisioningUpdates \
                DEVELOPMENT_TEAM=${this.teamId} \
                PRODUCT_BUNDLE_IDENTIFIER=${this.bundleId} \
                clean`;
            
            execSync(cmd, { stdio: 'inherit' });
            console.log('✅ 描述文件刷新请求已完成。');
        } catch (error) {
            console.error('❌ 自动生成描述文件失败，请确保 Xcode -> Accounts 登录正常，且设备已连接。');
            throw error;
        }
    }

    /**
     * 编译、重签并导出 WDA 
     */
    private buildAndSignWDA() {
        console.log('🏗️ 正在编译并重签 WebDriverAgent...');
        try {
            const cmd = `xcodebuild build-for-testing \
                -project "${path.join(this.wdaProjectPath, 'WebDriverAgent.xcodeproj')}" \
                -scheme WebDriverAgentRunner \
                -destination "generic/platform=iOS,id=${this.deviceUdid}" \
                -allowProvisioningUpdates \
                DEVELOPMENT_TEAM=${this.teamId} \
                PRODUCT_BUNDLE_IDENTIFIER=${this.bundleId}`;
            
            execSync(cmd, { stdio: 'inherit' });
            console.log('✅ WDA 编译重签成功！');
        } catch (error) {
            console.error('❌ 编译重签失败。');
            throw error;
        }
    }

    /**
     * 将重签后的产品部署到 iOS 设备上
     */
    private installToDevice() {
        console.log('📲 正在将 WDA 安装至设备...');
        try {
            // 获取编译产物路径 (通常在 Xcode 的 DerivedData 中)
            // 推荐通过 ios-deploy 或阿里开源的 tidevice 工具进行安装。这里以 ios-deploy 为例：
            // 如果使用 xcodebuild 自身的 test-without-building 也可以直接拉起：
            
            console.log('💡 正在拉起 WDA 测试服务 (这将把 WDA 自动安装并运行到设备上)...');
            const runCmd = `xcodebuild test-without-building \
                -project "${path.join(this.wdaProjectPath, 'WebDriverAgent.xcodeproj')}" \
                -scheme WebDriverAgentRunner \
                -destination "id=${this.deviceUdid}"`;
            
            // 注意：xcodebuild test 会持续挂起运行，所以用带有守护性质的方式或在新进程拉起
            // 这里用 inherit 会卡住直到手动退出，符合 WDA 需要常驻后台的特征
            execSync(runCmd, { stdio: 'inherit' });
            
        } catch (error) {
            console.error('❌ 安装/启动 WDA 失败。如果是首次安装，请在手机上进入「设置->通用->VPN与设备管理」信任开发者证书。');
        }
    }
}

// === 运行实例 ===
const WDA_PROJECT_DIR = '/Users/sunxg/projects/WebDriverAgent'; // 替换为你的 WDA 项目路径
const MY_BUNDLE_ID = 'com.temu.WebDriverAgentRunner';                  // 替换为你独一无二的 WDA Bundle ID
const MY_TEAM_ID = 'SAA2P77873';                                   // 替换为你的 10 位免费开发者 Team ID
const DEVICE_UDID = '00008150-001241D83480401C';                 // 替换为你 iPhone 的 UDID

const signer = new WDASigner(WDA_PROJECT_DIR, MY_BUNDLE_ID, MY_TEAM_ID, DEVICE_UDID);
signer.runAutoSignAndInstall();