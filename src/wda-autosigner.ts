import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

// ================= 配置区域 =================
const CONFIG = {
    udid: '00008150-001241D83480401C',                 // iPhone 的 UDID
    wdaProjectPath: '/Users/sunxg/projects/WebDriverAgent', // WDA 项目的绝对路径
    // Xcode 默认的 DerivedData 路径，用于定位生成的 app 和 mobileprovision
    derivedDataPath: path.join(process.env.HOME || '', 'Library/Developer/Xcode/DerivedData')
};

/**
 * 执行终端命令并返回输出
 */
function runCmd(cmd: string, cwd?: string): string {
    try {
        return execSync(cmd, { cwd, encoding: 'utf-8', stdio: 'pipe' });
    } catch (error: any) {
        throw new Error(`命令执行失败: ${cmd}\n错误信息: ${error.stderr || error.message}`);
    }
}

/**
 * 寻找当前项目在 DerivedData 中的打包产物路径
 */
function findEmbeddedProvisionPath(wdaPath: string): string | null {
    // 寻找以 WebDriverAgent 开头的缓存目录
    if (!fs.existsSync(CONFIG.derivedDataPath)) return null;
    
    const dirs = fs.readdirSync(CONFIG.derivedDataPath);
    const targetDir = dirs.find(d => d.startsWith('WebDriverAgent-'));
    
    if (!targetDir) return null;

    // 拼接免费账号编译产物的 embedded.mobileprovision 路径
    const provisionPath = path.join(
        CONFIG.derivedDataPath,
        targetDir,
        'Build/Products/Debug-iphoneos/WebDriverAgentRunner-Runner.app/embedded.mobileprovision'
    );

    return fs.existsSync(provisionPath) ? provisionPath : null;
}

/**
 * 检查 mobileprovision 是否过期
 * @returns true 表示已过期或不存在，false 表示仍在有效期内
 */
function isProvisionExpired(provisionPath: string | null): boolean {
    if (!provisionPath) {
        console.log('⚠️ 未找到历史签名配置文件 (mobileprovision)，需要全新编译。');
        return true;
    }

    try {
        // 使用 macOS 自带的 security 工具解码 p7 格式的描述文件
        const plistContent = runCmd(`security cms -D -i "${provisionPath}"`);
        
        // 使用正则提取过期时间 <key>ExpirationDate</key><date>2026-07-25T...Z</date>
        const match = plistContent.match(/<key>ExpirationDate<\/key>\s*<date>([^<]+)<\/date>/);
        
        if (!match) {
            console.log('❌ 无法解析描述文件中的过期时间，安全起见视作过期。');
            return true;
        }

        const expireDate = new Date(match[1]);
        const now = new Date();
        
        // 留出 12 小时的宽限期，防止临界点失效
        const bufferTime = 12 * 60 * 60 * 1000; 
        const isExpired = expireDate.getTime() - now.getTime() < bufferTime;

        console.log(`📅 证书过期时间: ${expireDate.toLocaleString()}`);
        console.log(`⏱️ 状态: ${isExpired ? '🔴 已过期/即将过期' : '🟢 处于有效期内'}`);
        
        return isExpired;
    } catch (e) {
        console.error('❌ 解析描述文件时出错:', e);
        return true;
    }
}

/**
 * 调用 xcodebuild 自动刷新描述文件并编译签名
 */
function refreshAndBuildWDA() {
    console.log('🚀 开始调用 xcodebuild 自动刷新签名并编译 WDA...');
    
    // -allowProvisioningUpdates 是核心：允许 Xcode 自动去苹果后台刷新/生成 7 天免费证书
    const buildCmd = [
        'xcodebuild',
        '-project WebDriverAgent.xcodeproj',
        '-scheme WebDriverAgentRunner',
        `-destination "id=${CONFIG.udid}"`,
        '-allowProvisioningUpdates',
        'build-for-testing'
    ].join(' ');

    console.log(`💻 执行编译命令: ${buildCmd}`);
    const output = runCmd(buildCmd, CONFIG.wdaProjectPath);
    console.log('✅ WDA 编译与自动签名完成！');
}

/**
 * 将签名好的 WDA 安装并启动到设备
 */
function installAndRunWDA(provisionPath: string) {
    console.log('📲 正在将 WDA 安装至设备...');
    const appPath = path.dirname(provisionPath); // 获取 .app 目录
    
    try {
        // 使用 ios-deploy 安装并启动（需要 npm install -g ios-deploy）
        // --justlaunch 表示只启动不挂起调试器
        runCmd(`ios-deploy --id ${CONFIG.udid} --bundle "${appPath}" --justlaunch`);
        console.log('🎉 WDA 成功安装并拉起！');
    } catch (error) {
        console.error('❌ 安装失败。请确保手机已连接、解锁，并且已在“设置”中信任开发者证书。');
        throw error;
    }
}

// ================= 主程序入口 =================
function main() {
    console.log('=== iOS 免签账号 WDA 自动化工具 ===');
    
    // 1. 查找现有证书
    let provisionPath = findEmbeddedProvisionPath(CONFIG.wdaProjectPath);
    
    // 2. 检查是否过期
    const needRebuild = isProvisionExpired(provisionPath);
    
    if (needRebuild) {
        // 3. 过期则自动重新签名编译
        refreshAndBuildWDA();
        // 重新获取编译后的新路径
        provisionPath = findEmbeddedProvisionPath(CONFIG.wdaProjectPath);
    } else {
        console.log('✨ 现有签名依然有效，跳过编译步骤。');
    }

    // 4. 安装到手机
    if (provisionPath) {
        installAndRunWDA(provisionPath);
    } else {
        console.error('❌ 严重错误：未找到编译产物路径！');
    }
}

main();