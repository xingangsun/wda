import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import extractZip from 'extract-zip';
import { ZipArchive } from 'archiver';

// ================= 类型定义 =================

interface ProvisioningProfile {
  Name: string;
  TeamIdentifier: string[];
  ProvisionedDevices: string[];
  Entitlements: Entitlements;
  ExpirationDate: Date;
}

interface Entitlements {
  'get-task-allow': boolean;
  'application-identifier': string;
}

const enum ProfileMatch {
  None,
  Wildcard,
  Exact,
}

// ================= 工具函数 =================

/**
 * 执行终端命令并返回输出（stdout）
 */
function runCmd(cmd: string, cwd?: string): string {
  try {
    return execSync(cmd, { cwd, encoding: 'utf-8', stdio: 'pipe' });
  } catch (error: any) {
    const stderr = error.stderr || error.message;
    throw new Error(`命令执行失败: ${cmd}\n错误信息: ${stderr}`);
  }
}

/**
 * 执行终端命令，返回 stdout + stderr 合并输出
 */
function runCmdCombined(cmd: string, cwd?: string): string {
  try {
    return execSync(cmd, { cwd, encoding: 'utf-8', stdio: 'pipe', maxBuffer: 1024 * 1024 * 50 });
  } catch (error: any) {
    const output = (error.stdout || '') + (error.stderr || error.message);
    throw new Error(`命令执行失败: ${cmd}\n${output}`);
  }
}

/**
 * 详细日志输出（可通过环境变量 VERBOSE 控制）
 */
function verbose(format: string, ...args: any[]): void {
  if (process.env.VERBOSE) {
    console.log('[verbose]', format, ...args);
  }
}

/**
 * 递归复制文件（保持权限）
 */
function copyFile(src: string, dest: string): void {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

/**
 * 安全删除文件 / 目录
 */
function rmrf(target: string): void {
  fs.rmSync(target, { recursive: true, force: true });
}

/**
 * 递归删除目录内容但保留目录本身
 */
function cleanDir(dir: string): void {
  if (fs.existsSync(dir)) {
    for (const entry of fs.readdirSync(dir)) {
      rmrf(path.join(dir, entry));
    }
  }
}

// ================= 核心签名流程 =================

/**
 * ResignIPA 重新签名 IPA 文件，使其可以安装到指定设备上。
 * 返回新的临时 IPA 文件路径，调用方负责清理。
 */
export async function resignIPA(
  ipaPath: string,
  deviceUDID: string,
  profileOverride: string = '',
  identityOverride: string = '',
): Promise<string> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'resign_'));
  try {
    verbose('解压 IPA 到 %s', tempDir);
    await unzipFile(ipaPath, tempDir);

    const appPath = findAppBundle(tempDir);
    verbose('找到 App Bundle: %s', appPath);

    const bundleID = readBundleID(appPath);
    verbose('App Bundle ID: %s', bundleID);

    const profilePath = resolveProvisioningProfile(profileOverride, deviceUDID, bundleID);
    verbose('使用描述文件: %s', profilePath);

    const profile = decodeProvisioningProfile(profilePath);

    if (!profile.TeamIdentifier || profile.TeamIdentifier.length === 0) {
      throw new Error('描述文件中未找到 Team Identifier');
    }
    const teamID = profile.TeamIdentifier[0];
    verbose('Team ID: %s', teamID);

    const identity = resolveSigningIdentity(identityOverride, teamID);
    verbose('使用签名身份: %s', identity);

    const entitlementsPath = writeEntitlementsPlist(profile);
    verbose('已提取 Entitlements 到 %s', entitlementsPath);

    const embeddedPath = path.join(appPath, 'embedded.mobileprovision');
    copyFile(profilePath, embeddedPath);

    // 重新签名内嵌 Frameworks
    const frameworksDir = path.join(appPath, 'Frameworks');
    if (fs.existsSync(frameworksDir)) {
      for (const entry of fs.readdirSync(frameworksDir)) {
        if (entry.endsWith('.framework') || entry.endsWith('.dylib')) {
          const frameworkPath = path.join(frameworksDir, entry);
          verbose('签名 Framework: %s', entry);
          codesign(frameworkPath, identity, '');
        }
      }
    }

    // 重新签名 App Extensions 和 XCTest Bundles
    const pluginsDir = path.join(appPath, 'PlugIns');
    if (fs.existsSync(pluginsDir)) {
      for (const entry of fs.readdirSync(pluginsDir)) {
        if (entry.endsWith('.appex') || entry.endsWith('.xctest')) {
          const pluginPath = path.join(pluginsDir, entry);
          verbose('签名插件: %s', entry);
          codesign(pluginPath, identity, entitlementsPath);
        }
      }
    }

    verbose('签名主 App Bundle');
    codesign(appPath, identity, entitlementsPath);

    // 生成输出 IPA 路径
    const outputPath = path.join(os.tmpdir(), `resigned_${Date.now()}.ipa`);

    verbose('重新打包 IPA 到 %s', outputPath);
    await zipPayload(tempDir, outputPath);

    return outputPath;
  } catch (err) {
    throw err;
  }
}

