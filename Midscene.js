const WdaManager = require('./WdaManager');

(async () => {
  const manager = new WdaManager({
    wdaProjectPath: '/Users/sunxg/projects/WebDriverAgent', // 你的 WDA 路径
    derivedDataPath: '/Users/sunxg/projects/WebDriverAgent/wdaBuild',
    // teamId: 'SAA2P77873',                       // 真机必需
    bundleId: 'com.temu.WebDriverAgentRunner',
    // platform: 'ios'
  });

  // 启动模拟器上的 WDA
  const { wdaUrl } = await manager.start({ udid: '026051F7-945B-4C5B-A56E-2E8CE59560DF' });
  // const { wdaUrl } = await manager.start({ udid: '00008150-001241D83480401C' });
  console.log(wdaUrl)

  // 现在可以用 wdaUrl 配置 Midscene
  // midscene: { wdaUrl: 'http://localhost:8100' }
})();