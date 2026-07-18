/**
 * WdaManager - 使用 macOS 原生工具管理 WebDriverAgent
 * 支持模拟器和真机的构建、安装与启动
 */

const { spawn, execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const path = require('path');
const os = require('os');
const fs = require('fs');
const net = require('net');

class WdaManager {
  /**
   * @param {object} options
   * @param {string} [options.wdaProjectPath] WDA 项目根目录
   * @param {string} [options.derivedDataPath] 构建产物输出目录
   * @param {string} [options.teamId] 开发者团队 ID
   * @param {string} [options.bundleId] bundleId
   * @param {boolean} [options.allowProvisioningUpdates=true]
   * @param {boolean} [options.verbose=true] 是否显示构建输出
   */
  constructor(options = {}) {
    this.wdaProjectPath = options.wdaProjectPath || this._defaultWdaPath();
    this.derivedDataPath = options.derivedDataPath || path.join(os.tmpdir(), 'wda-build');
    this.teamId = options.teamId || process.env.WDA_TEAM_ID || '';
    // 添加自定义 Bundle ID 支持
    this.bundleId = options.bundleId || process.env.WDA_BUNDLE_ID || '';
    this.allowProvisioningUpdates = options.allowProvisioningUpdates !== false;
    this.verbose = options.verbose !== false;
    this._runningProcesses = new Map();
  }

  /**
   * 执行命令并实时显示输出（解决 maxBuffer 问题）
   */
  _execWithOutput(command, args, options = {}) {
    return new Promise((resolve, reject) => {
      const env = { ...process.env, ...options.env };
      const child = spawn(command, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env,
        ...options.spawnOptions,
      });

      let stdout = '';
      let stderr = '';

      child.stdout.on('data', (data) => {
        const text = data.toString();
        stdout += text;
        if (this.verbose) {
          process.stdout.write(text);
        }
      });

      child.stderr.on('data', (data) => {
        const text = data.toString();
        stderr += text;
        if (this.verbose) {
          process.stderr.write(text);
        }
      });

      child.on('close', (code) => {
        if (code === 0) {
          resolve({ stdout, stderr, code });
        } else {
          const error = new Error(`命令执行失败 (exit code: ${code})\n${stderr}`);
          error.stdout = stdout;
          error.stderr = stderr;
          error.code = code;
          reject(error);
        }
      });

      child.on('error', (err) => {
        reject(new Error(`无法启动进程: ${err.message}`));
      });
    });
  }

  /**
   * 查找默认 WDA 路径
   */
  _defaultWdaPath() {
    if (process.env.WDA_PROJECT_PATH) return process.env.WDA_PROJECT_PATH;
    
    const candidates = [
      path.join(os.homedir(), 'WebDriverAgent'),
      path.join(os.homedir(), 'appium', 'node_modules', 'appium-webdriveragent'),
      path.join(os.homedir(), 'Desktop', 'WebDriverAgent'),
    ];
    
    for (const p of candidates) {
      if (fs.existsSync(path.join(p, 'WebDriverAgent.xcodeproj'))) {
        console.log(`找到 WDA 项目: ${p}`);
        return p;
      }
    }
    throw new Error('未找到 WebDriverAgent 项目，请通过 options.wdaProjectPath 或环境变量 WDA_PROJECT_PATH 指定');
  }

  /** 列出所有可用的模拟器 */
  async listSimulators() {
    try {
      const { stdout } = await execFileAsync('xcrun', ['simctl', 'list', 'devices', '--json'], {
        maxBuffer: 10 * 1024 * 1024, // 10MB
      });
      const data = JSON.parse(stdout);
      const devices = [];
      for (const [runtime, list] of Object.entries(data.devices)) {
        for (const device of list) {
          devices.push({ ...device, runtime });
        }
      }
      return devices;
    } catch (err) {
      throw new Error(`列出模拟器失败: ${err.stderr || err.message}`);
    }
  }

  /** 列出所有连接的真机 */
  async listRealDevices() {
    try {
      const { stdout } = await execFileAsync('xcrun', ['devicectl', 'list', 'devices', '--json'], {
        maxBuffer: 10 * 1024 * 1024,
      });
      const result = JSON.parse(stdout);
      return (result.devices || []).filter(d => d.connectionState === 'connected');
    } catch (e1) {
      try {
        const { stdout } = await execFileAsync('xcrun', ['xctrace', 'list', 'devices'], {
          maxBuffer: 10 * 1024 * 1024,
        });
        const lines = stdout.split('\n');
        const devices = [];
        for (const line of lines) {
          const match = line.match(/^(.+?)\s\(([A-F0-9-]+)\)/);
          if (match && !line.includes('Simulator')) {
            devices.push({ name: match[1].trim(), udid: match[2] });
          }
        }
        return devices;
      } catch (e2) {
        throw new Error(`无法获取真机列表: ${e1.stderr || e1.message}`);
      }
    }
  }

  /** 查找设备 */
  async findDevice(identifier) {
    const sims = await this.listSimulators();
    const real = await this.listRealDevices().catch(() => []);

    const all = [
      ...sims.map(s => ({ ...s, platform: 'simulator' })),
      ...real.map(r => ({ ...r, platform: 'ios' })),
    ];
    
    const byUdid = all.find(d => d.udid === identifier);
    if (byUdid) return byUdid;

    const byName = all.filter(d => d.name === identifier);
    if (byName.length > 0) {
      const booted = byName.find(d => d.state === 'Booted');
      return booted || byName[0];
    }
    throw new Error(`未找到设备: ${identifier}`);
  }

  /** 确保模拟器已启动 */
  async _bootSimulator(udid) {
    const { stdout } = await execFileAsync('xcrun', ['simctl', 'list', 'devices', '--json'], {
      maxBuffer: 10 * 1024 * 1024,
    });
    const data = JSON.parse(stdout);
    
    for (const list of Object.values(data.devices)) {
      const device = list.find(d => d.udid === udid);
      if (device && device.state !== 'Booted') {
        console.log(`启动模拟器 ${udid} ...`);
        await execFileAsync('xcrun', ['simctl', 'boot', udid]);
        await this._waitForBootComplete(udid);
        break;
      }
    }
  }

  async _waitForBootComplete(udid, timeout = 120000) {
    console.log('等待模拟器启动完成...');
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try {
        const { stdout } = await execFileAsync('xcrun', ['simctl', 'spawn', udid, 'launchctl', 'print', 'system'], {
          maxBuffer: 1024 * 1024,
        });
        if (stdout.includes('com.apple.SpringBoard')) {
          console.log('模拟器已就绪');
          return;
        }
      } catch { /* 忽略错误 */ }
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
    throw new Error('等待模拟器启动超时');
  }

  /**
   * 构建 WDA（使用 spawn 避免 maxBuffer 问题）
   */
  async buildWDA(udid, platform) {
    const scheme = 'WebDriverAgentRunner';
    const destination = platform === 'simulator'
      ? `platform=iOS Simulator,id=${udid}`
      : `platform=iOS,id=${udid}`;

    const args = [
      'build-for-testing',
      '-project', path.join(this.wdaProjectPath, 'WebDriverAgent.xcodeproj'),
      '-scheme', scheme,
      '-destination', destination,
      '-derivedDataPath', this.derivedDataPath,
      // '-allowProvisioningUpdates',
      // '-allowProvisioningDeviceRegistration'
    ];

    // 个人免费账号配置
    if (platform === 'ios') {
      if (!this.teamId) {
        throw new Error(
          '真机构建需要 Team ID\n' +
          '获取方式: security find-identity -v -p codesigning\n' +
          '设置方式: export WDA_TEAM_ID=YOUR_TEAM_ID'
        );
      }
      
      args.push(
        `DEVELOPMENT_TEAM=${this.teamId}`,
        'CODE_SIGN_STYLE=Automatic',
        // 'CODE_SIGN_IDENTITY="Apple Development"',
        'CODE_SIGNING_REQUIRED=YES',
        'CODE_SIGNING_ALLOWED=YES',
        // 'PROVISIONING_PROFILE_SPECIFIER=""',
        '-allowProvisioningUpdates'
      );
      
      // 如果有自定义 Bundle ID
      if (this.bundleId) {
        args.push(`PRODUCT_BUNDLE_IDENTIFIER=${this.bundleId}`);
      }
    } else {
      // 模拟器也添加签名配置，避免警告
      args.push(
          
        // '-allowProvisioningUpdates'

        'CODE_SIGNING_ALLOWED=NO',
        'CODE_SIGNING_REQUIRED=NO',
        'CODE_SIGN_IDENTITY=-',
        'DEVELOPMENT_TEAM=',
      );
    }

    console.log(`\n开始构建 WDA (${platform === 'simulator' ? '模拟器' : '真机'})`);
    console.log(`设备 UDID: ${udid}`);
    console.log(`Team ID: ${this.teamId || '无需（模拟器）'}`);
    if (this.bundleId) console.log(`Bundle ID: ${this.bundleId}`);
    console.log(`产物目录: ${this.derivedDataPath}`);
    console.log('构建过程可能需要几分钟，请耐心等待...\n');

    try {
      await this._execWithOutput('xcrun', ['xcodebuild', ...args]);
      
      // 查找生成的 .app
      const productsDir = path.join(this.derivedDataPath, 'Build', 'Products');
      const appPath = this._findAppInDir(productsDir, 'WebDriverAgentRunner-Runner');
      
      if (!appPath) {
        throw new Error('未找到构建产物 WebDriverAgentRunner-Runner.app\n' +
          `搜索目录: ${productsDir}`);
      }
      
      console.log(`\n✓ 构建成功: ${appPath}`);
      return appPath;
    } catch (err) {
      this._handleBuildError(err);
      throw err;
    }
  }

  _handleBuildError(err) {
    const stderr = err.stderr || '';
    
    // 常见个人账号错误处理
    if (stderr.includes('No profiles for')) {
      console.error('\n❌ 签名错误：没有找到描述文件');
      console.error('解决方案：');
      console.error('1. 在 Xcode 中打开项目并选择你的 Team');
      console.error('2. 确保 Bundle ID 是唯一的');
      console.error('3. 尝试修改 Bundle ID: export WDA_BUNDLE_ID=com.yourname.wda');
    }
    
    if (stderr.includes('Maximum number of apps')) {
      console.error('\n❌ 达到免费账号应用数量限制');
      console.error('解决方案：');
      console.error('1. 删除设备上不需要的应用');
      console.error('2. 在 Xcode → Window → Devices and Simulators 中清理');
    }
    
    if (stderr.includes('Device not registered')) {
      console.error('\n❌ 设备未注册');
      console.error('解决方案：');
      console.error('1. 用 Xcode 打开任意项目');
      console.error('2. 连接设备并在 Xcode 中选择它');
      console.error('3. Xcode 会自动注册设备');
    }
  }

  _findAppInDir(dir, appName) {
    if (!fs.existsSync(dir)) {
      console.log(`目录不存在: ${dir}`);
      return null;
    }
    
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.name.endsWith('.app') && entry.name.includes('WebDriverAgentRunner')) {
        console.log(`找到应用: ${full}`);
        return full;
      }
      if (entry.isDirectory()) {
        const result = this._findAppInDir(full, appName);
        if (result) return result;
      }
    }
    return null;
  }

  /**
   * 安装应用到设备
   */
  async installApp(udid, appPath, platform) {
    console.log(`\n安装 WDA 到设备: ${udid}`);
    
    if (platform === 'simulator') {
      await execFileAsync('xcrun', ['simctl', 'install', udid, appPath]);
      console.log('✓ 模拟器安装完成');
    } else {
      await execFileAsync('xcrun', ['devicectl', 'device', 'install', 'app', '--device', udid, appPath]);
      console.log('✓ 真机安装完成');
    }
  }

  /**
   * 启动 WDA 服务
   */
  async start({ udid, platform, wdaPort = 8100, proxyPort = 8100 } = {}) {
    if (!udid) throw new Error('必须提供设备 UDID');
    
    const device = await this.findDevice(udid);
    platform = platform || device.platform;
    udid = device.udid;

    console.log(`\n目标设备: ${device.name} (${device.platform})`);

    // 1. 确保模拟器已启动
    if (platform === 'simulator') {
      await this._bootSimulator(udid);
    }

    // 2. 构建并安装
    const appPath = await this.buildWDA(udid, platform);
    await this.installApp(udid, appPath, platform);

    // 3. 启动 WDA 进程
    console.log(`\n启动 WDA 测试运行器 (端口: ${wdaPort})...`);
    
    const destination = platform === 'simulator'
      ? `platform=iOS Simulator,id=${udid}`
      : `platform=iOS,id=${udid}`;

    const wdaArgs = [
      'xcodebuild',
      'test-without-building',
      '-project', path.join(this.wdaProjectPath, 'WebDriverAgent.xcodeproj'),
      '-scheme', 'WebDriverAgentRunner',
      '-destination', destination,
      '-derivedDataPath', this.derivedDataPath,
    ];

    if (platform === 'ios') {
      wdaArgs.push(`DEVELOPMENT_TEAM=${this.teamId}`);
    }

    const env = {
      ...process.env,
      WDA_PORT: String(wdaPort),
    };

    const wdaProc = spawn('xcrun', wdaArgs, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });

    wdaProc.stdout.on('data', (data) => {
      if (this.verbose) {
        process.stdout.write(`[WDA] ${data}`);
      }
    });
    
    wdaProc.stderr.on('data', (data) => {
      if (this.verbose) {
        process.stderr.write(`[WDA] ${data}`);
      }
    });

    wdaProc.on('error', (err) => {
      console.error('WDA 进程错误:', err);
    });

    this._runningProcesses.set(udid, { wda: wdaProc });

    // 4. 端口转发（真机）
    let wdaUrl;
    if (platform === 'ios') {
      console.log(`设置端口转发: localhost:${proxyPort} -> 设备:${wdaPort}`);
      await this._startIproxy(udid, wdaPort, proxyPort);
      wdaUrl = `http://localhost:${proxyPort}`;
    } else {
      wdaUrl = `http://localhost:${wdaPort}`;
    }

    // 5. 等待 WDA 就绪
    console.log('等待 WDA 服务启动...');
    await this._waitForWdaReady(wdaUrl);
    console.log(`\n✓ WDA 已就绪`);
    console.log(`✓ 访问地址: ${wdaUrl}`);
    
    return { wdaUrl, pid: wdaProc.pid, udid };
  }

  /** 启动 iproxy */
  async _startIproxy(udid, devicePort, localPort) {
    try {
      await execFileAsync('which', ['iproxy']);
    } catch {
      throw new Error('真机需要 iproxy 工具。请执行: brew install libimobiledevice');
    }

    await this._killPortProcess(localPort);

    const iproxy = spawn('iproxy', [`${String(localPort)}:${String(devicePort)}`, udid], {
      stdio: 'ignore',
      detached: false,
    });
    
    iproxy.on('error', (err) => {
      console.error('iproxy 启动失败:', err);
    });

    if (this._runningProcesses.has(udid)) {
      this._runningProcesses.get(udid).iproxy = iproxy;
    }

    // 等待端口转发建立
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('iproxy 连接超时'));
      }, 25000);

      const check = () => {
        const socket = new net.Socket();
        socket.once('connect', () => {
          console.log('xxxxxx')
          socket.destroy();
          clearTimeout(timeout);
          resolve();
        });
        socket.once('error', (e) => {
          console.log('socket.error', e, localPort)
          socket.destroy();
          setTimeout(check, 500);
        });
        socket.connect(localPort, '127.0.0.1');
      };
      check();
    });
  }

  /** 轮询 WDA 状态 */
  async _waitForWdaReady(url, timeout = 120000) {
    const start = Date.now();
    let lastError = '';
    
    while (Date.now() - start < timeout) {
      try {
        const response = await fetch(url + '/status');
        if (response.ok) {
          const json = await response.json();
          if (json.value && json.value.ready === true) {
            return;
          }
          if (json.value && json.value.message) {
            lastError = json.value.message;
          }
        }
      } catch (err) {
        lastError = err.message;
      }
      
      // 每5秒输出一次状态
      const elapsed = Math.floor((Date.now() - start) / 1000);
      if (elapsed % 5 === 0) {
        console.log(`  等待中... (${elapsed}秒)`);
      }
      
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    throw new Error(`等待 WDA 就绪超时 (${timeout}ms)。最后错误: ${lastError}`);
  }

  /** 停止 WDA */
  async stop(udid) {
    const procs = this._runningProcesses.get(udid);
    if (!procs) {
      console.log('没有正在运行的进程');
      return;
    }
    
    console.log(`停止设备 ${udid} 的 WDA...`);
    
    if (procs.wda) {
      procs.wda.kill('SIGTERM');
      await new Promise(resolve => setTimeout(resolve, 2000));
      if (!procs.wda.killed) {
        procs.wda.kill('SIGKILL');
      }
    }
    
    if (procs.iproxy) {
      procs.iproxy.kill('SIGTERM');
      await new Promise(resolve => setTimeout(resolve, 1000));
      if (!procs.iproxy.killed) {
        procs.iproxy.kill('SIGKILL');
      }
    }
    
    this._runningProcesses.delete(udid);
    console.log('✓ 已停止');
  }

  /** 停止所有设备 */
  async stopAll() {
    for (const udid of this._runningProcesses.keys()) {
      await this.stop(udid);
    }
  }

  /** 杀掉占用端口的进程 */
  async _killPortProcess(port) {
    try {
      const { stdout } = await execFileAsync('lsof', ['-ti', `tcp:${port}`]);
      const pids = stdout.trim().split('\n').filter(Boolean);
      for (const pid of pids) {
        console.log(`释放端口 ${port} (PID: ${pid})`);
        await execFileAsync('kill', ['-9', pid]);
      }
    } catch { /* 无占用则忽略 */ }
  }
}

module.exports = WdaManager;

// CLI 入口
if (require.main === module) {
  (async () => {
    const manager = new WdaManager({ verbose: true });
    
    try {
      // 示例：列出并启动第一个可用模拟器
      console.log('正在查找可用设备...\n');
      
      const simulators = await manager.listSimulators();
      const available = simulators.find(d => 
        d.availability === '(available)' || d.availabilityError === undefined
      );
      
      if (!available) {
        console.error('没有可用的模拟器');
        console.log('提示：请先通过 Xcode 下载模拟器');
        process.exit(1);
      }
      
      console.log(`使用模拟器: ${available.name}`);
      console.log(`UDID: ${available.udid}\n`);
      
      const { wdaUrl } = await manager.start({ 
        udid: available.udid, 
        platform: 'simulator' 
      });
      
      console.log(`\nWDA 服务运行中: ${wdaUrl}`);
      console.log('按 Ctrl+C 停止服务\n');
      
      // 优雅退出
      process.on('SIGINT', async () => {
        console.log('\n正在停止...');
        await manager.stopAll();
        process.exit(0);
      });
      
    } catch (err) {
      console.error('\n❌ 错误:', err.message);
      process.exit(1);
    }
  })();
}