/**
 * 验证已签名 IPA 的签名有效性
 */
export function verifySignature(appPath: string): boolean {
  try {
    runCmdCombined(`codesign -v --strict "${appPath}"`);
    return true;
  } catch {
    return false;
  }
}

// ================= 内部辅助函数 =================

/**
 * 解压 IPA 文件到指定目录
 */
async function unzipFile(ipaPath: string, destDir: string): Promise<void> {
  // IPA 本质是 zip 文件
  await extractZip(ipaPath, { dir: destDir });
}

/**
 * 将 Payload 目录打包为 IPA（zip）
 */
function zipPayload(sourceDir: string, outputPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outputPath);
    const archive = new ZipArchive({ zlib: { level: 9 } });

    output.on('close', () => resolve());
    output.on('error', (err: Error) => reject(err));
    archive.on('error', (err: Error) => reject(err));

    archive.pipe(output);

    // 只打包 Payload 目录
    const payloadDir = path.join(sourceDir, 'Payload');
    archive.directory(payloadDir, 'Payload');

    archive.finalize();
  });
}

/**
 * 在解压后的目录中查找 .app bundle
 */
function findAppBundle(tempDir: string): string {
  const payloadDir = path.join(tempDir, 'Payload');
  if (!fs.existsSync(payloadDir)) {
    throw new Error('Payload 目录不存在，IPA 文件可能已损坏');
  }

  for (const entry of fs.readdirSync(payloadDir)) {
    const fullPath = path.join(payloadDir, entry);
    if (fs.statSync(fullPath).isDirectory() && entry.endsWith('.app')) {
      return fullPath;
    }
  }

  throw new Error('在 Payload/ 目录中未找到 .app bundle');
}

/**
 * 从 Info.plist 读取 Bundle ID
 */
function readBundleID(appPath: string): string {
  const infoPlistPath = path.join(appPath, 'Info.plist');
  if (!fs.existsSync(infoPlistPath)) {
    throw new Error(`未找到 Info.plist: ${infoPlistPath}`);
  }

  // 使用 plutil 将 Info.plist 转为 XML 纯文本，再用正则提取
  let plistContent: string;
  try {
    plistContent = runCmd(`plutil -convert xml1 -o - "${infoPlistPath}"`);
  } catch {
    // 如果 plutil 失败，尝试直接读取（可能是纯文本 XML）
    plistContent = fs.readFileSync(infoPlistPath, 'utf-8');
  }

  const match = plistContent.match(/<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/);
  if (!match) {
    throw new Error('Info.plist 中未找到 CFBundleIdentifier');
  }

  return match[1];
}

/**
 * 解析描述文件（使用 security cms -D 解密 CMS 格式）
 */
function decodeProvisioningProfile(profilePath: string): ProvisioningProfile {
  const plistContent = runCmd(`security cms -D -i "${profilePath}"`);

  const profile: ProvisioningProfile = {
    Name: extractPlistString(plistContent, 'Name'),
    TeamIdentifier: extractPlistStringArray(plistContent, 'TeamIdentifier'),
    ProvisionedDevices: extractPlistStringArray(plistContent, 'ProvisionedDevices'),
    Entitlements: {
      'get-task-allow': extractPlistBoolean(plistContent, 'get-task-allow'),
      'application-identifier': extractEntitlementsString(plistContent, 'application-identifier'),
    },
    ExpirationDate: extractPlistDate(plistContent, 'ExpirationDate'),
  };

  return profile;
}

/**
 * 解析描述文件（profileOverride 优先，否则自动匹配）
 */
function resolveProvisioningProfile(
  profileOverride: string,
  deviceUDID: string,
  bundleID: string,
): string {
  if (profileOverride) {
    if (!fs.existsSync(profileOverride)) {
      throw new Error(`描述文件未找到: ${profileOverride}`);
    }
    return profileOverride;
  }
  return findMatchingProfile(deviceUDID, bundleID);
}

/**
 * 解析签名身份（identityOverride 优先，否则按 TeamID 自动匹配）
 */
function resolveSigningIdentity(identityOverride: string, teamID: string): string {
  if (identityOverride) {
    return identityOverride;
  }
  return findSigningIdentity(teamID);
}

/**
 * 匹配描述文件：精确匹配 > 通配符匹配 > 不匹配
 */
function matchProfile(
  profile: ProvisioningProfile,
  deviceUDID: string,
  bundleID: string,
): ProfileMatch {
  // 检查是否过期
  if (profile.ExpirationDate.getTime() < Date.now()) {
    verbose('跳过已过期的描述文件: %s', profile.Name);
    return ProfileMatch.None;
  }

  // 只接受开发描述文件
  if (!profile.Entitlements['get-task-allow']) {
    verbose('跳过非开发描述文件: %s', profile.Name);
    return ProfileMatch.None;
  }

  // 检查设备是否包含在内
  if (!profile.ProvisionedDevices.includes(deviceUDID)) {
    verbose('跳过描述文件 %s: 设备 %s 未包含在内', profile.Name, deviceUDID);
    return ProfileMatch.None;
  }

  if (!profile.TeamIdentifier || profile.TeamIdentifier.length === 0) {
    return ProfileMatch.None;
  }

  const appID = profile.Entitlements['application-identifier'];
  const teamPrefix = profile.TeamIdentifier[0] + '.';

  if (appID === teamPrefix + bundleID) {
    return ProfileMatch.Exact;
  }

  if (appID === teamPrefix + '*') {
    return ProfileMatch.Wildcard;
  }

  return ProfileMatch.None;
}

/**
 * 在系统描述文件目录中查找与设备 + Bundle ID 匹配的描述文件
 */
function findMatchingProfile(deviceUDID: string, bundleID: string): string {
  const homeDir = os.homedir();
  const profilesDir = path.join(homeDir, 'Library', 'MobileDevice', 'Provisioning Profiles');
  const xcodeProfilesDir = path.join(
    homeDir,
    'Library',
    'Developer',
    'Xcode',
    'UserData',
    'Provisioning Profiles',
  );

  const searchDirs: string[] = [];
  for (const dir of [profilesDir, xcodeProfilesDir]) {
    if (fs.existsSync(dir)) {
      searchDirs.push(dir);
    }
  }

  if (searchDirs.length === 0) {
    throw noMatchingProfileError(deviceUDID, bundleID);
  }

  let wildcardMatch = '';

  for (const dir of searchDirs) {
    let entries: string[];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.endsWith('.mobileprovision')) {
        continue;
      }

      const fullPath = path.join(dir, entry);
      let profile: ProvisioningProfile;
      try {
        profile = decodeProvisioningProfile(fullPath);
      } catch (err) {
        verbose('跳过描述文件 %s: %v', entry, err);
        continue;
      }

      switch (matchProfile(profile, deviceUDID, bundleID)) {
        case ProfileMatch.Exact:
          verbose('找到精确匹配的描述文件: %s (%s)', profile.Name, fullPath);
          return fullPath;
        case ProfileMatch.Wildcard:
          if (!wildcardMatch) {
            verbose('找到通配符描述文件: %s (%s)', profile.Name, fullPath);
            wildcardMatch = fullPath;
          }
          break;
      }
    }
  }

  if (wildcardMatch) {
    return wildcardMatch;
  }

  throw noMatchingProfileError(deviceUDID, bundleID);
}

function noMatchingProfileError(deviceUDID: string, bundleID: string): Error {
  return new Error(
    `未找到匹配 Bundle ID ${bundleID} 且包含设备 ${deviceUDID} 的描述文件。请按以下方式修复：\n` +
      `a) 在 Xcode 中为你的设备构建此 App（会自动创建匹配的描述文件）\n` +
      `b) 创建通配符描述文件：\n` +
      `   1. 在 Apple Developer Portal (developer.apple.com/account) 创建通配符 App ID (Bundle ID "*")\n` +
      `   2. 使用通配符 App ID 创建新的 iOS Development 描述文件，并包含你的设备\n` +
      `   3. 下载并双击描述文件安装\n` +
      `c) 使用 --provisioning-profile 手动指定描述文件路径\n` +
      `注意：描述文件需要付费的 Apple Developer Program 会员 ($99/年)`,
  );
}

/**
 * 在钥匙串中查找匹配 TeamID 的 Apple Development 签名身份
 */
function findSigningIdentity(teamID: string): string {
  const output = runCmd('security find-identity -v -p codesigning');

  // 预先获取所有证书信息，避免对每个身份都 shell 调用
  const certDump = dumpAllCertificates();

  const lines = output.split('\n');
  for (const line of lines) {
    if (!line.includes('Apple Development') && !line.includes('iPhone Developer')) {
      continue;
    }

    const startQuote = line.indexOf('"');
    const endQuote = line.lastIndexOf('"');
    if (startQuote === -1 || endQuote === -1 || startQuote === endQuote) {
      continue;
    }

    const identity = line.substring(startQuote + 1, endQuote);

    // 优先检查显示名（例如 "Apple Development: Name (TEAMID)"）
    if (identity.includes(teamID)) {
      const hash = extractCertHash(line);
      if (hash) {
        return hash;
      }
      return identity;
    }

    // 显示名可能包含个人 ID 而非 Team ID，
    // 因此也检查证书的 OU 字段（其中保存了实际的 Team ID）
    const hash = extractCertHash(line);
    if (hash && certOUMatchesTeam(certDump, hash, teamID)) {
      verbose('通过证书 OU 找到签名身份: %s (hash: %s)', identity, hash);
      return hash;
    }
  }

  throw new Error(
    `未找到 Team ${teamID} 的 Apple Development 签名身份。请在 Xcode 中创建：` +
      `Settings → Accounts → 选择你的账号 → Manage Certificates → + → Apple Development`,
  );
}

/**
 * 从 `security find-identity` 输出行中提取证书 SHA-1 哈希
 */
function extractCertHash(identityLine: string): string {
  const parts = identityLine.trim().split(/\s+/);
  if (parts.length >= 2) {
    return parts[1];
  }
  return '';
}

/**
 * 获取钥匙串中所有证书的详细信息
 */
function dumpAllCertificates(): string {
  try {
    return runCmd('security find-certificate -a -Z');
  } catch {
    return '';
  }
}

/**
 * 检查指定证书的 OU 字段是否匹配 Team ID
 */
function certOUMatchesTeam(certDump: string, certHash: string, teamID: string): boolean {
  const lines = certDump.split('\n');
  let inTargetCert = false;

  for (const line of lines) {
    if (line.startsWith('SHA-1 hash:')) {
      const hash = line.substring('SHA-1 hash:'.length).trim();
      inTargetCert = hash === certHash;
    }
    // "subj" blob 包含证书主体信息（含 OU）
    if (inTargetCert && line.includes('"subj"') && line.includes(teamID)) {
      return true;
    }
  }

  return false;
}

/**
 * 将描述文件中的 Entitlements 写入临时 plist 文件
 */
function writeEntitlementsPlist(profile: ProvisioningProfile): string {
  const entitlementsMap: Record<string, any> = {
    'application-identifier': profile.Entitlements['application-identifier'],
    'get-task-allow': profile.Entitlements['get-task-allow'],
  };

  if (profile.TeamIdentifier && profile.TeamIdentifier.length > 0) {
    entitlementsMap['com.apple.developer.team-identifier'] = profile.TeamIdentifier[0];
  }

  // 构建 XML plist
  const plistData = buildEntitlementsPlist(entitlementsMap);

  const tmpFile = path.join(os.tmpdir(), `entitlements_${Date.now()}.plist`);
  fs.writeFileSync(tmpFile, plistData, 'utf-8');

  return tmpFile;
}

/**
 * 执行 codesign 命令签名指定路径
 */
function codesign(targetPath: string, identity: string, entitlementsPath: string): void {
  const args = ['--force', '--sign', identity, '--timestamp=none', '--generate-entitlement-der'];
  if (entitlementsPath) {
    args.push('--entitlements', entitlementsPath);
  }
  args.push(`"${targetPath}"`);

  const cmd = `codesign ${args.join(' ')}`;
  try {
    runCmdCombined(cmd);
  } catch (err: any) {
    throw new Error(`codesign 失败: ${targetPath}\n${err.message}`);
  }
}

// ================= Plist 解析辅助函数 =================

/**
 * 从 XML plist 中提取指定 key 对应的 string 值
 */
function extractPlistString(plistContent: string, key: string): string {
  const regex = new RegExp(`<key>${escapeRegex(key)}</key>\\s*<string>([^<]*)</string>`);
  const match = plistContent.match(regex);
  return match ? match[1] : '';
}

/**
 * 从 XML plist 中提取指定 key 对应的 string 数组
 */
function extractPlistStringArray(plistContent: string, key: string): string[] {
  const result: string[] = [];
  // 匹配 <key>XXX</key> 后紧跟的 <array>...</array> 块
  const arrayRegex = new RegExp(`<key>${escapeRegex(key)}</key>\\s*<array>([\\s\\S]*?)</array>`);
  const arrayMatch = plistContent.match(arrayRegex);
  if (arrayMatch) {
    const arrayContent = arrayMatch[1];
    const stringRegex = /<string>([^<]*)<\/string>/g;
    let m;
    while ((m = stringRegex.exec(arrayContent)) !== null) {
      result.push(m[1]);
    }
  }
  return result;
}

/**
 * 从 XML plist 中提取指定 key 对应的 boolean 值
 */
function extractPlistBoolean(plistContent: string, key: string): boolean {
  const regex = new RegExp(`<key>${escapeRegex(key)}</key>\\s*<(true|false)\\/>`);
  const match = plistContent.match(regex);
  return match ? match[1] === 'true' : false;
}

/**
 * 从 XML plist 中提取指定 key 对应的 date 值
 */
function extractPlistDate(plistContent: string, key: string): Date {
  const regex = new RegExp(`<key>${escapeRegex(key)}</key>\\s*<date>([^<]+)</date>`);
  const match = plistContent.match(regex);
  return match ? new Date(match[1]) : new Date(0);
}

/**
 * 从 Entitlements 字典中提取指定 key 的 string 值
 * Entitlements 是嵌套在 plist 中的 dict
 */
function extractEntitlementsString(plistContent: string, key: string): string {
  // 先定位 <key>Entitlements</key><dict>...</dict> 块
  const entitlementsRegex = /<key>Entitlements<\/key>\s*<dict>([\s\S]*?)<\/dict>/;
  const entMatch = plistContent.match(entitlementsRegex);
  if (!entMatch) {
    return '';
  }
  const entContent = entMatch[1];
  const regex = new RegExp(`<key>${escapeRegex(key)}</key>\\s*<string>([^<]*)</string>`);
  const match = entContent.match(regex);
  return match ? match[1] : '';
}

/**
 * 转义正则特殊字符
 */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 将 entitlements 键值对构建为 XML plist 文本
 */
function buildEntitlementsPlist(entitlements: Record<string, any>): string {
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml +=
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n';
  xml += '<plist version="1.0">\n';
  xml += '<dict>\n';

  for (const [key, value] of Object.entries(entitlements)) {
    xml += `\t<key>${key}</key>\n`;
    if (typeof value === 'boolean') {
      xml += `\t<${value}/>\n`;
    } else {
      xml += `\t<string>${value}</string>\n`;
    }
  }

  xml += '</dict>\n';
  xml += '</plist>\n';
  return xml;
}
